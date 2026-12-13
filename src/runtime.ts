import { isPlanRecord } from './taskKinds.ts'
import type { Decision, PlannedStart } from './taskPlanner.ts'

import { evidence, recommend, routable, routeHold, type Reply, type Override, type Route } from './routing.ts'
import type { Activity, Agent, Detail, Space, Relation } from './types.ts'
import { makeJournal, validSource, type ForwardJournal, type ForwardState } from './forwardJournal.ts'
import { newIdentifier } from './identifier.ts'

export type Harness = { id: string; name: string; installed: boolean; command: string; description: string
  aliases?: string; desktopInstalled?: boolean; setup?: string
  protocol: string; model: 'required'|'optional'|'default'; supported: boolean }
export type Setup = { harness: string; model: string; title: string; auto?: boolean }
export type RunNote = Decision & { outcome:'running'|'replied'|'stopped'|'unconfirmed'|'notSent' }
export type Runner = Setup & { note?:RunNote; route?: Route; id: string; paused: boolean; busy: boolean; stopping: boolean; queued: number; error: string; started: boolean }
export type Action = 'send'|'pause'|'resume'|'stop'|'clear'
type Pair = { input: string; output: string }
export type Request = { node: string; token: string; harness: string; model: string; effort: string; prompt: string; history: Pair[] }
export type Transport = { turn: (request: Request) => Promise<Reply | string>; stop: (node: string, token: string) => Promise<void> }
type Receipt = { source: string; at: number; state: ForwardState }
type Queued = { token: string; prompt: string; source: string; fresh: boolean }
type RetryDraft = { prompt: string; source: string; target: string; state: ForwardState }
type Thread = Runner & { name: string; at: number; detail: Detail; receipts: Receipt[] }
type State = { view: Thread; active: string; queue: Queued[]; history: Pair[]; last?: { prompt:string; at:number } }
const empty: Detail = { events: [], before: null, source: 'Canvas', output: null, warning: null }

// Keep only recent complete exchanges. A failed, uncertain or queued turn is never replayed.
function recent(pairs: Pair[]) {
  const selected = []
  let size = 0
  for (const pair of pairs.slice(-6).reverse()) {
    size += pair.input.length + pair.output.length
    if (size > 24000) break
    selected.unshift(pair)
  }
  return selected
}
function failure(cause: unknown) {
  const details = cause && typeof cause === 'object' && 'delivery' in cause && 'message' in cause
    && typeof cause.message === 'string' ? cause : null
  const text = details ? String(details.message) : cause instanceof Error ? cause.message
    : typeof cause === 'string' ? cause : 'No confirmed reply. Check the target before retrying.'
  // Only a typed native failure can confirm that a request never ran or was canceled.
  const state: ForwardState = details?.delivery === 'not_sent' ? 'Not sent'
    : details?.delivery === 'canceled' ? 'Canceled'
    : details?.delivery === 'stopped' ? 'Stopped' : 'Unconfirmed'
  return { state, text }
}

type Meter = Pick<typeof import('./canvasInsights.ts').insights, 'begin' | 'finish'>
export function makeRuntime(transport: Transport, journal: ForwardJournal = makeJournal(null), meter?: Meter) {
  const states = new Map<string, State>()
  const listeners = new Set<() => void>()
  let views: Thread[] = []
  const retries = new Map<string, RetryDraft>()
  function refresh() {
    views = [...states.values()].map(s => s.view)
    listeners.forEach(f => f())
  }

  // Graph edges project active, dispatched attempts only. A recovered receipt
  // cannot create a new worker, supply context, or match a similarly named node.
  journal.subscribe(() => {
    const retained = new Set<string>()
    const byTarget = new Map<string, Receipt[]>()
    for (const record of journal.read().records) {
      retained.add(record.token)
      const last = record.steps.at(-1)!
      if (['Queued', 'Cleared', 'Not sent'].includes(last.state)) continue
      const group = byTarget.get(record.target) ?? []
      group.push({ source: record.source, at: last.at, state: last.state })
      byTarget.set(record.target, group)
    }
    for (const token of retries.keys()) if (!retained.has(token)) retries.delete(token)
    for (const state of states.values()) {
      const { view } = state
      const group = byTarget.get('agent:' + view.id)
      if (group || view.receipts.length) state.view = { ...view, receipts: group?.reverse() ?? [] }
    }
    refresh()
  })
  function log(state: State, item: Queued, status: ForwardState) {
    if (item.source) journal.record({ token: item.token, source: item.source,
      target: 'agent:' + state.view.id, harness: state.view.harness, at: Date.now(), state: status })
  }
  function publish(state: State, patch: Partial<Thread>, event?: Pick<Activity, 'text'|'kind'|'error'|'usage'>) {
    const at = Date.now()
    const { detail } = state.view
    // The reviewed target revision must advance even across two changes in one millisecond.
    state.view = { ...state.view, ...patch, at: Math.max(at, state.view.at + 1), queued: state.queue.length, busy: !!state.active,
      detail: event ? { ...detail, events: [...detail.events.slice(-99), { ...event, at, name: '' }] } : detail }
    refresh()
  }
  function create(setup: Setup, harness: Harness, plan?: PlannedStart, source = '') {
    if (typeof source !== 'string' || (source && (!plan || !validSource(source)))) {
      throw Error('Review the assignment source and plan before starting.')
    }
    if (plan) {
      if (setup.auto || !isPlanRecord(plan.record) || plan.record.selected !== setup.harness ||
        !plan.prompt.trim() || plan.prompt.length>8000 || !setup.model || plan.route.model!==setup.model ||
        (plan.route.effort && (setup.harness==='ollama' || !['low','medium','high'].includes(plan.route.effort)))) {
        throw Error('Review the task plan before starting.')
      }
      const hold = routeHold(setup.harness,plan.route)
      if (hold) throw Error(hold)
    }
    if (!harness.installed || !harness.supported || setup.harness !== harness.id) throw Error('Check this connection again.')
    if (setup.auto && (setup.model || !routable(setup.harness))) throw Error('Use automatic selection only on eligible agents without a manual model.')
    if (states.size >= 32) throw Error('This window already has 32 agents.')
    if ((harness.model === 'required' && !setup.model) || (harness.model === 'default' && setup.model) ||
      (setup.model && !/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,127}$/.test(setup.model))) throw Error('Enter a valid model ID.')
    const id = 'managed:' + newIdentifier()
    const title = setup.title.trim().slice(0, 90) || harness.name + ' · ' + (states.size + 1)
    const state: State = { active: '', history: [], queue: [], view: { ...setup, title, id, name: harness.name,
      started: false, paused: false, busy: false, stopping: false, queued: 0, error: '', at: Date.now(), detail: empty, receipts: [] } }
    if (plan) {
      const {record,route,basis,prompt} = plan
      state.view = {...state.view, auto:setup.harness!=='ollama', route, note:{record,route,basis,outcome:'running'}}
      // Validate the entire initial request before exposing a new thread.
      const item = prepare(state, prompt, source, 'auto', true)
      states.set(id, state)
      enqueue(state, item)
      drain(state)
    } else {
      states.set(id, state)
      publish(state, {})
    }
    return id
  }
  function drain(state: State) {
    if (state.view.paused || state.active || !state.queue.length) return
    const { id: node, harness, model, route } = state.view
    const hold = route && routeHold(harness, route)
    if (hold) {
      publish(state, { paused: true, error: hold })
      return
    }
    // Attach the decision to this first request only. Follow-ups can be different tasks.
    const note = state.view.started ? undefined : state.view.note
    const item = state.queue.shift()!
    const { prompt, source, token, fresh } = item
    state.active = token
    log(state, item, 'Submitted')
    publish(state, { started: true, error: '' }, { kind: 'user', text: prompt, error: false })
    const effort = route?.effort ?? ''
    const start = performance.now()
    const proof = meter?.begin() ?? null
    const measure = (outcome: 'replied'|'stopped'|'unconfirmed'|'notSent', usage?: Activity['usage']) => {
      if (note) state.view = {...state.view,note:{...note,outcome}}
      if (!proof || !meter) return
      // A planned first turn contributes one comparable sample. Source attribution
      // stays in the forward journal, outside local model statistics.
      meter.finish(proof, { harness, requestedModel: model, requestedEffort: effort, category: source && !note ? 'forward' : 'chat',
        elapsedMs: performance.now() - start, outcome, usage, ...(note ? {plan:note.record} : {}) })
    }
    const history = fresh ? [] : recent(state.history)
    function failed(cause: unknown) {
      if (state.active !== token) return
      state.active = ''
      const outcome = failure(cause)
      if (source && journal.read().records.some(r => r.token === token)) {
        retries.set(token, { source, target: node, prompt, state: outcome.state })
      }
      measure(outcome.state === 'Not sent' ? 'notSent' : outcome.state === 'Unconfirmed' ? 'unconfirmed' : 'stopped')
      log(state, item, outcome.state)
      publish(state, { paused: true, stopping: false, error: outcome.text },
        { kind: 'system', text: outcome.text, error: true })
    }
    try {
      void transport.turn({ node, token, harness, model, effort, prompt, history }).then(reply => {
        if (state.active !== token) return
        const output = typeof reply === 'string' ? reply : reply?.text
        if (typeof output !== 'string' || !output.trim()) {
          failed(Error('No confirmed reply. Check the target before retrying.'))
          return
        }
        const usage = typeof reply === 'string' ? undefined : evidence(harness, model, effort, reply, performance.now() - start)
        state.active = ''
        // Starting with a brief also excludes older turns from future follow-ups.
        // A failed attempt never changes the prior context.
        state.history = recent([...history, { input: prompt, output }])
        measure('replied', usage)
        log(state, item, 'Replied')
        publish(state, { stopping: false, error: '' }, { kind: 'assistant', text: output, error: false, usage })
        drain(state)
      }).catch(failed)
    } catch (cause) { failed(cause) }
  }
  function prepare(state: State, text: string, source: string, override: Override, fresh: boolean): Queued {
    if (!text.trim() || text.length > 8000) throw Error('Enter a message of up to 8,000 characters.')
    if (state.queue.length >= 5) throw Error('Queue full.')
    if (source && (!validSource(source) || source === 'agent:' + state.view.id)) throw Error('Select a different source.')
    if (state.last?.prompt === text && Date.now() - state.last.at < 650) throw Error('This message was just submitted.')
    if (state.view.auto) {
      const hold = routeHold(state.view.harness, state.view.route)
      if (hold) throw Error(hold)
      if (!state.view.route) {
        const route = recommend(state.view.harness, text, override)
        state.view = { ...state.view, route, model: route.model }
      }
    }
    return { token: newIdentifier(), prompt: text, source, fresh: !!source && fresh }
  }
  function enqueue(state: State, item: Queued) {
    state.last = { prompt: item.prompt, at: Date.now() }
    state.queue.push(item)
    log(state, item, 'Queued')
    if (state.active || state.view.paused) publish(state, {})
  }
  function assign(id: string, text: string, source: string, expectedAt: number) {
    const state = states.get(id)
    if (typeof source !== 'string' || !source) throw Error('Review the assignment source.')
    if (!state || state.view.at !== expectedAt || state.active || state.queue.length ||
      state.view.busy || state.view.paused || state.view.stopping || state.view.error) {
      throw Error('This agent changed or is unavailable. Review the target again.')
    }
    act(id, 'send', text, source, 'auto', true)
  }
  function act(id: string, action: Action, text = '', source = '', override: Override = 'auto', fresh = false) {
    const state = states.get(id)
    if (!state || state.view.stopping) throw Error('Wait for the current request to settle.')
    if (action === 'send') {
      enqueue(state, prepare(state, text, source, override, fresh))
    } else if (action === 'stop') {
      const token = state.active
      if (!token) return
      publish(state, { paused: true, stopping: true })
      void transport.stop(id, token).catch(() => {
        if (state.active === token) publish(state, { stopping: false, error: 'Stop unconfirmed. Wait for the result or try Stop again.' })
      })
    } else if (action === 'clear') {
      for (const queued of state.queue) log(state, queued, 'Cleared')
      state.queue = []
      if (!state.view.started && state.view.auto) state.view = { ...state.view, route: undefined, model: '' }
      publish(state, {})
    } else {
      publish(state, { paused: action === 'pause', error: action === 'resume' ? '' : state.view.error })
    }
    drain(state)
  }
  return { create, act, assign, journal,
    retryDraft(token: string) { const draft = retries.get(token); return draft && { ...draft } },
    read: () => views, subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  } }
}

export const managedSpace: Space = { id: 'managed', name: 'My agents', source: 'canvas', project: 'Canvas', branch: '' }
export const asAgent = (row: Thread): Agent => ({
  id: row.id, space: managedSpace.id, title: row.title, sid: row.id, kind: 'local', provider: row.name, model: row.model,
  history: false, updated: row.at, total: null, context: null, parent: null, linked: false,
  status: row.busy ? 'working' : row.error ? 'error' : row.paused ? 'waiting' : 'idle',
})

// User-mediated forwards are kept separate from native platform messages and their traffic totals.
export function forwardLinks(rows: Thread[], preview: boolean) {
  const result: Relation[] = []
  for (const row of rows) {
    const sources = new Map<string, Receipt[]>()
    for (const receipt of row.receipts) {
      const list = sources.get(receipt.source) ?? []
      list.push(receipt)
      sources.set(receipt.source, list)
    }
    for (const [source, timeline] of sources) result.push({
      kind: 'forward', source, target: 'agent:' + row.id, count: timeline.length, at: timeline[timeline.length - 1].at,
      evidence: preview ? 'Demo forwards are simulated.' :
        'You reviewed and submitted each forward. A reply confirms a response from the target client. It does not verify task completion.',
      timeline: timeline.map(({ at, state }) => ({ at, state })),
    })
  }
  return result
}
