import test from 'node:test'
import assert from 'node:assert/strict'
import { makeJournal, journalKey } from '../src/forwardJournal.ts'
import { forwardLinks, makeRuntime } from '../src/runtime.ts'

const source = 'agent:project:' + 'a'.repeat(32) + ':p1'
const stamp = {round:'b'.repeat(32), role:'work', size:1, after:[]}
const harness = {id:'claude',name:'Claude Code',installed:true,supported:true,model:'optional'}
const setup = {harness:'claude',model:'sonnet',title:'Synthetic worker'}
const plan = {
  prompt:'Review this private draft',
  record:{task:'review',selected:'claude',preferred:'claude',reason:'primary',priority:'balanced'},
  route:{model:'sonnet',effort:'medium',level:'standard',reason:'Fixture'},basis:'Offline',
}
const tick = () => new Promise(resolve => setImmediate(resolve))
function fixture() {
  let raw = null, measured = 0
  const fault = {state:'',mode:''}
  const storage = {
    getItem: () => raw,
    setItem(key, value) {
      assert.equal(key, journalKey)
      const state = JSON.parse(value).records[0]?.steps.at(-1).state
      if (fault.state === state || fault.state === '*') {
        if (fault.mode === 'throw') throw Error('non-public details')
        if (fault.mode === 'silent') return
      }
      raw = value
    },
    removeItem: () => { raw = null },
  }
  const journal = makeJournal(storage)
  const requests = []
  const runtime = makeRuntime({
    turn: request => new Promise(resolve => requests.push({request, resolve})),
    stop: async () => {},
  }, journal, {begin(){measured++}, finish(){}})
  return {fault,storage,journal,runtime,requests,measured:()=>measured,
    create:()=>runtime.create(setup,harness),links:()=>forwardLinks(runtime.read(),false)}
}

test('missing submission write never calls the provider, publishes an edge or starts a meter', async () => {
  for (const mode of ['throw','silent']) {
    const {journal,runtime,storage,requests,fault,measured,links} = fixture()
    journal.setEnabled(true)
    Object.assign(fault,{state:'Submitted',mode})
    const visible = []
    runtime.subscribe(()=>visible.push(...links()))
    const attempt = runtime.runPlanned(setup,harness,plan,source,undefined,{stamp,checked:[]})
    assert.deepEqual(await attempt.done,{state:'notSent',text:''})
    assert.equal(runtime.read()[0].note.outcome,'notSent')
    assert.equal(runtime.read()[0].busy,false)
    assert.equal(runtime.read()[0].paused,true)
    assert.equal(runtime.read()[0].started,false)
    assert.equal(runtime.assignmentIssue(source),'')
    assert.equal(measured(),0)
    assert.deepEqual(requests,[])
    assert.deepEqual(visible,[])
    assert.equal(runtime.retryDraft(attempt.token).prompt,plan.prompt)
    assert.doesNotMatch(storage.getItem(),/private draft|non-public|Synthetic worker/)
    const row = makeJournal(storage).read().records[0]
    assert.deepEqual(row.project,stamp)
    assert.equal(row.steps.at(-1).state,'Not sent')
    fault.mode = ''
    journal.retrySave()
    runtime.act(attempt.id,'resume')
    assert.equal(requests.length,0)
    const retry = runtime.runPlanned(setup,harness,plan,source,undefined,{stamp,checked:[]})
    assert.notEqual(retry.token,attempt.token)
    assert.equal(requests.length,1)
    assert.equal(requests[0].request.token,retry.token)
    requests[0].resolve('ok')
    assert.equal((await retry.done).state,'replied')
  }
})

test('a held forward rechecks storage on dequeue and a retry persists only live metadata', () => {
  const {journal,runtime,storage,requests,fault,create} = fixture()
  journal.setEnabled(true)
  const target=create()
  runtime.act(target,'pause')
  runtime.act(target,'send',plan.prompt,source)
  Object.assign(fault,{state:'*',mode:'throw'})
  runtime.act(target,'resume')
  assert.equal(runtime.read()[0].queued,0)
  assert.match(journal.read().issue,/could not be saved/)
  assert.equal(JSON.parse(storage.getItem()).records[0].steps.at(-1).state,'Queued')
  const token=journal.read().records[0].token
  assert.equal(runtime.retryDraft(token).state,'Not sent')
  journal.retrySave()
  assert.equal(requests.length,0)
  fault.mode=''
  journal.retrySave()
  assert.equal(journal.read().issue,'')
  assert.equal(JSON.parse(storage.getItem()).records[0].steps.at(-1).state,'Not sent')
  assert.equal(requests.length,0)
  journal.forget(token)
  journal.retrySave()
  assert.equal(runtime.retryDraft(token),undefined)
  assert.deepEqual(makeJournal(storage).read().records,[])
})

test('lost final receipt remains uncertain across reload, even after a delayed provider reply', async () => {
  const {journal,runtime,storage,requests,fault,create} = fixture()
  journal.setEnabled(true)
  const target = create()
  runtime.assign(target,plan.prompt,source,runtime.read()[0].at)
  assert.equal(requests.length,1)
  const durable=JSON.parse(storage.getItem()).records[0]
  assert.equal(durable.token,requests[0].request.token)
  assert.equal(durable.steps.at(-1).state,'Submitted')
  Object.assign(fault,{state:'Replied',mode:'silent'})
  requests[0].resolve('Actual provider reply')
  await tick()
  assert.equal(journal.read().records[0].steps.at(-1).state,'Replied')
  assert.match(journal.read().issue,/could not be saved/)
  const restored=makeJournal(storage)
  const next=makeRuntime({turn(){throw Error('Unexpected provider request')}},restored)
  assert.equal(restored.read().records[0].steps.at(-1).state,'Unconfirmed')
  assert.match(next.assignmentIssue(source),/Verify/)
  assert.throws(()=>next.runPlanned(setup,harness,plan,source),/Verify/)
  assert.equal(next.retryDraft(durable.token),undefined)
  assert.equal(requests.length,1)
})

test('opt-out, pre-consent and forgotten queue items stay out of storage and still run', async () => {
  for(const mode of ['off','pre-consent','forget','disable']){
    const {journal,runtime,requests,storage,fault,create} = fixture()
    const id=create()
    if (mode==='forget'||mode==='disable') journal.setEnabled(true)
    runtime.act(id,'pause')
    runtime.act(id,'send',plan.prompt,source)
    const token=journal.read().records[0].token
    if (mode==='pre-consent') journal.setEnabled(true)
    if (mode==='forget') journal.forget(token)
    if (mode==='disable') journal.setEnabled(false)
    Object.assign(fault,{state:'*',mode:'throw'})
    runtime.act(id,'resume')
    assert.equal(requests.length,1)
    requests[0].resolve('done')
    await tick()
    assert.ok(!storage.getItem()?.includes(token))
    assert.equal(runtime.read()[0].busy,false)
  }
})

test('another view removing saved history wins over a pending reply or a save retry', async () => {
  for(const retry of [false, true]){
    const {journal,runtime,requests,storage,create,fault} = fixture()
    journal.setEnabled(true)
    const id=create()
    runtime.act(id,'send',plan.prompt,source)
    if (retry) Object.assign(fault,{state:'Replied',mode:'throw'})
    if (!retry) makeJournal(storage).setEnabled(false)
    requests[0].resolve('Private delayed reply')
    await tick()
    if (retry) {
      assert.match(journal.read().issue,/could not be saved/)
      makeJournal(storage).setEnabled(false)
      fault.mode=''
    }
    journal.retrySave()
    assert.equal(journal.read().enabled,false)
    assert.match(journal.read().issue,/Saving is off/)
    assert.equal(journal.read().records[0].steps.at(-1).state,'Replied')
    assert.equal(storage.getItem(),null)
    assert.equal(requests.length,1)
    journal.setEnabled(true)
    assert.deepEqual(JSON.parse(storage.getItem()).records,[])
    assert.equal(journal.read().issue,'')
  }
})

test('losing the opted-in history while paused holds the enrolled attempt before dispatch', () => {
  const {journal,runtime,requests,storage,create,measured} = fixture()
  journal.setEnabled(true)
  const id=create()
  runtime.act(id,'pause')
  runtime.act(id,'send',plan.prompt,source)
  storage.removeItem()
  runtime.act(id,'resume')
  assert.equal(journal.read().records[0].steps.at(-1).state,'Not sent')
  assert.equal(runtime.read()[0].paused,true)
  assert.equal(journal.read().enabled,false)
  assert.equal(requests.length,0)
  assert.equal(measured(),0)
  assert.equal(storage.getItem(),null)
})

test('a missing opt-in at enqueue cannot silently turn an assignment into an unsaved send', () => {
  const {journal,runtime,storage,requests,create,measured,links}=fixture()
  journal.setEnabled(true)
  const id=create()
  storage.removeItem()
  runtime.assign(id,plan.prompt,source,runtime.read()[0].at)
  assert.equal(requests.length,0)
  assert.equal(measured(),0)
  assert.deepEqual(links(),[])
  const row=journal.read().records[0]
  assert.equal(row.steps.at(-1).state,'Not sent')
  assert.equal(runtime.retryDraft(row.token).prompt,plan.prompt)
  assert.match(runtime.assignmentIssue(source),/removed outside/)
  assert.throws(()=>runtime.runPlanned(setup,harness,plan,source),/removed outside/)
  assert.throws(()=>runtime.act(id,'send','Another brief',source),/removed outside/)
  journal.setEnabled(false)
  assert.equal(runtime.assignmentIssue(source),'')
  assert.equal(storage.getItem(),null)
  assert.equal(requests.length,0)
})

test('loss of history protects every enrolled queue item even after a fresh opt-in', () => {
  const {journal,runtime,storage,requests,create,measured}=fixture()
  journal.setEnabled(true)
  const id=create()
  runtime.act(id,'pause')
  runtime.act(id,'send',plan.prompt,source)
  runtime.act(id,'send','Second brief','agent:other')
  storage.removeItem()
  runtime.act(id,'resume')
  assert.equal(runtime.read()[0].queued,1)
  journal.setEnabled(true)
  runtime.act(id,'resume')
  assert.equal(requests.length,0)
  assert.equal(measured(),0)
  assert.deepEqual(journal.read().records.map(row=>row.steps.at(-1).state),['Not sent','Not sent'])
  assert.deepEqual(JSON.parse(storage.getItem()).records,[])
  runtime.act(id,'resume')
  runtime.act(id,'send','New approved brief',source)
  assert.equal(requests.length,1)
  assert.equal(requests[0].request.prompt,'New approved brief')
})

test('forgetting a queued record during or after a conflict cannot release the held request', () => {
  for (const action of ['forget','clear','clear-after']) {
    const {journal,runtime,storage,requests,create}=fixture()
    const id=create()
    journal.setEnabled(true)
    runtime.act(id,'pause')
    runtime.act(id,'send',plan.prompt,source)
    storage.removeItem()
    if (action==='clear-after') journal.setEnabled(true)
    if (action==='forget') journal.forget(journal.read().records[0].token)
    else journal.clear()
    assert.equal(journal.read().conflict,'removed')
    journal.setEnabled(false)
    runtime.act(id,'resume')
    assert.equal(requests.length,0)
    assert.equal(runtime.read()[0].queued,0)
    assert.deepEqual(journal.read().records,[])
  }
})

test('an external clear wins over late replies, save retries and stale window actions', async () => {
  for (const retry of [true,false]) {
    const {journal,runtime,storage,requests,create,fault}=fixture()
    const id=create()
    journal.setEnabled(true)
    runtime.act(id,'send',plan.prompt,source)
    const clear=()=>makeJournal(storage).clear()
    if (retry) Object.assign(fault,{state:'Replied',mode:'silent'})
    else clear()
    requests[0].resolve('Private reply')
    await tick()
    if (retry) {
      fault.mode=''
      clear()
    }
    journal.retrySave()
    assert.deepEqual(JSON.parse(storage.getItem()).records,[])
    assert.equal(journal.read().records[0].steps.at(-1).state,'Replied')
    assert.equal(journal.read().enabled,false)
    assert.match(journal.read().issue,/changed outside/)
    journal.forget(journal.read().records[0].token)
    journal.clear()
    journal.setEnabled(false)
    journal.setEnabled(true)
    assert.match(runtime.assignmentIssue(source),/changed outside/)
    assert.throws(()=>runtime.runPlanned(setup,harness,plan,source),/changed outside/)
    assert.deepEqual(JSON.parse(storage.getItem()).records,[])
    runtime.act(id,'send','Normal follow-up')
    assert.equal(requests.length,2)
  }
})

test('a newer unresolved receipt survives a stale resume, opt-out or first opt-in', () => {
  for (const action of ['resume','opt-out','opt-in']) {
    const {journal,runtime,storage,requests,create}=fixture()
    if(action!=='opt-in')journal.setEnabled(true)
    const id=create()
    runtime.act(id,'pause')
    if(action==='resume')runtime.act(id,'send',plan.prompt,source)
    const newer=makeJournal(storage)
    newer.setEnabled(true)
    const token='8'.repeat(32)
    for(const state of ['Queued','Submitted'])newer.record({source,token,target:'agent:managed:'+token,harness:'claude',at:42,state})
    const bytes=storage.getItem()
    if(action==='resume')runtime.act(id,'resume')
    else journal.setEnabled(action==='opt-in')
    assert.equal(requests.length,0)
    assert.equal(storage.getItem(),bytes)
    assert.match(runtime.assignmentIssue(source),/changed outside/)
    assert.equal(makeJournal(storage).read().records[0].steps.at(-1).state,'Unconfirmed')
  }
})

test('an unresolved saved journal prevents a new assignment without reserving its source', async () => {
  const {journal,runtime,create,requests} = fixture()
  journal.setEnabled(true)
  for(let n=0;n<100;n++){
    const token=n.toString(16).padStart(32,'0')
    const event={source:'agent:other',token,target:'agent:managed:'+token,harness:'claude',at:n}
    for(const state of ['Queued','Submitted','Unconfirmed'])journal.record({...event,state})
  }
  const id=create()
  assert.throws(()=>runtime.assign(id,plan.prompt,source,runtime.read()[0].at),/full of unresolved/)
  assert.throws(()=>runtime.runPlanned(setup,harness,plan,source),/full of unresolved/)
  assert.equal(runtime.assignmentIssue(source),'')
  assert.equal(runtime.read().length,1)
  assert.equal(requests.length,0)
  runtime.act(id,'send','ordinary message')
  assert.equal(requests.length,1)
  requests[0].resolve('ok')
  await tick()
  journal.forget(journal.read().records[3].token)
  runtime.assign(id,plan.prompt,source,runtime.read()[0].at)
  assert.equal(requests.length,2)
  requests[1].resolve('done')
  await tick()
})
