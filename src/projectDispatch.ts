import { isTauri } from '@tauri-apps/api/core'
import { demoRouting } from './Accounts'
import { accountPool } from './accountPool'
import { sameAccount } from './accountRoutes'
import { inspectProfiles } from './PlanningAccount'
import { demoData, inspect } from './TaskPlanPanel'
import { insights } from './canvasInsights'
import { profiles } from './profileData'
import { canvasMemory } from './canvasMemory'
import { getSnapshot, setSnapshot } from './routing'
import { findManaged } from './managedLibrary'
import { planningHints } from './workStyle'
import { approvalKey, planProject, projectRuns, type ProjectPlan } from './projectRun'
import { projectReceipts, projectWorkers, type ProjectNext } from './projectNext'
import { splitProject, type Piece } from './projectSplit'
import runtime, { detect, runPlanned } from './runtimeBridge'
import type { Availability } from './taskPlanner'
import type { PlanPriority } from './taskKinds'
import type { ForwardRecord } from './forwardJournal'
import { newIdentifier } from './identifier'

export type ProjectGate={
  verify:(row:ProjectNext,own:ReadonlySet<string>,checked:readonly ForwardRecord[])=>Promise<boolean>
  drafts:()=>Record<string,string>
}
export type Request={
  localModel?:string; single?:boolean
  checked:readonly ForwardRecord[]
  objective:string; parts:Piece[]; role:'work'|'planner'; priority:PlanPriority|null; reuse:boolean; scope:string; reviewSharing?:boolean
}

export const preview=!isTauri()
const planner:Piece={id:'planner',kind:'design',title:'Propose a task breakdown',
  instruction:'Plan the work. Describe distinct deliverables with dependencies and observable acceptance checks.',
  after:[],acceptance:'The proposed steps must match the objective and pass the dependency checks.'}

export function localPlan(req:Request){
  const profile=profiles.read().data
  const restricted=(text:string,kind:Piece['kind']|'')=>planningHints(text,profile,undefined,kind,req.priority).localOnly
  return !!req.localModel||req.priority==='local'||restricted(req.objective,'')||req.parts.some(p=>restricted(p.instruction,p.kind))||
    req.role==='planner'&&restricted(planner.instruction,planner.kind)
}

export async function checkModels(local:boolean,scope:string){
  let data:Availability
  if(preview){
    await detect()
    data={...demoData,checkedAt:Date.now()}
    if(!local)setSnapshot(demoRouting(Date.now()))
  }else{
    const current=await inspect(detect,local)
    data=current.data
    if(!local)setSnapshot(current.info)
  }
  await inspectProfiles(data,local?null:getSnapshot(),local,scope)
  return data
}

export function propose(row:ProjectNext,req:Request,data:Availability,gate:ProjectGate):ProjectPlan{
  const profile=profiles.read(),memory=canvasMemory.read(),stats=insights.read()
  if(profile.error||memory.error)throw Error('Check the saved preferences before planning.')
  const now=Date.now()
  const plan=planProject(row.source,req.objective,req.role==='planner'?[planner]:req.parts,req.role,{
    availability:{...data,accounts:accountPool.read().rows,scope:req.scope},now,profile:profile.data,style:profile.enabled?memory.workStyle:undefined,
    catalog:preview?{...demoRouting(now),at:now}:getSnapshot(),rows:stats.enabled?stats.rows:[],
    priority:localPlan(req)?'local':req.priority,localModel:req.localModel,single:req.single,
  })
  const assigned=new Set<string>()
  plan.reviewSharing=!!req.reviewSharing
  const records=runtime.journal.read().records
  const owned=projectWorkers(row.task.id,records)
  for(const step of plan.steps){
    const d=step.decision
    if(!d)continue
    const source=plan.source+':'+step.piece.id
    const available=runtime.read().filter(r=>(!r.started||owned.has('agent:'+r.id))&&sameAccount(r.account,d.account)&&r.harness===d.record.selected&&r.model===d.route.model&&
      (r.route?.effort??'')===d.route.effort&&!assigned.has(r.id)&&!runtime.assignmentIssue(source,'agent:'+r.id))
    const {match}=findManaged(source,step.piece.kind,available,records,gate.drafts())
    if(match&&req.reuse&&!req.checked.length){
      const {id,at,title}=match.runner
      step.reuse={id,at,title}
      assigned.add(id)
    }
  }
  return plan
}

export function dispatchProject(row:ProjectNext,plan:ProjectPlan,req:Request,gate:ProjectGate,onCheck:(a:Availability)=>void){
  if(!row.assignable||row.source!==plan.source||req.role!==plan.role)throw Error('Check this project first.')
  const own=new Set<string>()
  const reviewed=projectReceipts(runtime.journal.read().records,row.source)
  const round=newIdentifier()
  if(req.checked.some(r=>!reviewed.includes(r)||!runtime.journal.canCheckProject(r)))
    throw Error('Check the previous attempts again.')
  projectRuns.launch(plan,{
    async verify(steps){
      profiles.reload()
      canvasMemory.refresh()
      const data=await checkModels(localPlan(req),req.scope)
      onCheck(data)
      if(!await gate.verify(row,own,req.checked))return false
      profiles.reload()
      canvasMemory.refresh()
      const fresh=propose(row,req,data,gate)
      const records=projectReceipts(runtime.journal.read().records,row.source)
      // Ordinary replies can age out of the bounded journal. A vanished
      // incident used to authorize this fresh round needs another review.
      if(records.some(r=>!reviewed.includes(r)&&!own.has(r.token))||req.checked.some(r=>!records.includes(r)))return false
      if(runtime.read().length+steps.filter(s=>!s.reuse).length>32)return false
      return steps.every(s=>{
        const current=fresh.steps.find(x=>x.piece.id===s.piece.id)
        // A newly idle agent must never silently replace an approved new worker.
        if(current&&!s.reuse)delete current.reuse
        return current?.decision && approvalKey(current)===approvalKey(s)
      })
    },
    start(step,request,source){
      const stamp={round,role:plan.role,size:plan.steps.length,after:step.piece.after.map(id=>Number(id.slice(1)))}
      const job=runPlanned({harness:request.record.selected,model:request.route.model,
        title:step.piece.title+' · '+row.task.name},request,source,step.reuse,{stamp,checked:req.checked})
      own.add(job.token)
      profiles.count('assignments')
      // Demo replies use the same schema and guards as real planner responses.
      if(preview&&plan.role==='planner')return {...job,done:job.done.then(r=>
        r.state==='replied'?{...r,text:JSON.stringify(splitProject(req.objective))}:r)}
      return job
    },
  })
}
