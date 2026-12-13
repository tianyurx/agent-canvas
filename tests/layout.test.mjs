import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  agentKey, ancestorSet, buildForest, CARD_HEIGHT, CARD_WIDTH, initialExpansion,
  layoutForest, preservePositions, spaceKey,
} from '../src/layout.ts'

const space = (id) => ({ id, name: id, branch: 'main', project: id, source: 'test' })
const agent = (id, overrides = {}) => ({
  id, space: 'one', parent: null, provider: 'codex', title: id, status: 'idle', model: '', updated: 1,
  sid: id, kind: 'session', total: null, context: null, linked: true, history: true,
  ...overrides,
})

test('groups workspaces, preserves native hierarchy, and reconnects filtered or invalid parents', () => {
  const { forest, parents } = buildForest([space('one'), space('two'), space('empty')], [
    agent('session', { status: 'working' }),
    agent('child', { kind: 'child', parent: 'session' }),
    agent('grandchild', { kind: 'child', parent: 'child' }),
    agent('unknown-parent', { parent: 'missing' }),
    agent('cross-space', { space: 'two', parent: 'session' }),
    agent('missing-space', { space: 'missing' }),
  ])
  assert.equal(forest[0].key, spaceKey('one'))
  assert.equal(forest[0].children[0].children[0].children[0].agent.id, 'grandchild')
  assert.equal(parents.get(agentKey('unknown-parent')), spaceKey('one'))
  assert.equal(parents.get(agentKey('cross-space')), spaceKey('two'))
  assert.equal(parents.has(agentKey('missing-space')), false)
  assert.equal(forest.find(root => root.key === spaceKey('empty')).children.length, 0)
})

test('every branch is reachable in the presence of cycles, duplicate IDs, and self-links', () => {
  const { forest, parents } = buildForest([space('one')], [
    agent('a', { parent: 'b' }), agent('b', { parent: 'c' }), agent('c', { parent: 'a' }),
    agent('a', { parent: null }), agent('self', { parent: 'self' }), agent('legit', { parent: 'c' }),
  ])
  assert.equal(parents.size, 5)
  assert.equal(parents.get(agentKey('self')), spaceKey('one'))
  for (const id of ['a', 'b', 'c', 'self', 'legit']) {
    assert.ok(ancestorSet(agentKey(id), parents).has(spaceKey('one')))
  }
  const allOpen = new Map([...parents.keys(), spaceKey('one')].map(key => [key, 20]))
  const items = layoutForest(forest, allOpen, 10)
  assert.equal(items.length, 6)
  assert.equal(new Set(items.map(item => item.key)).size, 6)
})

test('progressively discloses hundreds of sessions and can locate a branch outside the first page', () => {
  const many = Array.from({ length: 820 }, (_, index) => agent(`session-${index}`, { updated: 820 - index }))
  const target = agent('child', { parent: 'session-819', kind: 'child' })
  const otherSpaces = Array.from({ length: 12 }, (_, index) => space(`other-${index}`))
  const { forest, parents } = buildForest([space('one'), ...otherSpaces], [...many, target])
  const expanded = initialExpansion(forest, false)
  const initial = layoutForest(forest, expanded, 8)
  assert.equal(initial.find(item => item.parent === spaceKey('one') && !item.branch).remaining, 816)
  assert.equal(initial.find(item => !item.parent && !item.branch).remaining, 5)
  assert.equal(initial.length, 14)

  const path = ancestorSet(agentKey(target.id), parents)
  const located = layoutForest(forest, new Map(expanded).set(spaceKey('one'), 0), 8, path)
  assert.equal(located.find(item => item.key === agentKey(target.id)).parent, agentKey('session-819'))
  assert.equal(located.find(item => item.parent === spaceKey('one') && !item.branch).remaining, 815)
  assert.equal(located.length, 16)
})

test('lays out branches without overlapping and preserves positions across polling', () => {
  const { forest } = buildForest([space('one'), space('two')], [
    agent('session', { status: 'working' }),
    ...Array.from({ length: 10 }, (_, index) => agent(`child-${index}`, { parent: 'session', kind: 'child' })),
    agent('another'), agent('independent', { space: 'two' }),
  ])
  const initial = layoutForest(forest, initialExpansion(forest, false), 8)
  for (const [index, node] of initial.entries()) {
    for (const other of initial.slice(index + 1)) {
      const dx = Math.abs(node.position.x - other.position.x)
      const dy = Math.abs(node.position.y - other.position.y)
      assert.ok(dx >= CARD_WIDTH || dy >= CARD_HEIGHT, `${node.key} overlaps ${other.key}`)
    }
  }

  const saved = new Map(initial.map(item => [item.key, item.position]))
  const next = [...initial, { key: 'new', position: initial[0].position }]
  const positions = preservePositions(next, saved)
  for (const [key, point] of saved) assert.deepEqual(positions.get(key), point)
  assert.ok(positions.get('new').y > initial[0].position.y)
})

test('search opens a deep matching path without opening every branch', () => {
  const chain = Array.from({ length: 10 }, (_, index) => agent(`chain-${index}`, {
    parent: index ? `chain-${index - 1}` : null,
    kind: index ? 'child' : 'session',
    updated: 100 - index,
  }))
  const siblings = Array.from({ length: 50 }, (_, index) => agent(`extra-${index}`))
  const { forest } = buildForest([space('one')], [...chain, ...siblings])
  const items = layoutForest(forest, initialExpansion(forest, true), 8)
  assert.ok(items.some(item => item.key === agentKey('chain-9')))
  assert.ok(items.length < 32)
})
