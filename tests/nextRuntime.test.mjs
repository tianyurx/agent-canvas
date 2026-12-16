import test from 'node:test'
import assert from 'node:assert/strict'
import { makeRuntime, forwardLinks } from '../src/runtime.ts'
import { createInsights } from '../src/canvasInsights.ts'
import { setSnapshot } from '../src/routing.ts'
import { planTask } from '../src/taskPlanner.ts'

const harness = { id:'claude',name:'Claude Code',installed:true,supported:true,model:'optional' }
const setup = { title:'Worker',harness:'claude',model:'sonnet' }
const source = 'agent:request-17'
const plan = {
  prompt:'Private review brief',
  record:{ task:'review',selected:'claude',preferred:'claude',reason:'primary',priority:'balanced' },
  route:{ model:'sonnet',effort:'medium',level:'standard',reason:'Test' },
  basis:'Local trial',
}
const tick = () => new Promise(resolve => setImmediate(resolve))
function fixture() {
  const calls = []
  const meter = createInsights(null, true)
  meter.purge()
  const runtime = makeRuntime({
    turn:request => new Promise((resolve, reject) => calls.push({request,resolve,reject})),
    stop:async()=>{},
  },undefined,meter)
  const row = id => runtime.read().find(t => t.id===id)
  const records = () => runtime.journal.read().records
  return {runtime,calls,row,records,meter}
}

test('a planned assignment sends exactly one new turn, links the source and records a single comparable sample',async()=>{
  const {runtime,calls,records,meter,row}=fixture()
  const id=runtime.create(setup,harness,plan,source)
  assert.equal(calls.length,1)
  const first=calls[0].request
  assert.deepEqual(first,{node:id,token:records()[0].token,mode:'agent',harness:'claude',model:'sonnet',effort:'medium',prompt:plan.prompt,history:[]})
  assert.deepEqual(records()[0].steps.map(s=>s.state),['Queued','Submitted'])
  calls[0].resolve({text:'Private answer',model:'claude-sonnet-4-6',effort:'medium',input:30,output:7,costUsd:0.01})
  await tick()
  const [link]=forwardLinks(runtime.read(),false)
  assert.deepEqual([link.source,link.target,link.count,link.timeline[0].state],[source,'agent:'+id,1,'Replied'])
  assert.equal(row(id).note.outcome,'replied')
  const [sample]=meter.read().rows
  assert.equal(meter.read().rows.length,1)
  assert.deepEqual([sample.category,sample.plan,sample.input,sample.output],['chat',plan.record,30,7])
  assert.doesNotMatch(JSON.stringify([records(),link]),/Private/)
  assert.doesNotMatch(JSON.stringify(sample),/Private|request-17/)
  meter.rate(sample,'accepted')
  assert.equal(meter.read().rows[0].check,'accepted')
  runtime.act(id,'send','Follow up')
  assert.deepEqual(calls[1].request.history,[{input:plan.prompt,output:'Private answer'}])
  calls[1].resolve('follow-up reply')
  await tick()
  assert.equal(records().length,1)
  assert.equal(meter.read().rows[0].plan,undefined)
})

test('ratings on planned assignments can change a matching task ranking while ordinary forwards stay separate',async t=>{
  const {runtime,calls,meter}=fixture()
  const catalog={models:[{id:'gpt-5.4',efforts:['low','medium','high'],default:true}],windows:[],at:Date.now()}
  setSnapshot(catalog)
  t.after(()=>setSnapshot(null))
  const choose=()=>planTask({text:'Review the latest diff',priority:'balanced',catalog,
    availability:{installed:['claude','codex'],auth:{claude:'signed-in',codex:'signed-in'},tags:[],checkedAt:Date.now()},
    rows:meter.read().rows})
  for(const provider of ['claude','codex']){
    for(let i=0;i<3;i++){
      const {route}=choose().options.find(o=>o.provider===provider)
      const record={...plan.record,selected:provider,reason:provider==='claude'?'primary':'manual'}
      runtime.create({...setup,harness:provider,model:route.model},{...harness,id:provider},
        {...plan,route,record},'agent:source-'+calls.length)
      calls.at(-1).resolve({text:'Test output',model:provider==='claude'?'claude-sonnet-4-6':route.model,effort:route.effort})
      await tick()
      meter.rate(meter.read().rows[0],provider==='claude'?'rework':'accepted')
    }
  }
  assert.equal(meter.read().rows.length,6)
  assert.equal(choose().decision.record.selected,'codex')
  const target=runtime.read().at(-1)
  runtime.assign(target.id,'Another task',source,target.at)
  calls.at(-1).resolve('ok')
  await tick()
  const [forward]=meter.read().rows
  assert.equal(forward.category,'forward')
  assert.equal(forward.plan,undefined)
  assert.equal(choose().options.find(o=>o.provider==='codex').stats.rated,3)
})

test('a missing plan, invalid source, rejected prompt or unavailable route cannot create a placeholder',()=>{
  const {runtime,calls,records}=fixture()
  for(const [brief,origin] of [[undefined,source],[plan,'agent:/tmp/x'],[plan,'space:key'],[{...plan,prompt:' '},source]]){
    assert.throws(()=>runtime.create(setup,harness,brief,origin))
  }
  setSnapshot(null)
  assert.throws(()=>runtime.create({...setup,harness:'codex'},{...harness,id:'codex'},
    {...plan,record:{...plan.record,selected:'codex'}},source),/Read models/)
  assert.deepEqual(runtime.read(),[])
  assert.deepEqual(records(),[])
  assert.deepEqual(calls,[])
})

test('existing same-name targets require the exact reviewed revision and fresh context',async t=>{
  const {runtime,calls,records,row}=fixture()
  t.mock.method(Date,'now',()=>1777777777777)
  const first=runtime.create(setup,harness),id=runtime.create(setup,harness)
  runtime.act(id,'send','Old private prompt')
  calls[0].resolve('Old answer')
  await tick()
  const reviewed=row(id).at
  for(const origin of ['',null,'space:target','agent:'+id])assert.throws(()=>runtime.assign(id,'Task',origin,reviewed))
  assert.throws(()=>runtime.assign('missing','Task',source,reviewed))
  runtime.act(id,'pause')
  assert.throws(()=>runtime.assign(id,'Task',source,row(id).at))
  runtime.act(id,'resume')
  assert.throws(()=>runtime.assign(id,'Task',source,reviewed))
  assert.equal(records().length,0)
  const at=row(id).at
  runtime.assign(id,'Task',source,at)
  assert.throws(()=>runtime.assign(id,'Task',source,at))
  assert.throws(()=>runtime.assign(id,'Different task',source,row(id).at))
  assert.equal(row(first).started,false)
  assert.equal(row(id).queued,0)
  assert.equal(calls[1].request.node,id)
  assert.deepEqual(calls[1].request.history,[])
  calls[1].resolve('New answer')
  await tick()
  assert.throws(()=>runtime.assign(id,'Different task',source,at))
  assert.throws(()=>runtime.assign(id,'Task',source,row(id).at))
  assert.equal(calls.length,2)
  runtime.act(id,'send','Check this answer')
  assert.deepEqual(calls[2].request.history,[{input:'Task',output:'New answer'}])
  runtime.act(id,'pause')
  runtime.act(id,'send','Pending draft')
  assert.throws(()=>runtime.assign(id,'Must not queue',source,row(id).at))
  assert.equal(row(id).queued,1)
  runtime.act(id,'stop')
  assert.throws(()=>runtime.assign(id,'Must not submit',source,row(id).at))
  calls[2].reject({delivery:'stopped',message:'Stopped'})
  await tick()
  assert.equal(calls.length,3)
  assert.equal(records().length,1)
})

test('an unconfirmed assignment retains a reviewable retry without sending again',async()=>{
  const {runtime,calls,records,row,meter}=fixture()
  const id=runtime.create(setup,harness,plan,source)
  calls[0].reject(Error('Connection lost'))
  await tick()
  const [receipt]=records()
  assert.equal(receipt.steps.at(-1).state,'Unconfirmed')
  assert.equal(row(id).note.outcome,'unconfirmed')
  assert.deepEqual(runtime.retryDraft(receipt.token),{source,target:id,prompt:plan.prompt,state:'Unconfirmed'})
  assert.throws(()=>runtime.assign(id,'Second try',source,row(id).at))
  assert.equal(calls.length,1)
  assert.equal(meter.read().rows.length,1)
  assert.equal(meter.read().rows[0].outcome,'unconfirmed')
  runtime.journal.forget(receipt.token)
  assert.equal(runtime.retryDraft(receipt.token),undefined)
})
