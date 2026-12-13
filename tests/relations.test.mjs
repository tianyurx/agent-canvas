import assert from 'node:assert/strict'
import { test } from 'node:test'
import { indexLinks, indexNodes, linkKey, touches } from '../src/relations.ts'
import { workspaceSummary } from '../src/nodes.ts'

const spaces = [{ id: 'a' }, { id: 'b' }, { id: 'empty' }]
const agents = [
  { id: 'a', space: 'a', kind: 'session', status: 'working' },
  { id: 'child', space: 'a', kind: 'child', parent: 'a' },
  { id: 'other', space: 'a', kind: 'session', status: 'waiting' },
  { id: 'b', space: 'b', kind: 'session' },
]
const nodes = indexNodes(spaces, agents)
const record = (from, to, count, kind = 'message') =>
  ({ source: 'agent:' + from, target: 'agent:' + to, count, kind, at: count, evidence: 'Test' })

test('workspace, session and subagent nodes are distinct even with matching source IDs', () => {
  assert.equal(nodes.get('space:a').kind, 'workspace')
  assert.equal(nodes.get('agent:a').kind, 'session')
  assert.equal(nodes.get('agent:child').kind, 'subagent')
  assert.equal(workspaceSummary(spaces[0], agents).children, 1)
  assert.equal(workspaceSummary(spaces[0], agents).status, 'working')
  assert.equal(workspaceSummary(spaces[2], agents).status, 'empty')
})

test('traffic has directional totals with drill-down and excludes internal messages, tool calls and absent nodes', () => {
  const records = [
    record('a', 'b', 3), record('other', 'b', 2), record('b', 'a', 1), record('a', 'other', 5),
    record('child', 'b', 5, 'request'), record('b', 'absent', 9), record('a', 'a', 1),
  ]
  const { traffic, members, direct } = indexLinks(records, nodes)
  assert.equal(direct.length, 5)
  assert.deepEqual(traffic.map(t => [t.source, t.target, t.count, t.at]), [
    ['space:a', 'space:b', 5, 3], ['space:b', 'space:a', 1, 1],
  ])
  assert.deepEqual(members.get(linkKey(traffic[0])), records.slice(0, 2))
  assert.ok(touches(records[4], nodes.get('space:a'), nodes))
  assert.ok(!touches(records[4], nodes.get('agent:a'), nodes))
})
