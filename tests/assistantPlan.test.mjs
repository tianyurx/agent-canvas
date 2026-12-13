import { test } from 'node:test'
import assert from 'node:assert/strict'
import { permitted, requestText, readPlan } from '../src/assistantPlan.ts'
import { makeRuntime } from '../src/runtime.ts'
import { createInsights } from '../src/canvasInsights.ts'

const state = {available:true, nodes:6, edges:4, moved:1, offscreen:3, filtered:false, warning:false}
test('only selected built-ins see the minimum context', () => {
  const d = {...state, id:'secret', session:'secret', rawError:'secret'}
  assert.deepEqual(permitted(d), ['fit','layout'])
  assert.deepEqual(permitted({...d, nodes:0,filtered:true}), ['clear','refresh'])
  assert.doesNotMatch(requestText('diagnose','hi',d,'','secret'), /secret/)
  assert.doesNotMatch(requestText('compare','hi',d,'','counts'), /offscreen|secret/)
  assert.doesNotMatch(requestText('patch','hi',d,'','secret'), /secret|offscreen/)
  assert.match(requestText('custom','hi',d,'personal','skill'), /skill[\s\S]*personal/)
})

test('a model may only suggest an available action with no arbitrary parameters', () => {
  const plan = JSON.stringify({action:'fit',advice:'Example'})
  assert.equal(readPlan(plan,'diagnose',state).action,'fit')
  for(const k of ['compare','custom','patch'])assert.equal(readPlan(plan,k,state).action,undefined)
  for (const raw of ['<b>hello</b>', 'broken', plan + ' extra', plan.repeat(2),
    '{"action":"__proto__","advice":"test"}', '{"action":"clear","advice":"remove"}',
    '{"action":"fit","advice":"x","cmd":"anything"}','{"action":"apply","advice":"x"}']) {
    assert.deepEqual(readPlan(raw,'diagnose', state),{text:raw})
  }
})

test('managed runtime records dispatches, including forwarded errors, without retaining any message or id', async () => {
  const meter = createInsights(null, true)
  meter.enable(false)
  let fail = false
  const runtime = makeRuntime({async turn() {
    if(fail) throw {delivery:'not_sent',message:'private failure'}
    return {text:'private answer', input:10, output:20, cached:0, cacheWrite:null, model:'gpt-5.4-mini'}
  }},undefined,meter)
  const id = runtime.create({harness:'codex',model:'',title:'private'},{id:'codex',name:'Codex',installed:true,supported:true})
  const tick=()=>new Promise(resolve=>setImmediate(resolve))
  runtime.act(id,'send','private prompt')
  await tick()
  assert.deepEqual(meter.read().rows,[])
  meter.enable(true)
  runtime.act(id,'send','private second')
  await tick()
  fail=true
  runtime.act(id,'send','private forwarded','agent:private')
  await tick()
  assert.deepEqual(meter.read().rows.map(r=>[r.outcome,r.category]),[['notSent','forward'],['replied','chat']])
  assert.equal(meter.read().rows[1].input,10)
  assert.doesNotMatch(JSON.stringify(meter.read()),/private|managed:/)
})
