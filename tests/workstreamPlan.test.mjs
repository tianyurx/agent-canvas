import assert from 'node:assert/strict'
import test from 'node:test'
import { demoSnapshot } from '../src/demo.ts'
import { agentKey, spaceKey } from '../src/nodes.ts'
import { planWorkstreams } from '../src/workstreamPlan.ts'

const space={id:'s',project:'same',name:'same',branch:'main',source:'Conductor',repository:'github:demo'}
const other={...space,id:'t'}
const agent=(id,props={})=>({
  id,space:'s',parent:null,status:'working',history:false,kind:'session',
  title:'private title',provider:'Claude',model:'fixture',sid:id,updated:1,...props,
})
const relation=(from,to,kind='message',props={})=>({
  source:agentKey(from),target:agentKey(to),kind,at:123,count:1,evidence:'private evidence',...props,
})
const asset=(id,name='site')=>relation(id,'','artifact',{target:spaceKey('artifact:'+name)})
const child=(id,parent,props={})=>agent(id,{parent,kind:'child',...props})
const input=(agents,relations=[],handoffs=[])=>({agents,relations,handoffs,spaces:[space,other]})
const plan=(...args)=>planWorkstreams(input(...args))

test('demo derives a cross-branch team from two direct ties, preserving all child threads',()=>{
  const snapshot=demoSnapshot(true,false)
  const result=planWorkstreams({...snapshot,handoffs:[]})
  assert.equal(result.threads,7)
  assert.equal(result.crowded,true)
  assert.equal(result.groups.length,1)
  const [group]=result.groups
  assert.deepEqual({...group,ids:[...group.ids].sort()},{
    kind:'team',lead:'atlas-main',ids:snapshot.agents.filter(a=>!a.history).map(a=>a.id).sort(),
    roots:3,waiting:1,ties:2,waits:1,hub:2,fanout:2,cycles:0,shared:0,
  })
})

test('a shared artifact, inferred traffic or a proposed action never proves a team',()=>{
  const roots=[agent('a'),agent('b',{space:'t'})]
  const unproven=['request','traffic','link','read','import','create','cancel','fork'].map(kind=>relation('a','b',kind))
  for(const state of ['Queued','Not sent','Unconfirmed','Stopped','Cleared','Canceled']){
    unproven.push(relation('a','b','forward',{timeline:[{state,at:144}]}))
  }
  const draft={token:'draft',source:'a',target:'b',posted:null,replied:44,at:1}
  const {groups,crowded}=plan(roots,[...unproven,asset('a'),asset('a'),asset('b'),asset('b','image'),
    relation('b','a','message',{count:0}),relation('a','b','wait',{count:-1})],[draft])
  assert.equal(crowded,false)
  assert.deepEqual(groups,[{kind:'active',ids:['a','b'],lead:null,roots:2,waiting:0,ties:0,waits:0,
    hub:0,fanout:0,cycles:0,shared:1}])
  assert.equal(plan(roots,[asset('a'),asset('a')]).groups[0].shared,0)
})

test('only supported forward states and posted handoffs join roots, regardless of repeated volume',()=>{
  const roots=[agent('a'),agent('b',{space:'t'}),agent('c',{kind:'local'}),agent('d')]
  const fwd=state=>relation('b','c','forward',{timeline:[{state,at:1}]})
  const posted={source:'b',target:'d',posted:1,replied:null,at:1,token:'posted'}
  for(const state of ['Submitted','Replied']){
    const {groups:[team]}=plan(roots,[
      relation('a','b','message',{count:999}),relation('b','a'),relation('a','b','wait'),
      fwd(state),fwd('Unconfirmed'),asset('a'),asset('b'),asset('c'),
    ],[posted,posted])
    assert.equal(team.lead,'b')
    assert.equal(team.ties,3)
    assert.equal(team.hub,3)
    assert.equal(team.waits,1)
    assert.equal(team.shared,1)
  }
})

test('wait SCCs use actual session edges, not collapsed roots, reciprocal messages or attempted requests',()=>{
  const group=[agent('x'),child('review','x'),agent('y'),child('deploy','y')]
  const edges=[relation('review','y','wait'),relation('deploy','x','wait'),relation('y','review')]
  const initial=plan(group,edges)
  assert.equal(initial.groups[0].cycles,0)
  assert.equal(initial.groups[0].waits,2)
  assert.equal(initial.crowded,false)
  const cycle=relation('y','review','wait')
  const paired=plan(group,[...edges,cycle,cycle,relation('x','deploy','wait')])
  assert.equal(paired.crowded,true)
  assert.equal(paired.groups[0].cycles,2)
  assert.equal(paired.groups[0].waits,4)
  assert.equal(paired.groups[0].ties,1)
  assert.equal(plan(group,[...edges,relation('x','x','wait')]).groups[0].cycles,0)
})

test('unrelated trees are placed by status without splitting families or guessing a lead',()=>{
  const roots=[agent('x',{status:'done'}),child('xa','x',{status:'waiting'}),agent('error',{status:'error'}),
    agent('old',{status:'archived'}),agent('history',{history:true}),agent('outside',{space:'absent'}),
    agent('y',{status:'recent'}),child('zz','y',{space:'t',status:'quiet'}),agent('z',{status:'idle'})]
  const {groups,threads}=plan(roots,[relation('x','history'),relation('history','z'),relation('y','old'),relation('old','z')])
  assert.equal(threads,6)
  assert.deepEqual(groups.map(g=>[g.kind,[...g.ids].sort(),g.lead]),[
    ['attention',['error','x','xa'],null],['active',['y'],null],['standby',['z','zz'],null],
  ])
  const wide=plan([agent('parent'),...['a','b','c','d'].map(id=>child(id,'parent'))])
  assert.equal(wide.crowded,true)
  assert.equal(wide.groups[0].fanout,4)
  assert.equal(wide.groups[0].hub,0)
  assert.equal(plan(Array.from({length:8},(_,i)=>agent(String(i)))).crowded,true)
})

test('approval is stable across ordering and polling, invalidated by relevant scope, relationships and status',()=>{
  const snapshot=input([agent('a'),child('child','a'),agent('b',{space:'t'})],
    [relation('child','b'),relation('b','a','wait')])
  const result=planWorkstreams(snapshot)
  assert.doesNotMatch(result.revision,/private title|private evidence/)
  const poll={
    ...snapshot, spaces:[...snapshot.spaces].reverse(),
    agents:[...snapshot.agents].reverse().map(a=>({...a,title:'changed',updated:999})),
    relations:[...snapshot.relations].reverse().map(r=>({...r,count:r.count+10,at:999})),
  }
  assert.deepEqual(planWorkstreams(poll),result)
  for(const update of [
    {spaces:[space,{...other,branch:'checkout'}]},
    {spaces:[{...space,repository:'github:fork'},other]},
    {agents:snapshot.agents.map(a=>({...a,parent:null}))},
    {agents:snapshot.agents.map(a=>({...a,status:'waiting'}))},
    {relations:[relation('a','b'),snapshot.relations[1]]},
    {relations:[relation('b','child'),snapshot.relations[1]]},
    {relations:[relation('child','b','wait'),snapshot.relations[1]]},
    {relations:[...snapshot.relations,asset('child')]},
  ])assert.notEqual(planWorkstreams({...snapshot,...update}).revision,result.revision)
})

test('ambiguous identities stop planning, malformed parent cycles and opaque graph keys stay deterministic',()=>{
  assert.equal(plan([agent('a'),agent('a',{space:'t'})]).issue,'duplicate')
  assert.equal(planWorkstreams({...input([agent('a')]),spaces:[space,space]}).issue,'duplicate')
  assert.deepEqual(plan([]).groups,[])
  const agents=[child('x','y'),child('y','x'),agent('__proto__'),agent('constructor'),agent('a\u0001b')]
  const edges=[relation('x','constructor'),relation('constructor','__proto__'),relation('__proto__','a\u0001b')]
  const result=plan(agents,edges)
  assert.deepEqual(plan([...agents].reverse(),edges),result)
  assert.deepEqual([...result.groups[0].ids].sort(),agents.map(a=>a.id).sort())
  assert.equal(result.groups[0].ties,3)
  assert.equal(result.groups[0].roots,4)
})

test('bounded graph traversal refuses oversized slices instead of approving partial membership',()=>{
  const rows=Array.from({length:1024},(_,i)=>agent(String(i)))
  const cycle=rows.map((r,i)=>relation(r.id,String((i+1)%rows.length),'wait'))
  const result=plan(rows,cycle)
  assert.equal(result.groups[0].cycles,1)
  assert.equal(result.groups[0].ties,rows.length)
  const oversized=plan([...rows,agent('extra')],cycle)
  assert.equal(oversized.issue,'limit')
  assert.deepEqual(oversized.groups,[])
  assert.equal(plan(rows,Array(16385).fill(cycle[0])).issue,'limit')
  assert.equal(plan(rows,[relation('1','2','forward',{timeline:Array(16385).fill({state:'Replied',at:5})})]).issue,'limit')
})
