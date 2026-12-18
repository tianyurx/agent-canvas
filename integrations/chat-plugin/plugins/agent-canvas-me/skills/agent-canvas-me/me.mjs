#!/usr/bin/env node
// Agent Canvas Me helper. Node 18+, no dependencies.
//   node me.mjs connect [--client Codex] [--wait 90]   open the browser, creator clicks Allow, token saved locally
//   node me.mjs status                account, page state, messages waiting
//   node me.mjs push    < {"confirmed":true,"draft":{...}}   replace the private draft, open preview
//   node me.mjs inbox                 messages waiting for a reply
//   node me.mjs reply-draft < {"id":"...","draft":"..."}      save a reply draft for the creator to send
//   node me.mjs orders                paid orders waiting for delivery, and order messages waiting for a reply
//   node me.mjs delivery-draft < {"id":"...","draft":"..."}   save a delivery draft for the creator to deliver
//   node me.mjs order-reply-draft < {"id":"...","draft":"..."}   save a reply to a buyer's order message for the creator to send
//   node me.mjs open [studio|preview|inbox|public|orders]   (default studio)
//   node me.mjs disconnect            forget the local token
// It never publishes, never sends anything to a visitor and never delivers an order: the creator does that in the browser.
import {readFileSync, writeFileSync, mkdirSync, rmSync, existsSync} from 'node:fs'
import {homedir, platform} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {check} from './check.mjs'

const BASE = 'https://canvas.playrill.app'
// Test hook: only a loopback service can replace the public address.
const env = process.env.ME_SYNC_BASE
const base = env && /^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(env) ? env : BASE
const dir = process.env.ME_CONFIG_DIR || join(homedir(), '.config', 'agent-canvas-me')
const file = join(dir, base === BASE ? 'link.json' : 'link-local.json')
const [cmd, ...args] = process.argv.slice(2)
const out = (o) => console.log(typeof o === 'string' ? o : JSON.stringify(o, null, 2))
const die = (msg, code = 1) => { console.error(msg); process.exit(code) }
const load = () => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return {} } }
const save = (o) => { mkdirSync(dir, {recursive: true, mode: 0o700}); writeFileSync(file, JSON.stringify(o), {mode: 0o600}) }
const stdin = () => { try { return JSON.parse(readFileSync(0, 'utf8')) } catch { die('Expected JSON on stdin.', 2) } }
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
  if (d.waiting) return `NEXT (say this to the creator now): "${d.waiting} message(s) are waiting for a reply. Want me to prepare replies?" Then follow step 5 of the skill.`
  if (!d.published) return `NEXT (say this to the creator now): "Your page draft isn't published yet. Want me to go through it with you before you publish?" Preview: ${d.links.preview}`
  return 'NEXT (say this to the creator now): "Your page is live and no messages are waiting. Want to update anything on it?"'
}

async function summary() {
  const r = await api('/me/api/me/')
  const d = r.data
  out({account: d.account, published: d.published, public_link: d.links.public, has_draft: !!d.draft, messages_waiting: d.waiting, orders_to_deliver: d.orders_to_deliver || 0, order_messages_waiting: d.order_messages_waiting || 0, revision: d.revision, links: d.links})
  out(next(d))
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
    if (r.status !== 201) die(`Not saved (${r.status}${r.data.error ? ': ' + r.data.error : ''}).`)
    browse(r.data.links.preview)
    out(`Saved as your private draft (not published). Opened the preview: ${r.data.links.preview}\nCheck it, tick the box and click Publish there.`)
  },
  async inbox() {
    const r = await api('/me/api/inbox/')
    out({messages_waiting: r.data.waiting, inbox: r.data.links.inbox})
  },
  async 'reply-draft'() {
    const input = stdin()
    if (!/^[0-9a-f-]{36}$/.test(input.id || '') || typeof input.draft !== 'string') die('Needs {"id": "<message id>", "draft": "<reply text>"}.', 2)
    const r = await api(`/me/api/inbox/${input.id}/draft/`, {method: 'POST', body: {draft: input.draft}})
    if (r.status === 404) die('That message is gone or was already answered.')
    if (r.status !== 201) die(`Not saved (${r.status}${r.data.error ? ': ' + r.data.error : ''}). Keep it under 1600 characters.`)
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
  async open() {
    const me = await api('/me/api/me/')
    const links = {...me.data.links, orders: me.data.links.studio.replace(/studio\/$/, 'test/')}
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

if (!commands[cmd]) die('Commands: connect, status, push, inbox, reply-draft, orders, delivery-draft, order-reply-draft, open, disconnect', 2)
await commands[cmd]()
