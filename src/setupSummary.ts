import catalog from './harnesses.json' with { type: 'json' }
import { groupsFor, type ExtensionsData } from './extensions.ts'
import { analyse, type Inventory } from './schedules.ts'
import type { Agent } from './types.ts'

// Discovered sessions carry provider IDs. Managed nodes use the catalog display name.
// Only exact, known labels can suggest a connector. A model or prompt is not evidence.
const clientIds = new Map<string, string>([
  ['claude-code', 'claude'], ['copilot cli', 'copilot'], ['github copilot', 'copilot'],
  ['muse code', 'muse'], ['vs code', 'vscode'], ['cowork', 'cowork'],
])
for (const { id, name } of catalog) {
  clientIds.set(id, id)
  clientIds.set(name.toLowerCase(), id)
}

export function taskProviders(agents: readonly Agent[]): string[] {
  const ids = new Set<string>()
  for (const agent of agents) {
    if (agent.history || agent.status === 'archived' || typeof agent.provider !== 'string') continue
    const id = clientIds.get(agent.provider.trim().toLowerCase())
    if (id) ids.add(id)
  }
  return [...ids]
}

const incomplete = ({ status }: { status: string }) => status === 'partial' || status === 'unavailable'
const scheduleProviders = new Set(['codex', 'claude', 'cowork', 'antigravity', 'openclaw', 'hermes'])

export function summarizeSchedules(data: Inventory, now: number) {
  const { rows, clashes } = analyse(data.tasks, now)
  const active = rows.filter(row => row.task.state === 'active')
  // analyse emits one row per pair. The same pair may merit both kinds of review.
  return {
    total: rows.length,
    active: active.length,
    nearby: clashes.filter(pair => pair.first !== null).length,
    sameInstructions: clashes.filter(pair => pair.match === 'body').length,
    uncertain: rows.filter(row => row.issue || row.task.state === 'unknown').length,
    partial: data.sources.some(incomplete),
    providers: [...new Set(active.map(row => row.task.source).filter(id => scheduleProviders.has(id)))],
  }
}

export function summarizeExtensions(data: ExtensionsData) {
  const groups = groupsFor(data.items)
  const differences = groups.filter(({ flag, rows }) =>
    flag.startsWith('Different ') || flag === 'Multiple versions' ||
    (rows.some(item => item.state === 'enabled') && rows.some(item => item.state === 'disabled')))
  return {
    plugins: groups.filter(g => g.kind === 'plugin').length,
    mcp: groups.filter(g => g.kind === 'mcp').length,
    skills: groups.filter(g => g.kind === 'skill').length,
    differences: differences.length,
    partial: data.sources.some(incomplete),
  }
}
