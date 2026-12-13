import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildForest, CARD_HEIGHT, CARD_WIDTH } from '../src/layout.ts'
import { layoutTraffic } from '../src/trafficLayout.ts'

const space = id => ({ id, name: id, project: 'Project', branch: 'main', source: 'Conductor' })
const traffic = (source, target, count) => ({
  source: `space:${source}`, target: `space:${target}`, kind: 'traffic', count, at: 1, evidence: 'synthetic',
})

test('places a connected three-workspace chain together without session nodes', () => {
  const { forest } = buildForest(['atlas', 'orbit', 'signal'].map(space), [
    { id: 'agent-1', title: 'Session', space: 'atlas', kind: 'session', status: 'working', updated: 1 },
  ])
  const items = layoutTraffic(forest, [traffic('atlas', 'orbit', 3), traffic('orbit', 'signal', 2)], 8, new Set())
  assert.deepEqual(items.map(item => item.key), ['space:orbit', 'space:atlas', 'space:signal'])
  assert.ok(items.every(item => item.parent === null && item.branch?.kind === 'workspace'))
  const [orbit, atlas, signal] = items.map(item => item.position)
  assert.equal(orbit.y, atlas.y)
  assert.equal(orbit.x, signal.x)
  assert.ok(atlas.x - orbit.x > CARD_WIDTH)
  assert.ok(signal.y - orbit.y > CARD_HEIGHT)
})

test('limits large overviews, prioritizes connected workspaces, and reveals a pinned workspace', () => {
  const { forest } = buildForest(Array.from({ length: 100 }, (_, n) => space(`row-${n}`)), [])
  const items = layoutTraffic(forest, [traffic('row-99', 'row-98', 2), traffic('row-5', 'unknown', 90)],
    8, new Set(['space:row-50']))
  assert.deepEqual(new Set(items.slice(0, 2).map(item => item.key)), new Set(['space:row-98', 'space:row-99']))
  assert.ok(items.some(item => item.key === 'space:row-50'))
  assert.equal(items.length, 10)
  assert.equal(items.at(-1).remaining, 91)
  assert.equal(new Set(items.map(item => item.position.x)).size, 3)
})
