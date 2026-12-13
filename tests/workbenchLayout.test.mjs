import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  agentKey, ancestorSet, buildForest, COLUMN_STEP, layoutForest, layoutWorkbench,
  preservePositions, spaceKey, workbenchKey,
} from '../src/layout.ts'

const space = id => ({ id, name: id, branch: 'main', project: id, source: 'conductor' })

test('workbench groups only visible workspace cards without rewriting the observed hierarchy', () => {
  const { forest, parents } = buildForest(
    [space('one'), space('two'), { ...space('file'), source: 'artifact' }],
    [{ id: 'session', kind: 'session', space: 'one' }, { id: 'child', kind: 'child', space: 'one', parent: 'session' }],
  )
  const tree = layoutForest(forest, new Map([[spaceKey('one'), 4], [agentKey('session'), 3]]), 8)
  const board = layoutWorkbench(tree)
  const root = board.find(item => item.key === workbenchKey)
  const members = board.filter(item => item.parent === workbenchKey)
  assert.equal(root.branch, null)
  assert.equal(root.position.x, -COLUMN_STEP)
  assert.equal(root.position.y, (members[0].position.y + members[1].position.y) / 2)
  assert.deepEqual(members.map(item => item.key).sort(), [spaceKey('one'), spaceKey('two')])
  assert.equal(board.find(item => item.key === spaceKey('file')).parent, null)
  assert.equal(board.find(item => item.key === agentKey('session')).parent, spaceKey('one'))
  assert.equal(board.find(item => item.key === agentKey('child')).parent, agentKey('session'))
  assert.equal(tree.find(item => item.key === spaceKey('one')).parent, null)
  assert.ok(!ancestorSet(agentKey('child'), parents).has(workbenchKey))
  assert.deepEqual(layoutWorkbench([]), [])
})

test('workbench leaves pagination controls independent and preserves a moved root across refreshes', () => {
  const { forest } = buildForest([space('one'), space('two'), space('three')], [])
  const limited = layoutWorkbench(layoutForest(forest, new Map(), 1))
  const more = limited.find(item => item.remaining)
  assert.equal(more.parent, null)
  assert.equal(more.remaining, 2)
  const moved = { x: -500, y: 150 }
  const resized = layoutWorkbench(layoutForest(forest, new Map(), 8))
  const positions = preservePositions(resized, new Map([[workbenchKey, moved]]))
  assert.deepEqual(positions.get(workbenchKey), moved)
  assert.equal(resized.filter(item => item.parent === workbenchKey).length, 3)
})
