import type { AgentNode } from './nodes.ts'
import type { Relation } from './types.ts'

export const connectionCategories: Readonly<Record<string, string>> = {
  message: 'Received messages',
  traffic: 'Cross-workspace messages',
  request: 'Send requests',
  read: 'Read requests',
  wait: 'Wait requests',
  cancel: 'Cancel requests',
  create: 'Creation',
  link: 'Workspace link',
  fork: 'Fork',
  import: 'Codex import',
  artifact: 'Artifact link',
  forward: 'Reviewed forwards',
}

export type LinkFilters = {
  query: string
  category: string
  sort: 'latest' | 'count'
}

export const defaultFilters: LinkFilters = { query: '', category: '', sort: 'latest' }

// Handoffs have a separate evidence ledger. Parent edges come from layout.
export const overlayOnly = (kind: string) => kind === 'structure' || kind === 'handoff'

export function pathOptions(items: Relation[], active: string) {
  const kinds = new Set(['wait', 'artifact', 'message'])
  for (const item of items) kinds.add(item.kind)
  if (active) kinds.add(active)
  return ['', ...[...kinds].filter(kind => !overlayOnly(kind)), 'handoff', 'structure']
}

function normalized(value: string) {
  return value.normalize('NFKC').toLowerCase()
}

function endpointFields(node: AgentNode) {
  return [node.agent?.title, node.agent?.previousTitle, node.agent?.canvasName, node.agent?.sid, node.space.name, node.space.canvasName, node.space.directoryName, node.space.project]
}

export function filterLinks(items: Relation[], nodes: Map<string, AgentNode>, filters: LinkFilters): Relation[] {
  const terms = normalized(filters.query).trim().split(/\s+/).filter(Boolean)
  const matches = items.filter((link) => {
    if (filters.category && link.kind !== filters.category) return false
    const source = nodes.get(link.source)
    const target = nodes.get(link.target)
    if (!source || !target) return false
    if (!terms.length) return true
    const fields = [
      ...endpointFields(source), ...endpointFields(target),
      link.kind, connectionCategories[link.kind],
    ].map((field) => normalized(field ?? ''))
    return terms.every((term) => fields.some((field) => field.includes(term)))
  })

  return matches.sort((left, right) =>
    (filters.sort === 'count' ? right.count - left.count : 0) ||
    right.at - left.at ||
    right.count - left.count ||
    left.source.localeCompare(right.source) ||
    left.target.localeCompare(right.target) ||
    left.kind.localeCompare(right.kind),
  )
}
