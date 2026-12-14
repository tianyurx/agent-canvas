import { useEffect, useLayoutEffect, useRef, useMemo, useState, useSyncExternalStore } from 'react'
import { ArrowUpRight, Check, ChevronRight, CirclePause, ListChecks, Play, RefreshCw, Search, Square } from 'lucide-react'
import type { SetupChecks } from './useAutoSetup'
import type { NextTask } from './nextTasks'
import { parsePieces, splitProject } from './projectSplit'
import { type ProjectNext, projectReceipts } from './projectNext'
import type { ForwardRecord } from './forwardJournal'
import { ProjectReceipts } from './ProjectReceipts'
import { canShare, finished, projectRuns, reportBlocked, sharingInput, summaryLimit, validSummary, type Batch, type Step } from './projectRun'
import { ReportPicker } from './ReportPicker'
import { checkModels, dispatchProject, localPlan, preview, propose, type ProjectGate, type Request } from './projectDispatch'
import { localModels } from './clientModels'
import { accountPool } from './accountPool'
import { PlanningAccount } from './PlanningAccount'
import { demoData } from './TaskPlanPanel'
import { getSnapshot, subscribeSnapshot } from './routing'
import { priorityLabels, providerNames, taskLabels, type PlanPriority } from './taskKinds'
import { profiles } from './profileData'
import { canvasMemory } from './canvasMemory'
import { insights } from './canvasInsights'
import type { Availability } from './taskPlanner'
import runtime from './runtimeBridge'
import './projectPlanner.css'

export type ProjectProps={
  projects:ProjectNext[]; cleared:ProjectNext[]; initialProject?:string; gate:ProjectGate
  openProject:(row:ProjectNext)=>void
}
type Props=ProjectProps & {
  checks:SetupChecks; rows:NextTask[]; failed:boolean; scanned:number; visit:(key:string)=>void; history:()=>void
}
const states={queued:'Waiting',running:'Running',held:'Held',replied:'Reply received',
  notSent:'Not sent',stopped:'Stopped',unconfirmed:'Check delivery'}
const phases={checking:'Checking assignment',active:'In progress',pausing:'Pausing after this wave',paused:'Queue paused',
  stopping:'Stopping',interrupted:'Review interrupted work',review:'Ready for review',sharing:'Review before sharing'}
const title=(step:Step)=>{
  const d=step.decision
  return d?[providerNames[d.record.selected],d.route.model,d.route.effort,d.account?.label].filter(Boolean).join(' · '):'Check available models'
}
function PieceRow({step,index,steps}:{step:Step;index:number;steps:Step[]}){
  const piece=step.piece
  return <details className="pp-piece">
    <summary><b>{index+1}</b>
      <div><strong>{piece.title}</strong><span>{title(step)}</span>
        <small>{piece.after.length?'After '+piece.after.map(id=>steps.findIndex(s=>s.piece.id===id)+1).join(' + '):'Independent'}
        {' · '}{step.reuse?'Reuse '+step.reuse.title+' with fresh context':'New agent'}</small></div><ChevronRight size={15}/>
    </summary>
    {step.decision?.accountSummary&&<p>Account · {step.decision.accountSummary}</p>}
    <p>{taskLabels[piece.kind]} · {step.decision?.basis||'No eligible model'}</p>
    <pre>{step.prompt}</pre>
  </details>
}
function SharingReview({run}:{run:Batch}){
  const eligible=canShare(run)
  const changed=run.steps.filter((s,i)=>sharingInput(run,i)&&run.summaries.has(s.piece.id)).length
  const invalid=[...run.summaries.values()].some(text=>text!==null&&!validSummary(text))
  return <section className="pp-transfer" aria-label="Review outgoing replies">
    <strong>Where the replies will go</strong>
    <p>Preview the task and reply excerpts. Test reports stay here. Sharing won’t rate the work.</p>
    <details className="pp-summaries">
      <summary>Choose what to share{changed?' · '+changed+' changed':''}</summary>
      <p>Applies to all remaining recipients of each reply in this plan. The project brief stays in every message.</p>
      {run.steps.map((s,i)=>{
        if(!sharingInput(run,i))return null
        const value=run.summaries.get(s.piece.id)
        const change=(text:string|null|undefined)=>projectRuns.control(run.source)?.summarize(run,i,text)
        return <div key={s.piece.id}>
          <label className="pp-line">Step {i+1}
            <select aria-label={'Share from step '+(i+1)} value={value===undefined?'original':value===null?'omit':'summary'}
              onChange={e=>change(e.target.value==='original'?undefined:e.target.value==='omit'?null:'')}>
              <option value="original">Reply excerpt</option>
              <option value="summary">My summary</option>
              <option value="omit">Withhold reply</option>
            </select>
          </label>
          {typeof value==='string'&&<label>Summary from step {i+1} · {value.length}/{summaryLimit}
            <textarea rows={3} aria-label={'Summary from step '+(i+1)} value={value} onChange={e=>change(e.target.value)}
              spellCheck={false} autoComplete="off" aria-invalid={!validSummary(value)}/>
          </label>}
        </div>
      })}
    </details>
    {run.transfers.map(({index,prompt})=>{
      const step=run.steps[index]
      const from=step.piece.after.map(id=>run.steps.findIndex(s=>s.piece.id===id)+1)
      return <div key={index}>
        <small>From {from.length===1?'step':'steps'} {from.join(' + ')} → Step {index+1}</small>
        <strong>{step.piece.title}</strong>
        <span>{title(step)} · {step.reuse?'Reuse '+step.reuse.title:'New agent'}</span>
        <details><summary>Preview message to step {index+1}</summary><pre>{prompt}</pre></details>
      </div>
    })}
    {!eligible&&<p role="alert">{invalid?'Enter a plain-text summary of up to 1,000 characters or choose Withhold reply.':'Check or clear the selected test reports before sharing.'}</p>}
    <button className="pp-primary" disabled={!eligible} onClick={()=>projectRuns.control(run.source)?.share(run)}>
      <Play size={13}/>Share replies and continue</button>
  </section>
}

function StepReport({run,index}:{run:Batch;index:number}){
  const step=run.steps[index],reply=step.result,report=run.reports.get(index)
  if(!reply||step.started===undefined||step.rating==='accepted')return null
  const status=reportBlocked(run,index)?' · Check needed':report?' · Confirmed':''
  return <details className="work-checks">
    <summary>Check tests{status}</summary>
    <ReportPicker started={step.started} report={report} countsOnly
      change={(expected,next)=>projectRuns.report(run.source,index,reply,expected,next)}/>
    <small>Optional. This window keeps counts, report time and review status. Clear the report to review manually.</small>
  </details>
}

function Steps({run,visit}:{run:Batch;visit:Props['visit']}){
  const controls=projectRuns.control(run.source)
  const ready=run.steps.filter(s=>s.state==='replied')
  const reviewed=ready.filter(s=>s.rating==='accepted')
  const saved=useSyncExternalStore(insights.subscribe,insights.read)
  const feedback=(i:number,value:'accepted'|'rework')=>{
    const reply=run.steps[i].result
    if(reply)projectRuns.rate(run.source,i,reply,value,insights.rate)
  }
  return <section className="pp-run" aria-label="Project results">
    <div className="pp-line"><strong role="status">{phases[run.phase]}</strong>
      <span>{ready.length}/{run.steps.length} replies</span></div>
    <p>{run.objective}</p>
    {controls && <div className="pp-line">
      {run.phase==='sharing'?<span>Waiting for your approval</span>:run.phase==='paused'?<button onClick={controls.resume}><Play size={13}/>Resume queue</button>:
        <button onClick={controls.pause} disabled={run.phase!=='checking'&&run.phase!=='active'}><CirclePause size={14}/>Pause queue</button>}
      <button onClick={controls.stop} disabled={run.phase==='stopping'}><Square size={12}/>Stop plan</button>
    </div>}
    {run.reason&&<p className="nu-alert" role="alert">{run.reason}</p>}
    {run.steps.map((s,i)=><article key={s.piece.id} data-state={s.state}>
      <div className="pp-line"><strong>{i+1}. {s.piece.title}</strong>
        {s.runner?<button onClick={()=>visit('agent:'+s.runner)}>{states[s.state]} <ArrowUpRight size={13}/></button>:<span>{states[s.state]}</span>}</div>
      <small>{title(s)}</small>
      <p>{s.piece.acceptance}</p>
      {s.result?.text && <details open={run.steps.length===1}><summary>Read reply</summary><pre>{s.result.text}</pre></details>}
      {s.state==='replied'&&run.role==='work'&&(finished(run)||sharingInput(run,i))&&<StepReport run={run} index={i}/>}
      {s.state==='replied'&&finished(run)&&run.role==='work'&&<div className="pp-feedback">
        <button disabled={reportBlocked(run,i)} aria-pressed={s.rating==='accepted'} aria-label={'Accept step '+(i+1)} onClick={()=>feedback(i,'accepted')}>Accept</button>
        <button aria-pressed={s.rating==='rework'} aria-label={'Rework step '+(i+1)} onClick={()=>feedback(i,'rework')}>Needs work</button>
        {s.rating&&<small>{s.result?.sample&&saved.rows.includes(s.result.sample)?'Rated locally':'This review only'}</small>}
      </div>}
    </article>)}
    {run.phase==='sharing'&&<SharingReview run={run}/>}
    {finished(run)&&run.role==='work'&&!!ready.length&&<>
      <div className="pp-line"><strong>{reviewed.length}/{run.steps.length} accepted</strong>
        {run.phase==='review'&&<button disabled={reviewed.length===run.steps.length||run.steps.some((s,i)=>s.rating==='rework'||reportBlocked(run,i))}
          onClick={()=>run.steps.forEach((s,i)=>{if(!s.rating)feedback(i,'accepted')})}><Check size={13}/>Accept all replies</button>}</div>
      <p>Review against the checks above. Ratings can inform future planning when local history is on. The project stays open.</p>
    </>}
  </section>
}

const goalOf=(row:ProjectNext)=>row.task.goal?.trim()||row.task.name
type Proposal=Pick<Request,'scope'|'parts'|'objective'|'priority'|'reviewSharing'|'localModel'>
function Assignment({row,gate,checks,failed,scanned,proposed,checked}:Pick<Props,'gate'|'checks'|'failed'|'scanned'>&{
  checked:ForwardRecord[]
  row:ProjectNext;proposed?:Proposal
}){
  const [brief,setBrief]=useState(proposed?.objective??goalOf(row))
  const [priority,choose]=useState<PlanPriority|null>(proposed?.priority??null)
  const [localModel,setLocalModel]=useState(proposed?.localModel??'')
  const [oneTurn,setOneTurn]=useState(false)
  const [reuse,toggle]=useState(true)
  const [reviewSharing,setReviewSharing]=useState(!!proposed?.reviewSharing)
  const {rows:accounts}=useSyncExternalStore(accountPool.subscribe,accountPool.read)
  const [scope,setScope]=useState(proposed?.scope??'')
  const [scan,setScan]=useState<Availability>()
  const [checking,check]=useState(false)
  const [warning,warn]=useState('')
  const [clock,tick]=useState(Date.now)
  useEffect(()=>{const id=setInterval(()=>tick(Date.now()),15000);return ()=>clearInterval(id)},[])
  useSyncExternalStore(profiles.subscribe,profiles.read)
  useSyncExternalStore(insights.subscribe,insights.read)
  useSyncExternalStore(canvasMemory.subscribe,canvasMemory.read)
  useSyncExternalStore(subscribeSnapshot,getSnapshot)
  const automatic=checks.result
  const connections=automatic?.connections
  const data=preview?{...demoData,checkedAt:Date.now()}:scan??(automatic&&connections?{
    identities:{claude:connections.auth.claude?.identity},
    methods:{codex:connections.auth.codex?.method,claude:connections.auth.claude?.method},
    installed:connections.installed,tags:automatic.tags??[],checkedAt:automatic.at,
    auth:{codex:connections.auth.codex?.state,claude:connections.auth.claude?.state},
  }:{installed:[],auth:{},checkedAt:0,tags:[]})
  const objective=brief.trim()
  const fromModel=proposed&&objective===proposed.objective
  const parts=useMemo(()=>{
    try{return fromModel?proposed.parts:splitProject(objective)}catch{return []}
  },[objective,proposed,fromModel])
  const canCombine=!fromModel&&parts.length>1
  const single=canCombine&&oneTurn
  const dependent=!single&&parts.some(p=>p.after.length>0)
  const tags=localModels(data.tags,false)
  const missing=!!localModel&&!tags.includes(localModel)
  const request:Request={objective,parts,priority,reuse,scope,role:'work',single,localModel:localModel||undefined,reviewSharing:reviewSharing&&dependent,checked}
  const planRequest:Request={...request,role:'planner'}
  function derive(req:Request){
    try{return parts.length?propose(row,req,data,gate):undefined}catch{return undefined}
  }
  const plan=derive(request),parent=derive(planRequest)
  const blocked=failed||!scanned||checking||!objective||clock-data.checkedAt>=300000||(checked.length>0&&!scan)
  async function refresh(){
    check(true);warn('')
    try{setScan(await checkModels(localPlan(request)||localPlan(planRequest),scope));tick(Date.now())}
    catch{warn('Could not confirm model availability. Check Accounts & usage.')}
    finally{check(false)}
  }
  function start(planning=false){
    const selected=planning?parent:plan
    if(blocked||!selected)return
    try{dispatchProject(row,selected,planning?planRequest:request,gate,setScan)}
    catch{warn('Review the project and check the existing receipts before assigning.')}
  }
  return <div className="pp-assignment">
    {!!checked.length&&<p role="status">New agents only. No previous messages or approvals will be restored. Check models and the intended account before assigning.</p>}
    <label>Project brief<textarea aria-label="Project brief" rows={2} value={brief} maxLength={1500}
      onChange={e=>{setBrief(e.target.value);setOneTurn(false);warn('')}}/></label>
    <div className="pp-line">
      <strong>{single?'One assignment':fromModel?'Proposed by planner':'Automatic breakdown'} · {single?1:parts.length}</strong>
      <select aria-label="Plan priority" value={priority??''} onChange={e=>{
        choose(e.target.value as PlanPriority||null)
        if(e.target.value!=='local')setLocalModel('')
      }}>
        <option value="">My preferences</option>
        {Object.entries(priorityLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select>
    </div>
    {plan?.preference==='local'&&(tags.length>0||missing)&&<label className="pp-line">Local project model
      <select aria-label="Local project model" disabled={checking} value={localModel} onChange={e=>setLocalModel(e.target.value)}>
        <option value="">Auto · installed models</option>
        {missing&&<option value={localModel} disabled>{localModel} (unavailable)</option>}
        {tags.map(tag=><option key={tag} value={tag}>{tag}</option>)}
      </select>
    </label>}
    {plan?.preference!=='local'&&<PlanningAccount rows={accounts} scope={scope} disabled={checking} change={setScope}/>}
    {!plan&&<p role="alert">Check the brief and saved preferences. No tasks will be sent.</p>}
    {plan?.steps.map((step,i)=><PieceRow key={step.piece.id} step={step} steps={plan.steps} index={i}/>)}
    <div className="pp-consent">
    <p>{preview?'Demo only.':'Model calls may cost money.'} {single?'One agent gets the full brief. No files, past chat or agent handoffs.':'Up to two agents at once. Each gets the brief and its step, without files or past chat.'}
      {dependent&&(reviewSharing?' Canvas will wait for approval before sharing replies.':' Dependent steps share reply excerpts across the providers shown.')}</p>
    {dependent&&<label className="pp-review-option"><input type="checkbox" checked={reviewSharing}
      onChange={e=>setReviewSharing(e.target.checked)}/>Review before sharing replies</label>}
    {plan&&<div className="pp-line">
      <button className="pp-primary" disabled={!!blocked||plan.steps.some(s=>!s.decision)} onClick={()=>start()}>
        <Play size={14}/>Assign {plan.steps.length} {plan.steps.length===1?'task':'tasks'}</button>
      <button onClick={()=>void refresh()} disabled={checking}><RefreshCw size={13}/>{checking?'Checking…':'Check models'}</button>
    </div>}
    </div>
    {(failed||!scanned)&&<p role="alert">Waiting for a successful session scan before assignment.</p>}
    {!checking&&plan&&clock-data.checkedAt>=300000&&<p>Use Check models to refresh availability.</p>}
    {missing?<p role="alert">The selected local model is unavailable. Check models or choose another installed model.</p>:
      plan?.steps.some(s=>!s.decision)&&<p>Check available models or connect a provider. A local-only preference always takes priority.</p>}
    {warning&&<p role="alert">{warning}</p>}
    <details className="pp-more"><summary>Planning options</summary>
      {canCombine&&<label><input type="checkbox" checked={single} onChange={e=>setOneTurn(e.target.checked)}/> Keep this brief in one task</label>}
      {!checked.length&&<label><input type="checkbox" checked={reuse} onChange={e=>toggle(e.target.checked)}/> Reuse unused or same-project idle agents with fresh context</label>}
      {!single&&<p>The default breakdown runs locally without model tokens. Ask one model to propose a different plan for review. No workers start until you assign the steps.</p>}
      {!single&&parent&&<><PieceRow step={parent.steps[0]} steps={parent.steps} index={0}/>
        <button disabled={!!blocked||!parent.steps[0].decision} onClick={()=>start(true)}>Ask a model to plan</button></>}
    </details>
  </div>
}

function ProjectDetail({p,row,run}:{p:Props;row:ProjectNext;run?:Batch}){
  const detail=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{if(detail.current)detail.current.scrollTop=0},[run?.role])
  const [ack,setAck]=useState<{key:string;checked:ForwardRecord[]}>()
  const [proposal,setProposal]=useState<Proposal>()
  const prior=projectReceipts(runtime.journal.read().records,row.source)
  const cleared=p.cleared.find(r=>r.source===row.source)
  const historyKey=JSON.stringify([cleared?.version,row.version])
  const pending=prior.filter(runtime.journal.canCheckProject)
  const reviewed=ack?.key===historyKey&&pending.every(r=>ack.checked.includes(r))
  const base=cleared?.assignable&&!projectRuns.uncertain(row.source)?cleared:undefined
  const active=run&&!finished(run)
  const needsReview=!!run||(!reviewed&&(!row.assignable||!!pending.length))
  const canReview=!!base&&!active&&needsReview
  const related=p.rows.filter(s=>row.related.includes(s.key))
  const raw=run?.role==='planner'?run.steps[0]?.result?.text:undefined
  const candidate=useMemo(()=>{try{return raw?parsePieces(raw):undefined}catch{return undefined}},[raw])
  function next(use=false,checked:ForwardRecord[]=[]){
    if(active||!pending.every(r=>checked.includes(r)))return
    setProposal(use&&candidate&&run?{scope:run.scope??'',parts:candidate,objective:run.objective,priority:run.preference,reviewSharing:run.reviewSharing,localModel:run.localModel}:undefined)
    setAck({key:historyKey,checked})
    projectRuns.dismiss(row.source)
  }
  return <div ref={detail} className="nu-detail pp-detail">
    <div className="pp-line pp-title"><h2>{row.task.name}</h2>
      <button onClick={()=>p.openProject(row)}>Open project <ArrowUpRight size={14}/></button></div>
    {run?<Steps run={run} visit={p.visit}/>:<div className="nu-reason"><strong>{row.title}</strong><p>{row.reason}</p></div>}
    {run&&finished(run)&&!base&&<p>{projectRuns.uncertain(row.source)?
      'Check the original tool and account. New rounds are paused in this window, even if you clear history.':cleared?.reason||row.reason}</p>}
    {!!related.length&&!run&&<details className="pp-more" open={!row.assignable}>
      <summary>Related sessions · {related.length}</summary>
      {related.map(t=><button key={t.key} onClick={()=>p.visit(t.key)}>{t.agent.title} · {t.title}<ArrowUpRight size={12}/></button>)}
    </details>}
    {raw&&!candidate&&<p role="alert">The planner returned an invalid breakdown. No child tasks started.</p>}
    {!row.ambiguous&&prior.length>0&&<ProjectReceipts key={historyKey+String(reviewed)} taskId={row.task.id}
      records={prior} pending={pending} history={p.history}
      proposal={!!candidate} review={canReview?(checked,use)=>next(use,checked):undefined}/>}
    {canReview&&!pending.length&&<div className="pp-line">
      {candidate&&<button className="pp-primary" onClick={()=>next(true)}>Review proposed steps</button>}
      <button onClick={()=>next()}>{run?.role==='planner'?'Use local breakdown':run?.phase==='interrupted'?'Review again':'Plan another round'}</button>
    </div>}
    {base&&!needsReview&&<Assignment key={historyKey} row={base} checked={pending} gate={p.gate} failed={p.failed} scanned={p.scanned}
      checks={p.checks} proposed={proposal}/>}
    {!!prior.length&&row.ambiguous&&<button onClick={p.history}>Check previous receipts</button>}
  </div>
}

export function ProjectPlanner(p:Props){
  const runs=useSyncExternalStore(projectRuns.subscribe,projectRuns.read)
  const [query,search]=useState('')
  const [selection,pick]=useState(p.initialProject||p.projects[0]?.task.id)
  const active=p.projects.find(r=>r.task.id===selection)
  const visible=p.projects.filter(r=>[r.task.name,r.task.goal,r.reason,r.title].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <div className="nu-body pp-body">
    <section className="nu-index">
      <div className="nu-tools"><label><Search size={14}/><input placeholder="Search projects" aria-label="Search projects" value={query}
        onChange={e=>search(e.target.value)}/></label></div>
      <div className="nu-list">
        {visible.map(row=>{
          const run=runs.get(row.source)
          return <button className="nu-row" key={row.source} aria-pressed={row===active} onClick={()=>pick(row.task.id)}
            data-category={row.category}><span><i/>{run?phases[run.phase]:row.title}</span><strong>{row.task.name}</strong>
            <small>{run?run.steps.filter(s=>s.state==='replied').length+'/'+run.steps.length+' replies':row.task.goal||row.reason}</small></button>
        })}
        {!visible.length&&<p>No matching projects</p>}
      </div>
      <footer><small>Saved projects · {p.projects.filter(t=>t.assignable&&!runs.has(t.source)).length} ready</small></footer>
    </section>
    {active&&visible.includes(active)?<ProjectDetail key={active.source} p={p} row={active} run={runs.get(active.source)}/>:
      <div className="nu-empty"><ListChecks size={24}/>Choose a project to review its next steps.</div>}
  </div>
}
