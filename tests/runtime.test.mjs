import test from 'node:test'
import assert from 'node:assert/strict'
import { makeRuntime, forwardLinks } from '../src/runtime.ts'
import { nodeMode, setNodeMode } from '../src/agentMode.ts'
import { readFileSync } from 'node:fs'
const tick = () => new Promise(resolve => setImmediate(resolve))
function fixture() {
  const requests = [], stops = []
  const runtime = makeRuntime({
    turn: req => new Promise((resolve, reject) => { requests.push({req, resolve, reject}) }),
    stop: async (node, token) => { stops.push([node,token]) }
  })
  const add = () => runtime.create({ harness:'codex', title:'Same name', model:'' },
    {id:'codex',name:'Codex',installed:true,model:'optional',supported:true})
  return {requests,stops,runtime,add}
}

test('all enabled clients prefer Agent, and explicit restrictions cannot be upgraded',()=>{
  const clients=JSON.parse(readFileSync(new URL('../src/harnesses.json',import.meta.url),'utf8'))
  for(const {id} of clients.filter(c=>c.supported)){
    assert.equal(nodeMode('new',id),'agent',id)
  }
  assert.throws(()=>setNodeMode('new','ollama','agent',true))
  assert.throws(()=>setNodeMode('review','codex','agent',true))
  assert.equal(nodeMode('review','claude',true),'chat')
})
test('managed mode is captured per queued item, per node, and cannot upgrade a reviewer',async()=>{
  const {runtime,requests,add}=fixture()
  const id=add()
  runtime.act(id,'pause')
  runtime.act(id,'send','first')
  setNodeMode(id,'codex','read')
  runtime.act(id,'send','second')
  setNodeMode(id,'codex','agent')
  runtime.act(id,'resume')
  assert.equal(requests[0].req.mode,'agent')
  requests[0].resolve('done')
  await tick()
  assert.equal(requests[1].req.mode,'read')
  requests[1].resolve('done')
  const reviewer=runtime.create({title:'review',harness:'codex',model:'',restricted:true},
    {id:'codex',name:'Codex',installed:true,model:'optional',supported:true})
  runtime.act(reviewer,'send','review')
  assert.equal(requests[2].req.mode,'read')
  requests[2].resolve('done')
  await tick()
})

test('same-name conversations cannot exchange context, stops or results', async () => {
  const { requests, stops, runtime, add } = fixture()
  const a = add(), b = add()
  runtime.act(a, 'send', 'A private')
  runtime.act(b, 'send', 'B private')
  assert.throws(() => runtime.act(a, 'send', 'A private'))
  runtime.act(b, 'stop')
  assert.deepEqual(stops, [[b,requests[1].req.token]])
  requests[1].reject(Error('Unknown response'))
  requests[0].resolve('A only')
  await tick()
  assert.equal(runtime.read()[1].paused, true)
  runtime.act(a,'send','Next')
  assert.deepEqual(requests[2].req.history, [{input:'A private',output:'A only'}])
  runtime.act(b,'send','After disconnect')
  assert.equal(requests.length,3)
  runtime.act(b,'resume')
  assert.deepEqual(requests[3].req.history, [])
  assert.equal(requests[3].req.prompt, 'After disconnect')
})

test('an early stop holds the queue even if a confirmed reply wins the race', async () => {
  for (const replied of [false, true]) {
    const {requests, stops, runtime, add} = fixture()
    const id = add()
    runtime.act(id, 'send', 'first', 'agent:original')
    runtime.act(id, 'send', 'second')
    runtime.act(id, 'stop')
    await tick()
    assert.deepEqual(stops, [[id,requests[0].req.token]])
    assert.equal(runtime.read()[0].stopping, true)
    assert.equal(runtime.journal.read().records[0].steps.at(-1).state, 'Submitted')
    if (replied) requests[0].resolve('confirmed')
    else requests[0].reject({delivery:'not_sent',message:'Stopped before sending a prompt.'})
    await tick()
    assert.equal(runtime.journal.read().records[0].steps.at(-1).state, replied ? 'Replied' : 'Not sent')
    assert.equal(runtime.read()[0].paused, true)
    assert.equal(requests.length,1)
    runtime.act(id,'resume')
    assert.equal(requests[1].req.prompt, 'second')
    assert.deepEqual(requests[1].req.history, replied ? [{input:'first',output:'confirmed'}] : [])
    requests[1].resolve('done')
    await tick()
  }
})

test('paused queue never starts automatically and a cleared forward leaves no traffic', async () => {
  const { requests, runtime, add } = fixture()
  const id = add()
  runtime.act(id,'send','turn')
  runtime.act(id,'pause')
  runtime.act(id,'send','drop this','agent:source')
  requests[0].resolve('ok')
  await tick()
  assert.equal(requests.length,1)
  runtime.act(id,'clear')
  runtime.act(id,'resume')
  assert.equal(requests.length,1)
  assert.deepEqual(forwardLinks(runtime.read(),false),[])
  assert.throws(() => runtime.act(id, 'send','x','agent:'+id))
})

test('forward receipts distinguish attempt, response and uncertain delivery without retaining text', async () => {
  const { requests, runtime, add } = fixture()
  const id = add()
  const link = () => forwardLinks(runtime.read(),false)[0]
  runtime.act(id,'send','personal content','agent:child')
  assert.equal(link().timeline[0].state, 'Submitted')
  runtime.act(id,'send','second','agent:child')
  assert.equal(link().count,1)
  requests[0].resolve('private reply')
  await tick()
  requests[1].reject(Error('Lost'))
  await tick()
  assert.deepEqual(link().timeline.map(r=>r.state),['Replied','Unconfirmed'])
  assert.equal(link().target,'agent:'+id)
  assert.doesNotMatch(JSON.stringify(link()),/personal content|private reply/)
})

test('creation without a detected adapter cannot launch a worker', () => {
  const {runtime, requests} = fixture()
  const setup={harness:'codex',title:'',model:'--shell'}
  for(const installed of [true,false]) {
    assert.throws(() => runtime.create(setup,{id:'codex',model:'optional',installed,supported:true}))
  }
  assert.deepEqual(requests, [])
})

test('a Stop request does not turn an unknown outcome into proof of termination', async () => {
  for (const [delivery, expected] of [['unknown','Unconfirmed'], ['stopped','Stopped'],
    ['canceled','Canceled'], ['not_sent','Not sent'], [undefined,'Unconfirmed']]) {
    const { requests, runtime, add } = fixture()
    const id = add()
    runtime.act(id,'send','approved brief','agent:s:123')
    runtime.act(id,'stop')
    requests[0].reject(delivery ? { delivery, message:'provider error' } : Error('Canceled'))
    await tick()
    const record = runtime.journal.read().records[0]
    assert.deepEqual(record.steps.map(row=>row.state), ['Queued','Submitted',expected])
    assert.equal(forwardLinks(runtime.read(), false).length, delivery==='not_sent' ? 0 : 1)
    assert.equal(runtime.read()[0].paused, true)
    assert.equal(runtime.retryDraft(record.token).prompt, 'approved brief')
    assert.doesNotMatch(JSON.stringify(record),/approved brief|provider error/)
    runtime.journal.forget(record.token)
    assert.equal(runtime.retryDraft(record.token), undefined)
    assert.equal(forwardLinks(runtime.read(), false).length, 0)
    assert.equal(requests.length, 1)
  }
})

test('forgetting an active forward is final even if its reply arrives late', async () => {
  const { requests, runtime, add } = fixture()
  const a = add(), b = add()
  runtime.act(a,'send','first','agent:source')
  runtime.act(b,'send','second','agent:source')
  runtime.journal.forget(requests[0].req.token)
  requests[1].resolve('B')
  requests[0].resolve('A')
  await tick()
  assert.deepEqual(forwardLinks(runtime.read(), false).map(link => link.target), ['agent:' + b])
  assert.equal(runtime.journal.read().records.length, 1)
  assert.deepEqual(runtime.read().map(row=>row.detail.events.at(-1).text), ['A','B'])
  runtime.journal.clear()
  assert.deepEqual(forwardLinks(runtime.read(), false), [])
})

test('a fresh brief replaces only successful context, and a paused queue cannot silently replay it', async () => {
  const { requests, runtime, add } = fixture()
  const id = add()
  runtime.act(id,'send','private')
  requests[0].resolve('old')
  await tick()
  assert.throws(() => runtime.act(id,'send','invalid','agent:/private/path'))
  runtime.act(id,'send','incomplete','agent:source','auto',true)
  assert.deepEqual(requests[1].req.history, [])
  requests[1].resolve({ text:' ' })
  await tick()
  assert.equal(runtime.journal.read().records[0].steps.at(-1).state, 'Unconfirmed')
  runtime.act(id,'send','with history','agent:source','auto',false)
  assert.equal(requests.length, 2)
  runtime.act(id,'resume')
  assert.deepEqual(requests[2].req.history,[{input:'private',output:'old'}])
  runtime.act(id,'send','new brief','agent:source','auto',true)
  requests[2].resolve('another')
  await tick()
  assert.deepEqual(requests[3].req.history, [])
  requests[3].resolve('done')
  await tick()
  runtime.act(id,'send','continue')
  assert.deepEqual(requests[4].req.history,[{input:'new brief',output:'done'}])
})

test('synchronous bridge failure pauses dispatch and cannot confirm delivery', () => {
  const runtime = makeRuntime({ turn() { throw Error('lost') }, stop:async () => {} })
  const id = runtime.create({harness:'codex',title:'',model:''},{id:'codex',name:'Codex',installed:true,supported:true})
  runtime.act(id,'send','brief','agent:source')
  assert.equal(runtime.read()[0].paused, true)
  assert.equal(runtime.read()[0].busy, false)
  assert.equal(runtime.journal.read().records[0].steps.at(-1).state, 'Unconfirmed')
})

test('a live receipt stops exactly one same-name worker and cannot stop its next turn', async () => {
  const {requests, stops, runtime, add} = fixture()
  const a = add(), b = add()
  for (const id of [a,b]) runtime.act(id,'send','same text','agent:origin')
  runtime.act(a,'send','follow-up')
  const [other, receipt] = runtime.journal.read().records
  assert.equal(runtime.forwardControl({...receipt}), undefined)
  assert.equal(runtime.forwardControl({...receipt, target:other.target}), undefined)
  const control = runtime.forwardControl(receipt)
  assert.equal(control.kind, 'stop')
  assert.equal(control.run(), true)
  assert.equal(control.run(), false)
  assert.equal(runtime.forwardControl(receipt).stopping, true)
  assert.deepEqual(stops, [[a,requests[0].req.token]])
  assert.equal(runtime.read()[1].paused, false)
  requests[0].resolve('already completed')
  await tick()
  assert.equal(runtime.journal.read().records[1].steps.at(-1).state,'Replied')
  assert.equal(requests.length,2)
  runtime.act(a,'resume')
  assert.equal(requests[2].req.prompt,'follow-up')
  assert.equal(control.run(),false)
  assert.equal(runtime.forwardControl(receipt),undefined)
  assert.equal(stops.length,1)
  assert.equal(runtime.read()[0].paused,false)
})

test('withdrawing a queued forward leaves its neighbors ordered and holds later work for review', async () => {
  const {requests, stops, runtime, add} = fixture()
  const id = add()
  runtime.act(id,'send','running','agent:first')
  runtime.act(id,'send','earlier')
  runtime.act(id,'send','a private draft','agent:middle')
  runtime.act(id,'send','later','agent:end')
  const [last, middle, first] = runtime.journal.read().records
  const control = runtime.forwardControl(middle)
  assert.equal(control.kind,'withdraw')
  assert.equal(control.position,2)
  assert.equal(control.prompt,'a private draft')
  assert.equal(control.run(),true)
  assert.equal(control.run(),false)
  assert.equal(runtime.forwardControl(middle),undefined)
  assert.equal(runtime.forwardControl(last).position,2)
  assert.equal(runtime.forwardControl(first).stopping,false)
  assert.equal(runtime.read()[0].queued,2)
  assert.equal(runtime.read()[0].paused,true)
  const rows = runtime.journal.read().records
  assert.deepEqual(rows.map(r=>r.steps.map(step=>step.state).join('/')),['Queued','Queued/Cleared','Queued/Submitted'])
  assert.doesNotMatch(JSON.stringify(rows), /private draft/)
  assert.deepEqual(runtime.retryDraft(middle.token), {source:'agent:middle', target:id, prompt:'a private draft', state:'Cleared'})
  requests[0].resolve('first answer')
  await tick()
  assert.equal(requests.length,1)
  runtime.act(id,'resume')
  requests[1].resolve('second answer')
  await tick()
  assert.deepEqual(requests.map(r=>r.req.prompt),['running','earlier','later'])
  assert.doesNotMatch(JSON.stringify(requests),/private draft/)
  assert.deepEqual(stops,[])
  runtime.journal.forget(middle.token)
  assert.equal(runtime.retryDraft(middle.token),undefined)
})

test('a stale queue button cannot turn into a stop and a forgotten receipt loses control',async()=>{
  const {requests, stops, runtime, add} = fixture()
  const id = add()
  runtime.act(id,'pause')
  runtime.act(id,'send','first','agent:source')
  const pending = runtime.forwardControl(runtime.journal.read().records[0])
  runtime.act(id,'resume')
  assert.equal(pending.run(),false)
  const receipt = runtime.journal.read().records[0]
  const live = runtime.forwardControl(receipt)
  runtime.journal.forget(receipt.token)
  assert.equal(live.run(),false)
  assert.equal(runtime.forwardControl(receipt),undefined)
  assert.equal(runtime.read()[0].paused,false)
  assert.equal(stops.length,0)
  requests[0].resolve('done')
  await tick()
  assert.equal(runtime.journal.read().records.length,0)
})

test('withdrawal of the final pending turn releases the unused model choice without resuming',()=>{
  const {runtime,requests} = fixture()
  const id=runtime.create({harness:'ollama',model:'',title:'Local',choices:{harness:'ollama',models:['model:latest']}},
    {id:'ollama',name:'Local',installed:true,supported:true,model:'required'})
  runtime.act(id,'pause')
  runtime.act(id,'send','sample','agent:review')
  assert.equal(runtime.read()[0].model,'model:latest')
  assert.equal(runtime.forwardControl(runtime.journal.read().records[0]).run(),true)
  assert.equal(runtime.read()[0].model,'')
  assert.equal(runtime.read()[0].route,undefined)
  assert.equal(runtime.read()[0].paused,true)
  assert.equal(runtime.read()[0].queued,0)
  assert.equal(requests.length,0)
})

test('failed stop can be retried only while the same receipt is live',async()=>{
  let fail, count=0
  const runtime=makeRuntime({turn:()=>new Promise((_,reject)=>{fail=reject}),
    stop:async()=>{if(++count===1)throw Error('unavailable')}})
  const id=runtime.create({harness:'codex',title:'',model:''},{id:'codex',name:'Codex',installed:true,supported:true})
  runtime.act(id,'send','message','agent:source')
  const receipt=runtime.journal.read().records[0]
  assert.equal(runtime.forwardControl(receipt).run(),true)
  await tick()
  assert.equal(runtime.forwardControl(receipt).retry,true)
  assert.equal(runtime.forwardControl(receipt).run(),true)
  fail({delivery:'stopped', message:'No remote acknowledgment'})
  await tick()
  assert.equal(runtime.forwardControl(receipt),undefined)
  assert.equal(runtime.journal.read().records[0].steps.at(-1).state,'Stopped')
  assert.equal(count,2)
})
