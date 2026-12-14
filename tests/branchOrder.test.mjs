import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ranksFor,recordOpen,readOrder,storeOrder} from '../src/branchOrder.ts'
import {nameKey} from '../src/nodeNames.ts'
import {buildForest} from '../src/layout.ts'
const now=1_800_000_000_000
const day=86_400_000
const spaces=[{id:'w',source:'conductor',name:'Demo'}]
const agent=(id,status,offset=0)=>({id,sid:id,space:'w',title:'Same',provider:'codex',status,updated:now-offset})
const empty={mode:'smart',pins:[],visits:[],remember:true}
function ordered(agents,order=empty,edges=[],handoffs=[],previous) {
  const ranks=ranksFor(order,spaces,agents,edges,handoffs,now)
  const {forest}=buildForest(spaces,agents,previous,{mode:order.mode,ranks})
  return forest[0].children.map(b=>b.agent.id)
}
test('attention includes credible blockers, never a past wait by itself',()=>{
  const agents=[agent('run','working'),agent('decision','waiting',600),agent('broken','error',900),
    agent('blocker','idle',700),agent('old','idle',2*day),agent('review','done',60),agent('closed','done',5*day),agent('archived','archived')]
  const edges=[{kind:'wait',count:1,source:'agent:decision',target:'agent:blocker',at:now-50}]
  assert.deepEqual(ordered(agents,empty,edges),['decision','blocker','broken','run','review','old','closed','archived'])
  assert.equal(ordered(agents,empty,[{...edges[0],at:now-day}])[2],'run')
  assert.equal(ordered(agents,empty,[{...edges[0],source:'agent:run'}])[2],'run')
  const handoff={at:now-60,replied:now-30,target:'old'}
  assert.equal(ordered(agents,empty,[],[handoff])[3],'review')
  assert.equal(ordered(agents,empty,[],[handoff])[4],'old')
  const newer={...handoff,at:now-20,replied:now-5,review:{result:'accepted',at:now}}
  assert.deepEqual(ordered([...agents,agent('active','recent')],empty,[],[newer,handoff]).slice(3,7),['review','active','blocker','old'])
})
test('a fresh completion is only a review hint and an accepted result stays reviewed',()=>{
  const done=agent('done','done',60),active=agent('active','recent')
  const handoff={target:'done',at:now-90,replied:now-60}
  const viewed=recordOpen(empty,done,now-30)
  assert.deepEqual(ordered([active,done]),['done','active'])
  assert.equal(ranksFor(viewed,spaces,[active,done],[],[],now).get('agent:done').tier,3)
  assert.equal(ranksFor(viewed,spaces,[active,done],[],[handoff],now).get('agent:done').tier,2)
  const accepted={...handoff,review:{result:'accepted',at:now-1}}
  assert.deepEqual(ordered([active,done],empty,[],[accepted]),['active','done'])
})
test('recent opens, counts and pins only affect the intended sibling identity',()=>{
  const a=agent('a','idle',500),b=agent('b','idle',700),c=agent('c','idle',800)
  let order=recordOpen(empty,a,now-7*day-100)
  order=recordOpen(order,b,now-20_000)
  order=recordOpen(order,b,now-19_000)
  order=recordOpen(order,b,now-10_000)
  order=recordOpen(order,c,now-100)
  assert.equal(order.visits.length,3)
  assert.deepEqual(ordered([a,b,c],{...order,mode:'recent'}),['c','b','a'])
  assert.deepEqual(ordered([a,b,c],{...order,mode:'frequent'}),['b','c','a'])
  assert.deepEqual(ordered([a,b,c],{...order,pins:[nameKey(a)]}),['a','b','c'])
  assert.deepEqual(ordered([a,{...b,provider:'claude'},c],{...order,mode:'frequent'}),['c','a','b'])
  assert.deepEqual(recordOpen({...order,remember:false,visits:[]},c,now).visits,[])
  assert.ok(!JSON.stringify(order).includes('Same'))
})
test('created sorts by known birth dates, and a poll retains previous screen order',()=>{
  const a={...agent('a','working'),created:10}, b={...agent('b','idle',day),created:20}, c=agent('c','waiting')
  const order={...empty,mode:'created'}
  assert.deepEqual(ordered([a,b,c],order),['b','a','c'])
  assert.deepEqual(ordered([a,b,c],order,[],[],new Map([['agent:c',0],['agent:a',1],['agent:b',2]])),['c','a','b'])
})
test('unavailable storage does not block opening the tree or enable recording',()=>{
  assert.equal(readOrder().remember,false)
  assert.equal(storeOrder(empty),false)
})
