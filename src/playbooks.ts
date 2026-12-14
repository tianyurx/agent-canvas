import { newIdentifier } from './identifier.ts'
import { cronRule, nextStart, type Timing } from './playbookTime.ts'
import type { Inventory, Schedule } from './schedules.ts'

export type Recipe = { goal:string; criteria:string; timing:Timing; model:string }
export type ResultState = 'due'|'running'|'task'|'ready'|'failed'|'skipped'
type Review = 'pending'|'accepted'|'changes_requested'
export type Run = {
  id:string; due:number; state:ResultState; review:Review; at:number; result:string
}
export type Playbook = Recipe & {
  id:string; next:number|null; zone:string; runs:Run[]; approvals:number; rejected:boolean
}
export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
export const bookLimit=8
export function validModel(model:string){
  return /^[a-zA-Z0-9][a-zA-Z0-9_.:/@+-]{0,127}$/.test(model) && !/cloud/i.test(model)
}
const id=(s:unknown)=>typeof s==='string' && /^[a-f0-9]{32}$/.test(s)
const at=(n:unknown)=>typeof n==='number' && Number.isSafeInteger(n) && n>0 && n<8640000000000000
const text=(s:unknown,max:number)=>typeof s==='string' && s.length<=max && !s.includes('\0')
export function parseBooks(raw:string):Playbook[] {
  const bad=()=>{throw Error('Invalid playbook library. Check local history before resuming.')}
  if(new TextEncoder().encode(raw).length>256*1024)bad()
  const list:Playbook[]=JSON.parse(raw)
  if(!Array.isArray(list)||list.length>bookLimit)bad()
  const seen=new Set<string>()
  for(const b of list){
    if(!b||!id(b.id)||seen.has(b.id)||!text(b.goal,500)||!b.goal.trim()||!text(b.criteria,180)||
      !text(b.model,128)||(b.model!==''&&!validModel(b.model))||!text(b.zone,128)||
      !b.timing||!nextStart(b.timing,Date.now())||(b.next!==null&&!at(b.next))||
      !Number.isSafeInteger(b.approvals)||b.approvals<0||typeof b.rejected!=='boolean'||
      !Array.isArray(b.runs)||b.runs.length>6)bad()
    seen.add(b.id)
    for(const [i,r] of b.runs.entries()){
      if(!r||!id(r.id)||seen.has(r.id)||!at(r.due)||!at(r.at)||!text(r.result,i===0?6000:0)||
        !['due','running','task','ready','failed','skipped'].includes(r.state)||
        !['pending','accepted','changes_requested'].includes(r.review)||
        (r.state!=='ready'&&r.review!=='pending')||(r.state==='ready'&&!i&&!r.result.trim())||
        (i>0&&outstanding(r)))bad()
      seen.add(r.id)
    }
  }
  return list
}
export function makeBook(recipe:Recipe,books:Playbook[],now:number):Playbook {
  const goal=recipe.goal.trim()
  const next=nextStart(recipe.timing,now)
  if(!goal||!next||books.length>=bookLimit)throw Error('Check the time, task and available slots.')
  const key=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim()
  if(books.some(b=>key(b.goal)===key(goal)&&b.timing.time===recipe.timing.time&&
     b.timing.cadence===recipe.timing.cadence&&(b.timing.cadence!=='weekly'||b.timing.day===recipe.timing.day)))
    throw Error('This schedule already exists. Open the existing playbook.')
  return {goal,timing:recipe.timing,criteria:recipe.criteria,model:recipe.model,id:newIdentifier(),zone:zone(),next,runs:[],approvals:0,rejected:false}
}
export function outstanding(run?:Run){
  return !!run && (['due','running','task'].includes(run.state)||run.state==='ready'&&run.review==='pending')
}
// Only the due occurrence that won the durable write can start a model call.
// A wake after a missed window queues one review. It never launches a backlog.
export function begin(b:Playbook,now:number,manual=false):Playbook {
  if(!manual && (b.next===null||b.next>now))return b
  const next=manual?b.next:nextStart(b.timing,now)
  if(outstanding(b.runs[0]))return manual?b:{...b,next}
  const due=manual?now:b.next!
  const automatic=!!b.model && (manual || now-due<300_000 && b.zone===zone())
  const run:Run={id:newIdentifier(),due,at:now,state:automatic?'running':'due',review:'pending',result:''}
  return {...b,next,runs:[run,...b.runs.slice(0,5).map(r=>({...r,result:''}))]}
}
type Change = 'task'|'ready'|'failed'|'accepted'|'changes_requested'|'skipped'
export function transition(b:Playbook,run:string,action:Change,now:number,result=''):Playbook {
  const [r,...prior]=b.runs
  if(!r||r.id!==run||!outstanding(r))throw Error('This run has changed. Review it again.')
  const base={...r,at:now}
  if(action==='accepted'||action==='changes_requested'){
    if(r.state!=='ready'||!r.result.trim())throw Error('Review the actual result first.')
    return {...b,runs:[{...base,review:action},...prior],approvals:b.approvals+Number(action==='accepted'),
      rejected:b.rejected||action==='changes_requested'}
  }
  if(action==='task'&&r.state!=='due'||action==='ready'&&
    (!['running','task'].includes(r.state)||!result.trim()||result.length>6000)||
    action==='failed'&&r.state!=='running'||action==='skipped'&& !['due','task'].includes(r.state))
    throw Error('This result does not match the active run.')
  return {...b,runs:[{...base,state:action,result:action==='ready'?result:''},...prior]}
}
export function scopeStatus(r:Run) {
  if(r.state==='skipped')return null
  const process=({due:'due',running:'in_progress',task:'in_progress',ready:'reported_complete',failed:'failed'} as const)[r.state]
  return {process,review:r.review}
}
export function schedule(b:Playbook):Schedule{
  return {id:'playbook:'+b.id,source:'canvas',name:b.goal.slice(0,80),profile:null,kind:'Playbook',state:b.next?'active':'paused',
    ruleType:'cron',rule:cronRule(b.timing)??'',timeZone:null,anchor:null,
    lastRun:null,scope:null,contentKey:null}
}
export function addSchedules(raw:Inventory,books:Playbook[]):Inventory{
  if(!books.length)return raw
  return {tasks:[...books.map(schedule),...raw.tasks],sources:[{id:'canvas',label:'Canvas',status:'ok',count:books.length},...raw.sources]}
}
