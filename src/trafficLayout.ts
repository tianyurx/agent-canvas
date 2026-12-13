import type { Branch, PlacedItem } from './layout.ts'
import type { Relation } from './types.ts'

const COLUMN_GAP = 362
const ROW_GAP = 188

export function layoutTraffic(
  roots: Branch[], relations: Relation[], limit: number, pinned: ReadonlySet<string>,
): PlacedItem[] {
  const keys = new Set(roots.map(root => root.key))
  const weights = new Map<string, number>()
  for (const { source, target, count } of relations) {
    if (source === target || !keys.has(source) || !keys.has(target)) continue
    weights.set(source, (weights.get(source) ?? 0) + count)
    weights.set(target, (weights.get(target) ?? 0) + count)
  }

  const ranked = roots.slice().sort((a, b) => (weights.get(b.key) ?? 0) - (weights.get(a.key) ?? 0))
  const visible = ranked.filter((branch, index) => index < limit || pinned.has(branch.key))
  const columns = ranked.length > 6 ? 3 : 2
  const cell = (index: number) => ({ x: (index % columns) * COLUMN_GAP, y: Math.floor(index / columns) * ROW_GAP })
  const items: PlacedItem[] = visible.map((branch, index) => ({
    key: branch.key, branch, parent: null, position: cell(index), remaining: 0,
  }))
  const remaining = ranked.length - visible.length
  if (remaining) {
    items.push({ key: 'more:roots', branch: null, parent: null, position: cell(visible.length), remaining })
  }
  return items
}
