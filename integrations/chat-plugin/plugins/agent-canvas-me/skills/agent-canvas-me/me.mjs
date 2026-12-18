#!/usr/bin/env node
// Agent Canvas Me helper. Node 18+, no dependencies.
//   node me.mjs connect [--client Codex] [--wait 90]   open the browser, creator clicks Allow, token saved locally
//   node me.mjs status                account, page state, messages waiting
//   node me.mjs push    < {"confirmed":true,"draft":{...}}   replace the private draft, get a private preview link
//   node me.mjs preview               a fresh private preview link to the draft (no login needed, 30 minutes)
//   node me.mjs publish < {"creator_said_yes":true}   publish the draft, only after the creator said yes in this chat
//   node me.mjs withdraw < {"creator_said_yes":true}  take the page offline, same rule
//   node me.mjs inbox                 messages waiting for a reply
//   node me.mjs reply-draft < {"id":"...","draft":"...","quote":{...}}  save a reply (and quote) draft for the creator to send
//   node me.mjs orders                paid orders waiting for delivery, and order messages waiting for a reply
//   node me.mjs delivery-draft < {"id":"...","draft":"..."}   save a delivery draft for the creator to deliver
//   node me.mjs order-reply-draft < {"id":"...","draft":"..."}   save a reply to a buyer's order message for the creator to send
//   node me.mjs profile               this member's optional buyer profile (seen only by creators they message or order from)
//   node me.mjs profile-set < {"confirmed":true,"profile":{...}}   save it, after the member agreed to every field
//   node me.mjs track-consent [yes|no]   ask once: may this computer track time and tokens per order
//   node me.mjs start <order id> [--service "..."] [--price 49 --currency USD]   start the clock on one order
//   node me.mjs usage [<order id>]    time, tokens and estimated model cost kept for orders
//   node me.mjs quote-stats [--service "..."] [--rate 40]   reference figures for quoting, from past orders
//   node me.mjs open [studio|preview|inbox|public|orders]   (default studio)
//   node me.mjs disconnect            forget the local token
// It publishes or withdraws the page only after the creator says yes in the chat. It never sends anything to a
// visitor and never delivers an order: the creator does that in the browser.
import {readFileSync, writeFileSync, mkdirSync, rmSync, existsSync} from 'node:fs'
import {homedir, platform} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {check} from './check.mjs'
import {measure, orderTotals, quoteStats, PRICES_AS_OF} from './usage.mjs'

const BASE = 'https://canvas.playrill.app'
// Test hook: only a loopback service can replace the public address.
const env = process.env.ME_SYNC_BASE
const base = env && /^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(env) ? env : BASE
const dir = process.env.ME_CONFIG_DIR || join(homedir(), '.config', 'agent-canvas-me')
const file = join(dir, base === BASE ? 'link.json' : 'link-local.json')
const ledgerFile = join(dir, base === BASE ? 'usage.json' : 'usage-local.json')
const [cmd, ...args] = process.argv.slice(2)
const out = (o) => console.log(typeof o === 'string' ? o : JSON.stringify(o, null, 2))
const die = (msg, code = 1) => { console.error(msg); process.exit(code) }
const load = () => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return {} } }
const save = (o) => { mkdirSync(dir, {recursive: true, mode: 0o700}); writeFileSync(file, JSON.stringify(o), {mode: 0o600}) }
const stdin = () => { try { return JSON.parse(readFileSync(0, 'utf8')) } catch { die('Expected JSON on stdin.', 2) } }
const loadLedger = () => { try { return JSON.parse(readFileSync(ledgerFile, 'utf8')) } catch { return {orders: {}} } }
const saveLedger = (o) => { mkdirSync(dir, {recursive: true, mode: 0o700}); writeFileSync(ledgerFile, JSON.stringify(o, null, 1), {mode: 0o600}) }
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const ORDER_ID = /^[0-9a-f-]{36}$/
const CONSENT_ASK = 'ASK THE CREATOR FIRST (once, in their language): "Can I keep track of how long each order takes and how many tokens it uses? I read only the usage numbers from the Codex / Claude Code logs on this computer, never the chat text. The totals stay on this computer and are saved on the order in your account, so later I can suggest prices and show buyers a typical delivery time." Then run track-consent yes or track-consent no with their answer, and run start again.'

// Close the open work session on an order: measure it and keep the numbers.
async function finishTracking(id) {
  const led = loadLedger()
  const o = led.orders?.[id]
  if (!led.consent || !o?.open) return
  const to = Date.now()
  const m = measure({home: homedir(), from: o.open.started, to, cwd: o.open.cwd})
  o.sessions = [...(o.sessions || []), {started: new Date(o.open.started).toISOString(), ended: new Date(to).toISOString(), ...m}]
  delete o.open
  saveLedger(led)
  const t = orderTotals(o)
  const cost = t.est_cost_usd == null ? 'model cost unknown' : `about $${t.est_cost_usd} at API prices`
  out(`Tracked this round: ${m.minutes} min (${m.active_minutes} min of chat activity), ${m.tokens.total} tokens${m.matched === 'any' ? ' (other chats active in those hours may be included)' : ''}. Order total so far: ${t.minutes} min, ${t.tokens} tokens, ${cost}, ${t.rounds} round(s).`)
  const r = await api(`/me/api/orders/${id}/usage/`, {method: 'POST', body: {minutes: t.minutes, active_minutes: t.active_minutes, tokens: t.tokens, est_cost_usd: t.est_cost_usd, rounds: t.rounds, clients: m.clients, models: m.models, prices_as_of: PRICES_AS_OF}}).catch(() => ({status: 0}))
  if (r.status === 201 || r.status === 200) { o.uploaded = true; saveLedger(led); out('The totals (numbers only) were saved on the order in your account.') }
  else out('The totals are kept on this computer; the site does not store them on the order yet.')
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function browse(url) {
  if (!url.startsWith(base + '/me/') || process.env.ME_NO_BROWSER) return
  const [c, a] = platform() === 'darwin' ? ['open', [url]] : platform() === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]]
  try { spawn(c, a, {stdio: 'ignore', detached: true}).unref() } catch {}
}

async function call(path, {method = 'GET', body, token} = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = 'Bearer ' + token
  const res = await fetch(base + path, {method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(20000)})
  let data = {}
  try { data = await res.json() } catch {}
  return {status: res.status, data}
}

async function api(path, opts = {}) {
  const {token} = load()
  if (!token) die('Not connected yet. Run: node me.mjs connect', 4)
  const r = await call(path, {...opts, token})
  if (r.status === 401) { const s = load(); delete s.token; save(s); die('The connection expired or was removed in the studio. Run: node me.mjs connect', 4) }
  return r
}

async function connect() {
  const wait = Math.max(10, Math.min(600, Number(args[args.indexOf('--wait') + 1]) || 90)) * 1000
  let s = load()
  if (s.token && (await call('/me/api/me/', {token: s.token})).status === 200) { out('Already connected.'); return summary() }
  if (!s.pending || s.pending.expires < Date.now()) {
    const i = args.indexOf('--client')
    const client = (i >= 0 && args[i + 1]) || process.env.ME_CLIENT || 'AI app'
    const r = await call('/me/link/start/', {method: 'POST', body: {client}})
    if (r.status !== 200) die(`Could not start (${r.status}). Try again in a few minutes.`)
    s = {pending: {device: r.data.device_code, code: r.data.user_code, url: r.data.verification_uri_complete, interval: r.data.interval, expires: Date.now() + r.data.expires_in * 1000}}
    save(s)
    browse(s.pending.url)
    out(`Opened your browser. Log in if asked (email, Google or Apple), check the code ${s.pending.code} and click Allow.\nIf no browser opened, visit ${s.pending.url}`)
  } else out(`Still waiting for you to click Allow for code ${s.pending.code} at ${s.pending.url}`)
  const end = Date.now() + wait
  let gap = (s.pending.interval || 5) * 1000
  while (Date.now() < end) {
    await sleep(gap)
    const r = await call('/me/link/token/', {method: 'POST', body: {device_code: s.pending.device}})
    if (r.status === 200) { save({token: r.data.access_token}); out('Connected.'); return summary() }
    const e = r.data.error
    if (e === 'authorization_pending') continue
    if (e === 'slow_down') { gap += 2000; continue }
    save({})
    die(e === 'access_denied' ? 'The creator clicked Deny. Nothing was connected.' : 'The code expired. Run connect again.')
  }
  die(`Not allowed yet. Once you have clicked Allow, run: node me.mjs connect`, 3)
}

// What the chat should do next, from the account state. Printed after connect and status.
function next(d) {
  if (d.order_messages_waiting) return `NEXT: ${d.order_messages_waiting} buyer message(s) on paid orders are waiting for a reply. Tell the creator so in one line, then follow step 6 of the skill: run orders, read the messages, and draft replies (and any updated deliveries) for the creator to check and send.`
  if (d.orders_to_deliver) return `NEXT: ${d.orders_to_deliver} paid order(s) are waiting for delivery. Tell the creator so in one line, then start step 6 of the skill right away: run orders, read each request, make the deliverable, self-check it, and save it as a delivery draft for the creator to check and deliver.`
  if (!d.draft) return 'NEXT: This account has no page yet. Do not just link the studio and do not ask a list of questions first: write a complete first draft now (step 1 of the skill: from this chat, an earlier draft and what you already know about the creator), check it, show it, and ask whether to save it as their private draft.'
  if (d.waiting) return `NEXT (say this to the creator now, in their language): "${d.waiting} message(s) are waiting for a reply. Want me to prepare replies?" Then follow step 5 of the skill.`
  if (!d.published) return `NEXT (say this to the creator now): "Your page draft isn't published yet. Want me to go through it with you and publish it?" Run preview for a private link they can open without logging in; publish only after their clear yes.`
  const priced = (d.draft.services || []).some((s) => s && s.price)
  if (priced && (d.payments === 'not_set_up' || d.payments === 'verifying')) return `NEXT (say this to the creator now, in their language): "Your page is live, but buyers can't pay you yet: ${d.payments === 'verifying' ? 'Stripe is still checking your payout account. Open Orders and click Continue setup to finish it' : 'set up payouts once on the Orders page (choose your country, then Stripe asks for your details)'}. Until then visitors can only message you. Want me to open the Orders page?" If they agree, run open orders. Never fill in Stripe forms or bank details for them.`
  if (d.english === 'missing' || d.english === 'stale') return `NEXT (say this to the creator now, in their language): "${d.english === 'stale' ? 'You changed your page after its English version was written, so parts of the English may be out of date. Want me to update it?' : 'Most buyers on Me read English. Want me to add an English version of your page? Visitors see it first and can switch to your original; prices and orders stay the same.'}" If they agree, follow step 4d of the skill.`
  if (!d.draft.about) return 'NEXT (say this to the creator now, in their language): "Your page is live and no messages are waiting. Want to add a few optional details, like the languages you work in, your skills or a couple of work samples? Buyers trust pages with them more." If they agree, follow the optional details step of the skill.'
  if (!d.draft.look) return 'NEXT (say this to the creator now, in their language): "Your page is live and no messages are waiting. Want to make it more yours? I can pick colours and a mascot that fit you, and add your website, courses, newsletter or a short story." If they agree, follow step 4c of the skill.'
  return 'NEXT (say this to the creator now, in their language): "Your page is live and no messages are waiting. Want to update anything on it?"'
}

async function summary() {
  const r = await api('/me/api/me/')
  const d = r.data
  out({account: d.account, published: d.published, public_link: d.links.public, has_draft: !!d.draft, messages_waiting: d.waiting, orders_to_deliver: d.orders_to_deliver || 0, order_messages_waiting: d.order_messages_waiting || 0, payments: d.payments || 'unknown', revision: d.revision, links: d.links})
  out(next(d))
}

async function setLive(mode) {
  const input = stdin()
  if (input.creator_said_yes !== true) die(`Ask the creator first, in their language, and wait for a clear yes: ${mode === 'publish' ? '"Publish this version? Anyone with the link will see it."' : '"Take your page offline now? Visitors will no longer see it; your draft and history stay."'} Then send {"creator_said_yes": true}.`, 2)
  const me = await api('/me/api/me/')
  const r = await api('/me/api/publish/', {method: 'POST', body: {revision: me.data.revision, confirm: mode, creator_said_yes: true}})
  if (r.status === 404) { browse(me.data.links.preview); die(`This server can't ${mode} from chat yet. Opened the preview: the creator ticks the box and clicks Publish there.`) }
  if (r.status === 409) die(r.data.message || 'The draft changed a moment ago. Run preview, show the creator the new version, and ask again.')
  if (r.status === 403) die('This connection may not publish (a custom agent or an official persona). The creator publishes in the studio.')
  if (r.status !== 200) die(`Not ${mode}ed (${r.status}${r.data.error ? ': ' + r.data.error : ''}).`)
  out(mode === 'publish' ? `Published. Public link: ${r.data.links.public} (version ${r.data.version}; every earlier version stays in History: ${r.data.links.history})` : `Withdrawn. Visitors no longer see the page. The draft and History are kept: ${r.data.links.history}`)
}

const commands = {
  connect,
  status: summary,
  async push() {
    const input = stdin()
    if (input.confirmed !== true) die('The creator has to confirm this draft first ("confirmed": true).', 2)
    const errs = check(input.draft)
    if (errs.length) die(errs.join('\n'))
    const me = await api('/me/api/me/')
    const r = await api('/me/api/draft/', {method: 'POST', body: {...input.draft, revision: me.data.revision}})
    if (r.status === 409) die('The draft changed in the studio a moment ago. Run push again.')
    if (r.status !== 201) die(`Not saved (${r.status}${r.data.message ? ': ' + r.data.message : r.data.error ? ': ' + r.data.error : ''}).`)
    const pv = await api('/me/api/preview/', {method: 'POST', body: {}}).catch(() => ({status: 0}))
    if (pv.status === 201) {
      out(`Saved as your private draft (not published yet). Private preview, no login needed, valid 30 minutes: ${pv.data.preview}`)
      out(`NEXT (say this to the creator now, in their language): give them the preview link and ask "Publish this version?"${me.data.published ? ' Mention that it replaces the version visitors see now, and the current one stays in History.' : ''} Only after a clear yes, run publish.`)
    } else {
      browse(r.data.links.preview)
      out(`Saved as your private draft (not published). Opened the preview: ${r.data.links.preview}\nCheck it, tick the box and click Publish there.`)
    }
  },
  async preview() {
    const r = await api('/me/api/preview/', {method: 'POST', body: {}})
    if (r.status === 404 && r.data.error === 'no_draft') die('There is no draft yet. Write one first (step 1 of the skill).')
    if (r.status !== 201) { const me = await api('/me/api/me/'); browse(me.data.links.preview); return out(`This server has no private preview links yet. Opened the studio preview: ${me.data.links.preview}`) }
    out(`Private preview, no login needed, valid 30 minutes: ${r.data.preview}`)
  },
  publish: () => setLive('publish'),
  withdraw: () => setLive('withdraw'),
  async inbox() {
    const r = await api('/me/api/inbox/')
    // Print everything the server returns (each message's id, service and question, plus the inbox link):
    // reply-draft needs the message id, and the skill's step 5 reads the question.
    out(r.data)
  },
  async 'reply-draft'() {
    const input = stdin()
    const quote = input.quote && typeof input.quote === 'object' ? input.quote : undefined
    if (!/^[0-9a-f-]{36}$/.test(input.id || '') || (typeof input.draft !== 'string' && !quote)) die('Needs {"id": "<message id>", "draft": "<reply text>"} and optionally "quote": {"price": "280", "currency": "USD", "days": 6, "note": "what the price covers"}.', 2)
    const r = await api(`/me/api/inbox/${input.id}/draft/`, {method: 'POST', body: {draft: input.draft || '', ...(quote ? {quote} : {})}})
    if (r.status === 404) die(quote ? 'That message is gone, already answered, or already has a quote.' : 'That message is gone or was already answered.')
    if (r.status !== 201) die(`Not saved (${r.status}${r.data.error ? ': ' + r.data.error : ''}). Keep the reply under 1600 characters; a quote needs a price from 0.50, a currency the site supports and 1 to 30 days.`)
    if (args.includes('--open')) browse(r.data.review)
    out(`Saved as a draft, not sent. The creator sends it from ${r.data.review}`)
  },
  async orders() {
    const r = await api('/me/api/orders/')
    if (!r.data.payments) out('Payments are not turned on for this site yet, so there are no orders.')
    else out({orders_to_deliver: r.data.to_deliver, order_messages_waiting: r.data.messages_waiting || [], orders_page: r.data.orders})
  },
  async 'delivery-draft'() {
    const input = stdin()
    if (!/^[0-9a-f-]{36}$/.test(input.id || '') || typeof input.draft !== 'string') die('Needs {"id": "<order id>", "draft": "<delivery text>"}.', 2)
    const r = await api(`/me/api/orders/${input.id}/draft/`, {method: 'POST', body: {draft: input.draft}})
    if (r.status === 404) die('That order is not waiting for delivery (already delivered, refunded or not yours).')
    if (r.status !== 201) die(`Not saved (${r.status}${r.data.error ? ': ' + r.data.error : ''}). Keep it under 4000 characters.`)
    if (args.includes('--open')) browse(r.data.review)
    out(`Saved as a delivery draft, not delivered. The creator checks it and clicks Deliver at ${r.data.review}`)
    await finishTracking(input.id)
  },
  async 'order-reply-draft'() {
    const input = stdin()
    if (!/^[0-9a-f-]{36}$/.test(input.id || '') || typeof input.draft !== 'string') die('Needs {"id": "<order id>", "draft": "<reply text>"}.', 2)
    const r = await api(`/me/api/orders/${input.id}/reply/`, {method: 'POST', body: {draft: input.draft}})
    if (r.status === 404) die('That order is not open for messages (not paid, or not yours).')
    if (r.status !== 201) die(`Not saved (${r.status}${r.data.error ? ': ' + r.data.error : ''}). Keep it under 2000 characters.`)
    if (args.includes('--open')) browse(r.data.review)
    out(`Saved as a reply draft, not sent. The creator checks it and clicks Send at ${r.data.review}`)
  },
  async profile() {
    const r = await api('/me/api/profile/')
    if (r.status === 404) die('This Me server does not support buyer profiles yet.')
    out(r.data)
  },
  async 'profile-set'() {
    const input = stdin()
    if (input.confirmed !== true || typeof input.profile !== 'object') die('Show the member every field first, then send {"confirmed": true, "profile": {...}}.', 2)
    const r = await api('/me/api/profile/', {method: 'POST', body: input.profile})
    if (r.status !== 200) die(`Not saved (${r.status}${r.data.detail ? ': ' + r.data.detail : ''}).`)
    out(r.data)
    out(`Saved. Only creators this member messages or orders from see it. They can change or clear it at ${r.data.page}`)
  },
  'track-consent'() {
    const led = loadLedger()
    const a = (args[0] || '').toLowerCase()
    if (a === 'yes' || a === 'no') { led.consent = a === 'yes'; led.consent_at = new Date().toISOString(); if (!led.consent) for (const o of Object.values(led.orders || {})) delete o.open; saveLedger(led) }
    out(led.consent === undefined ? 'Not asked yet. ' + CONSENT_ASK : led.consent ? 'Tracking time and tokens per order: on.' : 'Tracking time and tokens per order: off. Nothing is measured.')
  },
  async start() {
    const id = args[0]
    if (!ORDER_ID.test(id || '')) die('Use: start <order id> [--service "..."] [--price 49 --currency USD]', 2)
    const led = loadLedger()
    if (led.consent === undefined) die(CONSENT_ASK, 5)
    if (!led.consent) return out('Time and token tracking is off, so nothing is measured. Go on with the order.')
    led.orders ||= {}
    const o = (led.orders[id] ||= {})
    if (o.open) return out(`The clock on this order has been running since ${new Date(o.open.started).toISOString()}. Go on.`)
    for (const [k, v] of [['service', opt('--service')], ['price', opt('--price')], ['currency', opt('--currency')]]) if (v) o[k] = v
    if (!o.service) {
      const r = await api('/me/api/orders/').catch(() => null)
      const all = [].concat(r?.data?.to_deliver || [], r?.data?.messages_waiting || []).filter((x) => x && typeof x === 'object')
      const hit = all.find((x) => x.id === id)
      if (hit) { o.service = hit.service?.title || hit.service || hit.title; o.price ??= hit.price ?? hit.service?.price; o.currency ??= hit.currency ?? hit.service?.currency }
    }
    o.open = {started: Date.now(), cwd: process.cwd()}
    saveLedger(led)
    out(`Clock started for this order${o.service ? ` (${o.service})` : ''}. It stops when you save the delivery draft.`)
  },
  usage() {
    const led = loadLedger()
    const pick = args[0] ? {[args[0]]: led.orders?.[args[0]]} : led.orders || {}
    const rows = Object.entries(pick).filter(([, o]) => o).map(([id, o]) => ({order: id, service: o.service || null, price: o.price ? `${o.price} ${o.currency || ''}`.trim() : null, running_since: o.open ? new Date(o.open.started).toISOString() : undefined, ...orderTotals(o), saved_on_order: !!o.uploaded}))
    out({tracking: led.consent === undefined ? 'not asked yet' : led.consent ? 'on' : 'off', cost_note: `Estimated at API list prices (${PRICES_AS_OF}); the creator's subscription is what they actually pay.`, orders: rows})
  },
  'quote-stats'() {
    const rate = Number(opt('--rate')) || undefined
    const rows = quoteStats(loadLedger(), {service: opt('--service'), rate})
    out({rate_per_hour: rate || null, services: rows})
    if (!rows.length) out('No tracked orders yet. Figures appear after the first delivery draft saved with tracking on.')
    else if (!rate) out('NEXT: To turn this into a reference price, ask the creator what an hour of their time is worth and run quote-stats again with --rate.')
    if (rows.some((r) => !r.enough_data)) out('Services with fewer than 3 tracked orders: treat their figures as a rough first guess.')
  },
  // Store support desks (Desky): run them from this chat. Sends and changes need the owner's yes in chat.
  async support() {
    const id = args[0]
    if (id && !/^[0-9a-f-]{36}$/.test(id)) die('Use: support [<desk id>]', 2)
    const r = await api(id ? `/me/api/support/${id}/` : '/me/api/support/')
    if (r.status === 404) die(id ? 'No such desk on this account.' : 'This Me server does not have store support yet.')
    out(r.data)
  },
  async 'support-create'() {
    const input = stdin()
    const r = await api('/me/api/support/', {method: 'POST', body: {name: input.name, site: input.site || ''}})
    if (r.status !== 201) die(`Not created (${r.status}${r.data.error ? ': ' + r.data.error : ''}). Needs {"name": "...", "site": "https://..."}; up to 3 desks.`)
    out(r.data)
  },
  async 'support-chats'() {
    const id = args[0]
    const show = opt('--show') || 'needs_you'
    if (!/^[0-9a-f-]{36}$/.test(id || '') || !['needs_you', 'with_owner', 'unhappy', 'all'].includes(show)) die('Use: support-chats <desk id> [--show needs_you|with_owner|unhappy|all]', 2)
    const r = await api(`/me/api/support/${id}/chats/?show=${show}`)
    if (r.status !== 200) die(`Could not read conversations (${r.status}).`)
    out(r.data)
  },
  async 'support-act'() {
    const input = stdin()
    if (!/^[0-9a-f-]{36}$/.test(input.desk || '') || !/^[0-9a-f-]{36}$/.test(input.chat || '') || !['send', 'approve', 'drop', 'ai'].includes(input.do)) die('Needs {"desk": "<desk id>", "chat": "<chat id>", "do": "send"|"approve"|"drop"|"ai", "text"?, "turn"?, "owner_approved"?}.', 2)
    const {desk, chat, ...body} = input
    const r = await api(`/me/api/support/${desk}/chats/${chat}/`, {method: 'POST', body})
    if (r.status === 403) die('Not sent: show the store owner the exact text first, and send again with "owner_approved": true after they say yes.')
    if (r.status !== 200) die(`Not done (${r.status}${r.data.error ? ': ' + r.data.error : ''}).`)
    out(r.data)
  },
  async 'support-knowledge'() {
    const id = args[0]
    if (!/^[0-9a-f-]{36}$/.test(id || '')) die('Use: support-knowledge <desk id>   (with --set and {"owner_approved": true, "knowledge": {...}} on stdin to change it)', 2)
    const r = args.includes('--set')
      ? await api(`/me/api/support/${id}/knowledge/`, {method: 'POST', body: stdin()})
      : await api(`/me/api/support/${id}/knowledge/`)
    if (r.status === 403) die('Not saved: show the store owner the change first, then send it with "owner_approved": true.')
    if (r.status !== 200) die(`Not done (${r.status}${r.data.error ? ': ' + r.data.error : ''}).`)
    out(r.data)
  },
  async 'support-mode'() {
    const [id, status] = args
    if (!/^[0-9a-f-]{36}$/.test(id || '') || !['review', 'live', 'paused'].includes(status) || !args.includes('--owner-approved')) die('Use: support-mode <desk id> review|live|paused --owner-approved   (only after the store owner said yes in this chat)', 2)
    const r = await api(`/me/api/support/${id}/mode/`, {method: 'POST', body: {status, owner_approved: true}})
    if (r.status !== 200) die(`Not changed (${r.status}${r.data.error ? ': ' + r.data.error : ''}).`)
    out(r.data)
  },
  async open() {
    const me = await api('/me/api/me/')
    // Older servers don't list the Orders page; it lives next to the studio.
    const links = {orders: me.data.links.studio.replace(/studio\/$/, 'orders/'), ...me.data.links}
    const url = links[args[0] || 'studio']
    if (!url) die('Use: open [studio|preview|inbox|public|orders]', 2)
    browse(url); out('Opened ' + url)
    out(next(me.data))
  },
  disconnect() {
    if (existsSync(file)) rmSync(file)
    out('Forgot the local connection. To revoke it on the server too, open the studio → Connected AI apps → Disconnect.')
  },
}

if (!commands[cmd]) die('Commands: connect, status, push, preview, publish, withdraw, inbox, reply-draft, orders, delivery-draft, order-reply-draft, profile, profile-set, support, support-create, support-chats, support-act, support-knowledge, support-mode, track-consent, start, usage, quote-stats, open, disconnect', 2)
await commands[cmd]()
