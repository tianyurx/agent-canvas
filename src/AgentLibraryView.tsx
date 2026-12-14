import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { ArchiveRestore, ArrowRight, BookOpen, Check, ChevronLeft, LockKeyhole, RotateCcw, Snowflake, X } from 'lucide-react'
import { insights } from './canvasInsights'
import { demoCollaboration, reviewCollaboration } from './collaborationReview'
import { recommendAgent, type LibraryScenario } from './agentLibrary'
import { checkExampleHandoff, createRehearsal, exampleReceiver, receivingHosts, reviewCompatibility, type Receiver } from './libraryReview'
import { makeSkillFixture, skillProjects, skillScenarios, type SkillProject, type SkillScenario } from './skillFixtures'
import { readSkillEvaluation, type SkillEvaluation } from './skillEvaluation'
import './agentLibrary.css'

const stores=new Map<SkillProject,ReturnType<typeof createRehearsal>>()
const rehearsal=(project:SkillProject)=>{
  if(!stores.has(project))stores.set(project,createRehearsal(project))
  return stores.get(project)!
}
insights.subscribe(()=>{
  const state=insights.read()
  if(!state.enabled || !state.rows.length) for(const store of stores.values())store.clear()
})

const names={
  same:'Continue the review',released:'Worker released',different:'Another review',models:'Compare model and effort',busy:'Worker busy',stale:'Expired session',
  missing:'Missing skill',archived:'Archived role',running:'Work in progress',uncertain:'Receipt missing',new:'No matching role',
  expensive:'Expensive history',conflict:'Write conflict',quota:'Quota exhausted',
}
const decisions={fresh:'Start from the role',resume:'Resume the checkpoint',reuse:'Reuse the idle reviewer',
  follow:'Follow existing work',verify:'Verify delivery',blocked:'Hold this assignment',create:'Create a new role'}
const reports:Record<SkillScenario,string>={
  improved:'Missing MCP tools',insufficient:'Small sample',unconfirmed:'Unverified use',unchanged:'No change',
  regression:'False block',inconclusive:'Inconclusive result','wrong-scope':'Other workspace',stale:'Changed baseline',
  corrupt:'Invalid report',missing:'Missing file','provider-error':'Provider failure','mismatched-conditions':'Different settings',unsafe:'Added permissions',
}
type Example=keyof typeof names
type Store=ReturnType<typeof createRehearsal>
type State=ReturnType<Store['read']>
const price=(usd:number|null)=>usd===null?'Unknown':'$'+usd.toFixed(2)

export function LibraryButton({disabled=false}:{disabled?:boolean}) {
  const [open,setOpen]=useState(false)
  return <><button type="button" className="toolbar-button al-launch" disabled={disabled} aria-haspopup="dialog" onClick={()=>setOpen(true)}>
    <BookOpen size={14}/>Agent Library</button>
    {open && createPortal(<LibraryDialog close={()=>setOpen(false)}/>,document.body)}</>
}

export function LibraryDialog({close}:{close:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null)
  const [project,choose]=useState<SkillProject>('Atlas')
  const [review,show]=useState(false)
  const [scenario,scenarioFor]=useState<Example>('same')
  const [fresh,reset]=useState(false)
  const [cheaper,cost]=useState(false)
  const {enabled}=useSyncExternalStore(insights.subscribe,insights.read)
  const store=rehearsal(project)
  const state=useSyncExternalStore(store.subscribe,store.read)
  useLayoutEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  useLayoutEffect(()=>{
    const main=ref.current?.querySelector<HTMLElement>('.al-body')
    main?.scrollTo(0,0)
    main?.focus({preventScroll:true})
  },[review,project])
  const data=store.library(Object.hasOwn({new:1,expensive:1,conflict:1,quota:1},scenario)?'same':scenario as LibraryScenario)
  if(!enabled)data.roles.forEach(role=>role.history=[])
  if(scenario==='new'){data.roles=[];data.request.allowCreate=true}
  if(scenario==='expensive')data.sessions[0].estimateUsd=0.11
  if(scenario==='conflict')data.request.writeConflict=true
  if(scenario==='quota')data.roles[0].quotaRemaining=0
  const {request}=data
  if(scenario==='models')request.priority=cheaper?'cost':'speed'
  const result=recommendAgent(data,fresh)
  const option=result.choice, role=option?.role??data.roles[0], stats=option?.stats
  function change(next:Example){scenarioFor(next);reset(false)}
  return <dialog className="al-dialog" ref={ref} aria-label="Agent Library"
    onCancel={e=>{e.preventDefault();e.stopPropagation();if(review)show(false);else close()}}>
    <header className="al-header">
      {review?<button type="button" className="icon-button" aria-label="Back to library" onClick={()=>show(false)}><ChevronLeft size={18}/></button>
        :<BookOpen size={19}/>}
      <h2>{review?'Review improvement':'Agent Library'}</h2>
      <span className="al-tag">Offline sample</span>
      <button type="button" className="icon-button" aria-label="Close library" onClick={close}><X size={17}/></button>
    </header>
    <div className="al-body" tabIndex={-1}>
      <div className="al-top">
        <label>Sample workspace<select value={project} onChange={e=>{choose(e.target.value as SkillProject);change('same')}}>
          {skillProjects.map(p=><option key={p} value={p}>{p} · {p==='Atlas'?'Codex':'Claude'}</option>)}
        </select></label>
        {!review && <label>Assignment<select value={scenario} onChange={e=>change(e.target.value as Example)}>
          {Object.entries(names).map(([id,title])=><option key={id} value={id}>{title}</option>)}
        </select></label>}
        {review && <span className="al-context">handoff-reviewer · check-handoff v{state.version}</span>}
      </div>
      {review ? enabled ? <Review key={project} {...{store,state,project}}/> :
        <p className="al-panel">Local tracking is off. Skill suggestions are paused. Ordinary assignments remain available.</p> : <>
        <section className="al-panel al-decision" data-action={result.action} aria-live="polite">
          <div className="al-line"><strong>{decisions[result.action]}</strong>{option && <span>Est. {price(option.estimateUsd)}</span>}</div>
          <p>{result.reason}</p>
          {enabled && state.preference && <p>Project preference · {state.preference}</p>}
          {scenario==='models' && <label className="al-check"><input type="checkbox" checked={cheaper} onChange={e=>cost(e.target.checked)}/>
            Prefer lower cost at equal acceptance</label>}
          {option && scenario!=='models' && <div className="al-actions">
            <button type="button" onClick={()=>reset(!fresh)}>{fresh?'Use recommendation':'Start fresh'}</button>
            {option.instance && scenario==='same' && <button type="button" onClick={()=>change('released')}><ArchiveRestore size={13}/>Release idle worker</button>}
          </div>}
        </section>
        {role && <section className="al-panel">
          <div className="al-line"><strong>handoff-reviewer</strong><span>Role v{role.version} · {role.scope.provider}</span></div>
          <p>{role.model} · {role.effort} effort · {role.scope.branch} @ {role.scope.baseCommit}</p>
          <div className="al-stats">
            <span>Accepted<b>{stats?stats.accepted+' / '+stats.rated:'Unknown'}</b></span>
            <span>Rework<b>{stats?.rework??'Unknown'}</b></span>
            <span>Median time<b>{stats?.medianSeconds!=null?stats.medianSeconds+' s':'Unknown'}</b></span>
            <span>Reported cost<b>{price(stats?.costUsd??null)}</b></span>
          </div>
          <div className="al-line al-skill">
            <span>check-handoff v{state.version}{state.frozen?' · Frozen':state.dismissed?' · Dismissed':''}</span>
            {enabled?<button className="al-primary" type="button" onClick={()=>show(true)}>
              {state.frozen||state.dismissed||state.version===2?'Review version':'Review improvement'}<ArrowRight size={14}/></button>
              :<span>Tracking off</span>}
          </div>
        </section>}
        <details className="al-fold">
          <summary>Scope and alternatives</summary>
          <p>{project} · {request.scope.account} · {request.taskId} · {price(request.budgetUsd)} budget</p>
          {option?.session && <p>{option.session.id} · checkpoint {option.session.checkpoint?.id}</p>}
          {result.alternatives.map((o,i)=><p key={i}>{decisions[o.action]} · {o.role.model} · {o.role.effort} effort · {price(o.estimateUsd)} estimated</p>)}
          {result.exclusions.map(s=><p key={s}>{s}</p>)}
          <p>A clean session retains the approved role without the earlier conversation.</p>
        </details>
        {enabled && <Lessons key={project} {...{project,store,state}}/>}
      </>}
    </div>
    <footer><LockKeyhole size={13}/>Simulated data · No model calls, messages or file changes. Resets on reload.</footer>
  </dialog>
}

function Review({project,store,state}:{project:SkillProject;store:Store;state:State}){
  const [scenario,select]=useState<SkillScenario>('improved')
  const [report,load]=useState<SkillEvaluation>()
  const [confirm,prompt]=useState(false),[busy,working]=useState(false)
  const [warning,warn]=useState('')
  const alive=useRef(true)
  const active=state.version===2
  useLayoutEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
  useEffect(()=>{
    let live=true
    if(!state.frozen && !state.dismissed){
      const {target,files}=makeSkillFixture(project,scenario)
      void readSkillEvaluation(target,files).then(result=>{if(live)load(result)})
    }
    return ()=>{live=false}
  },[project,scenario,state.frozen,state.dismissed])
  async function approve(){
    if(busy || !confirm || !report || report.status!=='reviewable')return
    working(true)
    try {
      const saved=await store.confirm(state,scenario,active?'restore':'accept',()=>alive.current&&insights.read().enabled)
      if(!saved)warn('The sample changed. Review the current version again.')
    }catch{warn('Could not verify this version. Check the sample again.')}
    finally{working(false);prompt(false)}
  }
  const visible=!(state.frozen||state.dismissed)
  const rows=report?.cases??[]
  return <>
    <div className="al-line">
      <span>Sample v{state.version} {state.frozen?'· Frozen':state.dismissed?'· Dismissed':'· In memory'}</span>
      <div className="al-actions">
        {!active && !state.frozen && <button type="button" disabled={busy}
          onClick={()=>{prompt(false);state.dismissed?store.reopen():store.dismiss()}}>{state.dismissed?'Reopen example':'Dismiss'}</button>}
        <button type="button" disabled={busy} onClick={()=>{prompt(false);store.freeze()}}><Snowflake size={14}/>{state.frozen?'Unfreeze':'Freeze version'}</button>
      </div>
    </div>
    {state.message && <p role="status" className="al-saved"><Check size={14}/>{state.message}</p>}
    {visible ? <>
      {!active && <label className="al-test">Test report<select disabled={busy} value={scenario}
        onChange={e=>{select(e.target.value as SkillScenario);load(undefined);prompt(false);warn('')}}>
        {skillScenarios.map(s=><option key={s} value={s}>{reports[s]}</option>)}
      </select></label>}
      {report ? <>
        <section className="al-panel al-decision" data-action={report.status} aria-live="polite">
          <div className="al-line"><strong>{report.status==='reviewable'?active?'Accepted in this sample':'Check tools before handoff':'Keep the original'}</strong>
            {!!rows.length && <b>{rows.filter(r=>r.before).length}/{rows.length} → {rows.filter(r=>r.after).length}/{rows.length}</b>}</div>
          <p>{report.reason}</p>
        </section>
        {report.baseline && <div className="al-versions">
          <section><strong>Original · v1</strong><pre>{report.baseline}</pre></section>
          <section><strong>{active?'Accepted':'Proposed'} · v2</strong><pre>{report.candidate}</pre></section>
        </div>}
        {!!rows.length && <details className="al-fold">
          <summary>Held-out checks · {rows.length} simulated cases</summary>
          <table><thead><tr><th>Case</th><th>v1</th><th>v2</th></tr></thead><tbody>
            {rows.map(r=><tr key={r.id}><td>{r.label}</td>{[r.before,r.after].map((pass,i)=><td key={i} data-pass={pass}>{pass?'Pass':'Miss'}</td>)}</tr>)}
          </tbody></table>
        </details>}
        {report.baseline && <details className="al-fold">
          <summary>Revision evidence and diff</summary>
          <p>{project} · {makeSkillFixture(project,scenario).target.runId} · original role v1</p>
          <p>Skill use {report.confirmedUse?'confirmed in sample':'unknown'} · Elapsed time and cost unknown</p>
          <pre>{report.diff||'No differences'}</pre>
        </details>}
        {report.status==='reviewable' && <div className="al-line">
          <span>{confirm?'Only this in-memory example will change.':'Original v1 retained for rollback.'}</span>
          <div className="al-actions">{confirm?<><button type="button" disabled={busy} onClick={()=>prompt(false)}>Cancel</button>
            <button type="button" disabled={busy} className="al-primary" onClick={()=>void approve()}>{active?'Confirm rollback':'Confirm sample change'}</button></>:
            <button type="button" className="al-primary" onClick={()=>prompt(true)}>{active?<><RotateCcw size={14}/>Roll back to v1</>:'Try v2 in sample'}</button>}</div>
        </div>}
      </>:<p role="status">Checking revisions…</p>}
      {warning && <p role="alert">{warning}</p>}
    </>:<p className="al-panel">{state.frozen?'This version is frozen. Unfreeze it to review changes.':'Suggestion dismissed for this sample. Other projects are unchanged.'}</p>}
    {active && <Compatibility state={state} project={project}/>}
  </>
}

function Compatibility({state,project}:{state:State;project:SkillProject}) {
  const [host,setHost]=useState<Receiver>('Hermes')
  const [condition,setCondition]=useState('ready')
  const receiver=exampleReceiver(host,project)
  if(condition==='denied')receiver.permissions=[]
  if(condition==='missing')receiver.tools=[]
  if(condition==='unknown')receiver.verified=false
  if(condition==='changed')receiver.digest=null
  const review=reviewCompatibility(project,state,receiver)
  return <section className="al-panel">
    <strong>Reuse on another platform</strong>
    <p>Only the check is shared. Each receiver supplies its own skill, permissions and account.</p>
    <div className="al-top">
      <label>Receiver<select value={host} onChange={e=>setHost(e.target.value as Receiver)}>
        {receivingHosts.map(h=><option value={h} key={h}>{h}</option>)}</select></label>
      <label>Receiving environment<select value={condition} onChange={e=>setCondition(e.target.value)}>
        <option value="ready">Verified</option><option value="unknown">Unverified account</option>
        <option value="missing">Missing MCP tool</option><option value="denied">Access denied</option>
        <option value="changed">Different skill</option>
      </select></label>
    </div>
    <p role="status">{review.reason}</p>
    {review.procedure && <p className="al-saved">Issue search present → {checkExampleHandoff(review,['issues'],['issues'])} · Absent → {checkExampleHandoff(review,['issues'],[])}</p>}
  </section>
}


function Lessons({project,store,state}:{project:SkillProject;store:Store;state:State}){
  const [conflict,choose]=useState(false)
  const [budget,setBudget]=useState('0.15')
  const result=reviewCollaboration({...demoCollaboration(project),overlappingWrites:conflict,budgetUsd:Number(budget)})
  const [note,edit]=useState(result.suggestion??'')
  return <details className="al-fold">
    <summary>Lessons from sample reviews</summary>
    <p>Role v1 · {result.serial.rated} matched cases including planning, transfers, retries and review.</p>
    <div className="al-line">
      <label>Budget per run<select value={budget} onChange={e=>setBudget(e.target.value)}>
        <option value="0.15">$0.15</option><option value="0.10">$0.10</option><option value="0.05">$0.05</option>
      </select></label>
      <label className="al-check"><input type="checkbox" checked={conflict} onChange={e=>choose(e.target.checked)}/>Overlapping writes</label>
    </div>
    <p>Serial · {result.serial.seconds} s · {price(result.serial.costUsd)} &nbsp; Parallel · {result.parallel.seconds} s · {price(result.parallel.costUsd)}</p>
    <p role="status"><b>Plan · {result.decision}</b> · {result.reason}</p>
    {result.suggestion && !state.forgotten && <>
      <label>{project} preference · {result.corrections} confirmed corrections
        <textarea aria-label="Sample preference" rows={2} maxLength={200} readOnly={!!state.preference}
          value={state.preference||note} onChange={e=>edit(e.target.value)}/></label>
      <div className="al-actions">
        <button type="button" disabled={!note.trim()} onClick={()=>store.prefer(state.preference?'':note)}>
          {state.preference?'Unpin preference':'Pin sample preference'}</button>
        <button type="button" onClick={()=>{edit('');store.forgetPreference()}}>Forget preference</button>
      </div>
    </>}
    {state.forgotten && <p>Sample preference forgotten.</p>}
  </details>
}
