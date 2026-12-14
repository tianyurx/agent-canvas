import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Clock3, GitMerge, Layers, Send } from 'lucide-react'
import { planDevices, planHints, type Priority, type DevicePlan } from './devicePlan'
import type { Device, Job, Kind, PlanSubmission } from './dispatch'
import './devicePlanning.css'

const money=(cents:number)=>'$'+(cents/100).toFixed(2)
const duration=(seconds:number)=>seconds<60?seconds+'s':Math.floor(seconds/60)+'m'+(seconds%60?' '+seconds%60+'s':'')
const clock=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'})
const due=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'})
const localDate=(ms:number|null)=>{
  if(!ms)return ''
  const d=new Date(ms)
  return new Date(ms-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
}
function budgetInCents(s:string){
  if(!s.trim())return null
  if(!/^\d{1,4}(?:[.,]\d{1,2})?$/.test(s.trim()))throw Error('Enter a nonnegative US dollar amount with at most two decimal places.')
  return Math.round(Number(s.replace(',','.'))*100)
}
export function DeviceEstimates({device:d}:{device:Device}){
  const r=d.route
  if(!r)return null
  return <p className="dp-estimates">{r.runtime==='codex'?'Codex · Plans only':'Ollama'} · {r.turns} planned steps left
    {r.quota!==null?' · '+r.quota+'% quota at sign-in':''}<br/>
    {d.observed?'Average '+duration(d.observed):'Estimate '+duration(r.seconds)} · {money(r.cents)} est. per step</p>
}

type Props={title:string;prompt:string;devices:Device[];now:number;target:string;chosen?:Kind;locked:boolean
  disabled:boolean;remaining:number;onReview:(open:boolean)=>void;assign:(p:PlanSubmission)=>void}
type Snapshot={plan:DevicePlan;devices:Device[];priority:Priority}
const labels={balanced:'Balanced',cost:'Lower cost',speed:'Faster finish'}

function changed(snap:Snapshot,devices:Device[],now:number,remaining:number){
  const {submission:p,seconds}=snap.plan
  if(p.deadline!==null&&now+seconds*1000>=p.deadline)return 'The estimated finish is past the deadline.'
  if(remaining<p.steps.length)return 'The queue is full.'
  for(const target of new Set(p.steps.map(s=>s.target))){
    const before=snap.devices.find(d=>d.id===target)!
    const d=devices.find(v=>v.id===target)
    if(!d||d.state!=='idle'||d.model!==before.model||d.label!==before.label||d.observed!==before.observed||
      d.specialty!==before.specialty||d.priority!==before.priority||
      JSON.stringify(d.route)!==JSON.stringify(before.route))return 'Device availability or estimates changed.'
  }
}

export function DevicePlanning(props:Props){
  const {title,prompt,devices,now,target,chosen,locked,disabled,remaining,onReview,assign}=props
  const hints=planHints(prompt,now)
  const [priority,setPriority]=useState<Priority>()
  const [deadline,setDeadline]=useState<string>()
  const [limit,budget]=useState('')
  const [localOnly,local]=useState(false)
  const [pin,select]=useState(target)
  const [snap,setPlan]=useState<Snapshot>()
  const [error,fail]=useState('')
  const [at,tick]=useState(Date.now)
  const [allow,consent]=useState(false)
  const review=useRef<HTMLDivElement>(null)
  const when=deadline??localDate(hints.deadline)
  const requested=priority??hints.priority
  useEffect(()=>{
    if(!snap)return
    review.current?.focus()
    review.current?.scrollIntoView({block:'nearest'})
    const timer=window.setInterval(()=>tick(Date.now()),5000)
    return ()=>window.clearInterval(timer)
  },[snap])
  function preview(){
    fail('')
    try{
      const now=Date.now()
      const plan=planDevices({title,prompt,devices,now,priority:requested,deadline:when?new Date(when).getTime():null,
        target:pin||undefined,kind:chosen,budget:budgetInCents(limit),localOnly})
      if(plan.submission.steps.length>remaining)throw Error('Not enough space in the queue. Review recent tasks.')
      tick(now)
      setPlan({plan,devices,priority:requested})
      onReview(true)
    }catch(e){fail(e instanceof Error?e.message:'Unable to plan this request.')}
  }
  if(!snap)return <div className="dp-plan" onChange={()=>fail('')}>
    <div className="dp-line dp-prefs"><label>Optimize for
      <select value={requested} onChange={e=>setPriority(e.target.value as Priority)} disabled={locked}>
        {Object.entries(labels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Est. limit · USD<input inputMode="decimal" placeholder="Optional" value={limit} maxLength={8}
        onChange={e=>budget(e.target.value)} disabled={locked}/></label>
    </div>
    <label>Finish by · local time<input type="datetime-local" value={when} disabled={locked} onChange={e=>setDeadline(e.target.value)}/></label>
    {(priority!==undefined||deadline!==undefined)&&<button className="dp-quiet" onClick={()=>{setPriority(undefined);setDeadline(undefined);fail('')}}>Use suggestions</button>}
    <details className="dp-options">
      <summary>Device options{localOnly?' · Ollama only':''}{pin?' · '+(devices.find(d=>d.id===pin)?.label??'Unavailable'):''}</summary>
      <label className="dp-allow"><input type="checkbox" disabled={locked} checked={localOnly}
        onChange={e=>{local(e.target.checked);select('')}}/>Use Ollama on my devices only</label>
      <label>Plan on<select value={pin} onChange={e=>select(e.target.value)} disabled={locked}>
        <option value="">Automatic</option>
        {pin&&!devices.some(d=>d.id===pin)&&<option value={pin} disabled>Unavailable</option>}
        {devices.filter(d=>d.id===pin||d.route&&(!localOnly||d.route.runtime==='ollama')).map(d=>
          <option key={d.id} value={d.id}>{d.label} · {d.model} · {d.id.slice(-6)}</option>)}
      </select></label>
    </details>
    <p>Canvas suggests up to four steps. Review the devices and text before sending. No files are opened or changed.</p>
    {error&&<p className="dp-warning" role="alert">{error}</p>}
    <button type="button" className="dp-send" disabled={disabled||locked||!prompt.trim()} onClick={preview}>
      Review plan <ArrowRight size={16}/></button>
  </div>

  const {steps:timing,submission,seconds,cents}=snap.plan
  const {steps}=submission
  const parallel=timing.filter(s=>s.start===0).length
  const external=steps.some(s=>s.runtime==='codex')
  const issue=changed(snap,devices,at,remaining)
  const number=(id:string)=>steps.findIndex(s=>s.id===id)+1
  return <div className="dp-plan dp-review" aria-label="Assignment review" role="region" ref={review} tabIndex={-1}>
    <div className="dp-line">
      <h3>{submission.title}</h3>
      <button className="dp-quiet" disabled={locked} onClick={()=>{setPlan(undefined);consent(false);onReview(false)}}><ArrowLeft size={14}/> Edit</button>
    </div>
    <div className="dp-summary">
      <div><span>Est. finish</span><strong>{clock.format(at+seconds*1000)}</strong></div>
      <div><span>Duration</span><strong>{duration(seconds)}</strong></div>
      <div><span>Est. cost</span><strong>{money(cents)}</strong></div>
    </div>
    <p>{labels[snap.priority]} · {parallel>1?parallel+' in parallel':'Sequential'}{submission.deadline?' · Due '+due.format(submission.deadline):''}
      {submission.budget!==null?' · Limit '+money(submission.budget):''}</p>
    <ol className="dp-steps">{steps.map((step,i)=>{
      const device=snap.devices.find(d=>d.id===step.target)!
      const timingStep=timing[i]
      return <li key={step.id}>
        <div className="dp-line"><b>{step.title}</b>
          <span>{step.after.length?'After '+step.after.map(number).join(' + '):timingStep.start?'Next on device':'Start'}</span></div>
        <div className="dp-line"><strong>{device.label}</strong><span>{duration(timingStep.seconds)} · {money(step.cents)}</span></div>
        <p>{step.runtime==='codex'?'Codex':'Ollama'} · {step.model} · {device.id.slice(-6)}</p>
        <details><summary>Why this device &amp; full instructions</summary>
          <p>{timingStep.reason} · {device.route!.turns} steps left</p>
          <pre dir="auto">{step.prompt}</pre>
        </details>
      </li>
    })}</ol>
    <p>Costs are estimates. Providers control billing. The queue keeps titles and results. Each device receives its instructions{steps.some(s=>s.after.length>0)?' and the full outputs of the steps it depends on':''}.</p>
    {external&&<label className="dp-allow dp-warning"><input type="checkbox" disabled={locked} checked={allow} onChange={e=>consent(e.target.checked)}/>
      Allow the listed Codex steps to send their inputs to OpenAI and use subscription quota.</label>}
    {issue&&!locked&&<p role="alert" className="dp-warning">{issue} Edit and review again.</p>}
    <button className="dp-send" disabled={locked||disabled||!!issue||external&&!allow} onClick={()=>{
      const risk=changed(snap,devices,Date.now(),remaining)
      if(risk){tick(Date.now());return}
      assign(submission)
    }}><Send size={16}/>Assign {steps.length} {steps.length===1?'step':'steps'}</button>
  </div>
}

export function PlanReport({jobs,devices,continueFrom}:{jobs:Job[];devices:Map<string,Device>;continueFrom?:(title:string,result:string)=>void}){
  const meta=jobs[0].plan!
  const completed=jobs.filter(j=>j.state==='completed')
  const end=jobs.filter(j=>!jobs.some(other=>other.plan!.after.includes(j.id)))
  const active=jobs.filter(j=>['running','stopping','queued'].includes(j.state))
  const uncertain=jobs.some(j=>j.state==='unknown')
  const done=completed.length===jobs.length
  const cost=jobs.reduce((n,j)=>n+devices.get(j.target!)!.route!.cents,0)
  return <section className="dp-report" aria-label={'Project summary for '+meta.title}>
    <div className="dp-line"><Layers size={16}/><h4>{meta.title}</h4><span>{completed.length}/{jobs.length}</span></div>
    <div className="dp-line"><strong>{done?<><Check size={14}/> All replies received</>:uncertain?'Check device receipts':active.length?'In progress':'Incomplete'}</strong>
      <span>{money(cost)} planned</span></div>
    {meta.deadline!==null&&<p><Clock3 size={12}/> Due {due.format(meta.deadline)}</p>}
    {done&&end.map(j=><details key={j.id} open={end.length===1}>
      <summary><GitMerge size={13}/>{end.length===1?'Final response':j.title}</summary>
      <pre dir="auto">{j.result}</pre>
    </details>)}
    {done&&end.length===1&&end[0].result&&<button className="dp-quiet" type="button" disabled={!continueFrom}
      title={continueFrom?'Open an editable draft':'Finish your current draft first'}
      onClick={()=>continueFrom?.(meta.title,end[0].result!)}>Continue this project <ArrowRight size={14}/></button>}
    {!done&&jobs.some(j=>['cancelled','failed'].includes(j.state))&&<p>Some steps stopped. Dependent work cannot continue. Check each receipt below.</p>}
  </section>
}
