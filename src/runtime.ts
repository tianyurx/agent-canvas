import { roleRows, type RolePlan, type TemplateRole } from './templateRoles.ts'
import { nodeMode, setNodeMode, type ToolMode } from './agentMode.ts'
import { clientModels, modelClient, suggestModel, type ClientModels, type ModelSelection } from './clientModels.ts'
import { agentHold, profileOf, sameAccount, type AgentAccount } from './accountRoutes.ts'
import type { AccountRow } from './accountSelection.ts'
import { isPlanRecord } from './taskKinds.ts'
import type { Sample } from './canvasInsights.ts'
import type { Decision, PlannedStart } from './taskPlanner.ts'

import { evidence, recommend, routable, routeHold, type Reply, type Route } from './routing.ts'
import type { Activity, Agent, Detail, Space, Relation } from './types.ts'
import { makeJournal, projectStamp, validSource, type ForwardJournal, type ForwardState, type ForwardRecord, type ProjectStamp } from './forwardJournal.ts'
import { newIdentifier } from './identifier.ts'
import { assignmentHold } from './managedLibrary.ts'

export type Harness = { id: string; name: string; installed: boolean; command: string; description: string
  aliases?: string; desktopInstalled?: boolean; setup?: string
  protocol: string; model: 'required'|'optional'|'default'; supported: boolean }
export type Setup = { initialMode?:ToolMode; restricted?: boolean; projects?:string[]; choices?:ClientModels; account?:AgentAccount; effort?:'low'|'medium'|'high'; harness: string; model: string; title: string; auto?: boolean }
export type RunNote = Decision & { outcome:'running'|'replied'|'stopped'|'unconfirmed'|'notSent' }
export type Runner = Setup & { role?:TemplateRole; unsentDraft?:string; lastChatOnly?:boolean; note?:RunNote; route?: Route; id: string; paused: boolean; busy: boolean; stopping: boolean; queued: number; error: string; started: boolean }
export type Action = 'send'|'pause'|'resume'|'stop'|'clear'
export type ForwardControl =
  | { kind:'stop'; stopping:boolean; retry:boolean; run:()=>boolean }
  | { kind:'withdraw'; position:number; prompt:string; hasLater:boolean; run:()=>boolean }
const stopUnconfirmed = 'Stop unconfirmed. Wait for the result or try Stop again.'
type Pair = { input: string; output: string }
export type Request = { mode?:ToolMode; modelConfigId?:string; account?:Omit<AgentAccount,'label'|'harness'>; node: string; token: string; harness: string; model: string; effort: string; prompt: string; history: Pair[] }
export type Transport = { turn: (request: Request) => Promise<Reply | string>; stop: (node: string, token: string) => Promise<void> }
type Receipt = { source: string; at: number; state: ForwardState }
export type PlannedOutcome = { state: Exclude<RunNote['outcome'],'running'>; text:string; sample?:Sample }
export type PlannedHandle = { id:string; done:Promise<PlannedOutcome>; stop:()=>void }
type ReviewedTarget = { id:string; at:number }
type Settle = (result:PlannedOutcome)=>void
export type ProjectInvocation = { roleNode?:string; stamp: ProjectStamp; checked: readonly ForwardRecord[] }
type Queued = { mode?:ToolMode; others?:string[]; token: string; prompt: string; source: string; fresh: boolean; settle?:Settle; told?:Settle; project?:ProjectStamp }
type RetryDraft = { prompt: string; source: string; target: string; state: ForwardState }
type Thread = Runner & { name: string; created: number; at: number; detail: Detail; receipts: Receipt[] }
type State = { view: Thread; planned?:string; active: string; queue: Queued[]; history: Pair[]; last?: { prompt:string; at:number } }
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
type ProjectGuard=Pick<typeof import('./projectPolicy.ts'),'refsFor'|'routeProblem'>
export function makeRuntime(transport: Transport, journal: ForwardJournal = makeJournal(null), meter?: Meter,
  accounts:()=>readonly AccountRow[]=()=>[], policy?:ProjectGuard) {
  function projects(view:Setup,source:string){
    if(!policy)return view.projects
    const incoming=source?policy.refsFor(source):[]
    return [...new Set([...(view.projects??[]),...incoming])]
  }
  function denied(view:Setup,source:string){
    return policy?.routeProblem(projects(view,source)??[],view)
  }
  function hold(view:Setup,route?:Route){
    if(view.account){
      if(view.account.harness!==view.harness)return 'The selected profile does not match this provider.'
      return agentHold(accounts(),view.account,Date.now(),route??(view.model?{
        model:view.model,effort:view.effort??'',reason:'Manual',level:'standard'}:undefined))
    }
    return route||view.auto?routeHold(view.harness,route):''
  }
  const states = new Map<string, State>()
  const listeners = new Set<() => void>()
  let views: Thread[] = []
  const taskMeters=new Map<string,NonNullable<Activity['usage']>>()
  const retries = new Map<string, RetryDraft>()
  // A user can clear history while a request is running. Hold live assignments
  // independently until a receipt arrives, without keeping a copy of the prompt.
  const reserved = new Map<string,string>()
  const uncertain = new Set<string>()
  function assignmentIssue(source:string,target?:string){
    return deliveryHold(source,target)
  }
  function deliveryHold(source:string,target?:string,checked?:readonly ForwardRecord[]){
    const { records, conflict, issue } = journal.read()
    if (conflict) return issue
    if(reserved.has(source) || (target && reserved.has(target)))return 'Follow the pending assignment.'
    if(uncertain.has(source) || (target && uncertain.has(target)))
      return 'Verify prior delivery in the original session. Automatic reassignment is paused in this window.'
    // Only a new project worker can pass a manually checked, restored source.
    // Never waive a destination, a reservation or a live ambiguity.
    return assignmentHold(checked && !target ? records.filter(r=>
      r.source!==source || !checked.includes(r) || !journal.canCheckProject(r)) : records,source,target)
  }
  function checkAssignment(source:string, target?:string, checked?:readonly ForwardRecord[]) {
    const hold=deliveryHold(source,target,checked)
    if(hold)throw Error(hold)
  }
  function refresh() {
    views = [...states.values()].map(s => s.view)
    for (const listener of listeners) {
      try { listener() } catch { /* An observer must not interrupt an approved turn. */ }
    }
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
    for(const token of taskMeters.keys())if(!retained.has(token))taskMeters.delete(token)
    for (const token of retries.keys()) if (!retained.has(token)) retries.delete(token)
    for (const state of states.values()) {
      const { view } = state
      const group = byTarget.get('agent:' + view.id)
      if (group || view.receipts.length) state.view = { ...view, receipts: group?.reverse() ?? [] }
    }
    refresh()
  })
  function log(state: State, item: Queued, status: ForwardState) {
    if(item.source && (status==='Unconfirmed'||status==='Stopped')){
      for(const key of [item.source,...item.others??[]])uncertain.add(key)
      uncertain.add('agent:'+state.view.id)
    }
    if(status!=='Queued' && status!=='Submitted'){
      for(const key of [item.source,...item.others??[]])if(reserved.get(key)===item.token)reserved.delete(key)
    }
    if (item.source) return journal.record({ token: item.token, source: item.source, project:item.project,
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
  function eligible(id:string,at:number,source:string,checked?:readonly ForwardRecord[]) {
    const state = states.get(id)
    if (!state || state.view.at !== at || state.planned || state.active || state.queue.length ||
      state.view.busy || state.view.paused || state.view.stopping || state.view.error) {
      throw Error('This agent changed or is unavailable. Review the target again.')
    }
    // A role preallocated for this new round may be empty. A checked older
    // incident only covers its source. Never waive an existing destination.
    if(checked?.length){
      if(state.view.started||state.view.receipts.length||state.view.detail.events.length)throw Error('Choose a new agent.')
      checkAssignment(source,undefined,checked)
      checkAssignment('agent:'+id)
    }else checkAssignment(source,'agent:'+id)
    return state
  }
  function emptyState(setup:Setup,name:string,id:string,at=Date.now()):State{
    return {active:'',history:[],queue:[],view:{...setup,name,id,started:false,paused:false,busy:false,
      stopping:false,queued:0,error:'',created:at,at,detail:empty,receipts:[]}}
  }
  function create(setup: Setup, harness: Harness, plan?: PlannedStart, source = '') {
    return start(setup,harness,plan,source).id
  }
  // Stage the entire local roster atomically. Reopening the planner or changing
  // a pin must not allocate a second team or retarget a conversation or draft.
  function prepareRoles(plan:RolePlan,drafts:Record<string,string>){
    const rows=roleRows(plan,views)
    const prior=views.filter(r=>r.role?.group===plan.group)
    const next=new Map<string,State>()
    const now=Date.now()
    for(const row of rows){
      const old=states.get(row.id)
      if(old&&!prior.includes(old.view))throw Error('Agent identity conflict.')
      if(row.harness&&(!row.model||row.route?.model!==row.model||
        !['claude','codex','ollama'].includes(row.harness)))throw Error('Invalid role model.')
      const projects=policy?.refsFor(plan.source)
      const candidate=emptyState({...row,projects,restricted:true},row.name,row.id,now)
      const view=candidate.view
      if(old){
        const before=old.view
        if(JSON.stringify([before.role,before.title,before.projects,before.harness,before.model,before.route?.effort,before.account])===
           JSON.stringify([row.role,row.title,projects,row.harness,row.model,row.route?.effort,row.account])){
          next.set(row.id,old);continue
        }
        view.created=before.created
        view.at=Math.max(now,before.at+1)
      }
      next.set(row.id,candidate)
    }
    const changed=prior.filter(r=>next.get(r.id)?.view!==r)
    if(changed.some(r=>r.started||r.busy||r.paused||r.queued||r.error||r.stopping||r.receipts.length||drafts['agent:'+r.id]?.trim()))
      throw Error('Keep existing role chats and drafts on their current model.')
    if(changed.length||prior.length!==next.size){
      for(const r of changed)states.delete(r.id)
      for(const [id,state] of next)states.set(id,state)
      refresh()
    }
    return rows.map(r=>r.id)
  }
  function releaseRoles(group:string,drafts:Record<string,string>){
    const rows=views.filter(r=>r.role?.group===group)
    if(rows.some(r=>r.started||r.busy||r.paused||r.queued||r.stopping||r.error||r.receipts.length||
      r.role?.assigned||drafts['agent:'+r.id]?.trim()))return false
    for(const row of rows)states.delete(row.id)
    if(rows.length)refresh()
    return true
  }
  // `told` gets the outcome of this one message, whatever else is sent to the agent meanwhile.
  function createChat(setup: Setup, harness: Harness, message: string, from = '', others:string[] = [], told?:Settle) {
    return start(setup,harness,undefined,'',undefined,{message,from,others,told}).id
  }
  // Send one message and report the outcome of that message only. `refs` are the projects its text
  // comes from: their model rules apply to this agent from now on.
  function tell(id:string, text:string, refs:readonly string[], told:Settle) {
    const state=states.get(id)
    if(!state||state.view.stopping||state.planned||state.active||state.queue.length||state.view.paused||state.view.error)
      throw Error('Wait for the current request to settle.')
    const before=state.view
    if(policy)state.view={...before,projects:[...new Set([...(before.projects??[]),...refs])]}
    let item
    try{item=prepare(state,text,'','auto',false)}catch(error){state.view=before;throw error}
    item.told=told
    enqueue(state,item)
    drain(state)
  }
  // Bind a reviewed step to the actual request token. Looking up a runner's
  // most recent answer or sample later could attribute another turn to it.
  function runPlanned(setup:Setup, harness:Harness, plan:PlannedStart, source:string, reuse?:ReviewedTarget, project?:ProjectInvocation) {
    if (!plan || !source || (reuse !== undefined && !reuse?.id)) throw Error('Review the task and destination.')
    let settle!:Settle
    const done = new Promise<PlannedOutcome>(resolve => { settle=resolve })
    const {id,token}=start(setup,harness,plan,source,{settle,reuse,project})
    return { id, token, done, stop() {
      const state=states.get(id)
      if (state?.active===token && !state.view.stopping) act(id,'stop')
    } }
  }
  function start(setup: Setup, harness: Harness, plan: PlannedStart | undefined, source: string,
    invocation?: {settle:Settle;reuse?:ReviewedTarget;project?:ProjectInvocation}, firstMessage?:{message:string;from:string;others:string[];told?:Settle}) {
    if (typeof source !== 'string' || (source && (!plan || !validSource(source)))) {
      throw Error('Review the assignment source and plan before starting.')
    }
    if(plan?.account)setup={...setup,account:plan.account}
    if((plan&&!sameAccount(setup.account,plan.account))||(setup.effort&&(!setup.account||setup.auto||plan||
       !setup.model||!['low','medium','high'].includes(setup.effort))))throw Error('Check the account and effort before starting.')
    if(setup.account){
      const blocked=hold(setup,plan?.route)
      if(blocked)throw Error(blocked)
    }
    if (plan) {
      const project=invocation?.project
      if(project&&(!projectStamp(source,project.stamp)||(project.checked.length&&invocation?.reuse)))
        throw Error('Check the project step and choose a new agent.')
      if(source)checkAssignment(source,undefined,project?.checked)
      if (setup.auto || !isPlanRecord(plan.record) || plan.record.selected !== setup.harness ||
        !plan.prompt.trim() || plan.prompt.length>8000 || !setup.model || plan.route.model!==setup.model ||
        typeof plan.route.effort!=='string' || (plan.route.effort && (setup.harness==='ollama' || !['low','medium','high'].includes(plan.route.effort)))) {
        throw Error('Review the task plan before starting.')
      }
      const blocked=hold(setup,plan.route)
      if(blocked)throw Error(blocked)
    }
    if (!harness.installed || !harness.supported || setup.harness !== harness.id) throw Error('Check this connection again.')
    if (setup.choices) {
      const list=setup.choices
      const verified=clientModels(harness.id,harness.id==='ollama'?list.models:list)
      if (setup.model || setup.auto || setup.effort || setup.account || plan || list.harness!==harness.id ||
        !modelClient(harness.id,harness.protocol) || !verified || (harness.id==='ollama' && list.configId!==undefined)) {
        throw Error('Check model choices for this client before creating the agent.')
      }
      setup={...setup,choices:verified}
    }
    if (setup.auto && (setup.model || !routable(setup.harness))) throw Error('Use automatic selection only on eligible agents without a manual model.')
    const reuse=invocation?.reuse
    const reservedId=invocation?.project?.roleNode
    const role=reservedId?states.get(reservedId):undefined
    if(reservedId&&(!role||reuse||role.view.role?.slot!==source||role.view.role.assigned||
      (invocation?.project?.checked.length&&role.view.started)))throw Error('Review the team node.')
    const previous=role?eligible(role.view.id,role.view.at,source,invocation?.project?.checked):reuse&&eligible(reuse.id,reuse.at,source)
    if(previous?.view.role&&!role&&(!invocation?.project||previous.view.role.slot!==source))
      throw Error('This node belongs to a different role.')
    if (previous && (!sameAccount(previous.view.account,setup.account)||previous.view.harness!==setup.harness || previous.view.model!==setup.model ||
      (previous.view.route?.effort ?? '')!==plan?.route.effort)) {
      throw Error('The reviewed model or effort no longer matches this agent.')
    }
    if (!previous && states.size >= 32) throw Error('This window already has 32 agents.')
    if ((harness.model === 'required' && !setup.model && !setup.choices) || (harness.model === 'default' && setup.model) ||
      (setup.model && !/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,127}$/.test(setup.model))) throw Error('Enter a valid model ID.')
    const id = previous?.view.id ?? 'managed:' + newIdentifier()
    const title = setup.title.trim().slice(0, 90) || harness.name + ' · ' + (states.size + 1)
    let token=''
    const state = previous ?? emptyState({...setup,title},harness.name,id)
    if (plan) {
      const route = {...plan.route}
      const note:RunNote={account:plan.account,accountSummary:plan.accountSummary,record:{...plan.record},route,basis:plan.basis,outcome:'running'}
      const view = {...state.view, auto:setup.harness!=='ollama', route, note,
        ...(state.view.role?{role:{...state.view.role,assigned:true}}:{})}
      // Validate before changing an existing runner or exposing a new one.
      const item = prepare({...state,view}, plan.prompt, source, 'auto', true)
      state.view = view
      if (invocation) {
        item.settle=invocation.settle
        // Automated project runs keep their reviewed transport restrictions.
        if(invocation.project)delete item.mode
        item.project=invocation.project?.stamp
        token=state.planned=item.token
      }
      if(source)reserved.set(source,item.token)
      states.set(id, state)
      enqueue(state, item)
      drain(state)
    } else if (firstMessage !== undefined) {
      // A rejected first message must leave the draft intact and consume no agent slot.
      const {from,message}=firstMessage
      if(!from&&setup.initialMode)setNodeMode(id,setup.harness,setup.initialMode,setup.restricted)
      if(from)checkAssignment(from)
      const item = combined(state,message,from,false,firstMessage.others)
      item.told=firstMessage.told
      states.set(id,state)
      enqueue(state,item)
      drain(state)
    } else {
      states.set(id, state)
      publish(state, {})
    }
    return {id,token}
  }
  function drain(state: State) {
    if (state.view.paused || state.active || !state.queue.length) return
    const { id: node, harness, model, route } = state.view
    const pausedBy=hold(state.view, route)||denied(state.view,state.queue[0].source)
    if (pausedBy) {
      // The snapshot may expire between recording 'Queued' and pickup.
      // Never leave a batch step queued for an unreviewed later resume.
      if (state.queue[0].settle) {
        const item=state.queue.shift()!
        log(state,item,'Cleared')
        state.planned=undefined
        const note=state.view.note
        if (note) state.view={...state.view,note:{...note,outcome:'notSent'}}
        item.settle!({state:'notSent',text:''})
      }
      publish(state, { paused: true, error: pausedBy })
      return
    }
    const item = state.queue.shift()!
    // Only the initial request or an explicitly reviewed reuse gets the decision.
    const note = state.view.started && !item.settle ? undefined : state.view.note
    const { prompt, source, token, fresh } = item
    state.active = token
    if (log(state, item, 'Submitted') === false) {
      // No transport or model measurement began. Keep the draft in this
      // window and require a new review, even if a later save succeeds.
      state.active = ''
      state.planned = undefined
      for(const key of [source,...item.others??[]])if(reserved.get(key)===token)reserved.delete(key)
      if (journal.read().records.some(record => record.token === token)) {
        retries.set(token, { source, target: node, prompt, state: 'Not sent' })
      }
      const text = 'Not sent. Canvas could not verify the local receipt. Check Handoffs → Managed forwards and review the draft.'
      publish(state, { paused: true, stopping: false, error: text,
        ...(note ? { note: { ...note, outcome: 'notSent' } } : {}) },
        { kind: 'system', text, error: true })
      item.settle?.({ state: 'notSent', text: '' })
      item.told?.({ state: 'notSent', text: '' })
      return
    }
    publish(state, { started: true, error: '', unsentDraft:undefined }, { kind: 'user', text: prompt, error: false })
    const effort = route?.effort ?? state.view.effort ?? ''
    const start = performance.now()
    const proof = meter?.begin() ?? null
    const measure = (outcome: 'replied'|'stopped'|'unconfirmed'|'notSent', usage?: Activity['usage']) => {
      if (note) state.view = {...state.view,note:{...note,outcome}}
      if (!proof || !meter) return
      // A planned first turn contributes one comparable sample. Source attribution
      // stays in the forward journal, outside local model statistics.
      return meter.finish(proof, { harness, requestedModel: model, requestedEffort: effort, category: source && !note ? 'forward' : 'chat',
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
      const result = outcome.state === 'Not sent' ? 'notSent' : outcome.state === 'Unconfirmed' ? 'unconfirmed' : 'stopped'
      const sample = measure(result)
      log(state, item, outcome.state)
      state.planned=undefined
      item.settle?.({state:result,text:'',sample})
      item.told?.({state:result,text:outcome.text})
      publish(state, { paused: true, stopping: false, error: outcome.text,
        unsentDraft:result==='notSent'&&!source&&!state.history.length&&!item.project?prompt:undefined },
        { kind: 'system', text: outcome.text, error: true })
    }
    try {
      const blocked=hold(state.view,route)||denied(state.view,source)
      if (blocked) {
        failed({delivery:'not_sent',message:blocked})
        return
      }
      const pin=state.view.account
      // Keep account labels and review notes out of transport and local telemetry.
      const binding=pin?{account:{profile:pin.profile,method:pin.method,
        ...(pin.identity?{identity:pin.identity}:{}),
        ...(pin.budgetCents?{budgetCents:pin.budgetCents}:{}),...(pin.apiConsent?{apiConsent:true as const}:{})}}:{}
      const modelConfigId=state.view.choices?.configId
      void transport.turn({ node, token, harness, model, effort, prompt, history, ...binding,
        ...(item.mode?{mode:item.mode}:{}),
        ...(modelConfigId?{modelConfigId}:{}) }).then(reply => {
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
        const sample = measure('replied', usage)
        if(usage&&item.project&&journal.read().records.some(r=>r.token===token))taskMeters.set(token,usage)
        log(state, item, 'Replied')
        state.planned=undefined
        item.settle?.({state:'replied',text:output,sample})
        item.told?.({state:'replied',text:output})
        publish(state, { stopping: false, error: '',lastChatOnly:typeof reply!=='string'&&reply.chatOnly===true }, { kind: 'assistant', text: output, error: false, usage })
        drain(state)
      }).catch(failed)
    } catch (cause) { failed(cause) }
  }
  function prepare(state: State, text: string, source: string, override: ModelSelection, fresh: boolean): Queued {
    if(state.view.role&&!state.view.harness)throw Error('Check models in Next up before messaging this role.')
    if (!text.trim() || text.length > 8000) throw Error('Enter a message of up to 8,000 characters.')
    if (state.queue.length >= 5) throw Error('Queue full.')
    if (source && (!validSource(source) || source === 'agent:' + state.view.id)) throw Error('Select a different source.')
    if (source && journal.read().conflict) throw Error(journal.read().issue)
    if (source && !journal.canQueue()) {
      throw Error('Receipt history is full of unresolved attempts. Check Handoffs → Managed forwards and remove a verified record before assigning more work.')
    }
    if (state.last?.prompt === text && Date.now() - state.last.at < 650) throw Error('This message was just submitted.')
    const blocked=hold(state.view,state.view.route)
    if(blocked)throw Error(blocked)
    const before=state.view
    if (state.view.choices && !state.view.route) {
      const route=suggestModel(state.view.choices,text,override)
      state.view={...state.view,route,model:route.model}
    } else if (state.view.auto) {
      if(typeof override!=='string')throw Error('Check the routing preference.')
      if (!state.view.route) {
        const info=state.view.account?profileOf(accounts(),state.view.account)?.info??null:undefined
        const route = recommend(state.view.harness, text, override,info)
        state.view = { ...state.view, route, model: route.model }
      }
    }
    // Check the actual resolved route. A refusal must not pin an automatic choice.
    const issue=denied(state.view,source)
    if(issue){state.view=before;throw Error(issue)}
    return { token: newIdentifier(), prompt: text, source, fresh: !!source && fresh,
      mode:nodeMode(state.view.id,state.view.harness,state.view.restricted) }
  }
  function enqueue(state: State, item: Queued) {
    // Subsequent turns may include the received material in their history.
    if(policy&&item.source)state.view={...state.view,projects:projects(state.view,item.source)}
    state.last = { prompt: item.prompt, at: Date.now() }
    state.queue.push(item)
    log(state, item, 'Queued')
    if (state.active || state.view.paused) publish(state, {})
  }
  // One reviewed message has one request token and one receipt. All sources
  // contribute their policy scopes and stay reserved through the outcome.
  function combined(state:State,text:string,source:string,fresh:boolean,others:string[]){
    const previous=state.view
    if(others.length){
      const keys=new Set([source,...others])
      if(!source||keys.size!==others.length+1||keys.has('agent:'+previous.id))throw Error('Check handoff sources.')
      for(const key of others){
        if(!validSource(key))throw Error('Invalid handoff source.')
        checkAssignment(key,'agent:'+previous.id)
      }
      if(policy)state.view={...previous,projects:[...new Set([...(previous.projects??[]),...others.flatMap(key=>policy.refsFor(key))])]}
    }
    try{
      const item=prepare(state,text,source,'auto',fresh)
      if(others.length)item.others=others.slice()
      if(source)for(const key of [source,...others])reserved.set(key,item.token)
      return item
    }catch(error){state.view=previous;throw error}
  }
  function assign(id: string, text: string, source: string, expectedAt: number, fresh = true, others:string[] = [], restricted=false) {
    if (typeof source !== 'string' || !source) throw Error('Review the assignment source.')
    const state=eligible(id,expectedAt,source)
    if(state.view.choices && !state.view.route)throw Error('Review the first model in the agent composer.')
    const item=combined(state,text,source,fresh,others)
    if(restricted)delete item.mode
    enqueue(state,item)
    drain(state)
  }
  function releaseUnusedRoute(state: State) {
    if (!state.view.role && !state.queue.length && !state.view.started && (state.view.auto || state.view.choices)) {
      state.view = { ...state.view, route: undefined, model: '' }
    }
  }
  // The journal replaces the frozen row on every transition. Bind the command to
  // that exact row and re-read the live worker at click time. A queued button
  // must never stop a turn that started while the inspector was open.
  function forwardControl(record: ForwardRecord): ForwardControl | undefined {
    const step = record.steps.at(-1)?.state
    if (record.recovered || (step !== 'Queued' && step !== 'Submitted')) return
    const id = record.target.slice('agent:'.length)
    const state = states.get(id)
    if (!state || state.view.harness !== record.harness) return
    const current = () => states.get(id) === state && journal.read().records.includes(record)
    if (!current()) return
    if (step === 'Submitted') {
      if (state.active !== record.token) return
      return {
        kind:'stop', stopping:state.view.stopping, retry:state.view.error === stopUnconfirmed,
        run() {
          if (!current() || state.active !== record.token || state.view.stopping) return false
          act(id,'stop')
          return true
        },
      }
    }
    const item = state.queue.find(row => row.token === record.token && row.source === record.source)
    if (!item || item.settle || state.planned) return
    const index = state.queue.indexOf(item)
    return {
      kind:'withdraw', position:index + 1, prompt:item.prompt, hasLater:index < state.queue.length - 1,
      run() {
        const position = state.queue.indexOf(item)
        if (!current() || state.planned || position < 0) return false
        state.queue.splice(position,1)
        // A later task could rely on the withdrawn message. Hold the remaining
        // queue for review without interrupting the running turn.
        if (position < state.queue.length) state.view = { ...state.view, paused:true }
        releaseUnusedRoute(state)
        retries.set(item.token, { source:item.source, target:id, prompt:item.prompt, state:'Cleared' })
        log(state,item,'Cleared')
        publish(state,{})
        return true
      },
    }
  }
  function act(id: string, action: Action, text = '', source = '', override: ModelSelection = 'auto', fresh = false) {
    const state = states.get(id)
    if (!state || state.view.stopping || (state.planned && action!=='stop')) {
      throw Error('Wait for the current request to settle.')
    }
    if (action === 'send') {
      if (source && reserved.has(source)) throw Error('Follow the pending assignment.')
      enqueue(state, prepare(state, text, source, override, fresh))
    } else if (action === 'stop') {
      const token = state.active
      if (!token) return
      publish(state, { paused: true, stopping: true })
      const unconfirmed = () => {
        if (state.active === token) publish(state, { stopping: false, error: stopUnconfirmed })
      }
      try { void transport.stop(id, token).catch(unconfirmed) }
      catch { unconfirmed() }
    } else if (action === 'clear') {
      for (const queued of state.queue) {
        log(state, queued, 'Cleared')
        queued.told?.({state:'notSent',text:''})
      }
      state.queue = []
      releaseUnusedRoute(state)
      publish(state, {})
    } else {
      publish(state, { paused: action === 'pause', error: action === 'resume' ? '' : state.view.error })
    }
    drain(state)
  }
  return { usageFor:(id:string)=>taskMeters.get(id), prepareRoles, releaseRoles, create, createChat, tell, runPlanned, act, assign, journal, assignmentIssue, forwardControl,
    retryDraft(token: string) { const draft = retries.get(token); return draft && { ...draft } },
    read: () => views, subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  } }
}

export const managedSpace: Space = { id: 'managed', name: 'My agents', source: 'canvas', project: 'Canvas', branch: '' }
export const asAgent = (row: Thread): Agent => ({
  ...(row.role?{teamWaits:row.role.after,templateGroup:row.role.group,templatePosition:row.role.position,
    templatePending:!row.role.assigned,templateUnbound:!row.harness}:{}),
  id: row.id, space: managedSpace.id, title: row.title, sid: row.id, kind: 'local', provider: row.name, model: row.model,
  history: false, created: row.created, updated: row.at, total: null, context: null, parent: null, linked: false,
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
