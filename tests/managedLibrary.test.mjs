import test from 'node:test'
import assert from 'node:assert/strict'
import { assignmentHold, findManaged } from '../src/managedLibrary.ts'
import { makeRuntime, forwardLinks } from '../src/runtime.ts'

const source='agent:review-source'
test('older unresolved forwards hold both possible sources without attributing prior success',()=>{
  const sid='11111111-1111-4111-8111-111111111111'
  const runner={id:'managed:'+'b'.repeat(32),started:true}
  const receipt={source:'agent:l:'+sid,target:'agent:'+runner.id,steps:[{state:'Submitted'}]}
  for(const provider of ['claude','codex']){
    const key='agent:l:'+provider+':'+sid
    assert.match(assignmentHold([receipt],key),/older receipt/)
    const replied={...receipt,steps:[{state:'Replied'}]}
    assert.deepEqual(findManaged(key,'review',[runner],[replied],{}),{hold:'',match:null})
    assert.equal(findManaged(key,'review',[runner],[{...replied,source:key}],{}).match.rank,0)
  }
  assert.equal(assignmentHold([receipt],'agent:l:copilot:'+sid),'')
  assert.equal(assignmentHold([{...receipt,source:'agent:l:codex:'+sid}],'agent:l:claude:'+sid),'')
})
const harness={id:'claude',name:'Claude Code',installed:true,supported:true,model:'optional'}
const setup={harness:'claude',model:'sonnet',title:'Reviewer'}
const plan={
  prompt:'Review the handoff',
  record:{task:'review',selected:'claude',preferred:'claude',reason:'primary',priority:'balanced'},
  route:{model:'sonnet',effort:'medium',level:'standard',reason:'Fixture'},basis:'Offline',
}
const tick=()=>new Promise(resolve=>setImmediate(resolve))
function fixture(){
  const calls=[]
  const runtime=makeRuntime({
    turn:request=>new Promise((resolve,reject)=>calls.push({request,resolve,reject})),
    stop:async()=>{},
  })
  const row=id=>runtime.read().find(r=>r.id===id)
  const records=()=>runtime.journal.read().records
  const links=()=>forwardLinks(runtime.read(),false)
  const find=(drafts={})=>findManaged(source,'review',runtime.read(),records(),drafts)
  const add=()=>runtime.create(setup,harness)
  const create=()=>runtime.create(setup,harness,plan,source)
  const assign=(id,from=source)=>runtime.assign(id,'Clean brief',from,row(id).at)
  return {runtime,calls,row,records,links,find,add,create,assign}
}

test('arrival order cannot hide an uncertain receipt in either direction',()=>{
  const target='agent:managed:1'
  const entry=(source,target,state)=>({source,target,steps:[{state}]})
  const other=entry('agent:other','agent:another','Unconfirmed')
  assert.equal(assignmentHold([other],source,target),'')
  for(const [from,to] of [[source,'agent:x'],['agent:x',source],[target,'agent:x'],['agent:x',target]]){
    for(const state of ['Unconfirmed','Stopped']){
      const records=[entry(source,target,'Replied'),entry(source,target,'Submitted'),entry(from,to,state)]
      assert.match(assignmentHold(records,source,target),/verify/i)
    }
    for(const state of ['Queued','Submitted'])assert.match(assignmentHold([entry(from,to,state)],source,target),/follow/i)
  }
})

test('selection prefers a prior reply, then a matching planned task, then an unused runner, without new edges',async()=>{
  const {runtime,calls,find,links,add,create,records}=fixture()
  const unused=add()
  const similar=runtime.create(setup,harness,plan,'agent:other')
  calls[0].resolve('Other response')
  await tick()
  const prior=create()
  assert.equal(find().match,null)
  calls[1].resolve('Reviewed')
  await tick()
  const edges=links()
  const receipts=records()
  assert.equal(find().match.runner.id,prior)
  const drafts={['agent:'+prior]:'Unsent text'}
  assert.equal(find(drafts).match.runner.id,similar)
  drafts['agent:'+similar]='Another draft'
  assert.equal(find(drafts).match.runner.id,unused)
  drafts['agent:'+unused]='Draft'
  assert.equal(find(drafts).match,null)
  assert.equal(findManaged('agent:'+unused,'writing',runtime.read(),records(),{}).match,null)
  assert.equal(calls.length,2)
  assert.deepEqual(links(),edges)
  assert.equal(records(),receipts)
})

test('busy, queued, paused, stopping, failed and unrelated used runners are ineligible',()=>{
  const {add,row,links,calls}=fixture()
  const worker=row(add())
  for(const patch of [{busy:true},{queued:1},{paused:true},{stopping:true},{error:'Lost'},{started:true}]){
    assert.equal(findManaged(source,'review',[{...worker,...patch}],[],{}).match,null)
  }
  assert.deepEqual(links(),[])
  assert.deepEqual(calls,[])
})

test('both assignment routes reserve the same source and survive clearing live history',async()=>{
  for(const first of ['create','assign']){
    const {runtime,add,assign,create,calls,links,records}=fixture()
    const spare=add()
    if(first==='create')create()
    else assign(add())
    const count=runtime.read().length
    for(const clear of [false,true]){
      if(clear)runtime.journal.clear()
      const before=links()
      assert.throws(()=>assign(spare),/pending/i)
      assert.throws(create,/pending/i)
      assert.deepEqual(links(),before)
      assert.equal(records().length,clear?0:1)
      assert.equal(runtime.read().length,count)
      assert.equal(calls.length,1)
    }
    calls[0].resolve('Done')
    await tick()
    assert.deepEqual(links(),[])
    assign(spare)
    assert.equal(calls.length,2)
    calls[1].resolve('Second reply')
    await tick()
  }
})

test('lost and stopped receipts block a fresh worker, another target and another source targeting this worker',async()=>{
  for(const delivery of ['unknown','stopped']){
    const {runtime,add,assign,create,calls,links,find,records}=fixture()
    const spare=add()
    const target=create()
    calls[0].reject({delivery,message:'Interrupted'})
    await tick()
    runtime.act(target,'resume')
    const edges=links()
    assert.equal(edges.length,1)
    assert.equal(records()[0].steps.at(-1).state,delivery==='stopped'?'Stopped':'Unconfirmed')
    assert.match(find().hold,/verify/i)
    assert.equal(find().match,null)
    assert.throws(create,/verify/i)
    assert.throws(()=>assign(spare),/verify/i)
    assert.throws(()=>assign(target,'agent:other'),/verify/i)
    assert.equal(calls.length,1)
    assert.deepEqual(links(),edges)
    assert.equal(runtime.read().length,2)
  }
})

test('the explicit assignment replaces prior context only after confirmation of a reply',async()=>{
  const {runtime,calls,create,find,links,assign,row}=fixture()
  const target=create()
  calls[0].resolve('Earlier private answer')
  await tick()
  const chosen=find().match.runner
  const edges=links()
  runtime.act(target,'pause')
  runtime.act(target,'resume')
  assert.throws(()=>runtime.assign(chosen.id,'Stale brief',source,chosen.at),/changed/i)
  assert.deepEqual(links(),edges)
  assign(target)
  assert.equal(calls[1].request.prompt,'Clean brief')
  assert.deepEqual(calls[1].request.history,[])
  assert.equal(calls[1].request.node,target)
  assert.throws(()=>runtime.assign(target,'Concurrent task','agent:other',row(target).at))
  calls[1].resolve('New answer')
  await tick()
  runtime.act(target,'send','Explain')
  assert.deepEqual(calls[2].request.history,[{input:'Clean brief',output:'New answer'}])
  assert.equal(links().length,1)
  assert.equal(links()[0].count,2)
  assert.doesNotMatch(JSON.stringify(links()),/private|Clean brief|New answer/)
  calls[2].resolve('Explanation')
  await tick()
})

test('a confirmed non-send leaves no edge and releases the assignment for a reviewed fresh retry',async()=>{
  const {calls,create,assign,add,links}=fixture()
  const spare=add()
  create()
  calls[0].reject({delivery:'not_sent',message:'No launch'})
  await tick()
  assert.deepEqual(links(),[])
  assign(spare)
  assert.equal(calls.length,2)
  assert.deepEqual(calls[1].request.history,[])
  calls[1].resolve('Ok')
  await tick()
  assert.equal(links().length,1)
  assert.equal(links()[0].target,'agent:'+spare)
})

test('clearing before or after a lost receipt removes metadata and edges but keeps live duplicate guards',async()=>{
  for(const timing of ['before','after']){
    const {runtime,add,assign,create,calls,links,records}=fixture()
    const spare=add()
    const target=create()
    if(timing==='before'){
      runtime.journal.clear()
      assert.match(runtime.assignmentIssue(source),/pending/i)
    }
    calls[0].reject(Error('No reply'))
    await tick()
    if(timing==='after')runtime.journal.clear()
    runtime.act(target,'resume')
    assert.deepEqual(records(),[])
    assert.deepEqual(links(),[])
    assert.equal(runtime.retryDraft(calls[0].request.token),undefined)
    assert.match(runtime.assignmentIssue(source),/verify/i)
    assert.match(runtime.assignmentIssue('agent:other','agent:'+target),/verify/i)
    assert.throws(create,/verify/i)
    assert.throws(()=>assign(spare),/verify/i)
    assert.throws(()=>assign(target,'agent:other'),/verify/i)
    assert.equal(calls.length,1)
    assert.deepEqual(links(),[])
    assert.equal(runtime.assignmentIssue('agent:other','agent:'+spare),'')
  }
})
