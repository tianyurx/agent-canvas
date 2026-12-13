import type { Space } from './types.ts'

// Branch names are case sensitive. Never match by the display name of a project or workspace.
export type Ref = { repository: string; branch: string }
export type Task = { id: string; name: string; refs: Ref[] }
export type Workbench = {
  kind: 'repository' | 'task'; id: string; name: string; members: Set<string>; refs: Ref[]; missing: number
}
export type BranchEntry = Ref & { label: string; spaces: Space[] }
export const refKey = ({ repository, branch }: Ref) => JSON.stringify([repository, branch])
export const taskKey = 'canvas.main-tasks.v1'
const validRepository = (value: unknown): value is string =>
  typeof value === 'string' && /^(github|project):[a-zA-Z0-9_-]{1,100}$/.test(value)
const validText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && v.trim() === v && !/[\x00-\x1f\x7f]/.test(v)

export function parseTasks(raw: string | null): Task[] {
  if (raw === null) return []
  const invalid = () => { throw new Error('Invalid or oversized main task library.') }
  if (raw.length > 1_000_000) return invalid()
  const input: unknown = JSON.parse(raw)
  if (!Array.isArray(input) || input.length > 100) return invalid()
  const ids = new Set<string>()
  return input.map(item => {
    if (!item || typeof item.id !== 'string' || !/^[0-9a-f]{32}$/.test(item.id) || ids.has(item.id)
      || !validText(item.name, 80) || !Array.isArray(item.refs) || !item.refs.length || item.refs.length > 200) return invalid()
    ids.add(item.id)
    const seen = new Set<string>()
    const refs = item.refs.map((ref: Ref) => {
      if (!ref || !validRepository(ref.repository) || !validText(ref.branch, 1024) || seen.has(refKey(ref))) return invalid()
      seen.add(refKey(ref))
      return { repository: ref.repository, branch: ref.branch }
    })
    return { id: item.id, name: item.name, refs }
  })
}

export function workbenches(spaces: Space[], tasks: Task[]) {
  const repositories = new Map<string, Workbench>()
  const branches = new Map<string, BranchEntry>()
  for (const space of spaces) {
    const { repository, branch } = space
    if (space.source.toLowerCase() !== 'conductor' || !validRepository(repository)) continue
    let board = repositories.get(repository)
    if (!board) {
      board = { kind: 'repository', id: repository, name: space.repoLabel || space.project || 'Conductor project',
        members: new Set(), refs: [], missing: 0 }
      repositories.set(repository, board)
    }
    board.members.add(space.id)
    if (!validText(branch, 1024)) continue
    const ref = { repository, branch }
    const key = refKey(ref)
    const entry = branches.get(key)
    if (entry) entry.spaces.push(space)
    else {
      branches.set(key, { ...ref, label: board.name, spaces: [space] })
      board.refs.push(ref)
    }
  }
  const labels = new Set<string>()
  const duplicates = new Set<string>()
  for (const board of repositories.values()) {
    if (labels.has(board.name)) duplicates.add(board.name)
    labels.add(board.name)
  }
  for (const board of repositories.values()) {
    if (!duplicates.has(board.name)) continue
    board.name += ' · ' + board.id.slice(-6)
    for (const ref of board.refs) branches.get(refKey(ref))!.label = board.name
  }
  const boards = new Map(repositories)
  for (const task of tasks) {
    const members = new Set<string>()
    let missing = 0
    for (const ref of task.refs) {
      const entry = branches.get(refKey(ref))
      if (!entry) missing++
      else for (const space of entry.spaces) members.add(space.id)
    }
    boards.set(task.id, { ...task, kind: 'task', members, missing })
  }
  return { boards, branches }
}
