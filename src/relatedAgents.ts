import { newestHandoffs, handoffStage } from './handoffOverlay.ts'
import { agentKey, type AgentNode } from './nodes.ts'
import type { Handoff, Relation } from './types.ts'

export type RelatedAgent = {
  node: Exclude<AgentNode, { kind: 'workspace' }>
  priority: number
  at: number
  link?: Relation
  handoff?: Handoff
  via?: string
}

export const relatedPageSize = 3

// A single hop from an agent, or two ownership records for the same artifact.
// The original records supply the arrows. Never turn co-ownership into a message.
export function relatedAgents(
  selected: string, nodes: ReadonlyMap<string, AgentNode>, links: Relation[],
  handoffs: Handoff[], kind: string, allowed?: ReadonlyMap<string, string>,
) {
  const current = nodes.get(selected)?.agent
  if (!current || kind === 'structure') return []
  const { id, parent, space } = current
  const matches = new Map<string, RelatedAgent>()
  function add(key: string, evidence: Omit<RelatedAgent, 'node'>) {
    if (key === selected || (allowed && !allowed.has(key))) return
    const node = nodes.get(key)
    if (!node?.agent || (node.agent.space === space && (node.agent.id === parent || node.agent.parent === id))) return
    if (evidence.handoff && node.kind !== 'session') return
    const last = matches.get(key)
    if (!last || evidence.priority < last.priority || (evidence.priority === last.priority && evidence.at > last.at)) {
      matches.set(key, { node, ...evidence })
    }
  }
  const outputs = new Set<string>()
  for (const link of links) {
    if (kind && link.kind !== kind) continue
    const { source, target, at } = link
    if (source !== selected && target !== selected) continue
    if (link.kind === 'artifact') {
      if (source === selected && nodes.get(target)?.space.source === 'artifact') outputs.add(target)
      continue
    }
    add(source === selected ? target : source, { priority: link.kind === 'wait' ? 0 : 1, at, link })
  }
  if ((!kind || kind === 'handoff') && nodes.get(selected)?.kind === 'session') {
    for (const handoff of newestHandoffs(handoffs, null)) {
      if (handoffStage(handoff) === 'Draft') continue
      const { source, target, at } = handoff
      if (current.id === source || current.id === target) {
        add(agentKey(current.id === source ? target : source), { priority: 1, at, handoff })
      }
    }
  }
  if (outputs.size) for (const link of links) {
    if (link.kind === 'artifact' && outputs.has(link.target)) {
      add(link.source, { priority: 2, at: link.at, via: link.target, link })
    }
  }
  return [...matches.values()].sort((a,b) => a.priority - b.priority || b.at - a.at || a.node.key.localeCompare(b.node.key))
}
