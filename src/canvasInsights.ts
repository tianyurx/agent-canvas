import { isTauri } from '@tauri-apps/api/core'
import { rates } from './modelRates.ts'
import type { Evidence } from './routing.ts'
import { isPlanRecord, taskLabels, type PlanRecord } from './taskKinds.ts'

const key = 'canvas.insights.v1'
const limit = 120
const outcomes = ['replied', 'stopped', 'unconfirmed', 'notSent'] as const
const categories = ['assistant', 'forward', 'chat'] as const
const checks = ['accepted', 'rework', null] as const
const harnesses = ['codex', 'claude', 'ollama', 'opencode', 'gemini', 'copilot', 'pi', 'other']
const efforts = ['low', 'medium', 'high', 'xhigh', 'max', 'minimal', '']
const models = new Set([...Object.keys(rates), 'haiku', 'sonnet', 'opus', 'qwen3-coder:30b', 'qwen2.5-coder:32b', 'default', 'other'])
type Check = typeof checks[number]
type Turn = {
  harness: string; requestedModel: string; requestedEffort: string; elapsedMs: number
  outcome: typeof outcomes[number]; category: typeof categories[number]; usage?: Evidence
  plan?: PlanRecord
}
export type Sample = Pick<Turn, 'category' | 'outcome' | 'harness' | 'plan'> & Pick<Evidence, 'input' | 'output' | 'costUsd' | 'estimate'> & {
  model: string; reported: boolean; effort: string; seconds: number; check: Check
}
type State = { enabled: boolean; rows: Sample[]; error: string }
const off = (): State => ({ enabled: false, rows: [], error: '' })
const validSeconds = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 86400

function metric(n: number | null | undefined, tokens = false) {
  if (n == null || !Number.isFinite(n) || n < 0) return null
  if (tokens ? !Number.isSafeInteger(n) : n > 1e6) return null
  return n
}

function sample(turn: Turn): Sample | null {
  const seconds = Math.round(turn.elapsedMs / 1000)
  if (!validSeconds(seconds) || turn.elapsedMs < 0 || !categories.includes(turn.category) || !outcomes.includes(turn.outcome)) return null
  const usage = turn.outcome === 'replied' ? turn.usage : undefined
  const model = turn.usage?.model || turn.requestedModel || 'default'
  const effort = turn.usage?.effort || turn.requestedEffort
  // Keep only the routing decision. Never copy a prompt, a model tag or a free-form note.
  let plan: PlanRecord | undefined
  if (turn.category === 'chat' && turn.plan) {
    const { task, priority, reason, preferred, selected } = turn.plan
    const record = { task, priority, reason, preferred, selected }
    if (selected === turn.harness && isPlanRecord(record)) plan = record
  }
  return {
    ...(plan ? { plan } : {}),
    input: metric(usage?.input, true), output: metric(usage?.output, true),
    costUsd: metric(usage?.costUsd), estimate: metric(usage?.estimate),
    model: models.has(model) ? model : 'other', reported: Boolean(turn.usage?.model),
    harness: harnesses.includes(turn.harness) ? turn.harness : 'other',
    effort: efforts.includes(effort) ? effort : '', seconds,
    outcome: turn.outcome, category: turn.category, check: null,
  }
}

function validRow(row: Sample) {
  return row && (Object.hasOwn(row, 'plan')
    ? Object.keys(row).length === 13 && row.category === 'chat' && isPlanRecord(row.plan)
      && row.plan.selected === row.harness
    : Object.keys(row).length === 12)
    && metric(row.input, true) === row.input && metric(row.output, true) === row.output
    && metric(row.costUsd) === row.costUsd && metric(row.estimate) === row.estimate && models.has(row.model) && typeof row.reported === 'boolean'
    && harnesses.includes(row.harness) && efforts.includes(row.effort) && validSeconds(row.seconds)
    && outcomes.includes(row.outcome) && categories.includes(row.category) && checks.includes(row.check)
    && (row.outcome === 'replied' || row.check === null)
}

function demoRows(): Sample[] {
  return [6, 12, 5, 9, 4, 11, 7, 14].map((seconds, i) => ({
    harness: i % 2 ? 'claude' : 'codex', model: i % 2 ? 'claude-sonnet-4-6' : 'gpt-5.4-mini',
    input: i === 6 ? null : 500 + i * 20, output: i === 6 ? null : 120 + i * 8,
    costUsd: i % 2 ? 0.006 : null, estimate: i === 6 ? null : i % 2 ? 0.005 : 0.001,
    reported: true, effort: 'medium', seconds, category: i > 4 ? 'forward' : 'chat',
    outcome: i === 6 ? 'stopped' : 'replied', check: i < 2 || i === 6 ? null : i === 2 ? 'rework' : 'accepted',
  }))
}

export function createInsights(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null, demo = false) {
  if (demo) storage = null
  let state = off()
  let saved: string | null = null
  let pending = new WeakSet<object>()
  const listeners = new Set<() => void>()
  function notify() {
    for (const fn of listeners) {
      try { fn() } catch { /* Observers must never interrupt a running turn. */ }
    }
  }
  function load() {
    pending = new WeakSet()
    state = off()
    try {
      if (demo) {
        state = { ...off(), enabled: true, rows: demoRows() }
        return
      }
      if (!storage) throw Error()
      const raw = storage.getItem(key)
      saved = raw
      // Older versions removed this key on disable. There is no prior choice to
      // recover from a missing key. Keep an explicit opt-out across future loads.
      if (raw === null) {
        state.enabled = true
        return
      }
      // Full 120-row histories can include five bounded plan enums per row.
      if (raw.length > 65536) throw Error()
      const data = JSON.parse(raw)
      const fields = Object.keys(data).length
      if (data.enabled === false && (fields === 1 || (fields === 2 && Array.isArray(data.rows) && !data.rows.length))) return
      if (fields !== 2 || data.enabled !== true || !Array.isArray(data.rows) || data.rows.length > limit || !data.rows.every(validRow)) throw Error()
      state = { ...off(), enabled: true, rows: data.rows }
    } catch {
      state.error = 'Saved statistics could not be read. Tracking is off. Clear saved data to reset.'
    }
  }
  load()
  function save(enabled: boolean, rows: Sample[]) {
    try {
      if (!demo) {
        if (!storage) throw Error()
        const raw = JSON.stringify(enabled ? { enabled, rows } : { enabled: false })
        storage.setItem(key, raw)
        if (storage.getItem(key) !== raw) throw Error()
        saved = raw
      }
      state = { enabled, rows, error: '' }
    } catch {
      pending = new WeakSet()
      state = { ...off(), error: 'Storage failed. Tracking stopped for this session. Previously saved settings and data may remain. Retry clearing.' }
    }
    notify()
  }
  // A second window may have cleared data before its storage event arrives.
  function current() {
    if (!state.enabled || !storage) return state.enabled
    try {
      if (storage.getItem(key) === saved) return true
    } catch { /* Reload below fails closed if access was revoked. */ }
    load()
    notify()
    return false
  }
  return {
    read: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    reload() { if (!demo) { load(); notify() } },
    enable(value: boolean) {
      if (state.error || value === state.enabled) return
      pending = new WeakSet()
      save(value, [])
    },
    purge() {
      // A stale window must not undo another window's opt-out.
      if (state.enabled && !current()) return
      pending = new WeakSet()
      save(state.enabled, [])
    },
    begin() {
      if (!current()) return null
      const proof = {}
      pending.add(proof)
      return proof
    },
    finish(proof: object | null, turn: Turn) {
      if (!proof || !pending.delete(proof) || !current()) return
      const row = sample(turn)
      if (!row) return
      save(true, [row, ...state.rows].slice(0, limit))
      // Identity stays local to this window. Simultaneous turns may have
      // identical metrics, labels and timing, but remain independently ratable.
      return state.rows.includes(row) ? row : undefined
    },
    rate(row: Sample, check: Check) {
      if (!current() || row.outcome !== 'replied' || !checks.includes(check) || !state.rows.includes(row)) return
      const replacement = { ...row, check }
      save(true, state.rows.map(item => item === row ? replacement : item))
      return state.rows.includes(replacement) ? replacement : undefined
    },
  }
}

export function modelLabel(row: Sample) {
  return [row.harness, row.model + (row.reported ? '' : '*'), row.effort].filter(Boolean).join(' · ')
}

export function usageStats(rows: Sample[]) {
  const replies = rows.filter(row => row.outcome === 'replied')
  function mean(field: 'input' | 'output' | 'costUsd' | 'estimate') {
    const known = replies.map(row => row[field]).filter(n => n !== null)
    return known.length ? { value: known.reduce((a, b) => a + b, 0) / known.length, count: known.length } : null
  }
  return { input: mean('input'), output: mean('output'), costUsd: mean('costUsd'), estimate: mean('estimate') }
}

function stats(rows: Sample[]) {
  const replies = rows.filter(row => row.outcome === 'replied')
  const times = replies.map(row => row.seconds).sort((a, b) => a - b)
  const mid = Math.floor(times.length / 2)
  const median = times.length ? (times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2 : null
  const accepted = replies.filter(row => row.check === 'accepted').length
  const rework = replies.filter(row => row.check === 'rework').length
  return { attempts: rows.length, replies: replies.length, median, accepted, rework }
}

export function taskLabel(row: Sample) {
  return row.plan ? taskLabels[row.plan.task] : row.category
}

function grouped(rows: Sample[], byTask: boolean) {
  const groups = new Map<string, Sample[]>()
  for (const row of rows) {
    const name = modelLabel(row) + ' · ' + (byTask ? taskLabel(row) : row.category)
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name)!.push(row)
  }
  return Array.from(groups, ([name, group]) => ({ name, ...stats(group), usage: usageStats(group) }))
    .sort((a, b) => b.attempts - a.attempts)
}

export function comparisons(rows: Sample[]) {
  return grouped(rows, true)
}

const band = (n: number) => !n ? '0' : n < 5 ? '1–4' : n < 10 ? '5–9' : n < 25 ? '10–24' : n < 50 ? '25–49' : '50+'
export function report(rows: Sample[], demo = false) {
  const families = new Map<string, Sample[]>()
  for (const row of rows) {
    const name = row.reported && models.has(row.model) ? row.model : ''
    const family = name.startsWith('gpt-') ? 'GPT' : name.startsWith('claude-') || ['haiku', 'sonnet', 'opus'].includes(name) ? 'Claude' : 'Other or unverified'
    if (!families.has(family)) families.set(family, [])
    families.get(family)!.push(row)
  }
  return JSON.stringify({ report: demo ? 'Canvas demo · simulated' : 'Canvas performance v1',
    groups: Array.from(families.keys()).sort().map(family => {
      const s = stats(families.get(family)!)
      return { family, attempts: band(s.attempts), replies: band(s.replies), accepted: band(s.accepted),
        rework: band(s.rework), medianReplySeconds: s.median == null ? null : s.median < 10 ? '<10' : s.median < 60 ? '10–59' : '60+' }
    }) }, null, 2)
}

const demo = typeof window !== 'undefined' && !isTauri()
export const insights = createInsights(typeof window === 'undefined' || demo ? null : {
  getItem: k => window.localStorage.getItem(k),
  setItem: (k, v) => window.localStorage.setItem(k, v),
  removeItem: k => window.localStorage.removeItem(k),
}, demo)
if (typeof window !== 'undefined' && !demo) window.addEventListener('storage', event => {
  if (event.key === key || event.key === null) insights.reload()
})

export function insightSummary(store = insights) {
  const { enabled, rows } = store.read()
  if (!enabled || !rows.length) return ''
  // Assistant summaries retain the original broad categories. Run notes stay local.
  return grouped(rows.filter(validRow), false).slice(0, 6).map(s =>
    `${s.name} replies=${s.replies}/${s.attempts} median_seconds=${s.median ?? 'unknown'} accepted=${s.accepted} rework=${s.rework}`
  ).join('\n')
}
