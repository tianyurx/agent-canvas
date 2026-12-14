import { invoke, isTauri } from '@tauri-apps/api/core'

export type CanvasSkill = { id: string; name: string; instructions: string }
const priorities = ['', 'balanced', 'speed', 'cost'] as const
export type WorkStyle = { purpose: string; priority: typeof priorities[number] }
export type CanvasNotes = { memory: string; skills: CanvasSkill[]; workStyle?: WorkStyle }
type Revision = CanvasNotes & { savedAt: number }
type Snapshot = CanvasNotes & { history: Revision[]; error: string | null }
type StorageAccess = () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export const limits = { memory: 3000, purpose: 360, skills: 8, name: 48, instructions: 1500, history: 10 }
export type MemoryVersion = { id: string; at: number; kind: string }
type Change = {
  expected: string | null; before: CanvasNotes | null; legacy: CanvasNotes[]
  next: CanvasNotes | null; restore: boolean; source: string | null
}
type MemoryArchive = {
  mode: 'git' | 'demo'
  list(): Promise<MemoryVersion[]>
  read(commit: string): Promise<CanvasNotes | null>
  record(change: Change): Promise<string>
  erase(expected: string | null): Promise<void>
}
type Review = { commit: string; notes: CanvasNotes; base: Snapshot; expected: string }

const key = 'canvas.assistant.memory.v1'
const maxSize = 512_000
const empty = (): Snapshot => ({ memory: '', skills: [], history: [], error: null })

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function validateWorkStyle(style: WorkStyle | undefined): WorkStyle | undefined {
  if (style === undefined) return
  check(style && typeof style === 'object' && !Array.isArray(style), 'Invalid work style.')
  const proto = Object.getPrototypeOf(style)
  check((proto === Object.prototype || proto === null) && Reflect.ownKeys(style).length === 2
    && ['purpose', 'priority'].every(key => {
      const field = Object.getOwnPropertyDescriptor(style, key)
      return field?.enumerable && 'value' in field
    }), 'Invalid work style.')
  check(typeof style.purpose === 'string' && style.purpose.length <= limits.purpose,
    'Purpose exceeds the character limit.')
  check(priorities.includes(style.priority), 'Invalid work priority.')
  const purpose = style.purpose.trim()
  if (purpose || style.priority) return { purpose, priority: style.priority }
}

function notesOnly({ memory, skills, workStyle }: CanvasNotes): CanvasNotes {
  return workStyle ? { memory, skills, workStyle } : { memory, skills }
}

function validate(notes: CanvasNotes): CanvasNotes {
  check(typeof notes.memory === 'string' && notes.memory.length <= limits.memory, 'Memory exceeds the character limit.')
  check(Array.isArray(notes.skills) && notes.skills.length <= limits.skills, 'Too many skills.')
  const ids = new Set<string>()
  const names = new Set(['troubleshoot canvas', 'compare models', 'draft a code fix'])
  const skills = notes.skills.map(({ id, name, instructions }) => {
    check(typeof id === 'string' && /^custom-[a-z0-9-]{1,64}$/.test(id) && !ids.has(id), 'Invalid skill ID.')
    ids.add(id)
    check(typeof name === 'string' && name.trim() && name.length <= limits.name && !/[\r\n]/.test(name),
      'Give each skill a short name.')
    const label = name.trim().normalize('NFKC').replace(/\s+/g, ' ').toLowerCase()
    check(!names.has(label), 'Choose a unique name for each skill, including built-ins.')
    names.add(label)
    check(typeof instructions === 'string' && instructions.trim() && instructions.length <= limits.instructions,
      'Each skill needs instructions within the character limit.')
    return { id, name: name.trim(), instructions: instructions.trim() }
  })
  return notesOnly({ memory: notes.memory.trim(), skills, workStyle: validateWorkStyle(notes.workStyle) })
}

function decode(raw: string | null): Snapshot {
  if (raw === null) return empty()
  try {
    check(raw.length <= maxSize, 'Size')
    const data = JSON.parse(raw)
    check(Array.isArray(data.history) && data.history.length <= limits.history, 'History')
    const history = data.history.map((item: Revision) => {
      check(Number.isSafeInteger(item.savedAt) && item.savedAt > 0 && item.savedAt <= 8640000000000000, 'Date')
      return { ...validate(item), savedAt: item.savedAt }
    })
    return { ...validate(data), history, error: null }
  } catch {
    return { ...empty(), error: 'Saved memory is unreadable. Retry or erase the data to start over. The original is still on this device.' }
  }
}

const git: MemoryArchive = {
  mode: 'git',
  list: () => invoke('memory_history'),
  read: commit => invoke('memory_revision', { commit }),
  record: change => invoke('memory_record', { change }),
  erase: expected => invoke('memory_erase', { expected }),
}

const changed = 'Memory changed elsewhere. Review the latest version before trying again.'

// The browser demo retains revisions for the current page only. No Git or disk access.
export function demoMemoryArchive(): MemoryArchive {
  const entries: (MemoryVersion & { notes: CanvasNotes | null })[] = []
  let sequence = 0
  return {
    mode: 'demo',
    async list() { return entries.map(({ id, at, kind }) => ({ id, at, kind })) },
    async read(id) {
      const entry = entries.find(item => item.id === id)
      check(entry, 'Select an available version.')
      return entry.notes
    },
    async record({ next, restore, expected }) {
      const current = entries[0]
      check(expected === (current?.id ?? null), changed)
      if (current && JSON.stringify(current.notes) === JSON.stringify(next)) return current.id
      const kind = !next ? 'missing' : restore ? 'restore' : current ? 'edit' : 'baseline'
      const id = 'demo-' + ++sequence
      entries.unshift({ id, at: Date.now(), kind, notes: next })
      entries.length = Math.min(100, entries.length)
      return id
    },
    async erase(expected) {
      check(expected === (entries[0]?.id ?? null), changed)
      entries.length = 0
    },
  }
}

// Pure local stores stay synchronous for portable desktops and isolated rehearsals.
export function createCanvasMemory(storage?: StorageAccess, archive?: MemoryArchive) {
  const listeners = new Set<() => void>()
  let raw: string | null = null
  let state = empty()
  function publish(snapshot: Snapshot) {
    state = snapshot
    listeners.forEach(listener => listener())
  }
  function refresh() {
    if (!storage) return
    try {
      const latest = storage().getItem(key)
      if (latest !== raw || state.error) {
        raw = latest
        publish(decode(raw))
      }
    } catch {
      publish({ ...empty(), error: 'Local storage is unavailable. Check device permissions and retry.' })
    }
  }
  refresh()

  let busy = false

  function verify(base: Snapshot) {
    check(base === state, changed)
    if (!storage) return
    let latest: string | null
    try { latest = storage().getItem(key) }
    catch { throw new Error('Local storage is unavailable. Check device permissions and retry.') }
    if (latest !== raw) {
      refresh()
      throw new Error(changed)
    }
  }

  function commit(next: Snapshot | null, mode: 'save' | 'restore' | 'erase' = 'save',
    review?: Review, eraseTip?: string | null) {
    const serialized = next && JSON.stringify({ ...notesOnly(next), history: next.history,
      gitImported: archive?.mode === 'git' ? true : undefined })
    check(!serialized || serialized.length <= maxSize, 'Memory is too large. Clear revision history or shorten the text.')
    const base = review?.base ?? state
    function write() {
      verify(base)
      if (storage) {
        try {
          const target = storage()
          if (serialized === null) target.removeItem(key)
          else target.setItem(key, serialized)
          if (target.getItem(key) !== serialized) throw new Error()
        } catch {
          throw new Error('Could not update memory. Check available space and storage permissions.')
        }
      }
      raw = serialized
      publish(next ?? empty())
    }
    if (!archive) return write()
    const history = archive
    check(!busy, 'Another memory update is in progress.')
    check(mode === 'erase' || !state.error, 'Unreadable notes cannot be versioned. Retry or erase all versions.')
    busy = true
    async function update() {
      verify(base)
      try {
        if (mode === 'erase') {
          await history.erase(eraseTip ?? null)
        } else {
          const expected = review?.expected ?? (await history.list())[0]?.id ?? null
          verify(base)
          // Mark migration only in a successful cache write. An interrupted import
          // must retry all quick revisions, even if Git already has a partial tip.
          const migrated = expected && raw && JSON.parse(raw).gitImported === true
          const id = await history.record({
            expected, before: raw === null ? null : notesOnly(base),
            legacy: migrated ? [] : base.history.map(notesOnly).reverse(),
            next: next && notesOnly(next), restore: mode === 'restore', source: review?.commit ?? null,
          })
          check(typeof id === 'string' && (history.mode === 'demo' || /^[0-9a-f]{40}$/.test(id)),
            'No Git commit was confirmed.')
        }
      } catch (e) {
        const detail = e instanceof Error ? e.message : typeof e === 'string' ? e : 'Try again.'
        const label = history.mode === 'git' ? 'Git history' : 'Demo history'
        throw new Error(label + ' update failed. ' + detail)
      }
      // Storage may change while Git runs. Never replace an intervening edit.
      try { write() } catch (e) {
        const result = mode === 'erase' ? 'The archive was erased.' : 'The version is in history.'
        throw new Error(result + ' ' + (e instanceof Error ? e.message : 'Local memory was not updated.'))
      }
    }
    // Coordinate the Git + WebView storage transaction with other app windows.
    async function run() {
      try {
        const locks = storage && typeof navigator !== 'undefined' && navigator.locks
        if (locks) await locks.request(key, update)
        else await update()
      } finally { busy = false }
    }
    return run()
  }

  function save(notes: CanvasNotes, restore = false, review?: Review) {
    check(!state.error, state.error ?? '')
    const next = validate(notes)
    const previous = notesOnly(state)
    if (JSON.stringify(next) === JSON.stringify(previous)) return
    const history = [{ ...previous, savedAt: Date.now() }, ...state.history].slice(0, limits.history)
    return commit({ ...next, history, error: null }, restore ? 'restore' : 'save', review)
  }

  return {
    read: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    refresh,
    save: (notes: CanvasNotes) => save(notes),
    restore(revision: Revision) {
      check(state.history.includes(revision), 'Select an available revision.')
      return save(revision, true)
    },
    clearHistory() {
      check(!state.error, state.error ?? '')
      return commit({ ...state, history: [] })
    },
    clear: () => commit(null),
    archive: archive?.mode,
    versions: async () => archive?.list() ?? [],
    async preview(commit: string, expected: string): Promise<Review> {
      check(archive, 'Version history is unavailable.')
      const base = state
      const notes = validate(await archive.read(commit) ?? { memory: '', skills: [] })
      verify(base)
      return { commit, expected, base, notes }
    },
    restoreVersion(review: Review) {
      check(archive && review.base === state, changed)
      return save(review.notes, true, review)
    },
    erase(expected: string | null) {
      check(archive, 'Version history is unavailable.')
      return commit(null, 'erase', undefined, expected)
    },
  }
}

const desktop = isTauri()
export const canvasMemory = createCanvasMemory(desktop ? () => window.localStorage : undefined,
  !desktop ? demoMemoryArchive() : /Windows|Linux/.test(navigator.userAgent) ? undefined : git)
if (desktop && typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) canvasMemory.refresh()
  })
}
