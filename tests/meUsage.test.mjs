import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, parse} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {measure, priceFor, activeMinutes, quoteStats, orderTotals} from '../integrations/chat-plugin/plugins/agent-canvas-me/skills/agent-canvas-me/usage.mjs'

const ME = fileURLToPath(new URL('../integrations/chat-plugin/plugins/agent-canvas-me/skills/agent-canvas-me/me.mjs', import.meta.url))
// The folder the script is started in: / here, the drive root on Windows.
const ROOT = parse(process.cwd()).root
const T0 = Math.floor(Date.now() / 60000) * 60000 - 2 * 3600000 // files are written now, after the window
const at = (min) => new Date(T0 + min * 60000).toISOString()
const lines = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n'

function fixture(cwd) {
  const home = mkdtempSync(join(tmpdir(), 'me-usage-'))
  const day = join(home, '.codex', 'sessions', '2026', '12', '18')
  mkdirSync(day, {recursive: true})
  const tc = (min, input, cached, output) => ({timestamp: at(min), type: 'event_msg', payload: {type: 'token_count', info: {total_token_usage: {input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output}}}})
  writeFileSync(join(day, 'rollout-a.jsonl'), lines([
    {timestamp: at(-30), type: 'session_meta', payload: {id: 'a', cwd}},
    {timestamp: at(-30), type: 'turn_context', payload: {cwd, model: 'gpt-5.5'}},
    tc(-20, 1000, 0, 100), // before the window: the baseline
    {timestamp: at(1), type: 'response_item', payload: {type: 'message', role: 'user', content: [{type: 'input_text', text: 'secret order text'}]}},
    tc(2, 11000, 8000, 600),
    tc(4, 21000, 16000, 1100),
    tc(90, 99000, 0, 9000), // after the window
  ]))
  writeFileSync(join(day, 'rollout-other.jsonl'), lines([
    {timestamp: at(-5), type: 'session_meta', payload: {id: 'b', cwd: '/somewhere/else'}},
    {timestamp: at(-5), type: 'turn_context', payload: {model: 'gpt-5.5'}},
    tc(3, 50000, 0, 5000),
  ]))
  const proj = join(home, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'))
  mkdirSync(proj, {recursive: true})
  const usage = {input_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 400, output_tokens: 300}
  writeFileSync(join(proj, 's1.jsonl'), lines([
    {timestamp: at(5), cwd, type: 'user', message: {role: 'user', content: 'secret'}},
    // one request logged on two rows: count it once
    {timestamp: at(6), cwd, type: 'assistant', requestId: 'r1', message: {id: 'm1', model: 'claude-opus-5-5', usage: {...usage, output_tokens: 10}}},
    {timestamp: at(6), cwd, type: 'assistant', requestId: 'r1', message: {id: 'm1', model: 'claude-opus-5-5', usage}},
    {timestamp: at(8), cwd, type: 'assistant', requestId: 'r2', message: {id: 'm2', model: '<synthetic>', usage}},
  ]))
  return home
}

test('measures only the window, only this folder, counts each Claude request once', () => {
  const cwd = '/Users/demo/程序开发/orders'
  const home = fixture(cwd)
  const m = measure({home, from: T0, to: T0 + 10 * 60000, cwd})
  assert.equal(m.matched, 'this-folder')
  assert.deepEqual(m.clients.sort(), ['Claude Code', 'Codex'])
  // Codex: 21000-1000 input (16000 cached), 1000 output. Claude: 2500 input (2000 cached, 400 written), 300 output.
  assert.deepEqual(m.tokens, {input: 22500, cached: 18000, cache_write: 400, output: 1300, total: 23800})
  const codex = ((20000 - 16000) * 5 + 16000 * 0.5 + 1000 * 30) / 1e6
  const claude = (100 * 4 + 2000 * 0.2 + 400 * 5 + 300 * 20) / 1e6
  assert.equal(m.est_cost_usd, Math.round((codex + claude) * 100) / 100)
  assert.equal(m.minutes, 10)
  assert.equal(m.active_minutes, 7) // 1→2→4→5→6→8, every gap under five minutes
  assert.ok(!JSON.stringify(m).includes('secret'))
  const any = measure({home, from: T0, to: T0 + 10 * 60000, cwd: '/not/used'})
  assert.equal(any.matched, 'any')
  assert.equal(any.chats, 3)
})

test('prices pick the most specific model and unknown models stay unpriced', () => {
  assert.equal(priceFor('gpt-5.4-mini').out, 4.5)
  assert.equal(priceFor('gpt-5.4').out, 7.5)
  assert.equal(priceFor('claude-opus-5-5[1m]').in, 4)
  assert.equal(priceFor('some-new-model'), null)
  assert.equal(activeMinutes([0, 60000, 60000 + 20 * 60000]), 1)
})

test('quote figures per service, with a reference price once a rate is given', () => {
  const s = (minutes, cost) => ({minutes, active_minutes: minutes / 2, tokens: {total: 1000}, est_cost_usd: cost})
  const ledger = {orders: {
    a: {service: 'SEO audit', price: '59', currency: 'USD', sessions: [s(30, 1), s(10, 0.5)]},
    b: {service: 'SEO audit', price: '59', currency: 'USD', sessions: [s(50, 2)]},
    c: {service: 'seo audit', sessions: [s(60, 3)]},
    d: {service: 'Resume', open: {started: 0}},
  }}
  assert.equal(orderTotals(ledger.orders.a).rounds, 2)
  const [row] = quoteStats(ledger, {service: 'SEO audit', rate: 60})
  assert.equal(row.orders, 2)
  assert.equal(row.median_minutes, 45)
  assert.equal(row.reference_price, 50) // 45 min at 60/h + $1.75 model cost, rounded up to 5
  assert.equal(row.enough_data, false)
  assert.deepEqual(row.prices_charged, ['59 USD'])
})

function run(args, {home, config, port, input}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [ME, ...args], {cwd: ROOT, env: {...process.env, HOME: home, USERPROFILE: home, ME_CONFIG_DIR: config, ME_SYNC_BASE: `http://127.0.0.1:${port}`, ME_NO_BROWSER: '1'}})
    let out = '', err = ''
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d))
    p.on('close', (code) => resolve({code, out, err}))
    p.stdin.end(input || '')
  })
}

test('asks for consent, then the delivery draft stops the clock and sends numbers only', async () => {
  const id = '11111111-2222-3333-4444-555555555555'
  const posted = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      posted.push({url: req.url, body: body ? JSON.parse(body) : null})
      res.setHeader('Content-Type', 'application/json')
      if (req.url === '/me/api/orders/') return res.end(JSON.stringify({payments: true, to_deliver: [{id, service: {title: 'SEO audit', price: '59', currency: 'USD'}}]}))
      if (req.url === `/me/api/orders/${id}/draft/`) { res.statusCode = 201; return res.end(JSON.stringify({review: 'http://x/me/'})) }
      if (req.url === `/me/api/orders/${id}/usage/`) { res.statusCode = 201; return res.end('{}') }
      res.statusCode = 404; res.end('{}')
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const home = fixture(ROOT)
  const config = mkdtempSync(join(tmpdir(), 'me-config-'))
  writeFileSync(join(config, 'link-local.json'), JSON.stringify({token: 't'}))
  const ctx = {home, config, port}
  try {
    const first = await run(['start', id], ctx)
    assert.equal(first.code, 5, first.err)
    assert.match(first.err, /never the chat text/)
    assert.equal((await run(['track-consent', 'yes'], ctx)).code, 0)
    const started = await run(['start', id], ctx)
    assert.match(started.out, /Clock started for this order \(SEO audit\)/)
    const draft = await run(['delivery-draft'], {...ctx, input: JSON.stringify({id, draft: 'Here is your audit.'})})
    assert.equal(draft.code, 0, draft.err)
    assert.match(draft.out, /Tracked this round/)
    assert.match(draft.out, /saved on the order/)
    const sent = posted.find((p) => p.url.endsWith('/usage/')).body
    assert.deepEqual(Object.keys(sent).sort(), ['active_minutes', 'clients', 'est_cost_usd', 'minutes', 'models', 'prices_as_of', 'rounds', 'tokens'])
    const ledger = JSON.parse(readFileSync(join(config, 'usage-local.json'), 'utf8'))
    assert.equal(ledger.orders[id].service, 'SEO audit')
    assert.equal(ledger.orders[id].sessions.length, 1)
    assert.equal(ledger.orders[id].open, undefined)
    assert.ok(!readFileSync(join(config, 'usage-local.json'), 'utf8').includes('secret'))
    const stats = await run(['quote-stats', '--rate', '40'], ctx)
    assert.match(stats.out, /"service": "SEO audit"/)
    assert.equal((await run(['track-consent', 'no'], ctx)).code, 0)
    assert.match((await run(['start', id], ctx)).out, /tracking is off/)
    assert.ok(existsSync(join(config, 'usage-local.json')))
  } finally { server.close() }
})
