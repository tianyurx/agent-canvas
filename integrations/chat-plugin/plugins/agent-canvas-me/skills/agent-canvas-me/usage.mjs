// Time and token usage per order, read only from this computer.
// Codex and Claude Code each keep a log of every chat on the creator's computer
// (~/.codex/sessions and ~/.claude/projects). For a time window this reads the
// usage counters in those logs, never the conversation text, and returns numbers only.
import {readdirSync, readFileSync, statSync} from 'node:fs'
import {join} from 'node:path'

// USD per 1M tokens at API list prices (Dec 2026). The creator pays through their
// subscription, so this is what the same work would cost on the API: an estimate.
// in: uncached input, cached: cache read, write: cache write (Claude), out: output.
export const PRICES_AS_OF = '2026-12'
const claude = (i, o, read = i / 10) => ({in: i, cached: read, write: i * 1.25, out: o})
const openai = (i, o) => ({in: i, cached: i / 10, out: o})
export const PRICES = {
  'claude-fable-5-2': claude(8, 40, 0.2), 'claude-mythos-5-2': claude(8, 40, 0.2),
  'claude-fable-5-1': claude(10, 50), 'claude-mythos-5-1': claude(10, 50), 'claude-fable-5': claude(10, 50),
  'claude-opus-5-5': claude(4, 20, 0.2), 'claude-opus-5': claude(5, 25), 'claude-opus-4': claude(5, 25),
  'claude-sonnet-5-5': claude(2, 10, 0.1), 'claude-sonnet-5': claude(2, 10), 'claude-sonnet-4': claude(3, 15),
  'claude-haiku-5-5': claude(0.1, 0.5), 'claude-haiku-4': claude(1, 5),
  'gpt-5.5': openai(5, 30), 'gpt-5.4-mini': openai(0.75, 4.5), 'gpt-5.4': openai(1.25, 7.5),
  'gpt-5.3-codex': openai(1.75, 14), 'gpt-5.2': openai(1.75, 14),
  'gpt-5.1-codex-mini': openai(0.25, 2), 'gpt-5.1': openai(1.25, 10),
  'gpt-5-mini': openai(0.25, 2), 'gpt-5': openai(1.25, 10),
}

// Longest known prefix wins, so gpt-5.4-mini is not priced as gpt-5.4.
export function priceFor(model) {
  const m = String(model || '').toLowerCase().replace(/\[.*\]$/, '')
  let best = null
  for (const key of Object.keys(PRICES)) if (m.startsWith(key) && (!best || key.length > best.length)) best = key
  return best && PRICES[best]
}

const ACTIVE_GAP = 5 * 60 * 1000 // a pause longer than this is not counted as working time
const MAX_FILE = 300 * 1024 * 1024

function* jsonl(path) {
  let text
  try { if (statSync(path).size > MAX_FILE) return; text = readFileSync(path, 'utf8') } catch { return }
  for (const line of text.split('\n')) {
    if (!line) continue
    try { yield JSON.parse(line) } catch {}
  }
}

function files(dir, depth, since, out = []) {
  let entries
  try { entries = readdirSync(dir, {withFileTypes: true}) } catch { return out }
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory() && depth > 0) files(p, depth - 1, since, out)
    else if (e.isFile() && e.name.endsWith('.jsonl')) {
      try { if (statSync(p).mtimeMs >= since) out.push(p) } catch {}
    }
  }
  return out
}

const time = (row) => Date.parse(row.timestamp)
const blank = () => ({input: 0, cached: 0, cache_write: 0, output: 0, cost: 0, unpriced: 0, models: new Set(), times: []})

// Codex: token_count events carry the session's running total. The window's usage
// is the growth of that total; input already includes cached reads.
export function codexSession(path, from, to) {
  const s = blank()
  let cwd = null, model = null, prev = null
  for (const row of jsonl(path)) {
    const p = row.payload || {}
    if (row.type === 'session_meta' || row.type === 'turn_context') { cwd = p.cwd || cwd; model = p.model || model }
    const t = time(row)
    if (!(t <= to)) continue
    const total = row.type === 'event_msg' && p.type === 'token_count' ? p.info?.total_token_usage : null
    if (t >= from) s.times.push(t)
    if (!total || typeof total.input_tokens !== 'number') continue
    const now = {input: total.input_tokens, cached: total.cached_input_tokens || 0, output: total.output_tokens || 0}
    if (t >= from) {
      const base = prev || {input: 0, cached: 0, output: 0}
      const d = {input: Math.max(0, now.input - base.input), cached: Math.max(0, now.cached - base.cached), output: Math.max(0, now.output - base.output)}
      d.cached = Math.min(d.cached, d.input)
      s.input += d.input; s.cached += d.cached; s.output += d.output
      if (model) s.models.add(model)
      const price = priceFor(model)
      if (price) s.cost += ((d.input - d.cached) * price.in + d.cached * price.cached + d.output * price.out) / 1e6
      else s.unpriced += d.input + d.output
    }
    prev = now
  }
  return {client: 'Codex', cwd, ...s}
}

// Claude Code: each API response is logged with its usage, sometimes on several
// rows; count each request once. input_tokens excludes cache reads and writes.
export function claudeSession(path, from, to) {
  const s = blank()
  let cwd = null
  const seen = new Map()
  for (const row of jsonl(path)) {
    cwd = row.cwd || cwd
    const t = time(row)
    if (!(t >= from && t <= to)) continue
    s.times.push(t)
    const msg = row.message
    const u = row.type === 'assistant' && msg?.usage
    if (!u || typeof u.input_tokens !== 'number' || msg.model === '<synthetic>') continue
    const id = row.requestId || msg.id || `${path}:${t}`
    const r = {model: msg.model, input: u.input_tokens, cached: u.cache_read_input_tokens || 0, write: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0}
    const old = seen.get(id)
    seen.set(id, old ? {...r, output: Math.max(old.output, r.output)} : r)
  }
  for (const r of seen.values()) {
    s.input += r.input + r.cached + r.write; s.cached += r.cached; s.cache_write += r.write; s.output += r.output
    s.models.add(r.model)
    const price = priceFor(r.model)
    if (price) s.cost += (r.input * price.in + r.cached * price.cached + r.write * price.write + r.output * price.out) / 1e6
    else s.unpriced += r.input + r.output
  }
  return {client: 'Claude Code', cwd, ...s}
}

// Minutes in which the chat was busy: gaps of up to five minutes between log
// entries count, longer pauses (the creator away, waiting) do not.
export function activeMinutes(times) {
  const t = [...times].sort((a, b) => a - b)
  let ms = 0
  for (let i = 1; i < t.length; i++) { const gap = t[i] - t[i - 1]; if (gap <= ACTIVE_GAP) ms += gap }
  return Math.round(ms / 6000) / 10
}

// Usage between two times. Chats started in `cwd` are preferred, so other work on
// the computer in the same hours is left out; if none match, every chat active in
// the window is counted and `matched` says so.
export function measure({home, from, to, cwd}) {
  const since = from - 60 * 1000
  const sessions = [
    ...files(join(home, '.codex', 'sessions'), 3, since).map((p) => codexSession(p, from, to)),
    ...files(join(home, '.claude', 'projects'), 3, since).map((p) => claudeSession(p, from, to)),
  ].filter((s) => s.times.length && (s.input || s.output))
  const same = sessions.filter((s) => cwd && s.cwd === cwd)
  const used = same.length ? same : sessions
  const sum = blank()
  const clients = new Set()
  for (const s of used) {
    for (const k of ['input', 'cached', 'cache_write', 'output', 'cost', 'unpriced']) sum[k] += s[k]
    s.models.forEach((m) => sum.models.add(m)); sum.times.push(...s.times); clients.add(s.client)
  }
  return {
    minutes: Math.round((to - from) / 6000) / 10,
    active_minutes: activeMinutes(sum.times),
    tokens: {input: sum.input, cached: sum.cached, cache_write: sum.cache_write, output: sum.output, total: sum.input + sum.output},
    est_cost_usd: sum.cost || !sum.unpriced ? Math.round(sum.cost * 100) / 100 : null,
    cost_complete: !sum.unpriced,
    clients: [...clients], models: [...sum.models], chats: used.length,
    matched: !used.length ? 'none' : same.length ? 'this-folder' : 'any',
  }
}

const median = (xs) => {
  const v = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b)
  if (!v.length) return null
  const m = v.length >> 1
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) * 50) / 100
}

// Add up every work session of one order.
export function orderTotals(order) {
  const s = order.sessions || []
  const add = (f) => Math.round(s.reduce((n, x) => n + (f(x) || 0), 0) * 100) / 100
  return {
    minutes: add((x) => x.minutes), active_minutes: add((x) => x.active_minutes),
    tokens: add((x) => x.tokens?.total), est_cost_usd: s.some((x) => x.est_cost_usd != null) ? add((x) => x.est_cost_usd) : null,
    rounds: s.length,
  }
}

// Reference figures for quoting, per service, from orders already delivered.
// rate: the creator's own target per hour of their time, in the order currency.
export function quoteStats(ledger, {service, rate} = {}) {
  const orders = Object.entries(ledger.orders || {})
    .filter(([, o]) => o.sessions?.length && (!service || (o.service || '').toLowerCase() === service.toLowerCase()))
  const groups = new Map()
  for (const [id, o] of orders) {
    const key = o.service || '(no service name)'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({id, ...o, totals: orderTotals(o)})
  }
  return [...groups].map(([name, list]) => {
    const t = list.map((o) => o.totals)
    const row = {
      service: name, orders: list.length,
      median_minutes: median(t.map((x) => x.minutes)),
      median_active_minutes: median(t.map((x) => x.active_minutes)),
      median_tokens: median(t.map((x) => x.tokens)),
      median_cost_usd: median(t.map((x) => x.est_cost_usd)),
      median_rounds: median(t.map((x) => x.rounds)),
      prices_charged: [...new Set(list.map((o) => o.price && `${o.price} ${o.currency || ''}`.trim()).filter(Boolean))],
      enough_data: list.length >= 3,
    }
    if (rate > 0 && row.median_minutes != null) {
      const raw = (row.median_minutes / 60) * rate + (row.median_cost_usd || 0)
      row.reference_price = Math.max(5, Math.ceil(raw / 5) * 5)
    }
    return row
  })
}
