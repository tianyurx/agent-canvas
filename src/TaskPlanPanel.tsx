import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowLeft, Play, RefreshCw, Sparkles } from 'lucide-react'
import { accountPool } from './accountPool'
import { PlanningAccount, inspectProfiles } from './PlanningAccount'
import { sameAccount, otherAccounts } from './accountRoutes'
import { demoRouting } from './Accounts'
import { checkConnector } from './useAutoSetup'
import type { SetupView } from './AutoSetup'
import type { Harness, RunNote as Note } from './runtime'
import { getSnapshot, setSnapshot, subscribeSnapshot, type RoutingInfo } from './routing'
import { insights } from './canvasInsights'
import { usePlanningHints } from './usePlanningHints'
import runtime from './runtimeBridge'
import { planNote, priorityLabels, providerNames, taskLabels, type PlanPriority, type TaskKind } from './taskKinds'
import { optionKey, planTask, type Availability, type PlannedStart } from './taskPlanner'
import './taskPlanner.css'

type Props = {
  continuation?:{from:string;exclude:string;identity?:string;excerpt:string};preview:boolean; setup:Pick<SetupView,'result'>; text:string
  detect:()=>Promise<Harness[]>; accounts:()=>void; start:(request:PlannedStart)=>void|Promise<void>
} & (
  { assignment?:undefined; setText:(s:string)=>void; back:()=>void } |
  { assignment:{disabled:boolean;onBusy:(v:boolean)=>void}; setText?:(s:string)=>void; back?:()=>void }
)

export const demoData:Availability = {methods:{codex:'account',claude:'subscription'},auth:{codex:'signed-in',claude:'signed-in'},tags:['qwen3-coder:30b'],
  installed:['codex','claude','ollama'],checkedAt:0}
const problems = {
  billing:'API billing excluded', missing:'CLI missing', unknown:'Access unconfirmed', 'signed-out':'CLI signed out', quota:'Usage limit reached',
  catalog:'Read models & limits',model:'No eligible model',
}
const quotaDemo = () => ({...demoRouting(Date.now()),windows:[{usedPercent:100,durationMins:300,resetsAt:null}]})

export async function inspect(detect:Props['detect'], localOnly:boolean) {
  const checkedAt=Date.now()
  const installed=(await detect()).filter(h=>h.installed&&h.supported).map(h=>h.id)
  const data:Availability={installed,auth:{},methods:{},identities:{},tags:[],checkedAt}
  let info:RoutingInfo|null=null
  await Promise.all([
    ...(['codex','claude'] as const).map(async id=>{
      if (localOnly || !installed.includes(id)) return
      const check=await checkConnector(id,new Set())
      data.auth[id]=check.state
      data.methods![id]=check.method
      if(id==='claude')data.identities![id]=check.identity
      if (id==='codex' && data.auth.codex==='signed-in') {
        info=await invoke<RoutingInfo>('codex_routing_info').catch(()=>null)
      }
    }),
    (async()=>{
      if (installed.includes('ollama')) data.tags=await invoke<string[]>('ollama_models').catch(()=>[])
    })(),
  ])
  return {data,info:info as RoutingInfo|null}
}

export function TaskPlanner({continuation,preview,setup,text,setText,detect,accounts,back,start,assignment}:Props) {
  const plannedRows=(rows:typeof accountsNow)=>continuation?otherAccounts(rows,continuation.exclude,continuation.identity):rows
  const [manual,setPriority]=useState<PlanPriority|null>(null)
  const [task,setTask]=useState<TaskKind|''>('')
  const {kind,priority,fromPurpose,fromPriority,localOnly,stillCurrent,memoryDefault}=usePlanningHints(text,task,manual)
  const [scope,chooseScope]=useState('')
  const {rows:accountsNow}=useSyncExternalStore(accountPool.subscribe,accountPool.read)
  const [override,choose]=useState('')
  const [busy,setBusy]=useState(false)
  const [message,warn]=useState('')
  const [now,tick]=useState(Date.now)
  const [limited,limit]=useState(preview && location.hash==='#planner')
  const stats=useSyncExternalStore(insights.subscribe,insights.read)
  const snapshot=useSyncExternalStore(subscribeSnapshot,getSnapshot)
  const [scan,setScan]=useState<Availability|null>(null)
  const mounted=useRef(true)
  const locked=useRef(false)
  const approvedText=useRef(text)
  const disabled=busy||!!assignment?.disabled
  useLayoutEffect(()=>{approvedText.current=text},[text])
  useEffect(()=>{
    mounted.current=true
    const id=window.setInterval(()=>tick(Date.now()),15_000)
    return ()=>{mounted.current=false;window.clearInterval(id)}
  },[])
  const automatic=setup.result, connections=automatic?.connections
  const data:Availability|null = preview ? {...demoData,checkedAt:now} : scan ?? (automatic && connections ? {
    installed:connections.installed,tags:automatic.tags??[],checkedAt:automatic.at,
    identities:{claude:connections.auth.claude?.identity},
    methods:{codex:connections.auth.codex?.method,claude:connections.auth.claude?.method},
    auth:{codex:connections.auth.codex?.state,claude:connections.auth.claude?.state},
  }:null)
  const catalog = preview ? {...(limited?quotaDemo():demoRouting(now)),at:now} : snapshot
  const input = {text, priority, kind, rows:stats.enabled?stats.rows:[], chosen:override}
  const plan = data && text.trim() ? planTask({...input,availability:{...data,accounts:plannedRows(accountsNow),scope},catalog,now:Math.max(Date.now(),now)}) : null
  const pick=plan?.decision
  const runners=useSyncExternalStore(runtime.subscribe,runtime.read)
  // An independent task may reuse an eligible model configuration only.
  // Never infer permission to revive a CLI session from an earlier reply.
  const previous=!assignment && plan?.options.find(option=>runners.some(runner=>
    runner.note?.record.task===plan.task && runner.note.outcome==='replied' &&
    runner.harness===option.provider && runner.route?.model===option.route.model &&
    runner.route.effort===option.route.effort && !runner.error && !runner.stopping &&
    !runner.busy && !runner.paused && !runner.queued && !runtime.assignmentIssue('agent:'+runner.id)))
  const blocked=Object.entries(plan?.blocked??{}) as [keyof typeof providerNames,keyof typeof problems][]
  function reset() {choose('');warn('')}

  async function run(approve=false) {
    if (disabled || locked.current || (approve && !pick)) return
    locked.current=true
    setBusy(true)
    warn('')
    try {
      assignment?.onBusy(true)
      const local=priority==='local'
      // Standalone setup already detected its catalog. An offline assignment may
      // be the first action in a fresh demo window.
      if (preview && approve && assignment) await detect()
      const read = preview ? {data:{...demoData,checkedAt:Date.now()},info:limited?quotaDemo():demoRouting(Date.now())}
        : await inspect(detect,local)
      if (!mounted.current) return
      await inspectProfiles(read.data,read.info,local,scope)
      if (!mounted.current) return
      tick(Date.now())
      setScan(read.data)
      if (!local) setSnapshot(read.info)
      if (!approve || !pick) { choose(''); return }
      if (approvedText.current!==text) {
        warn('Task changed. Review the updated assignment before sending.')
        return
      }
      if (!stillCurrent()) {
        warn('Planning preferences changed. Review the updated plan before sending.')
        return
      }
      // Never spend an approval on a different route. Recheck the reviewed destination at click time.
      const latest=insights.read()
      const next=planTask({...input,rows:latest.enabled?latest.rows:[],availability:{...read.data,accounts:plannedRows(accountPool.read().rows),scope},catalog:local?null:getSnapshot()}).decision
      if (!next || !sameAccount(next.account,pick.account) || next.record.selected!==pick.record.selected || next.route.model!==pick.route.model ||
        next.route.effort!==pick.route.effort || next.record.reason!==pick.record.reason) {
        warn('Availability changed. Review the updated plan before sending.')
        return
      }
      const rememberPriority=manual!==null && !localOnly ? (memoryDefault && manual!==memoryDefault ? 'override-memory' : 'explicit') : undefined
      await start({...next,prompt:text,rememberPriority})
    } catch {
      if (mounted.current) {
        setScan(null)
        warn('Could not confirm this plan. Check your connections and review the agent list.')
      }
    } finally {
      if (mounted.current) setBusy(false)
      locked.current=false
      assignment?.onBusy(false)
    }
  }

  const check=<button type="button" className="toolbar-button tp-check" disabled={disabled} onClick={()=>void run()}>
    <RefreshCw size={13}/>Check available models</button>
  return <div className={assignment?'task-plan next-plan':'runtime-dialog-content task-plan'}>
    {!assignment && <header>
      <button type="button" className="icon-button" aria-label="Back to manual setup" onClick={back}><ArrowLeft size={16}/></button>
      <h3>Plan a task</h3>
      {check}
    </header>}
    {preview && <label className="tp-demo">Demo · Simulated data
      <span><input type="checkbox" disabled={disabled} checked={limited} onChange={e=>{limit(e.target.checked);reset()}}/> Simulate Codex limit</span></label>}
    {continuation&&<div className="tp-chosen">
      <strong>Continue from {continuation.from}</strong>
      <p>Review a fresh message for another profile or provider. No files or chat history are attached automatically. Check the previous delivery first.</p>
      {continuation.excerpt&&<button type="button" disabled={disabled||!setText||text.includes(continuation.excerpt)||text.length+continuation.excerpt.length+2>8000}
        className="toolbar-button" onClick={()=>{setText?.([text,continuation.excerpt].filter(Boolean).join('\n\n'));reset()}}>Include latest exchange</button>}
    </div>}
    {!assignment && <label className="runtime-label">Task to plan
      <textarea aria-label="Task to plan" value={text} rows={3} maxLength={8000} disabled={busy}
        placeholder="Describe one task and how you’ll check the result…"
        onChange={e=>{setText(e.target.value);reset()}}/>
    </label>}
    <div className="tp-fields">
      <label className="runtime-label">Task type
        <select aria-label="Task type" value={task} disabled={disabled} onChange={e=>{setTask(e.target.value as TaskKind|'');reset()}}>
          <option value="">Auto{plan?' · '+taskLabels[plan.task]:''}</option>
          {Object.entries(taskLabels).map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <label className="runtime-label">Planning priority
        <select aria-label="Planning priority" value={priority} disabled={disabled||localOnly}
          onChange={e=>{setPriority(e.target.value as PlanPriority);reset()}}>
          {Object.entries(priorityLabels).map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select>
      </label>
    </div>
    {priority!=='local'&&<PlanningAccount rows={plannedRows(accountsNow)} scope={scope} disabled={disabled} change={s=>{chooseScope(s);reset()}}/>}
    {(fromPurpose || fromPriority || localOnly) && <p className="runtime-hint tp-memory">
      {localOnly ? 'Local only is set in your preferences.' : 'From Canvas memory · '}
      {!localOnly && [fromPurpose && taskLabels[kind],fromPriority && priorityLabels[priority]].filter(Boolean).join(' · ')}
      {!localOnly && ' · Your description stays on this device.'}
    </p>}
    {!preview && <p className="runtime-hint">{priority==='local' ? 'Only installed Ollama tags are eligible.' : assignment ?
      'CLI and model checks may go online. Your task stays here until you assign it.' :
      'Checks read CLI status, Codex models and limits, and local Ollama tags. Clients may go online. Your task stays here until Start.'}</p>}
    {assignment && !preview && check}
    {busy && <p role="status">Checking connections…</p>}
    {!plan && <p className="tp-empty">{!text.trim()?'Enter a task to see a plan.': 'Check available models to compare options on this device.'}</p>}
    {message && <p role="alert" className="runtime-error">{message}</p>}
    {plan && !pick && <p className="tp-empty" role="status">{plan.stale?'Checks expired. Refresh available models.':
      'No eligible model for this task. Check the connections or choose a different priority.'}</p>}
    {plan && pick && <div className="tp-chosen">
      <div className="tp-kicker"><Sparkles size={13}/>{pick.record.reason==='primary' ? 'Suggested' :
        pick.record.reason==='manual' ? 'Your choice' : pick.record.reason==='local-only' ? 'Local only' : 'Fallback'}</div>
      <div className="tp-model"><strong>{providerNames[pick.record.selected]} · {pick.route.model}</strong>
        <span>{pick.route.effort ? pick.route.effort+' effort':'Default effort'}</span></div>
      {pick.accountSummary&&<p className="runtime-hint">Account · {pick.accountSummary}</p>}
      <p className="tp-reason">{pick.record.reason==='primary' ? pick.basis : planNote(pick.record)}</p>
      <small>{pick.basis.startsWith('Local ratings') ? (pick.record.reason==='primary'?'Compared similar rated replies.':pick.basis) :
          pick.record.reason==='manual' ? pick.basis : 'Starting preference for '+taskLabels[plan.task].toLowerCase()+'. No measured advantage.'}
        {pick.account?'':pick.record.selected==='claude'?' Alias availability and quota unverified.':pick.record.selected==='codex' && !catalog?.windows.length?' Quota unknown.':''}</small>
    </div>}
    {previous && <div className="library-suggestion">
      <span>Agent Library · Previously used for {taskLabels[plan!.task].toLowerCase()}. Settings only, no history.</span>
      <button type="button" className="route-link" disabled={disabled} onClick={()=>{choose(optionKey(previous));warn('')}}>
        Use {previous.route.model} · {previous.route.effort||'default'} effort</button>
    </div>}
    {plan && plan.options.length>1 && <label className="runtime-label">Compare or override
      <select aria-label="Compare or override" disabled={disabled} value={override} onChange={e=>{choose(e.target.value);warn('')}}>
        <option value="">Automatic · best eligible match</option>
        {plan.options.map((item,i)=><option key={optionKey(item)} value={optionKey(item)}>
          {i+1}. {providerNames[item.provider]} · {item.route.model}{item.route.effort?' · '+item.route.effort:''}
        </option>)}
      </select>
    </label>}
    {!!blocked.length && <div className="tp-held"><span>{blocked.map(([id,reason])=>providerNames[id]+' · '+problems[reason]).join(' / ')}</span>
      {priority!=='local' && <button type="button" className="route-link" disabled={disabled} onClick={accounts}>Accounts &amp; usage</button>}</div>}
    {pick && <div className="tp-confirm">
      <small>{preview?'Simulated send.': 'One new agent in an empty folder. Sending may incur charges.'} No automatic retries. {stats.enabled?'Local tracking on.':'Run note kept in this window.'}</small>
      <button type="button" className="handoff-button" disabled={disabled} onClick={()=>void run(true)}
        aria-label={assignment?'Assign to new agent':undefined}><Play size={14}/>{assignment?'Assign to ':'Start with '}{providerNames[pick.record.selected]}</button>
    </div>}
  </div>
}

export function RunNote({note}:{note:Note}) {
  const {record,route,outcome}=note
  return <details className="run-note">
    <summary>Run note · {taskLabels[record.task]}
      {!['primary','manual','local-only'].includes(record.reason) && ' · Fallback'}</summary>
    <strong>{providerNames[record.selected]} · {route.model} · {route.effort||'default'} effort</strong>
    {note.accountSummary&&<p>Account · {note.accountSummary}</p>}
    <p>{priorityLabels[record.priority]} · {note.basis}</p>
    <p>{planNote(record)}</p>
    <p>{outcome==='running'?'Waiting for the first reply.':outcome==='replied'?'Check the result before judging this choice. Rate tracked replies in Model insights.':
      outcome==='notSent'?'Check the connection before trying again.':'Check the original client for partial work before trying again.'}</p>
  </details>
}
