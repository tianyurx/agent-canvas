import assert from 'node:assert/strict'
import test from 'node:test'
import {createInsights} from '../src/canvasInsights.ts'
import {setSnapshot} from '../src/routing.ts'
import {makeRuntime} from '../src/runtime.ts'

const harness={id:'claude',name:'Claude Code',installed:true,supported:true,model:'optional'}
const setup={harness:'claude',model:'sonnet',title:'Local review'}
const plan={
  prompt:'Only the approved text',
  record:{task:'review',selected:'claude',preferred:'claude',reason:'primary',priority:'balanced'},
  route:{model:'sonnet',effort:'medium',level:'standard',reason:'Fixture'},basis:'Routing policy',
}
const source='agent:project:100:a', sibling='agent:project:100:b'
function fixture(overrides={}) {
  const calls=[],stops=[]
  const meter=createInsights(null,true)
  meter.purge()
  const runtime=makeRuntime({
    turn:request=>new Promise((resolve,reject)=>{calls.push({request,resolve,reject})}),
    stop:async(id,token)=>{stops.push({id,token})},
    ...overrides,
  },undefined,meter)
  const start=(from=source,edits={},reuse)=>runtime.runPlanned(setup,harness,{...plan,...edits},from,reuse)
  const row=id=>runtime.read().find(r=>r.id===id)
  const records=()=>runtime.journal.read().records
  return {calls,stops,runtime,meter,start,row,records}
}

test('parallel steps settle out of order with the exact reply and independently ratable identical samples',async()=>{
  const {calls,meter,start,records}=fixture()
  const a=start(),b=start(sibling)
  assert.notEqual(a.id,b.id)
  assert.deepEqual(calls.map(c=>c.request.node),[a.id,b.id])
  assert.notEqual(calls[0].request.token,calls[1].request.token)
  calls[1].resolve({text:'Answer B',model:'claude-sonnet-4-6',effort:'medium',input:10,output:7})
  const second=await b.done
  assert.equal(second.text,'Answer B')
  calls[0].resolve({text:'Answer A',model:'claude-sonnet-4-6',effort:'medium',input:10,output:7})
  const first=await a.done
  assert.equal(first.text,'Answer A')
  assert.equal(first.state,'replied')
  assert.equal(second.state,'replied')
  assert.equal(first.sample,meter.read().rows[0])
  assert.equal(second.sample,meter.read().rows[1])
  assert.notEqual(first.sample,second.sample)
  const rated=meter.rate(second.sample,'accepted')
  assert.equal(rated,meter.read().rows[1])
  assert.equal(meter.rate(second.sample,'rework'),undefined)
  assert.equal(meter.rate(rated,'rework').check,'rework')
  assert.equal(first.sample.check,null)
  assert.deepEqual(records().map(f=>[f.source,f.target,f.steps.at(-1).state]),[
    [sibling,'agent:'+b.id,'Replied'],[source,'agent:'+a.id,'Replied'],
  ])
  assert.doesNotMatch(JSON.stringify([records(),meter.read()]),/approved text|Answer [AB]/)
  meter.purge()
  assert.equal(meter.rate(first.sample,'accepted'),undefined)
})

test('the same source and runner remain reserved until settlement even when the journal is cleared',async()=>{
  const {runtime,calls,start,row}=fixture()
  const spare=runtime.create(setup,harness)
  const a=start()
  runtime.journal.clear()
  assert.throws(()=>start(),/pending/)
  assert.throws(()=>runtime.assign(spare,'Anything',source,row(spare).at),/pending/)
  assert.throws(()=>runtime.act(spare,'send','Duplicate',source),/pending/)
  assert.throws(()=>start(sibling,{},row(a.id)),/changed/)
  for(const action of ['send','pause','resume','clear'])assert.throws(()=>runtime.act(a.id,action,'Other'),/settle/)
  assert.equal(calls.length,1)
  calls[0].reject(Error('lost'))
  assert.equal((await a.done).state,'unconfirmed')
  assert.throws(()=>start(),/Verify/)
  assert.equal(runtime.journal.read().records.length,0)
})

test('reuse pins an idle exact revision and sends fresh context with a new decision',async()=>{
  const {calls,runtime,start,row,meter}=fixture()
  const a=start()
  calls[0].resolve('History from A')
  await a.done
  const first=row(a.id)
  runtime.act(a.id,'pause')
  assert.throws(()=>start(sibling,{},row(a.id)),/changed/)
  runtime.act(a.id,'resume')
  assert.throws(()=>start(sibling,{},first),/changed/)
  const current=row(a.id)
  assert.throws(()=>start(sibling,{route:{...plan.route,effort:'high'}},current),/no longer matches/)
  assert.throws(()=>runtime.runPlanned({...setup,model:'opus'},harness,
    {...plan,route:{...plan.route,model:'opus'}},sibling,current),/no longer matches/)
  assert.throws(()=>start('agent:'+a.id,{},current),/different source/)
  assert.equal(row(a.id),current)
  const b=start(sibling,{prompt:'New task B',record:{...plan.record,task:'writing'}},current)
  assert.equal(a.id,b.id)
  assert.equal(runtime.read().length,1)
  assert.deepEqual(calls[1].request.history,[])
  assert.equal(calls[1].request.effort,plan.route.effort)
  calls[1].resolve('Answer B')
  assert.equal((await b.done).sample.plan.task,'writing')
  assert.equal(meter.read().rows[1].plan.task,'review')
  runtime.act(a.id,'send','Follow-up B')
  assert.deepEqual(calls[2].request.history,[{input:'New task B',output:'Answer B'}])
  calls[2].resolve('OK')
})

test('Stop is token-specific and does not imply a delivery result',async()=>{
  const {calls,stops,start,row}=fixture()
  const a=start()
  calls[0].resolve('A')
  await a.done
  const b=start(sibling,{prompt:'New assignment'},row(a.id))
  a.stop()
  assert.equal(stops.length,0)
  b.stop()
  b.stop()
  assert.deepEqual(stops,[{id:b.id,token:calls[1].request.token}])
  assert.equal(row(b.id).stopping,true)
  calls[1].reject({delivery:'stopped',message:'Stopped by runner'})
  assert.equal((await b.done).state,'stopped')
  assert.equal((await b.done).text,'')
  b.stop()
  assert.equal(stops.length,1)
})

test('no implicit fallback for invalid source, unsupported effort or missing connection and no new runner at capacity',async()=>{
  const {runtime,start,calls}=fixture()
  for(const invalid of ['','agent:/path','task:1',null]){
    assert.throws(()=>runtime.runPlanned(setup,harness,plan,invalid))
  }
  assert.throws(()=>runtime.runPlanned(setup,{...harness,installed:false},plan,source))
  assert.throws(()=>start(source,{route:{...plan.route,effort:'extreme'}}))
  assert.throws(()=>start(source,{},null))
  assert.throws(()=>start(source,{prompt:' '}))
  assert.deepEqual(runtime.read(),[])
  const first=start()
  calls[0].resolve('A')
  await first.done
  for(let i=0;i<31;i++)runtime.create(setup,harness)
  assert.throws(()=>start(sibling),/32/)
  const reused=start(sibling,{prompt:'B please'},runtime.read()[0])
  assert.equal(first.id,reused.id)
  calls[1].resolve('B')
  assert.equal((await reused.done).text,'B')
})

test('the planner fails closed on route loss before or during dispatch and cannot auto-replay after resume',async t=>{
  const codex={...setup,harness:'codex',model:'gpt-5.4'}
  const decision={...plan,record:{...plan.record,selected:'codex',preferred:'codex'},route:{...plan.route,model:codex.model}}
  const available={models:[{id:codex.model,efforts:['medium'],default:true}],windows:[]}
  const limited={...available,windows:[{usedPercent:100,resetsAt:null,durationMins:60}]}
  t.after(()=>setSnapshot(null))
  for (const at of ['Queued','Submitted']){
    const {runtime,calls,records}=fixture()
    setSnapshot(limited)
    const run=()=>runtime.runPlanned(codex,{...harness,id:'codex'},decision,source)
    assert.throws(run,/limit reached/)
    assert.equal(runtime.read().length,0)
    setSnapshot(available)
    const unwatch=runtime.journal.subscribe(()=>{
      if(records()[0]?.steps.at(-1).state===at)setSnapshot(limited)
    })
    const handle=run()
    assert.equal((await handle.done).state,'notSent')
    assert.equal(records()[0].steps.at(-1).state,at==='Queued'?'Cleared':'Not sent')
    unwatch()
    setSnapshot(available)
    runtime.act(handle.id,'resume')
    assert.equal(calls.length,0)
  }
})

test('sync bridge errors, invalid or missing replies and opt-out while pending still settle the exact invocation',async()=>{
  const {start}=fixture({turn(){throw Error('transport')}})
  assert.equal((await start().done).state,'unconfirmed')
  for(const [reply,state] of [[{text:''},'unconfirmed'],[null,'unconfirmed'],['Valid','replied']]){
    const trial=fixture()
    const handle=trial.start()
    trial.meter.enable(false)
    trial.calls[0].resolve(reply)
    const result=await handle.done
    assert.equal(result.state,state)
    assert.equal(result.sample,undefined)
    assert.deepEqual(trial.meter.read().rows,[])
  }
})
