import test from 'node:test'
import assert from 'node:assert/strict'
import { createInsights, insightSummary, comparisons, report, usageStats } from '../src/canvasInsights.ts'

function storage() {
  return { raw: null, getItem() { return this.raw }, setItem(_, value) { this.raw = value }, removeItem() { this.raw = null } }
}
const turn = { harness: 'codex', requestedModel: 'gpt-5.4', requestedEffort: 'low', elapsedMs: 3200, outcome: 'replied', category: 'chat' }
function add(store, extra = {}) { store.finish(store.begin(), { ...turn, ...extra }) }

const disabled = '{"enabled":false}'

test('tracking starts locally without a write, disabling is durable and purging preserves the setting', () => {
  const db = storage(), store = createInsights(db)
  assert.equal(store.read().enabled, true)
  assert.equal(insightSummary(store), '')
  assert.equal(db.raw, null)
  store.finish({}, turn)
  const proof = store.begin()
  store.finish(proof, turn)
  store.finish(proof, turn)
  assert.equal(store.read().rows.length, 1)
  const pending = store.begin()
  store.purge()
  store.finish(pending, turn)
  assert.deepEqual(createInsights(db).read(), {enabled:true, rows:[], error:''})
  const another = store.begin()
  store.enable(false)
  assert.equal(db.raw, disabled)
  const reopened = createInsights(db)
  assert.deepEqual(reopened.read(), { enabled:false, rows:[], error:'' })
  assert.equal(reopened.begin(), null)
  reopened.purge()
  assert.equal(db.raw, disabled)
  store.enable(true)
  store.finish(another, turn)
  assert.equal(store.read().rows.length, 0)
  assert.equal(createInsights(db).read().enabled, true)
})

test('only allowlisted metadata survives storage and prompt, report removes fine-grained information', () => {
  const db = storage(), store = createInsights(db)
  store.enable(true)
  const secret = 'PRIVATE do this\n/Users/secret/.env'
  add(store, { harness: secret, requestedModel: secret, requestedEffort: secret, id: secret, usage: {
    model: secret, effort: secret, costUsd: 0.2412, output: 54321, text: secret,
  } })
  add(store, { harness: 'ollama', requestedModel: 'qwen3-coder:30b' })
  add(store, { harness: 'ollama', requestedModel: 'qwen2.5-coder:32b' })
  add(store, { usage: { model: 'gpt-5.4-mini' } })
  const loaded = createInsights(db)
  const summary = insightSummary(loaded)
  assert.match(summary, /qwen3-coder:30b/)
  assert.match(summary, /qwen2.5-coder:32b/)
  assert.match(summary, /gpt-5.4-mini/)
  assert.doesNotMatch(db.raw + summary, /PRIVATE|Users|secret/)
  const text = report(loaded.read().rows)
  assert.match(text, /GPT/)
  assert.doesNotMatch(text, /5\.4|PRIVATE|qwen|0\.2412|54321|codex|chat|low/)
  assert.equal(JSON.parse(text).groups[0].replies, '1–4')
})

test('latency only includes replies, ratings are editable, missing values stay unknown', () => {
  const store = createInsights(storage())
  store.enable(true)
  add(store, { usage: { input: 100, costUsd: 0.1, estimate: 0.05 } })
  add(store, { usage: { input: 0, costUsd: 0, estimate: -1 }, elapsedMs: 11000 })
  add(store, { elapsedMs: 110000, outcome: 'stopped' })
  add(store, { outcome: 'unconfirmed' })
  add(store, { outcome: 'notSent' })
  const rate = check => store.rate(store.read().rows[3], check)
  store.rate(store.read().rows[0], 'accepted')
  rate('accepted')
  const [s] = comparisons(store.read().rows)
  assert.deepEqual([s.attempts, s.replies, s.median, s.accepted, s.rework], [5, 2, 7, 1, 0])
  assert.deepEqual(usageStats(store.read().rows), {
    input: { value: 50, count: 2 }, output: null, costUsd: { value: 0.05, count: 2 }, estimate: { value: 0.05, count: 1 },
  })
  rate('rework')
  assert.match(insightSummary(store), /accepted=0 rework=1/)
  rate(null)
  assert.match(insightSummary(store), /accepted=0 rework=0/)
  add(store, { category: 'assistant' })
  add(store, { requestedEffort: 'high' })
  assert.equal(comparisons(store.read().rows).length, 3)
})

test('bounded history, no demo persistence or sample resurrection', () => {
  const db = storage(), store = createInsights(db, true)
  assert.equal(store.read().enabled, true)
  assert.match(report(store.read().rows, true), /simulated/)
  assert.ok(store.read().rows.length)
  store.purge()
  store.enable(false)
  store.enable(true)
  assert.deepEqual(store.read().rows, [])
  for (let i = 0; i < 150; i++) add(store, { elapsedMs: i * 1000 })
  assert.equal(store.read().rows.length, 120)
  assert.equal(store.read().rows.at(-1).seconds, 30)
  assert.equal(db.raw, null)
})

test('rejects corrupted persisted samples and fails closed on storage errors', () => {
  const db = storage(), store = createInsights(db)
  store.enable(true)
  add(store)
  db.raw = db.raw.replace('gpt-5.4', 'bad model')
  const restored = createInsights(db)
  assert.equal(restored.read().enabled, false)
  assert.equal(insightSummary(restored), '')
  restored.purge()
  assert.equal(db.raw, disabled)
  db.getItem = () => { throw Error('denied') }
  db.setItem = db.removeItem = db.getItem
  const denied = createInsights(db)
  assert.ok(denied.read().error)
  denied.subscribe(() => { throw Error('observer') })
  denied.enable(true)
  denied.purge()
  assert.equal(denied.begin(), null)
  assert.ok(denied.read().error)
})

test('a late reply cannot restore data removed in another window', () => {
  const db = storage(), first = createInsights(db)
  first.enable(true)
  add(first)
  const proof = first.begin()
  const second = createInsights(db)
  second.enable(false)
  first.finish(proof, turn)
  assert.equal(db.raw, disabled)
  assert.equal(first.read().enabled, false)
})

const plan = { task: 'debug', priority: 'balanced', reason: 'quota', preferred: 'claude', selected: 'codex' }

test('legacy rows and planned chats stay distinct locally but share no routing notes', () => {
  const db = storage(), store = createInsights(db)
  store.enable(true)
  add(store)
  const input = { ...plan, prompt: 'PRIVATE', note: '/Users/private' }
  add(store, { plan: input })
  input.task = 'writing'
  store.rate(store.read().rows[0], 'accepted')
  add(store, { plan: { ...plan, task: 'review' } })
  assert.doesNotMatch(db.raw, /PRIVATE|Users|writing/)
  const restored = createInsights(db)
  const rows = restored.read().rows
  assert.deepEqual(rows[1].plan, plan)
  assert.equal(rows[1].check, 'accepted')
  assert.equal('plan' in rows[2], false)
  assert.equal(comparisons(rows).length, 3)
  const plain = rows.map(({ plan, ...row }) => row)
  assert.equal(report(rows), report(plain))
  assert.equal(insightSummary(restored), insightSummary({ read: () => ({ rows: plain, enabled: true }) }))
  assert.doesNotMatch(insightSummary(restored) + report(rows), /quota|balanced|claude|debug|review/i)
  restored.enable(false)
  assert.equal(db.raw, disabled)
})

test('irrelevant plans are dropped and malformed persisted routing metadata fails closed', () => {
  const db = storage(), store = createInsights(db)
  store.enable(true)
  for (const extra of [
    { category: 'forward', plan }, { category: 'assistant', plan },
    { harness: 'ollama', plan }, { plan: { ...plan, reason: 'PRIVATE' } },
    { plan: { ...plan, task: 'PRIVATE' } },
  ]) add(store, extra)
  assert.equal(store.read().rows.length, 5)
  assert.ok(store.read().rows.every(row => !('plan' in row)))
  assert.doesNotMatch(db.raw, /PRIVATE/)
  const row = store.read().rows[0]
  for (const invalid of [null, { ...plan, raw: 'PRIVATE' }, { ...plan, priority: 'PRIVATE' }, { ...plan, selected: 'ollama' }]) {
    db.raw = JSON.stringify({ enabled: true, rows: [{ ...row, plan: invalid }] })
    const invalidStore = createInsights(db)
    assert.equal(invalidStore.read().enabled, false)
    assert.equal(invalidStore.read().rows.length, 0)
    assert.ok(invalidStore.read().error)
  }
})

test('a full history of planned attempts reloads and remains bounded', () => {
  const db = storage(), store = createInsights(db)
  store.enable(true)
  for (let i = 0; i < 125; i++) {
    add(store, { plan, elapsedMs: i * 1000, usage: {
      model: 'gpt-5.4-mini', costUsd: 0.001234567891234567, estimate: 0.001234567891234567,
      input: 1_234_567, output: 123_456,
    } })
  }
  const restored = createInsights(db)
  assert.equal(restored.read().rows.length, 120)
  assert.equal(restored.read().rows.at(-1).seconds, 5)
  assert.deepEqual(restored.read().rows[0].plan, plan)
  restored.purge()
  assert.equal(createInsights(db).read().rows.length, 0)
})

test('explicit empty opt-outs survive upgrade, stale clear requests respect another window and broken storage stays off', () => {
  const db = storage(), initial = createInsights(db)
  db.raw = JSON.stringify({ enabled: false, rows: [] })
  const loaded = createInsights(db)
  assert.equal(loaded.read().enabled, false)
  assert.equal(loaded.read().error, '')
  initial.purge()
  assert.equal(initial.read().enabled, false)
  assert.equal(createInsights(db).read().enabled, false)
  loaded.enable(true)
  add(loaded)
  assert.equal(createInsights(db).read().rows.length, 1)
  for (const raw of ['null', '', 'false', '{"enabled":false,"rows":[{}]}', '{"enabled":true,"rows":[],"prompt":"invalid"}']) {
    db.raw = raw
    const store = createInsights(db)
    store.enable(true)
    assert.equal(store.begin(), null)
    assert.ok(store.read().error)
    assert.equal(db.raw, raw)
  }
  const missing = createInsights(null)
  missing.enable(true)
  assert.ok(missing.read().error)
  assert.equal(missing.begin(), null)
  db.raw = null
  db.setItem = () => {}
  const readOnly = createInsights(db)
  add(readOnly)
  assert.ok(readOnly.read().error)
  assert.equal(readOnly.begin(), null)
  assert.deepEqual(readOnly.read().rows, [])
})
