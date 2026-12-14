export type ForwardState = 'Queued' | 'Submitted' | 'Replied' | 'Unconfirmed' | 'Cleared' | 'Canceled' | 'Stopped' | 'Not sent'
export type ProjectStamp = { round:string; role:'planner'|'work'; size:number; after:readonly number[] }
export type ReceiptEvent = {
  project?: ProjectStamp
  token: string
  source: string
  target: string
  harness: string
  at: number
  state: ForwardState
}
export type ForwardRecord = {
  project?: ProjectStamp
  token: string
  source: string
  target: string
  harness: string
  steps: { at: number; state: ForwardState }[]
  recovered?: boolean
}
export type JournalSnapshot = { records: ForwardRecord[]; enabled: boolean; issue: string; conflict?: 'removed' | 'replaced' }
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
// Pre-scope records cannot identify a provider. Use this key only to stop
// an automatic retry, never to credit a reply, draw a link or route a draft.
export function unscopedSource(source: string) {
  const parts = /^agent:l:(?:(?:claude|codex):)?([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}(?::[a-z0-9_-]+)?)$/i.exec(source)
  return parts ? 'agent:l:' + parts[1] : undefined
}
const harnessPattern = /^[a-z][a-z0-9-]{0,63}(?![\s\S])/u
// Reserve the on-disk suffix. Live endpoints, provider requests and the
// in-memory assignment guard always use the original task and slot.
const savedSlot = /^(agent:project:[a-f0-9]{32}:p[1-4]):round1(?=:|$)/u

export function validSource(source: string) {
  return source.length <= 256 && sourcePattern.test(source) && !savedSlot.test(source)
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

export function projectStep(source:string) {
  const match = /^agent:project:([a-f0-9]{32}):p([1-4])(?![\s\S])/.exec(source)
  return match ? { task:match[1], index:Number(match[2]) } : undefined
}

// A legacy or malformed stamp must never hide the underlying attempt. Keep
// only the ordinal structure. Model-provided names and text do not belong here.
export function projectStamp(source:string, value:unknown):ProjectStamp|undefined {
  const data=object(value)
  if(!data)return
  const index=projectStep(source)?.index
  const {round,role,size,after}=data
  if(!index||typeof round!=='string'||round.length!==32||!tokenPattern.test(round)||
    (role!=='planner'&&role!=='work')||typeof size!=='number'||!Number.isInteger(size)||
    size<index||size>4||(role==='planner'&&size!==1)||
    !Array.isArray(after)||after.length>=index||new Set(after).size!==after.length||
    !Array.from(after).every(n=>Number.isInteger(n)&&n>0&&n<index))return
  return Object.freeze({round,role,size,after:Object.freeze([...after].sort((a,b)=>a-b))})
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

// 0.39.0 rewrites v1 rows using a fixed field list. It preserves source
// verbatim and finds all project attempts by the "agent:project:<id>:" prefix.
// Keep one copy on the same row so older versions can still erase it in full.
function forStorage(record: ForwardRecord) {
  const { project, ...row } = record
  if (!project) return row
  const { round, role, size, after } = project
  row.source += `:round1:${round}:${role}:${size}:after${after.join('') || '0'}`
  return row
}

function storedRecord(value: unknown): ForwardRecord | undefined {
  const entry = object(value)
  if (!entry || !Array.isArray(entry.steps) || entry.steps.length < 1 || entry.steps.length > 3) return
  const source = entry.source
  if (typeof source !== 'string' || source.length > 256) return
  const slot = savedSlot.exec(source)
  const id = identity(slot ? { ...entry, source: slot[1] } : entry)
  if (!id) return
  let project: ProjectStamp | undefined
  if (!slot) {
    // Migrate the earlier private build's separate project property on read.
    project = projectStamp(id.source, entry.project)
  } else if (!Object.hasOwn(entry, 'project')) {
    // Malformed or conflicting metadata loses its grouping, never its hold.
    const fields = /^:([a-f0-9]{32}):(work|planner):([1-4]):after(0|[1-3]{1,3})(?![\s\S])/u
      .exec(source.slice(slot[0].length))
    if (fields) project = projectStamp(id.source, {
      round: fields[1], role: fields[2], size: Number(fields[3]),
      after: fields[4] === '0' ? [] : [...fields[4]].map(Number),
    })
  }
  const steps: ForwardRecord['steps'] = []
  for (const candidate of entry.steps) {
    const next = step(candidate)
    if (!next || (steps.length ? !permits(steps[steps.length - 1].state, next.state) : next.state !== 'Queued')) return
    steps.push(next)
  }
  const record:ForwardRecord = { ...id, steps, ...(project ? {project} : {}) }
  const state = steps[steps.length - 1].state
  if (state === 'Queued' || state === 'Submitted') {
    steps.push({ at: steps[steps.length - 1].at, state: state === 'Queued' ? 'Cleared' : 'Unconfirmed' })
    return { ...record, recovered: true }
  }
  if (entry.recovered === true && (state === 'Cleared' || state === 'Unconfirmed')) {
    return { ...record, recovered: true }
  }
  return record
}

export function makeJournal(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  let records: ForwardRecord[] = []
  let enabled = false
  let expected: string | null = null
  let pending: string | null | undefined
  let conflict: JournalSnapshot['conflict']
  let issue = ''
  const persistable = new Set<string>()
  const held = new Set<string>()
  const restored = new WeakSet<ForwardRecord>()
  const retired = new Set<string>()
  const listeners = new Set<() => void>()

  function publishSnapshot(): JournalSnapshot {
    for (const record of records) {
      for (const entry of record.steps) Object.freeze(entry)
      Object.freeze(record.steps)
      Object.freeze(record)
    }
    Object.freeze(records)
    return Object.freeze({ records, enabled, issue, ...(conflict ? { conflict } : {}) })
  }

  // Storage can change under an older client or a data reset. Never adopt
  // another writer's receipts without loading its unresolved attempts.
  function changed(current: string | null) {
    for (const row of records) {
      if (persistable.has(row.token) && last(row).state === 'Queued') held.add(row.token)
    }
    persistable.clear()
    enabled = false
    expected = null
    pending = undefined
    conflict = current === null ? 'removed' : 'replaced'
    issue = current === null
      ? 'Saved receipts were removed outside this window. Saving is off. Choose how to continue in Handoffs → Managed forwards.'
      : 'Saved receipts changed outside this window. Saving is off. Review pending work and reopen Canvas before forwarding.'
    return false
  }

  function matches(current: string | null) {
    // A write may have succeeded even if the subsequent read threw.
    if (current !== expected && current !== pending) return changed(current)
    expected = current
    pending = undefined
    return true
  }

  function persist(remaining = records) {
    if (!enabled || !storage) return true
    try {
      const value = JSON.stringify({
        version: 1,
        records: remaining.filter(record => persistable.has(record.token)).map(forStorage),
      })
      if (!matches(storage.getItem(journalKey))) return false
      storage.setItem(journalKey, value)
      pending = value
      if (!matches(storage.getItem(journalKey))) return false
      if (expected !== value) throw Error('Receipt readback failed')
      conflict = undefined
      issue = ''
      return true
    } catch {
      issue = 'Receipt history could not be saved. Keep this window open and retry saving before you quit.'
      return false
    }
  }

  if (storage) {
    try {
      const raw = storage.getItem(journalKey)
      if (raw !== null) {
        if (raw.length > MAX_STORED_LENGTH) throw new Error('size')
        const data = object(JSON.parse(raw))
        if (data?.version !== 1 || !Array.isArray(data.records)) throw new Error('format')
        expected = raw
        enabled = true
        for (const candidate of data.records.slice(0, MAX_RECORDS)) {
          const record = storedRecord(candidate)
          if (!record || persistable.has(record.token)) continue
          records.push(record)
          restored.add(record)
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
    if (snapshot.records === records && snapshot.enabled === enabled && snapshot.issue === issue && snapshot.conflict === conflict) return
    snapshot = publishSnapshot()
    for (const listener of listeners) {
      try { listener() } catch { /* A view cannot interrupt receipt handling. */ }
    }
  }

  function retire(token: string) {
    persistable.delete(token)
    retired.add(token)
    if (retired.size > MAX_RECENT_TOKENS) {
      const first = retired.values().next().value
      if (first !== undefined) retired.delete(first)
    }
  }

  // A full journal must not drop an in-flight or ambiguous attempt to make
  // room for a later one. The order is newest first, regardless of wall time.
  function replaceable() {
    for (let i = records.length - 1; i >= 0; i--) {
      const state = last(records[i]).state
      if (state !== 'Queued' && state !== 'Submitted' && state !== 'Unconfirmed' && state !== 'Stopped') return i
    }
    return -1
  }

  function canQueue() {
    return !enabled || records.length < MAX_RECORDS || replaceable() >= 0
  }

  function record(event: ReceiptEvent) {
    const id = identity(event)
    const next = step(event)
    if (!id || !next) return
    // Do not silently downgrade queued attempts to unsaved sends, even
    // after a fresh opt-in or clearing the visible history.
    const blocked = next.state === 'Submitted' && held.has(id.token)
    if (next.state === 'Submitted' || next.state === 'Cleared') held.delete(id.token)
    const index = records.findIndex(entry => entry.token === id.token)
    if (index < 0) {
      if (blocked) return false
      if (next.state !== 'Queued' || retired.has(id.token)) return
      if (records.length === MAX_RECORDS) {
        let evict = replaceable()
        if (evict < 0) {
          if (enabled) return false
          evict = MAX_RECORDS - 1
        }
        retire(records[evict].token)
        records = records.filter((_, i) => i !== evict)
      }
      if (enabled) persistable.add(id.token)
      const project = projectStamp(id.source,event.project)
      records = [{ ...id, steps: [next], ...(project ? {project} : {}) }, ...records]
    } else {
      const entry = records[index]
      if (entry.source !== id.source || entry.target !== id.target || entry.harness !== id.harness
        || !permits(last(entry).state, next.state)) return
      records = records.slice()
      records[index] = { ...entry, steps: [...entry.steps, next] }
    }
    // On restart a saved Queued row means the request never left the queue.
    // Before allowing transport, read back Submitted for this exact attempt.
    // Keep the v1 transition sequence, but expose no transient delivery edge.
    const needsReceipt = next.state === 'Submitted' && persistable.has(id.token)
    if (blocked || (!persist() && needsReceipt)) {
      const entry = records[index]
      records[index] = { ...entry, steps: [...entry.steps, { at: next.at, state: 'Not sent' }] }
      persist()
      notify()
      return false
    }
    notify()
    return true
  }

  function setEnabled(value: boolean) {
    if (conflict === 'replaced') return
    if (value) {
      if (!storage) {
        issue = 'Receipt history is available in memory only.'
      } else {
        enabled = true
        persist()
      }
    } else {
      enabled = false
      try {
        if (storage) {
          if (!matches(storage.getItem(journalKey))) return
          if (expected !== null) {
            storage.removeItem(journalKey)
            pending = null
            if (!matches(storage.getItem(journalKey))) return
            if (expected !== null) throw Error('Receipt removal failed')
          }
        }
        conflict = undefined
        issue = ''
      } catch {
        issue = 'Saved receipt metadata could not be removed from storage.'
      } finally {
        persistable.clear()
        notify()
      }
      return
    }
    notify()
  }

  function forget(token: string) {
    if (!records.some(record => record.token === token)) return
    // Check ownership before retiring queued IDs. A stale removal still
    // drops the local draft but must not release its queued request.
    const remaining = records.filter(record => record.token !== token)
    persist(remaining)
    retire(token)
    records = remaining
    notify()
  }

  function clear() {
    const retryRemoval = !enabled && storage && issue && !conflict
    persist([])
    for (const record of records) retire(record.token)
    if (records.length) records = []
    if (retryRemoval) {
      setEnabled(false)
      return
    }
    notify()
  }

  return {
    read: () => snapshot,
    // A persisted flag or a clone is never evidence of a previous window.
    canCheckProject(record:ForwardRecord) {
      const state=last(record)?.state
      return restored.has(record)&&records.includes(record)&&!!projectStep(record.source)
        && (state==='Unconfirmed'||state==='Stopped')
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    record,
    canQueue,
    retrySave() {
      if (enabled && issue) {
        persist()
        notify()
      }
    },
    setEnabled,
    forget,
    clear,
  }
}
