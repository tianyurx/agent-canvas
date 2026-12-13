import assert from 'node:assert/strict'
import test from 'node:test'
import { CARD_HEIGHT, CARD_WIDTH, ROW_STEP, layoutArtifacts, preservePositions } from '../src/layout.ts'

const tree = [{key:'agent:a',position:{x:300,y:0}}, {key:'agent:b',position:{x:300,y:104}}]
const branch = n => ({key:'space:artifact:'+n})
const link = (source,n) => ({kind:'artifact',source,target:branch(n).key})

test('only visible owners anchor an artifact, duplicates count once and explicit orphans remain inspectable', () => {
  const relations = [link('agent:a',0),link('agent:a',0),link('agent:b',0),link('agent:collapsed',0),link('agent:collapsed',1)]
  const items = layoutArtifacts(tree,[branch(0),branch(1),branch(2)],relations,new Set([branch(2).key]))
  assert.deepEqual(items.map(i=>i.key),['agent:a','agent:b',branch(0).key,branch(2).key])
  assert.deepEqual(items.at(-2).owners,['agent:a','agent:b'])
  assert.deepEqual(items.at(-1).owners,[])
  const positions = preservePositions(items,new Map())
  assert.equal(positions.get(branch(0).key).y,52)
})

test('new artifacts form compact columns next to a moved owner and leave previously dragged images in place', () => {
  const artifacts = Array.from({length:12},(_,i)=>branch(i))
  const relations = artifacts.map((_,i)=>link('agent:a',i))
  const items = layoutArtifacts(tree,artifacts,relations,new Set())
  const owner = {x:1048,y:48}
  const dragged = {x:200,y:324}
  const positions = preservePositions(items,new Map([['agent:a',owner],[branch(0).key,dragged]]))
  assert.deepEqual(positions.get(branch(0).key),dragged)
  const created = artifacts.slice(1).map(item=>positions.get(item.key))
  for (const [i, point] of created.entries()) {
    assert.ok(point.x > owner.x+CARD_WIDTH+80)
    assert.ok(point.y >= 0 && point.y <= owner.y+4*ROW_STEP)
    assert.ok(created.slice(i+1).every(other => Math.abs(point.x-other.x) > CARD_WIDTH || Math.abs(point.y-other.y) > CARD_HEIGHT))
  }
  assert.deepEqual(preservePositions(items,positions),positions)
})
