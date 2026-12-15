import test from 'node:test'
import assert from 'node:assert/strict'
import { makeRuntime,asAgent } from '../src/runtime.ts'
import { childRoute,placeAgents,spaceIdentity } from '../src/scopePlan.ts'

const workspace={id:'s',source:'conductor',repository:'r',branch:'main'}
const child={id:'c',kind:'child',space:'s',provider:'claude',parent:'p',sid:'a',created:1,updated:2,title:'Design'}
const id='managed:followup'
const thread={id,kind:'local',space:'managed',provider:'Codex',parent:null,sid:id}
const key=childRoute(child,workspace,new Map()).key
const placements=new Map([[id,{parent:child,workspace:spaceIdentity(workspace),continuation:key}]])
const placed=(agent,space=workspace)=>placeAgents([thread],placements,[space],agent?[agent]:[])[0]

test('a follow-up belongs to one child even if the title or status changes',()=>{
  const renamed={...child,status:'done',updated:3,title:'Renamed',canvasName:'Friendly'}
  assert.deepEqual(childRoute(renamed,workspace,placements),{key,id})
  assert.deepEqual(placed(renamed),{...thread,kind:'child',space:'s',parent:'c'})
  assert.equal(childRoute(placed(renamed),workspace,placements),undefined)
  assert.equal(childRoute({...child,kind:'session'},workspace,placements),undefined)
  assert.equal(childRoute({...child,history:true},workspace,placements).id,id)
})

test('changed identities never inherit the previous draft, chat or branch placement',()=>{
  for(const change of [{sid:'b'},{id:'x'},{space:'t'},{created:3},{provider:'codex'},{parent:'q'},{routeRevision:'new'}]){
    const other={...child,...change}
    const route=childRoute(other,workspace,placements)
    assert.notEqual(route.key,key)
    assert.equal(route.id,undefined)
    assert.deepEqual(placed(other),thread)
  }
  for(const change of [{repository:'next'},{branch:'dev'},{source:'local'}]){
    const moved={...workspace,...change}
    assert.notEqual(childRoute(child,moved,placements).key,key)
    assert.deepEqual(placed(child,moved),thread)
  }
  assert.deepEqual(placed(null),thread)
})

test('one validated turn creates a managed chat and only successful pairs enter its history',async()=>{
  const calls=[]
  const runner=makeRuntime({turn:async request=>{calls.push(request);return 'ok'}})
  const setup={harness:'codex',title:'Canvas chat',model:''}
  const harness={id:'codex',name:'Codex',installed:true,model:'optional',supported:true}
  for(const text of [' ','x'.repeat(8001)])assert.throws(()=>runner.createChat(setup,harness,text))
  assert.throws(()=>runner.createChat(setup,{...harness,installed:false},'Draft'))
  assert.equal(runner.read().length,0)
  assert.equal(calls.length,0)
  const node=runner.createChat(setup,harness,'First')
  assert.equal(asAgent(runner.read()[0]).status,'working')
  assert.throws(()=>runner.act(node,'send','First'))
  await new Promise(resolve=>setImmediate(resolve))
  runner.act(node,'send','Second')
  assert.equal(calls.length,2)
  assert.deepEqual(calls[0].history,[])
  assert.equal(calls[1].node,node)
  assert.deepEqual(calls[1].history,[{input:'First',output:'ok'}])
})
