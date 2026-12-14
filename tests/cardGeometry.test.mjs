import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CardIndex, cardBounds, CARD_WIDTH as w, CARD_HEIGHT as h } from '../src/cardGeometry.ts'
import { clearPath, indexedPath } from '../src/clearPath.ts'
import { preservePositions } from '../src/layout.ts'

test('an unmeasured artifact, a negative drag and all its owners fit without including the origin', () => {
  assert.deepEqual(cardBounds([]), { x:0, y:0, width:0, height:0 })
  const points = [{x:-1100.25,y:-450.5},{x:-505,y:-420},{x:-600,y:-240.125}]
  assert.deepEqual(cardBounds(points.values()), {x:-1100.25, y:-450.5, width:w+595.25, height:h+210.375})
  assert.deepEqual(cardBounds(points.slice(1,2)), {x:-505,y:-420,width:w,height:h})
})

test('strict contacts, pinned cards and exact placement gutters agree at fractional coordinates', () => {
  const p = {x:-w-.25, y:-h-.25}
  const cards = new CardIndex(new Map([['same',p]]))
  assert.ok(!cards.overlaps('same',p))
  assert.ok(cards.overlaps('other',p))
  assert.ok(!cards.overlaps('other',{x:-.25,y:p.y}))
  assert.ok(cards.overlaps('other',{x:-.251,y:p.y}))
  assert.ok(!cards.hits(-.25,-2,-.25,-2))
  assert.ok(cards.hits(-.251,-2,-.251,-2))
  for(const [dx,dy] of [[w+12,0],[-w-12,0],[0,h+10],[0,-h-10]]){
    const q = {x:p.x+dx,y:p.y+dy}
    const near = {x:q.x-Math.sign(dx)*.001,y:q.y-Math.sign(dy)*.001}
    assert.ok(!cards.overlaps('new',q,12,10))
    assert.ok(cards.overlaps('new',near,12,10))
    const items=[{key:'same',position:p},{key:'new',position:q}]
    assert.deepEqual(preservePositions(items,new Map([['same',p]])).get('new'),q)
  }
  cards.add('another',p)
  assert.ok(cards.overlaps('same',p))
  assert.ok(!new CardIndex(new Map()).overlaps('same',p))
})

test('indexed detours preserve both directions, ties and coincident third cards after a rebuild', () => {
  let seed = 438
  const pick = n => (seed = (Math.imul(seed,1664525)+1013904223)>>>0) % n
  for(let run=0; run<96; run++){
    const a={x:-975.5,y:-310}
    const b=run%2 ? {x:a.x+pick(251), y:a.y+1100} : {x:a.x+1330,y:a.y+pick(600)-300}
    const others=Array.from({length:80},()=>({x:pick(4200)-2400,y:pick(2400)-1250}))
    if(run%7===0) others.push(a)
    if(run%5===0) others.push({x:(a.x+b.x)/2, y:(a.y+b.y)/2})
    const points=new Map([['a',a],['b',b],...others.map((p,i)=>[String(i),p])])
    const cards=new CardIndex(points)
    for(const [from,to] of [['a','b'],['b','a']])for(const lane of [0,14,-16,26,-27]){
      assert.deepEqual(indexedPath(points,cards,from,to,lane),clearPath(points.get(from),points.get(to),others,lane))
    }
  }
})
