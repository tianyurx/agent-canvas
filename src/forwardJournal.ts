export type ForwardState = 'Queued' | 'Submitted' | 'Replied' | 'Unconfirmed' | 'Cleared' | 'Canceled' | 'Stopped' | 'Not sent'
export type ReceiptEvent = {
  token: string
  source: string
  target: string
  harness: string
  at: number
  state: ForwardState
}
export type ForwardRecord = {
  token: string
  source: string
  target: string
  harness: string
  steps: { at: number; state: ForwardState }[]
  recovered?: boolean
}
export type JournalSnapshot = { records: ForwardRecord[]; enabled: boolean; issue: string }
export type ForwardJournal = ReturnType<typeof makeJournal>

export const journalKey = 'uac.forwardJournal.v1'
const MAX_RECORDS = 100
const MAX_RECENT_TOKENS = 300
const MAX_STORED_LENGTH = 256_000
const states: ReadonlySet<string> = new Set<ForwardState>([
  'Queued', 'Submitted', 'Replied', 'Unconfirmed', 'Cleared', 'Canceled', 'Stopped', 'Not sent',
])
const tokenPattern = /^[a-f0-9]{32}$/u
const sourcePattern = /^agent:[a-zA-Z0-9][a-zA-Z0-9_-]*(?::[a-zA-Z0-9][a-zA-Z0-9_-]*)*(?![\s\S])/u
const targetPattern = /^agent:managed:[a-f0-9]{32}$/u
const harnessPattern = /^[a-z][a-z0-9-]{0,63}(?![\s\S])/u

export function validSource(source: string) {
  return source.length <= 256 && sourcePattern.test(source)
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function identity(value: unknown): Pick<ReceiptEvent, 'token' | 'source' | 'target' | 'harness'> | undefined {
  const entry = object(value)
  if (!entry) return
  const { token, source, target, harness } = entry
  if (typeof token !== 'string' || token.length !== 32 || !tokenPattern.test(token)
    || typeof source !== 'string' || !validSource(source)
    || typeof target !== 'string' || target.length !== 46 || !targetPattern.test(target)
    || typeof harness !== 'string' || !harnessPattern.test(harness)
    || source === target) return
  return { token, source, target, harness }
}

function step(value: unknown): ForwardRecord['steps'][number] | undefined {
  const entry = object(value)
  if (!entry) return
  const { at, state } = entry
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0 || at > 8.64e15
    || typeof state !== 'string' || !states.has(state)) return
  return { at, state: state as ForwardState }
}

function last(record: ForwardRecord) {
  return record.steps[record.steps.length - 1]
}

function permits(previous: ForwardState, next: ForwardState) {
  if (previous === 'Queued') {
    return next === 'Submitted' || next === 'Cleared' || next === 'Canceled' || next === 'Stopped'
  }
  return previous === 'Submitted'
    && (next === 'Replied' || next === 'Unconfirmed' || next === 'Canceled' || next === 'Stopped'
      || next === 'Not sent')
}

function storedRecord(value: unknown): ForwardRecord | undefined {
  const entry = object(value)
  const id = identity(entry)
  if (!id || !Array.isArray(entry?.steps) || entry.steps.length < 1 || entry.steps.length > 3) return
  const steps: ForwardRecord['steps'] = []
  for (const candidate of entry.steps) {
    const next = step(candidate)
    if (!next || (steps.length ? !permits(steps[steps.length - 1].state, next.state) : next.state !== 'Queued')) return
    steps.push(next)
  }
  const state = steps[steps.length - 1].state
  if (state === 'Queued' || state === 'Submitted') {
    steps.push({ at: steps[steps.length - 1].at, state: state === 'Queued' ? 'Cleared' : 'Unconfirmed' })
    return { ...id, steps, recovered: true }
  }
  if (entry.recovered === true && (state === 'Cleared' || state === 'Unconfirmed')) {
    return { ...id, steps, recovered: true }
  }
  return { ...id, steps }
}

export function makeJournal(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  let records: ForwardRecord[] = []
  let enabled = false
  let issue = ''
  const persistable = new Set<string>()
  const retired = new Set<string>()
  const listeners = new Set<() => void>()

  function publishSnapshot(): JournalSnapshot {
    for (const record of records) {
      for (const entry of record.steps) Object.freeze(entry)
      Object.freeze(record.steps)
      Object.freeze(record)
    }
    Object.freeze(records)
    return Object.freeze({ records, enabled, issue })
  }

  function persist() {
    if (!enabled || !storage) return
    try {
      storage.setItem(journalKey, JSON.stringify({
        version: 1,
        records: records.filter(record => persistable.has(record.token)),
      }))
      issue = ''
    } catch {
      issue = 'Receipt history could not be saved. This session can still display receipts.'
    }
  }

  if (storage) {
    try {
      const raw = storage.getItem(journalKey)
      if (raw !== null) {
        if (raw.length > MAX_STORED_LENGTH) throw new Error('size')
        const data = object(JSON.parse(raw))
        if (data?.version !== 1 || !Array.isArray(data.records)) throw new Error('format')
        enabled = true
        for (const candidate of data.records.slice(0, MAX_RECORDS)) {
          const record = storedRecord(candidate)
          if (!record || persistable.has(record.token)) continue
          records.push(record)
          persistable.add(record.token)
        }
        persist()
      }
    } catch {
      issue = 'Saved receipt history could not be read.'
    }
  }

  let snapshot = publishSnapshot()
  function notify() {
    if (snapshot.records === records && snapshot.enabled === enabled && snapshot.issue === issue) return
    snapshot = publishSnapshot()
    for (const listener of listeners) listener()
  }

  function retire(token: string) {
    persistable.delete(token)
    retired.add(token)
    if (retired.size > MAX_RECENT_TOKENS) {
      const first = retired.values().next().value
      if (first !== undefined) retired.delete(first)
    }
  }

  function record(event: ReceiptEvent) {
    const id = identity(event)
    const next = step(event)
    if (!id || !next) return
    const index = records.findIndex(entry => entry.token === id.token)
    if (index < 0) {
      if (next.state !== 'Queued' || retired.has(id.token)) return
      if (enabled) persistable.add(id.token)
      if (records.length === MAX_RECORDS) retire(records[MAX_RECORDS - 1].token)
      records = [{ ...id, steps: [next] }, ...records.slice(0, MAX_RECORDS - 1)]
    } else {
      const entry = records[index]
      if (entry.source !== id.source || entry.target !== id.target || entry.harness !== id.harness
        || !permits(last(entry).state, next.state)) return
      records = records.slice()
      records[index] = { ...entry, steps: [...entry.steps, next] }
    }
    persist()
    notify()
  }

  function setEnabled(value: boolean) {
    if (value) {
      if (!storage) {
        issue = 'Receipt history is available in memory only.'
      } else {
        enabled = true
        persist()
      }
    } else {
      enabled = false
      persistable.clear()
      try {
        storage?.removeItem(journalKey)
        issue = ''
      } catch {
        issue = 'Saved receipt metadata could not be removed from storage.'
      }
    }
    notify()
  }

  function forget(token: string) {
    if (!records.some(record => record.token === token)) return
    retire(token)
    records = records.filter(record => record.token !== token)
    persist()
    notify()
  }

  function clear() {
    const changed = records.length > 0
    for (const record of records) retire(record.token)
    if (changed) records = []
    if (enabled) {
      persist()
    } else if (storage && issue) {
      setEnabled(false)
      return
    }
    notify()
  }

  return {
    read: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    record,
    setEnabled,
    forget,
    clear,
  }
}
