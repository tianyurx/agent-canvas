import {get, update} from 'idb-keyval'
import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {changeLock, cleanRound, dueState, following, localZone, matchesLock, readLocks, replayKey, same, sameDay,
  type Entry, type Schedule} from './teamReplay'
import {accountVerified} from './plannerReview'
import {projectReceipts, type ProjectNext} from './projectNext'
import {approvalKey, projectRuns, type Batch, type ProjectPlan} from './projectRun'
import {checkModels, dispatchProject, localPlan, preview, propose, type ProjectGate, type Request} from './projectDispatch'
import {refsFor, routeProblem} from './projectPolicy'
import runtime from './runtimeBridge'
import {newIdentifier} from './identifier'
import {digest} from './execution'

export type Live={projects:ProjectNext[];gate:ProjectGate;blocked:boolean}
export type Approval={entry:Entry;version:string;previous?:Batch;plan:ProjectPlan;scope:string;expires:number;receipts:string}
type Grant={approval:Approval;due:number;lastReceipt?:string}
export type Status='paused'|'skipped'|'held'|'started'|'ready'
const denied=():never=>{throw Error('Check the locked team and its project.')}
const list=async()=>readLocks(await get(replayKey))
const receipts=(source:string)=>projectReceipts(runtime.journal.read().records,source)
const tokens=(source:string)=>JSON.stringify(receipts(source).map(r=>r.token))
function current(live:Live,entry:Entry){
  const source=entry.edition.source
  const row=live.projects.find(p=>p.source===source)
  const previous=projectRuns.read().get(source)
  const journal=runtime.journal.read()
  if(live.blocked||!row?.assignable||!cleanRound(previous)||projectRuns.uncertain(source)||
    journal.conflict||journal.issue||!runtime.journal.canQueue()||
    receipts(source).some(r=>r.steps.at(-1)?.state!=='Replied')||
    runtime.read().some(r=>r.role?.source===source&&(r.busy||r.queued||r.paused||r.stopping||r.error||
      live.gate.drafts()['agent:'+r.id]?.trim())))return denied()
  return {row,previous}
}

// All approvals live in this mounted window. IndexedDB contains only the local
// recipes and timing rules. A restart always requires another account review.
export function useTeamReplay(input:Live){
  const live=useRef(input)
  useLayoutEffect(()=>{live.current=input})
  const [entries,show]=useState<Entry[]>([])
  const [failed,fail]=useState(false)
  const [state,render]=useState<Record<string,{due?:number;status:Status}>>({})
  const grants=useRef(new Map<string,Grant>())
  const originals=useRef(new Map<string,Map<string,number>>())
  function remember(id:string,plan:ProjectPlan){
    const slots=new Map<string,number>()
    for(const s of plan.steps){
      const r=runtime.read().find(v=>v.id===s.roleNode)
      if(!r?.role||r.role.assigned||r.started)return
      slots.set(r.id,r.at)
    }
    originals.current.set(id,slots)
  }
  const rosters=useRef(new Map<string,{receipt:string;nodes:Map<string,number>}>())
  const pending=useRef(new Set<string>())
  const [running,mark]=useState(false)
  const setStatus=(id:string,status:Status,due?:number)=>render(old=>({...old,[id]:{status,due}}))
  const pause=(id:string,status:Status='paused')=>{
    grants.current.delete(id)
    setStatus(id,status)
  }
  const publish=(rows:Entry[])=>{
    for(const [id,g] of grants.current)
      if(!rows.some(r=>same(r,g.approval.entry)))pause(id,'held')
    show(rows);fail(false)
  }
  const refresh=async()=>{
    try{publish(await list())}catch{
      for(const id of grants.current.keys())pause(id,'held')
      fail(true)
    }
  }
  async function save(before?:Entry,after?:Entry,claim?:number){
    let rows:Entry[]=[]
    await update(replayKey,raw=>{
      if(claim&&before&&readLocks(raw).some(r=>r.edition.source===before.edition.source&&
        r.schedule&&sameDay(claim,r.schedule.last)))denied()
      return rows=changeLock(raw,before,after)
    })
    if(!claim)publish(rows)
    return rows
  }
  async function check(entry:Entry,scope:string):Promise<Approval>{
    const e=entry.edition
    const {row,previous}=current(live.current,entry)
    if(!same((await list()).find(t=>t.edition.id===e.id),entry)||await digest(JSON.stringify(row.task))!==e.taskHash)return denied()
    const req:Request={role:'work',reuse:false,checked:[],scope,parts:e.team.parts,targets:e.team.targets,
      priority:e.team.priority,objective:e.objective,localModel:e.localModel||undefined,reviewSharing:e.team.reviewSharing,
      replay:{edition:e,previous,valid:()=>false}}
    const data=await checkModels(localPlan(req),scope)
    const plan=propose(row,req,data,live.current.gate)
    if(!matchesLock(e,plan)||plan.steps.some(s=>!s.decision||!preview&&!accountVerified(s)||
      routeProblem(refsFor(e.source),{harness:s.decision.record.selected,model:s.decision.route.model,account:s.decision.account})))return denied()
    return {entry,version:row.version,previous,scope,plan,expires:Date.now()+300000,receipts:tokens(e.source)}
  }
  function unchanged(a:Approval){
    const {row,previous}=current(live.current,a.entry)
    if(row.version!==a.version||previous!==a.previous||a.receipts!==tokens(row.source))return denied()
    return row
  }
  async function enable(a:Approval,schedule:Schedule){
    if(a.expires<=Date.now()||schedule.zone!==localZone())return denied()
    unchanged(a)
    const due=following(schedule,Date.now())
    if(!due)return denied()
    const entry={...a.entry,schedule}
    await save(a.entry,entry)
    unchanged(a)
    for(const [id,g] of grants.current)if(g.approval.entry.edition.source===entry.edition.source)pause(id)
    grants.current.set(entry.edition.id,{approval:{...a,entry},due})
    setStatus(entry.edition.id,'ready',due)
  }
  async function start(a:Approval,grant?:Grant){
    const {source,id}=a.entry.edition
    const active=()=>!grant||grants.current.get(id)===grant
    if(pending.current.has(source)||!active())return denied()
    pending.current.add(source);mark(true)
    try{
      // A scheduled start may replace only its own last confirmed round.
      const previous=projectRuns.read().get(source)
      if(grant&&previous!==a.previous){
        if(!previous||!cleanRound(previous)||previous.editionId!==id||!grant.lastReceipt||
          previous.steps[0].receipt!==grant.lastReceipt)return denied()
        const expected=new Set([...JSON.parse(a.receipts) as string[],...previous.steps.map(s=>s.receipt),previous.assessment?.receipt])
        if(receipts(source).some(r=>!expected.has(r.token)))return denied()
        a={...a,previous,receipts:tokens(source)}
      }
      const row=unchanged(a)
      if(!grant&&Date.now()>=a.expires)return denied()
      const fresh=await check(a.entry,a.scope)
      if(!active()||!same(fresh.plan.steps.map(approvalKey),a.plan.steps.map(approvalKey))||
        !same(fresh.plan.steps.map(s=>s.decision?.account),a.plan.steps.map(s=>s.decision?.account)))return denied()
      if(grant){
        const schedule=a.entry.schedule!
        if(dueState(schedule,grant.due,Date.now(),localZone())!=='run')return denied()
        const entry={...a.entry,schedule:{...schedule,last:grant.due}}
        const rows=await save(a.entry,entry,grant.due)
        grant.approval={...a,entry}
        grant.due=following(entry.schedule,Date.now())??0
        publish(rows)
        if(!active()||!grant.due)return denied()
      }
      unchanged(a)
      if(!grant&&Date.now()>=a.expires)return denied()
      const e=a.entry.edition,group=newIdentifier(),plan=fresh.plan,gate=live.current.gate
      const prior=rosters.current.get(id)
      const roster=previous?.editionId===id&&prior&&prior.receipt===previous.steps[0].receipt?prior.nodes:undefined
      if(roster&&(roster.size!==plan.steps.length||[...roster].some(([node,at])=>
        !runtime.read().some(r=>r.id===node&&r.at===at))))return denied()
      const original=!previous?originals.current.get(id):undefined
      const unused=original&&[...original].every(([node,at])=>runtime.read().some(r=>
        r.id===node&&r.at===at&&!r.started&&!r.role?.assigned))
      const ids=roster?[...roster.keys()]:unused?[...original.keys()]:runtime.prepareRoles({group,source,task:row.task.name,steps:plan.steps},gate.drafts())
      plan.steps.forEach((s,i)=>{s.roleNode=ids[i]})
      const valid=()=>active()||!!projectRuns.read().get(source)?.steps.some(s=>s.runner)
      try{
        dispatchProject(row,plan,{role:'work',reuse:false,checked:[],scope:a.scope,
          parts:e.team.parts,targets:e.team.targets,priority:e.team.priority,objective:e.objective,
          localModel:e.localModel||undefined,reviewSharing:e.team.reviewSharing,
          replay:{edition:e,previous,roster,valid}},gate,()=>{})
      }catch(err){runtime.releaseRoles(group,gate.drafts());throw err}
      setStatus(id,'started',grant?.due)
      const watch=()=>{
        const run=projectRuns.read().get(source)
        if(!run||run.editionId!==id||run.phase==='interrupted'){
          if(grant&&active())pause(id,'held')
          stop();return
        }
        if(run.phase==='review'){
          const receipt=run.steps[0].receipt
          if(grant)grant.lastReceipt=receipt
          const nodes=new Map<string,number>()
          for(const s of run.steps){
            const r=runtime.read().find(r=>r.id===s.runner)
            if(r&&r.id===s.roleNode)nodes.set(r.id,r.at)
          }
          if(receipt)rosters.current.set(id,{receipt,nodes})
          stop()
        }
      }
      const stop=projectRuns.subscribe(watch)
      watch()
      if(!grant)for(const [key,g] of grants.current)if(g.approval.entry.edition.source===source)pause(key)
    }finally{pending.current.delete(source);mark(pending.current.size>0)}
  }
  useEffect(()=>{
    void refresh()
    const tick=()=>{
      const now=Date.now()
      for(const [id,g] of grants.current){
        if(pending.current.has(g.approval.entry.edition.source))continue
        const schedule=g.approval.entry.schedule!
        const action=dueState(schedule,g.due,now,localZone())
        if(action==='hold')pause(id,'held')
        if(action==='skip'){
          const next=following(schedule,now)
          if(next){g.due=next;setStatus(id,'skipped',next)}
          else pause(id,'held')
        }
        if(action==='run')void start(g.approval,g).catch(()=>pause(id,'held'))
      }
    }
    const timer=setInterval(tick,15000)
    window.addEventListener('focus',tick)
    return ()=>{clearInterval(timer);window.removeEventListener('focus',tick);grants.current.clear()}
  },[])
  return {entries,failed,state,running,refresh,save,check,enable,pause,start,remember}
}
