import type { Agent, Space } from './types.ts'

// All three kinds share selection, traversal and layout. Their action targets differ.
export type AgentNode =
  | { kind: 'workspace'; key: string; space: Space; agent: null }
  | { kind: 'session' | 'subagent'; key: string; space: Space; agent: Agent }

export const spaceKey = (id: string) => `space:${id}`
export const agentKey = (id: string) => `agent:${id}`

export function toNode(space: Space, agent?: Agent): AgentNode {
  if (!agent) return { kind: 'workspace', key: spaceKey(space.id), space, agent: null }
  return { kind: agent.kind === 'child' ? 'subagent' : 'session', key: agentKey(agent.id), space, agent }
}

export function workspaceSummary(space: Space, agents: Agent[]) {
  const related = agents.filter(a => a.space === space.id)
  const sessions = related.filter(a => a.kind !== 'child')
  const count = (state: string) => sessions.filter(a => a.status === state).length
  return {
    sessions,
    children: related.length - sessions.length,
    working: count('working'),
    waiting: count('waiting'),
    status: ['working', 'waiting', 'error', 'recent', 'idle', 'quiet', 'archived']
      .find(state => sessions.some(a => a.status === state)) ?? (sessions.length ? 'quiet' : 'empty'),
  }
}
