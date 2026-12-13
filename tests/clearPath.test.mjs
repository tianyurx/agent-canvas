import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clearPath, roundedPath } from '../src/clearPath.ts'
import { CARD_HEIGHT, CARD_WIDTH } from '../src/layout.ts'

test('an intervening row is bypassed in either direction including near the viewport edge', () => {
  const left = { x: 0, y: 0 }
  const right = { x: 1174, y: 331 }
  const obstacles = [{x:600,y:0}, {x:600,y:104}, {x:600,y:226}, {x:600,y:330}, {x:300,y:226}]
  for (const [a,b] of [[left,right],[right,left]]) {
    const path = clearPath(a,b,obstacles)
    assert.ok(path)
    for (let i = 1; i < path.length; i++) {
      const start = path[i-1], end = path[i]
      assert.ok(start.x === end.x || start.y === end.y)
      for (const p of obstacles) {
        assert.ok(Math.max(start.x,end.x) <= p.x || Math.min(start.x,end.x) >= p.x + CARD_WIDTH
          || Math.max(start.y,end.y) <= p.y || Math.min(start.y,end.y) >= p.y + CARD_HEIGHT)
      }
    }
    assert.ok(!/NaN|Infinity/.test(roundedPath(path)))
    assert.equal(path[0].x, a === left ? CARD_WIDTH : right.x)
    assert.equal(path.at(-1).x, b === right ? right.x : CARD_WIDTH)
  }
})

test('stacked cards connect at the facing edges and overlapping cards use the fallback', () => {
  const a = { x: 10, y: 20 }
  const b = { x: 10, y: 1100 }
  const path = clearPath(a,b,[{x:10,y:300}])
  assert.equal(path[0].y, a.y + CARD_HEIGHT)
  assert.equal(path.at(-1).y, b.y)
  assert.ok(path.some(p => p.x < a.x || p.x > a.x+CARD_WIDTH))
  assert.equal(clearPath(a,a,[]),undefined)
})
