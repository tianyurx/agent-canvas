import test from 'node:test'
import assert from 'node:assert/strict'
import { evidence, getSnapshot, recommend, routeHold, setSnapshot } from '../src/routing.ts'
import { makeRuntime } from '../src/runtime.ts'

const model = (id, base = false) => ({ id, default: base, efforts: ['low','medium','high'] })
const models = [model('gpt-5.4', true),model('gpt-5.4-mini'),model('unpriced-mini'),model('claude-haiku-4-5')]
const info = (percent = 24) => ({ models, windows: [{ usedPercent: percent, durationMins: 300, resetsAt: null }] })
const tick = () => new Promise(resolve => setImmediate(resolve))

test('local scoring handles ordinary edits, code and risk in both languages', () => {
  setSnapshot(info())
  for (const text of ['Fix a typo','请改正错别字']) {
    assert.equal(recommend('codex', text).model, 'gpt-5.4-mini')
    assert.equal(recommend('codex', text).effort, 'low')
    assert.equal(recommend('claude', text).model, 'haiku')
    assert.equal(recommend('claude', text).effort, '')
  }
  for (const text of ['Implement a function','编写单元测试']) {
    assert.equal(recommend('codex', text).effort, 'medium')
    assert.equal(recommend('codex', text).model, 'gpt-5.4')
  }
  for (const text of ['Review authentication and data migration risks','重构鉴权模块，分析多线程并发死锁、数据丢失风险与数据库迁移回滚策略']) {
    assert.equal(recommend('codex', text).effort, 'high')
    assert.equal(recommend('claude', text).model, 'sonnet')
    assert.equal(recommend('claude', text).effort, 'high')
  }
  assert.equal(recommend('codex', 'Fix a typo', 'complex').effort, 'high')
  assert.throws(() => recommend('pi','fix'))
})

test('missing catalog and quota, exhausted, stale and unsupported levels are distinct', () => {
  setSnapshot(null)
  assert.throws(() => recommend('codex', 'Fix'), /Read models/)
  setSnapshot({ models: [{ ...model('unpriced',true), efforts:['high'] }, model('gpt-5.4-mini')], windows:[] })
  const fallback = recommend('codex','Fix')
  assert.equal(fallback.model, 'unpriced')
  assert.equal(fallback.effort, '')
  assert.equal(routeHold('codex',fallback), '')
  assert.match(routeHold('codex', fallback, getSnapshot(), Date.now()+900000), /expired/)
  setSnapshot({models,windows:[{usedPercent: 80, durationMins: 300, resetsAt: 1}]})
  assert.match(routeHold('codex'), /expired/)
  setSnapshot(info(100))
  assert.throws(() => recommend('codex','Fix'), /limit reached/)
  assert.equal(routeHold('claude'), '')
  setSnapshot(info())
  assert.match(routeHold('codex',fallback), /Pinned route/)
})

test('pin at first approval and hold a queued forward without dispatch or receipt until refreshed', async () => {
  setSnapshot(info())
  const requests = []
  const runner = makeRuntime({turn: req => new Promise(resolve => requests.push({ req, resolve })), stop: async () => {}})
  const harness = {id:'codex',name:'Codex',installed:true,supported:true,model:'optional'}
  const setup = { harness:'codex', title:'', model:'', auto:true }
  assert.throws(() => runner.create({...setup,model:'manual'},harness))
  const a = runner.create(setup,harness)
  runner.act(a,'pause')
  runner.act(a,'send','Fix a typo')
  runner.act(a,'clear')
  assert.equal(runner.read()[0].route,undefined)
  runner.act(a,'resume')
  runner.act(a,'send','Review a deadlock')
  runner.act(a,'send','Fix a typo','agent:b')
  assert.equal(requests[0].req.effort,'high')
  setSnapshot(info(100))
  requests[0].resolve({text:'Reply',input:1200,output:80,cached:400})
  await tick()
  const first = runner.read()[0]
  assert.equal(first.paused,true)
  assert.equal(first.queued,1)
  assert.equal(first.receipts.length,0)
  assert.equal(first.detail.events[1].usage.estimate,0.0033)
  runner.act(a,'resume')
  assert.equal(requests.length,1)
  setSnapshot(info())
  assert.equal(requests.length,1)
  runner.act(a,'resume')
  assert.equal(requests.length,2)
  assert.equal(requests[1].req.effort,'high')
  assert.equal(requests[1].req.model,'gpt-5.4')
  assert.deepEqual(requests[1].req.history,[{input:'Review a deadlock',output:'Reply'}])
})

test('tool cost and API estimates remain separate, incomplete telemetry never becomes zero', () => {
  const base = {input:1000,output:200,cached:100,cacheWrite:0,model:null,costUsd:null}
  const codex = raw => evidence('codex','gpt-5.4','high',raw,500)
  assert.equal(codex(base).estimate,0.005275)
  assert.equal(codex(base).costUsd,null)
  for (const patch of [{cached:1100},{cached:null},{input:NaN},{model:'unknown'},{output:-1}]) {
    assert.equal(codex({...base,...patch}).estimate,null)
  }
  const claude = raw => evidence('claude','sonnet','medium',raw,100)
  const report = {...base,model:'claude-sonnet-4-6',costUsd:0.12}
  assert.equal(claude(report).estimate,0.00603)
  assert.equal(claude({...report,cacheWrite:30}).estimate,null)
  assert.equal(claude({...report,cacheWrite:30}).costUsd,0.12)
  assert.equal(claude(base).estimate,null)
  assert.equal(evidence('ollama','gpt-5.4','',base,10).estimate,null)
})

test('translation of a quoted term alone does not trigger a costly risk escalation', () => {
  setSnapshot(info())
  assert.equal(recommend('codex','Translate "authorization" to German.').level,'routine')
  assert.equal(recommend('codex','请将“权限”翻译为英语。').level,'routine')
  assert.equal(recommend('codex','Translate "authorization" to German and implement authentication.').level,'complex')
  assert.equal(recommend('codex','请将“权限”翻译为英语。并改造鉴权接口。').level,'complex')
  assert.equal(recommend('codex','Add a keyboard shortcut.').level,'standard')
  assert.equal(recommend('codex','请分析网络分区后的订单一致性。').level,'complex')
})
