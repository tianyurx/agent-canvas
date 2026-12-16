import {ReplayButton} from './TeamReplayPanel'
import { useEffect, useMemo, useRef, useState } from 'react'
import { PlaybookPanel, type BookView } from './PlaybookPanel'
import { addSchedules } from './playbooks'
import type { Playbooks } from './usePlaybooks'
import { SettingHistory } from './SettingHistory'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ArrowUpRight, CalendarClock, Check, ChevronRight, Clock3, MessageCircle, List, RefreshCw, Search, X } from 'lucide-react'
import { analyse, compare, demoInventory, isSystem, offsets, project, safeShift, shiftRule, suggestShift, type Inventory, type Clash, type Projection, type Schedule } from './schedules'
import './schedules.css'
import { ScheduleCalendar } from './ScheduleCalendar'
import { ScheduleChat, type SetupChatProps } from './ScheduleChat'

const native=isTauri()
const mac=native && /Macintosh|Mac OS/.test(navigator.userAgent)
const tz=Intl.DateTimeFormat().resolvedOptions().timeZone
const short=new Intl.DateTimeFormat('en-US',{weekday:'short',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const time=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const date=(ts:number|null)=>ts==null?'No start in 7 days':short.format(ts)
function status(t:Schedule){
  if(t.state==='unknown')return 'Unverified'
  if(t.source==='launchd')return t.state==='active'?'Loaded':'Not loaded'
  if(t.source==='crontab' && t.state==='active')return 'Listed'
  if(t.source==='windows')return t.state==='active'?'Enabled':'Disabled'
  return t.state==='active'?'Active':'Paused'
}
function cadence(step:number){
  const interval=step%3600000===0?step/3600000+' h':step%60000===0?step/60000+' min':step/1000+' s'
  return 'Every '+interval
}
function ruleText(t:Schedule){
  if(t.ruleType==='once' && /^\d{10,15}$/.test(t.rule))return date(+t.rule)
  if(t.ruleType==='interval'){
    const step=Number(t.rule)
    if(step>0 && Number.isSafeInteger(step))return cadence(step)
  }
  if(t.ruleType==='upcoming')return 'System-reported starts'
  return t.rule||'Rule unavailable'
}
const initial:Inventory={tasks:[],sources:[]}
const key=(pair:Clash)=>JSON.stringify([pair.left.task.id,pair.right.task.id].sort())
const title=(c:Clash)=>c.match==='body'?'Matching instructions':c.match?'Similar names':c.shared?'Shared folder':c.exact?'Same start time':'Close start times'
const tip=(c:Clash)=>c.first
  ? time.format(c.first[0])+(c.first[0]!==c.first[1]?' / '+time.format(c.first[1]):'')+' · '+c.count+(c.count===1?' match':' matches')
  : 'No matching start found'

type Receipt={inventory:Inventory;undo:string}
type Restore={token:string;task:Schedule;before:Inventory}
function editable(task:Schedule){
  return !!task.revision && (task.source==='codex' && task.ruleType==='rrule' ||
    ['claude','cowork'].includes(task.source) && task.ruleType==='cron')
}
function readBack(data:Inventory,expected:Schedule){
  const matches=data.tasks.filter(t=>t.id===expected.id)
  const t=matches[0]
  return matches.length===1 && t.source===expected.source && t.profile===expected.profile &&
    t.state==='active' && !t.timeZone && t.ruleType===expected.ruleType && t.rule===expected.rule
}
type Mode='Calendar'|'Review'|'Active'|'Paused'|'All'|'Local system'|'Check a time'
export function SchedulePanel({teamContext,submitOnOpen,playbooks,initialBook,onMergeReview,remote,close,createTask,projectAction,projectPanel,streams,organize,startChat=false,next,setup,welcome,reviewSetup,repairs}:SetupChatProps & {playbooks:Playbooks; initialBook?:{book:string;goal?:string};createTask:(draft:import("./taskChat").ChatTaskDraft)=>void;close:()=>void;startChat?:boolean;next:(project?:string)=>void}){
  const [chat,setChat]=useState(startChat)
  const [chatMounted,setChatMounted]=useState(startChat)
  const dialog=useRef<HTMLDialogElement>(null)
  const [sourceInventory,setInventory]=useState(initial)
  const [books,viewBooks]=useState<BookView|undefined>(()=>initialBook&&{zh:false,book:initialBook.book,
    draft:initialBook.goal?{goal:initialBook.goal,criteria:'',model:'',timing:{cadence:'daily',day:1,time:'08:00'}}:undefined})
  const inventory=useMemo(()=>addSchedules(sourceInventory,playbooks.books),[sourceInventory,playbooks.books])
  const [busy,setBusy]=useState(true)
  const [error,setError]=useState('')
  const [now,setNow]=useState(()=>Date.now())
  const [revision,setRevision]=useState(0)
  const [mode,setMode]=useState<Mode>('Review')
  const [filter,setFilter]=useState('')
  const [source,setSource]=useState('')
  const [margin,setMargin]=useState(5)
  const [selected,select]=useState('')
  const [reviewed,mark]=useState(new Set<string>())
  const [proposal,setProposal]=useState('09:00')
  const [weekdays,setWeekdays]=useState(false)
  const [name,setName]=useState('')
  const [feedback,message]=useState('')
  const [limit,setLimit]=useState(60)
  const [manual,setShift]=useState<number|null>(null)
  const [saving,setSaving]=useState(false)
  const [restore,setRestore]=useState<Restore|null>(null)
  const [notice,setNotice]=useState('')
  const locked=useRef(false)
  const [moving,move]=useState('')
  useEffect(()=>{
    if(!restore)return
    const timer=window.setTimeout(()=>setRestore(null),10*60_000)
    return ()=>window.clearTimeout(timer)
  },[restore])
  const scroll=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const d=dialog.current!
    d.showModal()
    return ()=>d.close()
  },[])
  useEffect(()=>{
    let alive=true
    setBusy(true);setError('');message('');setShift(null);move('')
    if(!native){setRestore(null);setNotice('')}
    async function load(){
      try{
        const ts=Date.now()
        const data=native?await invoke<Inventory>('schedule_inventory'):demoInventory(ts,['#local-schedules','#setup','#welcome','#chat','#chat-zh'].includes(location.hash))
        if(!alive)return
        setNow(ts);setInventory(data);mark(new Set())
      }catch{
        if(alive){setInventory(initial);setError('Could not read local schedules. Check access in the original apps and refresh.')}
      }finally{if(alive)setBusy(false)}
    }
    void load()
    return ()=>{alive=false}
  },[revision])
  const {rows,clashes}=useMemo(()=>analyse(inventory.tasks,now,margin),[inventory,now,margin])
  const active=rows.filter(r=>r.task.state==='active')
  const paused=rows.filter(r=>r.task.state==='paused'&&r.task.source!=='launchd')
  const pending=clashes.filter(c=>!reviewed.has(key(c)))
  const system=rows.filter(r=>isSystem(r.task.source))
  const hasSystem=inventory.sources.some(s=>isSystem(s.id))
  const uncertain=rows.filter(r=>r.issue || r.task.state==='unknown')
  const unknown=uncertain.filter(r=>!isSystem(r.task.source)).length
  const labels=new Map(inventory.sources.map(s=>[s.id,s.label]))
  const label=(t:Schedule)=>labels.get(t.source)??t.source
  const matches=(t:Schedule)=>{
    if(source==='system'?!isSystem(t.source):source && source!=='mixed' && t.source!==source)return false
    return [label(t),t.source,t.name,t.kind,t.rule,...(t.rules??[])].join(' ').toLowerCase().includes(filter.trim().toLowerCase())
  }
  const tabs:Mode[]=['Review','Active','Paused','All']
  if(hasSystem)tabs.push('Local system')
  const amounts=[pending.length,active.length,paused.length,rows.length,system.length]
  const pairs=clashes.filter(c=>
    (source!=='mixed'||isSystem(c.left.task.source)!==isSystem(c.right.task.source))
    && (matches(c.left.task)||matches(c.right.task)))
  const items=(mode==='Active'?active:mode==='Paused'?paused:mode==='Local system'?system:rows).filter(r=>matches(r.task))
    .sort((a,b)=>(a.next??Infinity)-(b.next??Infinity) || a.task.name.localeCompare(b.task.name))
  useEffect(()=>setLimit(60),[mode,filter,source,margin,inventory])
  const pair=mode==='Review'?(pairs.find(p=>key(p)===selected)??pairs[0]):null
  const row=mode!=='Review'?(items.find(r=>r.task.id===selected)??items[0]):null
  const related=row && isSystem(row.task.source)?clashes.filter(c=>c.left===row||c.right===row):[]
  const current=pair?key(pair):row?.task.id
  useEffect(()=>{if(scroll.current)scroll.current.scrollTop=0;message('');move('');setShift(null)},[current,mode,margin])
  const partial=inventory.sources.filter(s=>s.status==='partial'||s.status==='unavailable')
  const incomplete=!!(partial.some(s=>!isSystem(s.id))||unknown)
  const limitedSystem=partial.some(s=>isSystem(s.id)) || uncertain.length>unknown
  const shiftable=pair?[pair.left,pair.right].filter(r=>r.task.source!=='canvas' && !isSystem(r.task.source)):[]

  const option=useMemo(()=>{
    if(!pair?.first)return null
    const targets=[pair.right,pair.left].filter(r=>r.task.source!=='canvas' && !isSystem(r.task.source) && (!moving || r.task.id===moving))
      .sort((a,b)=>Number(editable(b.task))-Number(editable(a.task)))
    const choices=targets.map(target=>({target,suggestion:incomplete?null:suggestShift(target,rows,now,margin)}))
    return choices.find(o=>o.suggestion!=null)??choices[0]
  },[pair,moving,incomplete,rows,now,margin])
  const shiftTarget=option?.target
  const suggestion=option?.suggestion
  const shift=manual??suggestion??15
  const preview=useMemo(()=>{
    if(mode==='Check a time' && /^\d\d:\d\d$/.test(proposal)){
      const [h,m]=proposal.split(':').map(Number)
      return project({id:'trial',source:'trial',name:name.trim(),ruleType:'cron',rule:m+' '+h+' * * '+(weekdays?'1-5':'*'),
        state:'active',timeZone:null,anchor:null,contentKey:null,kind:'Trial',lastRun:null,scope:null,profile:null},now)
    }
    if(!shiftTarget)return null
    const changed=shiftRule(shiftTarget.task,shift)
    return changed?project(changed,now):project(shiftTarget.task,now,shift)
  },[mode,proposal,name,weekdays,shiftTarget,now,shift])
  const impact=useMemo(()=>preview?rows.map(r=>compare(preview,r,margin)).filter((p):p is Clash=>!!p):[],[preview,rows,margin])
  const timing=impact.filter(p=>p.first)
  const candidate=useMemo(()=>shiftTarget && !incomplete && editable(shiftTarget.task) &&
    inventory.sources.some(s=>s.id===shiftTarget.task.source && s.status==='ok')
    ?safeShift(shiftTarget,rows,now,margin,shift):null,[inventory,shiftTarget,incomplete,rows,now,margin,shift])
  function replace(data:Inventory){
    // The external snapshot identifies a provider undo receipt. Never store
    // projected Canvas rows in that snapshot, even when simulating a pause.
    const source={tasks:data.tasks.filter(t=>t.source!=='canvas'),sources:data.sources.filter(t=>t.id!=='canvas')}
    setInventory(source);setNow(Date.now());mark(new Set());move('');setShift(null);setError('');message('')
    if(scroll.current)scroll.current.scrollTop=0
    return source
  }
  async function apply(){
    if(locked.current || busy || !candidate?.next || !shiftTarget?.next)return
    const task=shiftTarget.task
    const at=Date.now()
    // Recheck elapsed time before dispatch. A refresh is required if the preview has aged.
    const fresh=analyse(inventory.tasks,at,margin).rows
    const row=fresh.find(r=>r.task.id===task.id)
    const checked=row && safeShift(row,fresh,at,margin,shift)
    if(!checked || checked.next!==candidate.next || at<now || at-now>5*60_000){
      setError('This preview expired. Refresh schedules and check the new time.');setInventory(initial);return
    }
    const description=label(task)+' · '+task.name+' · '+time.format(shiftTarget.next)+' → '+time.format(candidate.next)
    locked.current=true;setSaving(true);setNotice('')
    try {
      const result=native?await invoke<Receipt>('schedule_apply',{id:task.id,revision:task.revision,minutes:shift}):
        {inventory:{...inventory,tasks:inventory.tasks.map(t=>t.id===task.id?candidate.task:t)},undo:'demo'}
      if(!result.undo || !readBack(result.inventory,candidate.task))throw Error()
      replace(result.inventory)
      setRestore({token:result.undo,task,before:inventory})
      setNotice((native?'Local file verified. Check the next run in the app. ':'Simulated change. ')+description)
    }catch{
      setInventory(initial);setRestore(null)
      setError('Change unconfirmed. Check the original schedule and refresh before trying again.')
    }finally{locked.current=false;setSaving(false)}
  }
  async function restoreSaved(task:Schedule,commit:string,revision:string,clock:boolean) {
    if(locked.current||busy)throw Error()
    locked.current=true;setSaving(true);setNotice('');setRestore(null)
    try {
      const data=await invoke<Inventory>('restore_schedule_version',{id:task.id,commit,revision,clock})
      replace(data)
      setNotice('Local setting restored and recorded. Verify the next run in the original app. '+task.name)
    } finally {locked.current=false;setSaving(false)}
  }
  async function undo(){
    if(!restore || locked.current || busy)return
    locked.current=true;setSaving(true)
    try {
      const data=native?await invoke<Inventory>('schedule_undo',{token:restore.token}):restore.before
      if(!readBack(data,restore.task))throw Error()
      replace(data)
      setNotice((native?'Local file restored. Check the next run in the app. ':'Simulation undone. ')+restore.task.name)
    }catch{
      setInventory(initial);setNotice('')
      setError('Undo unconfirmed. Check the original schedule and refresh before trying again.')
    }finally{setRestore(null);locked.current=false;setSaving(false)}
  }
  function choose(value:Mode){setMode(value);select('');setSource('');setFilter('')}
  async function open(t:Schedule){
    try {
      await invoke('open_schedule_app',{source:t.source})
      message('Requested the original app. Check the task and account there, then refresh here.')
    }catch{message('Open the provider manually to manage this schedule.')}
  }
  async function reveal(t:Schedule){
    try {
      await invoke('reveal_schedule',{id:t.id})
      message('Requested this job in Finder. Refresh after editing its schedule.')
    }catch{message('Unable to locate the job. Refresh and verify it in the source.')}
  }
  function badge(t:Schedule){
    return <span className="sc-provider" data-provider={t.source} data-system={isSystem(t.source)}><i/>{label(t)}</span>
  }
  function taskCard(r:Projection){
    const t=r.task
    const rules=t.rules?.length?t.rules:null
    return <section className="sc-task" key={t.id}>
      <div className="sc-between"><div>{badge(t)} <span>· {t.kind}</span></div><span className="sc-state" data-state={t.state}>{status(t)}</span></div>
      <h3>{t.name}</h3>
      {rules && rules.length>1?<details className="sc-rules">
        <summary>{rules.length} calendar rules</summary>
        {rules.map((rule,i)=><code key={i}>{rule}</code>)}
      </details>:<code>{rules?.[0]??ruleText(t)}</code>}
      {!!t.intervalMs && t.ruleType==='cron' && <code>Also · {cadence(t.intervalMs)}</code>}
      {isSystem(t.source) && <small>Local system · Read only</small>}
      {t.source==='crontab' && <small>Find this line with <code>crontab -l</code> in Terminal.</small>}
      {mac && t.source==='launchd' && <button className="sc-link" onClick={()=>void reveal(t)}>Show in Finder <ArrowUpRight size={13}/></button>}
      {t.source==='canvas' && <button className="sc-link" onClick={()=>viewBooks({book:t.id.slice(9),zh:false})}>Manage playbook <ArrowUpRight size={13}/></button>}
      {t.timeZone && <small>Rule zone · {t.timeZone}</small>}
      {r.issue && <p className="sc-warn">{r.issue}</p>}
      {t.state==='active' && (!r.issue||r.next) && <div className="sc-upcoming"><span>Next estimate</span><b>{date(r.next)}</b></div>}
      {t.lastRun!=null && <div className="sc-upcoming"><span>Last recorded</span><b>{date(t.lastRun)}</b></div>}
      {t.profile && <small>Local profile · {t.profile.slice(0,8)}</small>}
      {mac && ['codex','claude','cowork'].includes(t.source) && <button className="sc-link" onClick={()=>void open(t)}>Open {t.source==='codex'?'ChatGPT / Codex':'Claude'} <ArrowUpRight size={13}/></button>}
    </section>
  }
  function outcome(){
    if(error || !inventory.sources.some(s=>s.status==='ok' || s.status==='partial')) return <p>No readable schedules to compare. Check the original apps.</p>
    if(!preview || preview.issue || !preview.next) return <p className="sc-warn">No reliable preview for this time.</p>
    return <>
      <p className={timing.length?'sc-warn':'sc-good'}>{timing.length?timing.length+' other '+(timing.length===1?'task has':'tasks have')+' nearby starts.':'No nearby starts found among checked tasks.'}</p>
      {limitedSystem && <p className="sc-warn">Some system times are unverified. Only known starts were checked.</p>}
      {impact.length>0 && <div className="sc-impact">{impact.map(c=><button key={key(c)} onClick={()=>{choose('Active');select(c.right.task.id)}}>
        {badge(c.right.task)}<strong>{c.right.task.name}</strong><span>{c.first?tip(c):'Similar task'}{c.match&&c.first?' · '+title(c):''}</span>
      </button>)}</div>}
    </>
  }
  const trial=mode==='Check a time'
  function chatLock(value:boolean) {
    locked.current=value
    setSaving(value)
  }
  const filters=<div className="sc-filters"><label><Search size={14}/><input type="search" aria-label="Search schedules" placeholder="Find a task" value={filter} onChange={e=>setFilter(e.target.value)}/></label>
            <select aria-label="Schedule source" value={source} onChange={e=>setSource(e.target.value)}><option value="">{mode==='Local system'?'All system sources':'All sources'}</option>
              {hasSystem && mode!=='Local system' && <option value="system">Local system</option>}
              {hasSystem && mode==='Review' && <option value="mixed">Agent + system</option>}
              {inventory.sources.filter(s=>mode!=='Local system'||isSystem(s.id)).map(s=><option key={s.id} value={s.id}>{s.label} · {s.status==='missing'?'not found':s.count}</option>)}</select>
          </div>
  const calendar=mode==='Calendar' && !chat && !books
  return <dialog className={calendar?'sc-dialog sc-calendar-open':'sc-dialog'} ref={dialog} aria-label="Schedules" onCancel={e=>{if(locked.current)e.preventDefault();else close()}}>
    {books && <PlaybookPanel model={playbooks} view={books} back={()=>viewBooks(undefined)} close={close} inventory={inventory} incomplete={!!error||incomplete||busy}/>}
    {!books && <header className="sc-head">
      {chat?<MessageCircle size={20}/>:<CalendarClock size={20}/>}<h2>{chat?'Canvas chat':'Schedules'}</h2><span className="sc-local">{native?'Local review':'Sample data'}</span>
      <div className="sc-spacer"/>
      <button className="toolbar-button sc-chat-toggle" aria-label={chat?'Browse schedules':'Open schedule chat'} disabled={saving} onClick={()=>{setChatMounted(true);setChat(!chat)}}>
        {chat?<><List size={15}/>Schedules</>:<><MessageCircle size={14}/>Canvas chat</>}
      </button>
      {!chat&&<ReplayButton schedules disabled={saving}/>}
      {!chat && <button className="toolbar-button" disabled={saving} onClick={()=>viewBooks({book:'',zh:false})}>Playbooks{playbooks.books.length?' · '+playbooks.books.length:''}</button>}
      {!chat && <button className={'toolbar-button sc-check'+(trial?' is-active':'')} onClick={()=>choose('Check a time')}><Clock3 size={14}/>Check a time</button>}
      <button className="icon-button" aria-label="Refresh schedules" disabled={busy||saving} onClick={()=>setRevision(n=>n+1)}><RefreshCw size={15} className={busy?'spin':''}/></button>
      <button className="icon-button" aria-label="Close schedules" disabled={saving} onClick={close}><X size={18}/></button>
    </header>}
    {chatMounted && <ScheduleChat teamContext={teamContext} submitOnOpen={submitOnOpen} repeat={viewBooks} onMergeReview={onMergeReview} remote={remote} projectPanel={projectPanel} projectAction={projectAction} createTask={createTask} streams={streams} organize={organize} repairs={repairs} open={chat&&!books} next={next} sourceInventory={sourceInventory} inventory={inventory} busy={busy||saving} error={error}
      setup={setup} welcome={welcome} reviewSetup={startChat && !restore && !saving ? reviewSetup : undefined}
      lock={chatLock} replace={data=>{setRestore(null);setNotice('');select('');return replace(data)}} refresh={()=>setRevision(n=>n+1)}
      failed={()=>{setInventory(initial);setRestore(null);setNotice('');setError('Schedule change unconfirmed. Check the source apps and refresh before continuing.')}}/>}
    {!chat && !books && <><div className="sc-overview">
      <div className="sc-tabs">{tabs.map((tab,i)=><button key={tab} aria-pressed={tab===mode} onClick={()=>choose(tab)}>{tab} <b>{amounts[i]}</b></button>)}
        <button className="sc-calendar-tab" aria-pressed={calendar} onClick={()=>choose('Calendar')}><CalendarClock size={14}/>Calendar</button></div>
      <label>Starts <select aria-label="Time overlap window" value={margin} onChange={e=>{setMargin(+e.target.value);mark(new Set())}}>
        <option value="0">Same time</option>{[5,15,30,60].map(n=><option key={n} value={n}>Within {n} min</option>)}</select></label>
    </div>
    {notice && <div className="sc-receipt" role="status"><span>{notice}
      {restore && <small>Undo for 10 minutes while this panel stays open and the file is unchanged.</small>}</span>
      {restore && <button className="toolbar-button" disabled={busy||saving} onClick={()=>void undo()}>Undo last change</button>}</div>}
    {error && <p className="sc-banner" role="alert">{error}</p>}
    {!!(partial.length||uncertain.length) && !error && <div className="sc-banner" role="status">
      {!!partial.length && 'Incomplete sources · '+partial.map(s=>s.label).join(', ')+'. '}
      {!!unknown && unknown+(unknown===1?' agent task needs review. ':' agent tasks need review. ')}
      {limitedSystem?'Some system times are unavailable. Only known starts are compared.':'Check the original apps for missing times.'}
    </div>}
    <div className="sc-body" aria-busy={busy||saving}>
    {saving?<div className="sc-empty" role="status">Checking the saved schedule…</div>:busy?<div className="sc-empty">Checking local schedules…</div>:calendar?
      <ScheduleCalendar rows={rows} visible={items} now={now} margin={margin} clashes={clashes} label={label} filters={filters}
        open={id=>{choose('Active');select(id)}} review={clash=>{choose('Review');select(key(clash))}}/>:<>
      <div className="sc-list">
        {trial?<div className="sc-form">
          <h3>Try a schedule</h3><p>Compare with all enabled tasks before you create one.</p>
          <label>Task name (optional)<input maxLength={180} value={name} placeholder="Check for similar names" onChange={e=>setName(e.target.value)}/></label>
          <label>Local start<input type="time" value={proposal} onChange={e=>setProposal(e.target.value)}/></label>
          <label>Repeat<select value={weekdays?'weekdays':'daily'} onChange={e=>setWeekdays(e.target.value==='weekdays')}><option value="daily">Every day</option><option value="weekdays">Weekdays</option></select></label>
          <p>Preview only. Nothing is scheduled or saved.</p>
        </div>:<>
          {filters}
          <div className="sc-scroll">
          {mode==='Review'?pairs.slice(0,limit).map(p=><button key={key(p)} className="sc-line" aria-pressed={pair===p} onClick={()=>select(key(p))}>
            <div className="sc-between"><span className={reviewed.has(key(p))?'sc-good':'sc-warn'}>{reviewed.has(key(p))?'Reviewed':title(p)}</span><span>{tip(p)}</span></div>
            {[p.left,p.right].map(r=><div key={r.task.id} className="sc-line-name">{badge(r.task)}<strong>{r.task.name}</strong></div>)}
          </button>):items.map(r=><button key={r.task.id} className="sc-line" aria-pressed={r===row} onClick={()=>select(r.task.id)}>
            <div className="sc-between">{badge(r.task)}<span>{r.next?date(r.next):r.issue?(r.task.ruleType==='interval'?ruleText(r.task):'Time unverified'):r.task.state==='active'?'No start in 7 days':status(r.task)}</span></div>
            <strong>{r.task.name}</strong>
          </button>)}
          {mode==='Review' && pairs.length>limit && <button className="sc-link sc-more" onClick={()=>setLimit(n=>n+60)}>Show more · {pairs.length-limit} remaining</button>}
          {!(mode==='Review'?pairs:items).length && <div className="sc-empty">{filter||source?'No matching schedules.':rows.length?'No matching pairs in this view.':'No local schedules found.'}
            <button className="sc-link" onClick={()=>choose('All')}>Browse all sources <ChevronRight size={14}/></button></div>}
          </div>
        </>}
      </div>
      <div className="sc-details" ref={scroll}>
        {trial?<><div className="sc-kicker">Preflight · {weekdays?'Weekdays':'Every day'}</div><h2>{proposal||'Choose a time'}</h2>{outcome()}</>
        :pair?<><div className="sc-between"><span className="sc-kicker">{isSystem(pair.left.task.source)!==isSystem(pair.right.task.source)?'Agent + system':'Compare tasks'}</span>
          <button className="sc-link" title="Reviewed marks last until refresh or close" onClick={()=>mark(old=>{const next=new Set(old);if(!next.delete(key(pair)))next.add(key(pair));return next})}>
            <Check size={14}/>{reviewed.has(key(pair))?'Undo review':'Mark reviewed'}</button></div>
          <h2>{pair.first?date(pair.first[0])+(pair.first[1]!==pair.first[0]?' / '+time.format(pair.first[1]):''):title(pair)}</h2>
          <p>{pair.first?pair.count+' nearby start'+(pair.count===1?'':'s')+' in 7 days. ':''}
            {pair.match==='body'?'The normalized instructions match. Verify whether both runs are needed. ':pair.match?'The names match. Compare the original instructions. ':'Timing alone does not prove duplicate work. '}
            {pair.shared && 'Both list the same working folder set.'}</p>
          {reviewed.has(key(pair)) && <p className="sc-good">Reviewed until refreshed or closed. Both tasks remain enabled.</p>}
          <div className="sc-cards">{taskCard(pair.left)}{taskCard(pair.right)}</div>
          {!shiftable.length && <p>{[pair.left,pair.right].some(r=>r.task.source==='canvas')?'Manage Canvas reminders in Playbooks.':'Both schedules belong to the operating system. Review their timing in the source and refresh after any changes.'}</p>}
          {pair.first && shiftTarget && <section className="sc-adjust">
            <div className="sc-between"><span className="sc-kicker">{suggestion===shift?'Suggested change':'Try a later start'}</span>
              {suggestion && suggestion!==shift && <button className="sc-link" onClick={()=>setShift(null)}>Use suggested +{suggestion} min</button>}</div>
            <div className="sc-shift"><select aria-label="Task to shift" value={shiftTarget.task.id} onChange={e=>{move(e.target.value);setShift(null)}}>{shiftable.map(r=><option key={r.task.id} value={r.task.id}>{label(r.task)} · {r.task.name}</option>)}</select>
            <select aria-label="Shift in minutes" value={shift} onChange={e=>setShift(+e.target.value)}>{offsets.map(m=><option key={m} value={m}>+ {m} min</option>)}</select></div>
            {preview?.next && <p>Estimated next start · {date(preview.next)}</p>}
            {outcome()}
            {candidate?.next && shiftTarget.next ? <div className="sc-confirm">
              <strong>{label(shiftTarget.task)} · {shiftTarget.task.name}{shiftTarget.task.profile?' · Profile '+shiftTarget.task.profile.slice(0,8):''}</strong>
              <code>{candidate.task.rule}</code>
              <p>{native?'Changes this recurring rule in the local file. Check the active account and verify the next run in the original app.':'Simulation only. No local schedule will change.'} {pair.match==='body'?'Both tasks will still run.':''}</p>
              <button type="button" className="handoff-button" disabled={saving} onClick={()=>void apply()}>
                {native?'Apply':'Simulate'} {time.format(shiftTarget.next)} → {time.format(candidate.next)}</button>
            </div>:<p>{!suggestion && !incomplete?'No verified later start. Check the current run and the time window. ':''}Preview only. Verify the account and adjust the schedule in the original app.</p>}
          </section>}
        </>:row?<><div className="sc-kicker">Schedule details</div>{taskCard(row)}
          {mac && ['codex','claude','cowork'].includes(row.task.source) && ['cron','rrule'].includes(row.task.ruleType) &&
            <SettingHistory key={JSON.stringify([row.task.id,row.task.state,row.task.rule,revision])} task={row.task} disabled={busy||saving}
              restore={(commit,token,clock)=>restoreSaved(row.task,commit,token,clock)}/>}
          {related.length>0 && <section className="sc-impact"><h3>Pairs to review · {related.length}</h3>
            {related.map(c=>{
              const t=(c.left===row?c.right:c.left).task
              return <button key={key(c)} onClick={()=>{choose('Review');select(key(c))}}>
                {badge(t)}<strong>{t.name}</strong><span>{c.first?tip(c):title(c)}</span>
              </button>
            })}
          </section>}
          {row.times.length>0 && <section className="sc-updates"><h3>Upcoming starts</h3>{row.times.slice(0,7).map(t=><div key={t}>{date(t)}</div>)}</section>}
          {isSystem(row.task.source)?<p>Manage this job in {label(row.task)}. Refresh here to check its schedule. Local times are estimates, and a loaded job may never start.</p>
            :<p>Manage this task in {label(row.task)} and refresh to check the change. A recorded run time does not confirm completion.</p>}
        </>:<><h2>Local sources</h2><p>Review looks for matching instructions, similar names and nearby starts. Only enabled schedules are compared.</p>
          {inventory.sources.map(s=><div className="sc-between sc-source-row" key={s.id}>{s.label}<span>{s.status==='missing'?'Not found':s.count+' · '+s.status}</span></div>)}</>}
        {feedback && <p role="status">{feedback}</p>}
      </div>
    </>}
    </div>
    <footer className="sc-foot"><span>{calendar?'From now':'7 days'} · {tz}</span><span>Local estimates only. Provider delays, sleep and account changes can affect runs.</span></footer></>}
  </dialog>
}
