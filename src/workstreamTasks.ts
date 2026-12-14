import type { Agent, Space } from './types.ts'
import type { Workstream } from './workstreamPlan.ts'
import { parseTasks, refKey, workbenches, type Ref, type Task } from './workbenches.ts'

export type TaskSuggestion = { group: number; name: string; refs: Ref[]; members: number }
type Input = { spaces: Space[]; agents: Agent[]; groups: Workstream[]; tasks: Task[] }

function byUniqueId<T extends { id: string }>(rows: T[]) {
  const result = new Map<string, T | null>()
  for (const row of rows) {
    if (typeof row.id !== 'string' || !row.id.trim() || row.id !== row.id.trim() || /[\x00-\x1f\x7f]/.test(row.id)) continue
    result.set(row.id, result.has(row.id) ? null : row)
  }
  return result
}

export function taskSuggestions({ spaces, agents, groups, tasks }: Input): TaskSuggestion[] {
  if (tasks.length >= 100 || !groups.some(g => g.kind === 'team')) return []
  let size = JSON.stringify(tasks).length
  const taken = new Set(tasks.flatMap(task => task.refs.map(refKey)))
  const names = new Set(tasks.map(task => task.name.toLowerCase()))
  const byAgent = byUniqueId(agents)
  const bySpace = byUniqueId(spaces)
  const { branches } = workbenches(spaces, [])
  const eligible = new Map<string, string>()
  for (const [key, entry] of branches) {
    // A saved ref includes all current checkouts, even those outside this team.
    if (entry.spaces.some(space => !bySpace.get(space.id))) continue
    for (const space of entry.spaces) eligible.set(space.id, key)
  }

  const proposals: TaskSuggestion[] = []
  let n = 1
  for (const [group, team] of groups.entries()) {
    if (tasks.length + proposals.length >= 100) break
    if (team.kind !== 'team') continue
    const keys = new Set<string>()
    for (const id of team.ids) {
      const agent = byAgent.get(id)
      if (!agent || agent.history || agent.status === 'archived') continue
      const key = eligible.get(agent.space)
      if (key && !taken.has(key)) keys.add(key)
    }
    if (keys.size < 2 || keys.size > 200) continue
    let members = 0
    const refs = [...keys].sort().map(key => {
      const entry = branches.get(key)!
      members += entry.spaces.length
      return { repository: entry.repository, branch: entry.branch }
    })
    while (names.has('coordination ' + n)) n++
    const name = 'Coordination ' + n
    // Match the serialized size of a generated task before offering it.
    const added = JSON.stringify({ id: '0'.repeat(32), name, refs }).length + Number(tasks.length + proposals.length > 0)
    if (size + added > 1_000_000) continue
    size += added
    proposals.push({ group, name, refs, members })
    for (const key of keys) taken.add(key)
    n++
  }
  return proposals
}

export function appendTasks(tasks: Task[], suggestions: TaskSuggestion[], generate: () => string): Task[] {
  const names = new Set(tasks.map(task => task.name.toLowerCase()))
  const taken = new Set(tasks.flatMap(task => task.refs.map(refKey)))
  const groups = new Set<number>()
  const stale = () => { throw Error('Branch groups changed. Review the plan again.') }
  for (const { group, name, refs, members } of suggestions) {
    if (!Number.isSafeInteger(group) || group < 0 || groups.has(group) || !Number.isSafeInteger(members)
        || members < refs.length || refs.length < 2 || !/^Coordination [1-9]\d*$/.test(name)
        || names.has(name.toLowerCase())) stale()
    groups.add(group)
    names.add(name.toLowerCase())
    for (const ref of refs) {
      const key = refKey(ref)
      if (taken.has(key)) stale()
      taken.add(key)
    }
  }
  const rows = suggestions.map(({ name, refs }) => ({ id: generate(), name, refs }))
  return parseTasks(JSON.stringify([...tasks, ...rows]))
}

export function undoTasks(current: Task[], created: Task[]): Task[] {
  if (!created.length) return current.slice()
  const expected = new Map(created.map(task => [task.id, task]))
  const fail = () => { throw Error('A created task changed or disappeared. Kept the current tasks.') }
  if (expected.size !== created.length) fail()
  parseTasks(JSON.stringify(current))
  const remaining = current.filter(row => {
    const original = expected.get(row.id)
    if (!original) return true
    // Compare the supplied row before normalization can drop an unexpected edit.
    if (Object.keys(row).length !== 3 || original.name !== row.name || original.refs.length !== row.refs.length ||
        row.refs.some((ref, i) => Object.keys(ref).length !== 2 || refKey(ref) !== refKey(original.refs[i]))) fail()
    return false
  })
  if (current.length - remaining.length !== created.length) fail()
  return remaining
}
