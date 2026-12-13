import { isTauri } from '@tauri-apps/api/core'

export type CanvasSkill = { id: string; name: string; instructions: string }
export type CanvasNotes = { memory: string; skills: CanvasSkill[] }
type Revision = CanvasNotes & { savedAt: number }
type Snapshot = CanvasNotes & { history: Revision[]; error: string | null }
type StorageAccess = () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export const limits = { memory: 3000, skills: 8, name: 48, instructions: 1500, history: 10 }
const key = 'canvas.assistant.memory.v1'
const maxSize = 512_000
const empty = (): Snapshot => ({ memory: '', skills: [], history: [], error: null })

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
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
  return { memory: notes.memory.trim(), skills }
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
    return { ...empty(), error: 'Saved memory is unreadable. Clear all to start over. The original data is still on this device.' }
  }
}

// A missing storage adapter is an intentionally ephemeral demo.
export function createCanvasMemory(storage?: StorageAccess) {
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

  function commit(next: Snapshot | null) {
    const serialized = next && JSON.stringify({ memory: next.memory, skills: next.skills, history: next.history })
    check(!serialized || serialized.length <= maxSize, 'Memory is too large. Clear revision history or shorten the text.')
    if (storage) {
      let changed = false
      try {
        const target = storage()
        changed = target.getItem(key) !== raw
        if (!changed) {
          if (serialized === null) target.removeItem(key)
          else target.setItem(key, serialized)
        }
      } catch {
        throw new Error('Could not update memory. Check available space and storage permissions.')
      }
      if (changed) {
        refresh()
        throw new Error('Memory changed elsewhere. Review the latest version before trying again.')
      }
    }
    raw = serialized
    publish(next ?? empty())
  }

  function save(notes: CanvasNotes) {
    check(!state.error, state.error ?? '')
    const next = validate(notes)
    if (next.memory === state.memory && JSON.stringify(next.skills) === JSON.stringify(state.skills)) return
    const previous = { memory: state.memory, skills: state.skills, savedAt: Date.now() }
    const history = [previous, ...state.history].slice(0, limits.history)
    commit({ ...next, history, error: null })
  }

  return {
    read: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    refresh, save,
    restore(revision: Revision) {
      check(state.history.includes(revision), 'Select an available revision.')
      save(revision)
    },
    clearHistory() {
      check(!state.error, state.error ?? '')
      commit({ ...state, history: [] })
    },
    clear: () => commit(null),
  }
}

export const canvasMemory = createCanvasMemory(isTauri() ? () => window.localStorage : undefined)
if (isTauri() && typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) canvasMemory.refresh()
  })
}
