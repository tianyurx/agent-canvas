import { spaceKey, toNode, type AgentNode } from './nodes.ts'
import type { Agent, Relation, Space } from './types.ts'

export const linkKey = (link: Relation) => JSON.stringify([link.source, link.target, link.kind])

export function indexNodes(spaces: Space[], agents: Agent[]) {
  const bySpace = new Map(spaces.map(space => [space.id, space]))
  const nodes = new Map<string, AgentNode>()
  for (const space of spaces) nodes.set(spaceKey(space.id), toNode(space))
  for (const agent of agents) {
    const space = bySpace.get(agent.space)
    if (!space) continue
    const node = toNode(space, agent)
    nodes.set(node.key, node)
  }
  return nodes
}

export function touches(link: Relation, node: AgentNode, nodes: Map<string, AgentNode>) {
  if (node.agent) return link.source === node.key || link.target === node.key
  return nodes.get(link.source)?.space.id === node.space.id || nodes.get(link.target)?.space.id === node.space.id
}

export function indexLinks(records: Relation[], nodes: Map<string, AgentNode>) {
  const direct: Relation[] = []
  const summaries = new Map<string, Relation>()
  const members = new Map<string, Relation[]>()
  for (const record of records) {
    const from = nodes.get(record.source)
    const to = nodes.get(record.target)
    if (!from || !to || from.key === to.key) continue
    direct.push(record)
    if (record.kind !== 'message' || from.space.id === to.space.id) continue
    const source = spaceKey(from.space.id)
    const target = spaceKey(to.space.id)
    const summary = {
      source, target, kind: 'traffic', count: 0, at: 0,
      evidence: 'Sum of messages recorded by receiving sessions across these workspaces.',
    }
    const key = linkKey(summary)
    const entry = summaries.get(key) ?? summary
    entry.count += record.count
    entry.at = Math.max(entry.at, record.at)
    summaries.set(key, entry)
    const items = members.get(key) ?? []
    items.push(record)
    members.set(key, items)
  }
  const traffic = [...summaries.values()].sort((a, b) => b.at - a.at)
  const byKey = new Map([...traffic, ...direct].map(link => [linkKey(link), link]))
  return { direct, traffic, members, byKey }
}
