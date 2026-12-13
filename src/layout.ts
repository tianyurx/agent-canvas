import type { Agent, Relation, Space } from './types.ts'
import { toNode, type AgentNode } from './nodes.ts'
export { agentKey, spaceKey } from './nodes.ts'

export const CARD_WIDTH = 244
export const CARD_HEIGHT = 82
export const COLUMN_STEP = 300
export const ROW_STEP = 104
const SPACE_GAP = 18

const statusOrder: Record<string, number> = {
  working: 0, waiting: 1, error: 2, recent: 3, idle: 4, quiet: 5, done: 6, archived: 7,
}

export type Branch = AgentNode & {
  children: Branch[]
  priority: number
  updated: number
}

export type Point = { x: number; y: number }
export type PlacedItem = {
  key: string
  branch: Branch | null
  parent: string | null
  position: Point
  remaining: number
  owners?: string[]
}


export function buildForest(spaces: Space[], agents: Agent[], previousOrder?: ReadonlyMap<string, number>) {
  const roots = new Map<string, Branch>()
  for (const space of spaces) {
    roots.set(space.id, {
      ...toNode(space), children: [], priority: 8, updated: 0,
    })
  }

  const entries = new Map<string, Branch>()
  for (const agent of agents) {
    const root = roots.get(agent.space)
    if (!root || entries.has(agent.id)) continue
    const priority = statusOrder[agent.status] ?? 8
    entries.set(agent.id, {
      ...toNode(root.space, agent), children: [], priority, updated: agent.updated,
    })
    root.priority = Math.min(root.priority, priority)
    root.updated = Math.max(root.updated, agent.updated)
  }

  const parentIds = new Map<string, string>()
  for (const [id, { agent }] of entries) {
    const parentId = agent?.parent
    if (parentId && parentId !== id && entries.get(parentId)?.space.id === agent?.space) {
      parentIds.set(id, parentId)
    }
  }

  // A cycle can be broken at any edge. Breaking it at the first repeated ID
  // keeps the rest of the supplied hierarchy intact and works without recursion.
  const checked = new Set<string>()
  for (const id of entries.keys()) {
    const chain = new Set<string>()
    let cursor: string | undefined = id
    while (cursor !== undefined && !checked.has(cursor)) {
      if (chain.has(cursor)) {
        parentIds.delete(cursor)
        break
      }
      chain.add(cursor)
      cursor = parentIds.get(cursor)
    }
    for (const member of chain) checked.add(member)
  }

  const parents = new Map<string, string>()
  for (const [id, branch] of entries) {
    const parentId = parentIds.get(id)
    const parent = (parentId && entries.get(parentId)) || roots.get(branch.space.id)!
    parent.children.push(branch)
    parents.set(branch.key, parent.key)
  }

  const compare = (a: Branch, b: Branch) => {
    const left = previousOrder?.get(a.key)
    const right = previousOrder?.get(b.key)
    if (left !== undefined && right !== undefined) return left - right
    if (left !== undefined) return -1
    if (right !== undefined) return 1
    return a.priority - b.priority || b.updated - a.updated || a.key.localeCompare(b.key)
  }
  const forest = Array.from(roots.values()).sort(compare)
  for (const branch of [...forest, ...entries.values()]) branch.children.sort(compare)
  return { forest, parents }
}

export function ancestorSet(key: string | null, parents: ReadonlyMap<string, string>) {
  const path = new Set<string>()
  for (let cursor = key; cursor; cursor = parents.get(cursor) ?? null) path.add(cursor)
  return path
}

export function initialExpansion(forest: Branch[], expandMatches: boolean) {
  const expanded = new Map<string, number>()
  if (expandMatches) {
    const pending = forest.slice(0, 3)
    let remaining = 28
    for (let i = 0; i < pending.length && remaining > 0; i++) {
      const branch = pending[i]
      if (!branch.children.length) continue
      const limit = Math.min(remaining, branch.agent ? 3 : 4, branch.children.length)
      expanded.set(branch.key, limit)
      pending.push(...branch.children.slice(0, limit))
      remaining -= limit
    }
    return expanded
  }

  for (const [index, group] of forest.slice(0, 3).entries()) {
    if (index > 0 && group.priority > 1 && group.children.length > 2) continue
    expanded.set(group.key, 4)
    for (const session of group.children.slice(0, 4)) {
      if (session.priority <= 1) expanded.set(session.key, 3)
    }
  }
  return expanded
}

export function branchLimit(key: string, expanded: ReadonlyMap<string, number>, path: ReadonlySet<string>) {
  const limit = expanded.get(key) ?? 0
  return path.has(key) ? Math.max(limit, 4) : limit
}

export function layoutForest(
  forest: Branch[],
  expanded: ReadonlyMap<string, number>,
  rootLimit: number,
  path: ReadonlySet<string> = new Set(),
) {
  const items: PlacedItem[] = []
  let row = 0
  let groupOffset = 0

  const visible = (branches: Branch[], limit: number) => branches.filter(
    (branch, index) => index < limit || path.has(branch.key),
  )

  type Frame = { branch: Branch; parent: string | null; depth: number } |
    { hidden: number; parent: string | null; depth: number }
  const addMore = (hidden: number, parent: string | null, depth: number) => {
    items.push({
      key: `more:${parent ?? 'roots'}`, branch: null, remaining: hidden, parent,
      position: { x: depth * COLUMN_STEP, y: row * ROW_STEP + groupOffset },
    })
    row++
  }

  const roots = visible(forest, rootLimit)
  for (const root of roots) {
    const stack: Frame[] = [{ branch: root, parent: null, depth: 0 }]
    while (stack.length) {
      const frame = stack.pop()!
      const { depth, parent } = frame
      if ('hidden' in frame) {
        addMore(frame.hidden, parent, depth)
        continue
      }
      const { branch } = frame
      items.push({
        key: branch.key, branch, parent, remaining: 0,
        position: { x: depth * COLUMN_STEP, y: row * ROW_STEP + groupOffset },
      })
      // First children share their parent's row. Leaves consume the row.
      const limit = branchLimit(branch.key, expanded, path)
      const children = limit > 0 ? visible(branch.children, limit) : []
      if (!children.length) {
        row++
        continue
      }
      const hidden = branch.children.length - children.length
      if (hidden) stack.push({ hidden, parent: branch.key, depth: depth + 1 })
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push({ branch: children[i], parent: branch.key, depth: depth + 1 })
      }
    }
    groupOffset += SPACE_GAP
  }
  if (roots.length < forest.length) addMore(forest.length - roots.length, null, 0)
  return items
}

// The workbench belongs only to the layout. It cannot become a workspace,
// session, action target or receipt endpoint in the native snapshot.
export const workbenchKey = 'workbench'

export function layoutWorkbench(items: PlacedItem[]): PlacedItem[] {
  const isMember = (item: PlacedItem) => item.branch?.kind === 'workspace' && item.branch.space.source !== 'artifact'
  const members = items.filter(isMember)
  if (!members.length) return items
  const y = (members[0].position.y + members[members.length - 1].position.y) / 2
  return [
    { key: workbenchKey, branch: null, parent: null, remaining: 0, position: { x: -COLUMN_STEP, y } },
    ...items.map(item => isMember(item) ? { ...item, parent: workbenchKey } : item),
  ]
}

// Artifacts can have multiple owners. Only expanded branches anchor a card
// unless inspecting the artifact explicitly revealed their ancestor paths.
export function layoutArtifacts(tree: PlacedItem[], artifacts: Branch[], relations: Relation[], path: ReadonlySet<string>) {
  if (!artifacts.length) return tree
  const visible = new Set(tree.map(item => item.key))
  const anchors = new Map<string, Set<string>>()
  for (const { kind, source, target } of relations) {
    if (kind !== 'artifact' || !visible.has(source)) continue
    const group = anchors.get(target) ?? new Set<string>()
    group.add(source)
    anchors.set(target, group)
  }
  const items = tree.slice()
  for (const branch of artifacts) {
    const owners = [...(anchors.get(branch.key) ?? [])]
    if (!owners.length && !path.has(branch.key)) continue
    items.push({ key: branch.key, branch, parent: null, owners, remaining: 0, position: { x: COLUMN_STEP, y: 0 } })
  }
  return items
}

export function preservePositions(items: PlacedItem[], previous: ReadonlyMap<string, Point>) {
  const positions = new Map<string, Point>()
  const occupied = new Map<number, Point[]>()
  const add = (key: string, position: Point) => {
    positions.set(key, position)
    const bucket = Math.floor(position.x / COLUMN_STEP)
    const entries = occupied.get(bucket) ?? []
    entries.push(position)
    occupied.set(bucket, entries)
  }
  for (const { key } of items) {
    const position = previous.get(key)
    if (position) add(key, position)
  }
  const free = (x: number, y: number) => {
    const bucket = Math.floor(x / COLUMN_STEP)
    for (let i = bucket - 1; i <= bucket + 1; i++) {
      if (occupied.get(i)?.some(other => Math.abs(other.x - x) < CARD_WIDTH + 12 && Math.abs(other.y - y) < CARD_HEIGHT + 10)) return false
    }
    return true
  }
  for (const { key, position, owners } of items) {
    if (positions.has(key)) continue
    const candidate = { ...position }
    if (owners?.length) {
      // Anchor to the actual owner locations after polling or a drag. Leave
      // room for the relationship badge and keep siblings near the owner.
      const points = owners.map(owner => positions.get(owner)!)
      let x = Math.max(...points.map(p => p.x)) + CARD_WIDTH + 108
      const center = points.reduce((sum, p) => sum + p.y, 0) / points.length
      const rows = [0, 1, -1, 2, -2, 3, 4].map(i => center + i * ROW_STEP)
        .filter(y => y >= Math.min(0, center)).slice(0, 5)
      for (;; x += COLUMN_STEP) {
        const y = rows.find(row => free(x, row))
        if (y === undefined) continue
        candidate.x = x
        candidate.y = y
        break
      }
    } else {
      while (!free(candidate.x, candidate.y)) candidate.y += ROW_STEP
    }
    add(key, candidate)
  }
  return positions
}
