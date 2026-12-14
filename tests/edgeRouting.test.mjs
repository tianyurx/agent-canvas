import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARD_HEIGHT, CARD_WIDTH } from '../src/layout.ts'
import { edgeRouter } from '../src/edgeRouting.ts'

function touchesCard(route, card, width = 66) {
  return route.labelX + width / 2 > card.x && route.labelX - width / 2 < card.x + CARD_WIDTH
    && route.labelY + 11 > card.y && route.labelY - 11 < card.y + CARD_HEIGHT
}

test('routes around overlapping cards and finds room for both directions', () => {
  const source = { x: 0, y: 0 }
  const target = { x: 24, y: 21 }
  const routeBetween = edgeRouter(new Map([['a', source], ['b', target]]))
  const forward = routeBetween('a', 'b', 66)
  const reverse = routeBetween('b', 'a', 66)
  assert.notEqual(forward.path, reverse.path)
  for (const route of [forward, reverse]) {
    assert.ok(route.path.startsWith('M '))
    assert.ok(!touchesCard(route, source))
    assert.ok(!touchesCard(route, target))
  }
  assert.ok(Math.abs(forward.labelX - reverse.labelX) >= 66 || Math.abs(forward.labelY - reverse.labelY) >= 22)
})

test('prefers an on-canvas badge when both endpoints are visible', () => {
  const source = { x: 8, y: 3 }
  const target = { x: 277, y: 3 }
  const centerCard = { x: 139, y: 36 }
  const routeBetween = edgeRouter(new Map([['a', source], ['b', target], ['other', centerCard]]),
    { x: 0, y: 0, width: 530, height: 300 })
  const route = routeBetween('a', 'b', 66)
  assert.ok(route.labelX >= 33 && route.labelX <= 497)
  assert.ok(route.labelY >= 11 && route.labelY <= 289)
  assert.ok(!touchesCard(route, centerCard))
})

test('a request between close siblings uses a visible side lane near the right edge', () => {
  const parent = { x: 300, y: 0 }
  const top = { x: 600, y: 0 }
  const bottom = { x: 600, y: 104 }
  const route = edgeRouter(new Map([['parent', parent], ['a', top], ['b', bottom]]),
    { x: -28, y: -110, width: 900, height: 950 })('a', 'b', 69)
  assert.ok(route.labelX < top.x && route.labelY > 0 && route.labelY < bottom.y + CARD_HEIGHT)
  for (const node of [parent, top, bottom]) assert.ok(!touchesCard(route, node, 69))
})
