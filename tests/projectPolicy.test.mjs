import assert from 'node:assert/strict'
import test from 'node:test'
import { makeRuntime } from '../src/runtime.ts'
import * as policy from '../src/projectPolicy.ts'
import { manualAccount } from '../src/accountRoutes.ts'

const [a,b]=['red','blue'].map(id=>({id,source:'conductor',repository:'project:'+id,created:1,name:'Studio',branch:'feature'}))
const bound=policy.scopeRef(a)
const other=policy.scopeRef(b)
const claude={id:'claude',name:'Claude',model:'optional',installed:true,supported:true}
const local={...claude,id:'ollama'}
const allow=(...pairs)=>JSON.stringify([{repository:a.repository,allow:pairs.map(([provider,model])=>({provider,model}))}])
function fixture(){
  let saved=allow(['claude','sonnet'],['ollama','local:1'])
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>{
    assert.equal(key,policy.policyKey)
    return saved
  }}})
  policy.indexProjects([a,b],[{space:a.id,id:'red'},{space:b.id,id:'blue'}],new Map(),[],()=>false)
  const account={label:'Work',profile:'a'.repeat(32),method:'subscription',at:Date.now(),state:'signed-in',harness:'claude',identity:'b'.repeat(64)}
  const setup={projects:[bound],harness:'claude',title:'Agent',model:'sonnet',account:manualAccount(account,Date.now(),'',false)}
  const sent=[]
  const runtime=makeRuntime({turn:r=>{sent.push(r);return Promise.resolve('ok')}},undefined,undefined,()=>[account],policy)
  return {runtime,account,setup,sent,save:raw=>{saved=raw}}
}

test('unknown scope, external receivers, changed checkout and malformed rules stop before dispatch',()=>{
  const {save,setup}=fixture()
  assert.equal(policy.routeProblem([bound,other],setup),'')
  assert.throws(()=>policy.requireExternal('red','blue'),/account and model/)
  assert.doesNotThrow(()=>policy.requireExternal('blue'))
  for(const refs of [[],['missing'],[bound,'']])assert.match(policy.routeProblem(refs,setup),/unknown/)
  policy.indexProjects([{...a,created:2},b],[],new Map(),[],()=>false)
  assert.match(policy.routeProblem([bound],setup),/unknown/)
  for(const broken of ['{','null','{}',allow(['ollama','cloud:model']),allow(['unknown','sonnet'])]){
    save(broken)
    assert.match(policy.routeProblem([other],setup),/permissions/)
  }
  save(null)
  assert.equal(policy.routeProblem([],setup),'')
})
test('auto routing, profile switch, anonymous default and fallback cannot bypass rules',()=>{
  const {runtime,account,setup,sent}=fixture()
  const id=runtime.create({...setup,auto:true,model:''},claude)
  assert.throws(()=>runtime.act(id,'send','hello','','routine'),/not allowed/)
  assert.equal(runtime.read()[0].model,'')
  assert.throws(()=>runtime.createChat({...setup,account:undefined},claude,'Anon'),/verified signed-in/)
  assert.throws(()=>runtime.createChat({...setup,model:''},claude,'Unknown model'),/explicit/)
  assert.throws(()=>runtime.createChat({harness:'ollama',model:'sonnet',title:'Fallback',projects:[bound]},local,'Retry'),/not allowed/)
  account.identity='c'.repeat(64)
  assert.throws(()=>runtime.act(id,'send','Swapped'),/changed/)
  assert.equal(sent.length,0)
  account.identity=setup.account.identity
  runtime.act(id,'send','Analysis','','standard')
  assert.equal(sent.length,1)
  assert.equal(sent[0].model,'sonnet')
  assert.equal('projects' in sent[0],false)
})
test('changing a rule after enqueue pauses the pending text and retains the queue',()=>{
  const {runtime,save,sent}=fixture()
  const id=runtime.create({projects:[bound],harness:'ollama',model:'local:1',title:'Agent'},local)
  runtime.act(id,'pause')
  runtime.act(id,'send','Draft')
  save(allow())
  runtime.act(id,'resume')
  assert.equal(sent.length,0)
  assert.equal(runtime.read()[0].queued,1)
  assert.match(runtime.read()[0].error,/not allowed/)
  save(allow(['ollama','local:1']))
  runtime.act(id,'resume')
  assert.equal(sent[0].prompt,'Draft')
})
test('a restricted source applies when a handoff changes destination and on follow-up turns',async()=>{
  const {runtime,sent,setup,save}=fixture()
  const id=runtime.create({...setup,projects:[other]},claude)
  save(allow())
  assert.throws(()=>runtime.act(id,'send','Brief','agent:red'),/not allowed/)
  assert.equal(sent.length,0)
  save(allow(['claude','sonnet']))
  runtime.act(id,'send','Brief','agent:red')
  await new Promise(r=>setImmediate(r))
  save(allow())
  assert.throws(()=>runtime.act(id,'send','Follow up'),/not allowed/)
  assert.equal(sent.length,1)
})
