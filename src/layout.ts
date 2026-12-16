import { compareRanks, type Mode, type Ranks } from './branchOrder.ts'
import { repositoryBoard, type Workbench } from './workbenches.ts'
import type { Agent, Relation, Space } from './types.ts'
import { toNode, type AgentNode } from './nodes.ts'
import { CardIndex, CARD_HEIGHT, CARD_WIDTH, type Point } from './cardGeometry.ts'
export { agentKey, spaceKey } from './nodes.ts'
export { CARD_HEIGHT, CARD_WIDTH, type Point } from './cardGeometry.ts'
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

export type PlacedItem = {
  key: string
  branch: Branch | null
  parent: string | null
  position: Point
  remaining: number
  contextFor?: string
  owners?: string[]
  group?: { board: Workbench; count: number; open: boolean }
}


export function buildForest(spaces: Space[], agents: Agent[], previousOrder?: ReadonlyMap<string, number>, order?: { mode: Mode; ranks: Ranks }) {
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
    if (order) {
      const first = order.ranks.get(a.key), second = order.ranks.get(b.key)
      if (first && second) {
        const rank = compareRanks(order.mode,first,second,!a.agent)
        if (rank) return rank
      }
    }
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
export const workspacePage = 5
export const isGroup = (key: string | null) => !!key?.startsWith('workbench:')

// Project only verified sidebar memberships onto the All workspaces tree.
// Rank each group by its first ranked workspace. Page groups and their members
// separately so a large repository cannot consume the entire first page.
export function layoutWorkbenches(
  forest: Branch[], expanded: ReadonlyMap<string, number>, rootLimit: number,
  path: ReadonlySet<string>, boards: ReadonlyMap<string, Workbench>,
): PlacedItem[] {
  const groups = new Map<string, { board?: Workbench; members: Branch[] }>()
  for (const branch of forest) {
    const { space } = branch
    const board = repositoryBoard(space, boards)
    const key = board ? 'workbench:' + board.id : branch.key
    const group = groups.get(key)
    if (group) group.members.push(branch)
    else groups.set(key, { board, members: [branch] })
  }

  const result: PlacedItem[] = []
  let y = 0, index = 0, hidden = 0
  for (const [key, { board, members }] of groups) {
    const forced = members.some(item => path.has(item.key))
    if (index++ >= rootLimit && !forced) {
      hidden += members.length
      continue
    }
    const limit = board ? expanded.get(key) ?? workspacePage : 1
    const rows = layoutForest(members, expanded, limit, path)
    if (board) {
      const open = limit > 0 || forced
      // Keep the workbench near the start of a tall, expanded family.
      const roots = rows.filter(item => item.branch && !item.parent)
      const center = Math.min(ROW_STEP * 2, (roots.at(-1)?.position.y ?? 0) / 2)
      result.push({ key, branch: null, parent: null, position: {x:0, y:y + center}, remaining:0,
        group: { board, count:members.length, open } })
      if (!open) { y += ROW_STEP + SPACE_GAP; continue }
    }
    for (const row of rows) {
      const page = !row.parent && !row.branch
      result.push({ ...row, key: page ? 'more:' + key : row.key,
        parent: row.parent ?? (board ? key : null),
        position: { x: row.position.x + (board ? COLUMN_STEP : 0), y: y + row.position.y } })
    }
    y += (rows.at(-1)?.position.y ?? 0) + ROW_STEP + SPACE_GAP
  }
  if (hidden) result.push({ key:'more:roots', branch:null, parent:null, position:{x:0,y}, remaining:hidden })
  return result
}

// Keep the real workspace hierarchy for navigation. The team diagram is a DAG,
// so a join may have multiple prerequisites and no single parent agent.
export function layoutTemplateRoles(items:PlacedItem[]){
  const groups=new Map<string,PlacedItem[]>()
  for(const item of items){
    const id=item.branch?.agent?.templateGroup
    if(!id)continue
    const rows=groups.get(id)??[]
    rows.push(item);groups.set(id,rows)
  }
  if(!groups.size)return items
  const placed=new Map<string,Point>()
  for(const rows of groups.values()){
    const x=rows[0].position.x
    const center=rows[0].position.y+Math.max(0,...rows.map(r=>-r.branch!.agent!.templatePosition!.y))*ROW_STEP
    for(const row of rows){
      const offset=row.branch!.agent!.templatePosition!
      placed.set(row.key,{x:x+offset.x*COLUMN_STEP,y:center+offset.y*ROW_STEP})
    }
  }
  return items.map(r=>placed.has(r.key)?{...r,position:placed.get(r.key)!}:r)
}

export function layoutWorkbench(items: PlacedItem[], standalone = false): PlacedItem[] {
  const isMember = (item: PlacedItem) => item.branch?.kind === 'workspace' && item.branch.space.source !== 'artifact'
  const members = items.filter(isMember)
  if (!members.length && !standalone) return items
  const y = members.length ? (members[0].position.y + members[members.length - 1].position.y) / 2 : 0
  return [
    { key: workbenchKey, branch: null, parent: null, remaining: 0, position: { x: -COLUMN_STEP, y } },
    ...items.map(item => isMember(item) ? { ...item, parent: workbenchKey } : item),
  ]
}

// Artifacts can have multiple owners. Only expanded branches anchor a card
// unless inspecting the artifact explicitly revealed their ancestor paths.
export function layoutArtifacts(tree: PlacedItem[], artifacts: Branch[], relations: Relation[], path: ReadonlySet<string>, outputs?: ReadonlySet<string>) {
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
    const deliverable = outputs?.has(branch.key) && visible.has(workbenchKey)
    if (deliverable && !owners.length) owners.push(workbenchKey)
    if (!owners.length && !path.has(branch.key)) continue
    items.push({ key: branch.key, branch, parent: deliverable ? workbenchKey : null, owners, remaining: 0, position: { x: COLUMN_STEP, y: 0 } })
  }
  return items
}

export function preservePositions(items: PlacedItem[], previous: ReadonlyMap<string, Point>) {
  const positions = new Map<string, Point>()
  for (const { key } of items) {
    const position = previous.get(key)
    if (position) positions.set(key, position)
  }
  if (positions.size === items.length) return positions
  const occupied = new CardIndex(positions)
  for (const { key, position, owners, contextFor } of items) {
    if (positions.has(key)) continue
    const candidate = { ...position }
    const anchors = contextFor ? [contextFor] : owners
    if (anchors?.length) {
      // Anchor to the actual owner locations after polling or a drag. Leave
      // room for the relationship badge and keep siblings near the owner.
      const points = anchors.map(owner => positions.get(owner)!)
      let x = Math.max(...points.map(p => p.x)) + CARD_WIDTH + 108
      const center = points.reduce((sum, p) => sum + p.y, 0) / points.length
      const rows = [0, 1, -1, 2, -2, 3, 4].map(i => center + i * ROW_STEP)
        .filter(y => y >= Math.min(0, center)).slice(0, 5)
      for (;; x += COLUMN_STEP) {
        const y = rows.find(row => !occupied.overlaps(key, { x, y: row }, 12, 10))
        if (y === undefined) continue
        candidate.x = x
        candidate.y = y
        break
      }
    } else {
      while (occupied.overlaps(key, candidate, 12, 10)) candidate.y += ROW_STEP
    }
    occupied.add(key, candidate)
    positions.set(key, candidate)
  }
  return positions
}
