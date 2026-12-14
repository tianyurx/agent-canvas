import test from 'node:test'
import assert from 'node:assert/strict'
import { makeRuntime, forwardLinks } from '../src/runtime.ts'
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
