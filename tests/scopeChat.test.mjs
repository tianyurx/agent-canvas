import test from 'node:test'
import assert from 'node:assert/strict'
import {scopeRequest,parseScopePlan,stillCurrent,spaceIdentity,placeAgents,canReopen} from '../src/scopePlan.ts'

const makeSpace=i=>({id:'space-'+i,source:'conductor',repository:'repo',name:'Shared',branch:'topic/'+i})
const spaces=[makeSpace(1),makeSpace(2)]
const scope={key:'workbench:repo',name:'Sample',spaces}
const make=(id,space=spaces[0].id)=>({id,space,provider:'codex',status:'idle',sid:id+'-private',title:'Review',kind:'session',updated:1})
const agents=[make('first'),make('second',spaces[1].id)]
const row={workspace:'w1',agent:'a1',create:false,title:'Check draft',message:'Verify the labels'}
const request=scopeRequest(scope,agents,'Please review')
const read=(...assignments)=>parseScopePlan(JSON.stringify({answer:'Review',assignments}),request)

test('directory uses short references, respects branch boundaries and excludes unavailable targets',()=>{
  const input=[...agents,make('other','outside'),{...make('past'),history:true},
    ...['working','waiting','error','archived','done'].map(status=>({...make(status),status})),
    {...make('child'),kind:'child'},make('duplicate'),make('duplicate')]
  const result=scopeRequest(scope,input,'Review')
  assert.deepEqual([...result.targets.values()],agents)
  assert.doesNotMatch(result.prompt,/private|outside|duplicate|space-1/)
  assert.equal(result.limited,false)
  const selected=read(row).assignments[0]
  assert.equal(selected.agent,agents[0])
  assert.ok(stillCurrent(selected,scope,input))
  for(const change of [{sid:'new'},{updated:2},{status:'working'},{title:'Changed'},{space:'other'},{routeRevision:'next'}])
    assert.equal(stillCurrent(selected,scope,[{...agents[0],...change}]),false)
  assert.equal(stillCurrent(selected,{...scope,spaces:[spaces[1]]},input),false)
  assert.ok(canReopen(selected,'first',scope,[{...agents[0],updated:2}]))
  assert.equal(canReopen(selected,'first',scope,[{...agents[0],sid:'other'}]),false)
})

test('no partial plan, unexpected fields, duplicate target, mixed scopes or free-form action',()=>{
  for(const patch of [{agent:'a2'},{agent:null},{workspace:'w2'},{agent:'first'},{agent:'a999'},
    {create:1},{message:' '},{title:'\n'},{message:'x'.repeat(1601)},{command:'launch'}]){
    assert.equal(read({...row,...patch}),undefined)
  }
  assert.equal(read(row,row),undefined)
  assert.equal(read(row,{...row,workspace:'w99',agent:'a2'}),undefined)
  assert.equal(read({...row,workspace:'w2'}),undefined)
  assert.equal(read(...Array(7).fill(0).map((_,i)=>({...row,create:true,message:'step '+i}))),undefined)
  assert.equal(parseScopePlan('I already sent it',request),undefined)
  assert.deepEqual(read().assignments,[])
  assert.equal(read({...row,create:true,agent:null}),undefined)
  const noParent=scopeRequest(scope,[],'New worker')
  const root={answer:'Create',assignments:[{...row,create:true,agent:null}]}
  assert.equal(parseScopePlan(JSON.stringify(root),noParent).assignments[0].create,true)
  assert.equal(read(row,{...row,create:true}).assignments.length,2)
})

test('bounded request preserves the user message and represents small workspaces fairly',()=>{
  const many=Array.from({length:1000},(_,i)=>({...make('many-'+i),title:'中'.repeat(120),updated:i}))
  const message='🦊'.repeat(400)
  const result=scopeRequest(scope,[...many,agents[1]],message)
  assert.equal(result.limited,true)
  assert.ok(result.targets.size<=32 && result.prompt.length<=8000)
  assert.equal(result.targets.get('a1').id,'many-999')
  assert.equal(result.targets.get('a2'),agents[1])
  assert.equal(JSON.parse(result.prompt.split('\n').at(-1)).message,message)
})

test('managed children retain their own identities through checkout or parent changes',()=>{
  const thread={...make('managed:one','managed'),kind:'local',parent:null}
  const placement=new Map([[thread.id,{workspace:spaceIdentity(spaces[0]),parent:agents[0]}]])
  const project=(s,a)=>placeAgents([thread],placement,s,a)[0]
  assert.equal(project(spaces,agents).kind,'child')
  assert.equal(project(spaces,agents).parent,agents[0].id)
  assert.equal(project(spaces,[{...agents[0],sid:'replacement'}]).parent,null)
  assert.equal(project(spaces,[]).space,spaces[0].id)
  assert.deepEqual(project([{...spaces[0],branch:'other'}],agents),thread)
})
