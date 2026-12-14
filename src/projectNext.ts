import { receiptGuard } from './agentLibrary.ts'
import { validSource, projectStep, type ForwardRecord, type ProjectStamp } from './forwardJournal.ts'
import type { NextTask } from './nextTasks.ts'
import { refKey, type Task, type Workbench } from './workbenches.ts'

export type ProjectNext = {
  task:Task; category:NextTask['category']; title:string; reason:string; assignable:boolean
  version:string; source:string; related:string[]; awaitingShare?:boolean; ambiguous?:boolean
}
type Input = {
  tasks:Task[]; boards:Map<string,Workbench>; rows:NextTask[]
  artifacts:ReadonlySet<string>; records:readonly ForwardRecord[]; incomplete?:boolean
}
type Advice = Pick<ProjectNext,'category'|'title'|'reason'|'assignable'>

export const projectSource = (taskId:string) => 'agent:project:'+taskId
export function projectReceipts(records:readonly ForwardRecord[],source:string) {
  return records.filter(r=>r.source===source || r.source.startsWith(source+':'))
}

export type ReceiptGroup={ stamp?:Pick<ProjectStamp,'round'|'role'|'size'>; records:ForwardRecord[] }

// Group by the full pair of opaque IDs, never by timestamps, titles, agents
// or a displayed abbreviation. Do not infer missing or conflicting rounds.
export function projectRounds(records:readonly ForwardRecord[],taskId:string):ReceiptGroup[]{
  const groups=new Map<string,ReceiptGroup>()
  for(const r of records){
    if(projectStep(r.source)?.task!==taskId)continue
    const id=r.project?.round??''
    let group=groups.get(id)
    if(!group){
      const p=r.project
      group={stamp:p&&{round:p.round,role:p.role,size:p.size},records:[]}
      groups.set(id,group)
    }
    if(group.stamp&&(group.stamp.size!==r.project?.size||group.stamp.role!==r.project.role||
      group.records.some(other=>other.source===r.source)))group.stamp=undefined
    group.records.push(r)
  }
  for(const group of groups.values())if(group.stamp)
    group.records.sort((a,b)=>projectStep(a.source)!.index-projectStep(b.source)!.index)
  return [...groups.values()]
}

function hold(title:string,reason:string,category:Advice['category']='review'):Advice {
  return {assignable:false,title,reason,category}
}
function advise(task:Task,invalid:boolean,missing:boolean,shared:boolean,context:NextTask[],
                receipts:ForwardRecord[],linked:ForwardRecord[]):Advice {
  if(invalid)return hold('Check project identity','Refresh and check duplicate or mismatched project, branch or session links.')
  if(task.done)return hold('Project complete','Reopen this project to plan more work.','done')
  const guard=receiptGuard([...receipts,...linked])
  if(guard==='verify')return hold('Verify delivery','A project step or linked session has an uncertain receipt. Check the receiving agent before retrying.')
  if(guard==='follow')return hold('Follow the assignment','A project step or linked session is waiting for a reply.','running')
  if(missing)return hold('Repair missing links','A linked branch or deliverable is unavailable. Refresh or update the project links.')
  if(shared)return hold('Check shared branches','Another open project links to the same branch or workspace. Check for overlapping work before assigning.')
  if(context.some(row=>row.category==='running'||row.agent.status==='working'))
    return hold('Wait for related work','A session on a linked branch reports work in progress. Check its result first.','running')
  if(receipts.some(r=>r.steps.at(-1)?.state==='Replied'))
    return hold('Review project results','A project step received a reply. Check the result before starting another plan.','attention')
  if(context.some(row=>row.needsCheck))
    return hold('Confirm inactivity','A standalone session may still be running. Verify its state before assigning.')
  if(context.some(row=>row.agent.status==='error'||row.agent.status==='waiting'))
    return hold('Resolve the blocker','A session on a linked branch is waiting or reported an error. Check it before assigning.','attention')
  if(context.some(row=>row.category==='review'||(!row.assignable&&row.category!=='done')))
    return hold('Check related sessions','A session on a linked branch needs review. Check its source, child agents and handoffs.')
  if(context.some(row=>row.category==='done'&&row.agent.kind!=='child'))
    return hold('Check existing results','A session on a linked branch marked its work done. Check whether the deliverable already exists.','attention')
  if(context.some(row=>row.category==='attention'))
    return hold('Review related work','A session on a linked branch needs attention. Check its latest result or correction request.','attention')
  return {category:'continue',assignable:true,title:'Plan the next steps',
    reason:context.length
      ?'Linked sessions appear idle. Review the project brief for a separate text assignment.'
      :'Review the project brief and assign text tasks. No linked session or branch is required.'}
}

const priority={continue:0,attention:1,review:2,running:3,done:4}
const stable=(items:unknown[])=>items.map(item=>JSON.stringify(item)).sort()

// Project assignments use saved IDs. Workspace sessions only warn about overlapping
// work. Never resume an external agent or infer ownership from a name or output.
export function projectNext({incomplete,tasks,boards,rows,artifacts,records}:Input):ProjectNext[] {
  const unique=new Map<string,Task>(), duplicates=new Set<string>()
  const owners=new Map<string,string>(), sharedLinks=new Set<string>()
  for(const task of tasks){
    if(unique.has(task.id))duplicates.add(task.id)
    else unique.set(task.id,task)
    if(task.done)continue
    const members=boards.get(task.id)?.members??[]
    for(const key of [...task.refs.map(refKey),...Array.from(members,id=>'workspace:'+id)]){
      if(owners.has(key)&&owners.get(key)!==task.id)sharedLinks.add(key)
      owners.set(key,task.id)
    }
  }
  const bySpace=new Map<string,NextTask[]>(), ids=new Set<string>(), collisions=new Set<string>()
  for(const row of rows){
    const group=bySpace.get(row.agent.space)??[]
    group.push(row)
    bySpace.set(row.agent.space,group)
    if(ids.has(row.key))collisions.add(row.key)
    ids.add(row.key)
  }
  const result:ProjectNext[]=[]
  for(const task of unique.values()){
    const source=projectSource(task.id)
    const board=boards.get(task.id)
    const refs=task.refs.map(refKey).sort()
    const members=Array.from(board?.members??[]).sort()
    const outputs=[...(task.outputs??[])].sort()
    const unavailable=outputs.filter(id=>!artifacts.has(id))
    const missing=!!board?.missing||unavailable.length>0||refs.length>members.length
    const shared=refs.some(key=>sharedLinks.has(key))||members.some(id=>sharedLinks.has('workspace:'+id))
    const context=members.flatMap(id=>bySpace.get(id)??[]).sort((a,b)=>a.key.localeCompare(b.key))
    const invalid=!/^[0-9a-f]{32}$/.test(task.id)||duplicates.has(task.id)||!validSource(source)||
      !board||board.kind!=='task'||board.id!==task.id||board.name!==task.name||
      (!refs.length&&!!members.length)||new Set(refs).size!==refs.length||new Set(outputs).size!==outputs.length||
      JSON.stringify(refs)!==JSON.stringify(board.refs.map(refKey).sort())||
      context.some(row=>collisions.has(row.key)||row.agent.space!==row.space.id||
        !row.space.repository||!refs.includes(refKey({repository:row.space.repository,branch:row.space.branch})))
    const related=invalid||shared?[]:context.map(row=>row.key)
    const keys=new Set(related)
    const linked=records.filter(r=>keys.has(r.source)||keys.has(r.target))
    const receipts=projectReceipts(records,source)
    const advice=incomplete&&refs.length&&!invalid&&!task.done
      ?hold('Check discovery','The latest scan is incomplete. Refresh the linked sources before assigning.')
      :advise(task,invalid,missing,shared,context,receipts,linked)
    // Keep the revision local. React to changed evidence, not a poll, a change of
    // display order, an unrelated delivery or a similarly named project.
    const version=JSON.stringify([task.id,task.name,task.goal,task.done,refs,members,outputs,unavailable,
      invalid,board?.missing,shared,context.map(row=>[row.key,row.version,row.category,row.needsCheck]),
      stable([...receipts,...linked].map(r=>[r.token,r.source,r.target,r.harness,r.steps,r.recovered]))])
    result.push({task,source,related,version,...(invalid?{ambiguous:true}:{}),...advice})
  }
  return result.sort((a,b)=>priority[a.category]-priority[b.category]||a.task.id.localeCompare(b.task.id))
}

// The newest retained receipt for a worker identifies its current assignment.
// A runner later reused elsewhere must not appear in its previous project.
export function projectWorkers(taskId:string,records:readonly ForwardRecord[]){
  const targets=new Set<string>(),seen=new Set<string>()
  const prefix=projectSource(taskId)+':'
  for(const record of records){
    if(seen.has(record.target))continue
    seen.add(record.target)
    if(record.source.startsWith(prefix)&&['Submitted','Replied','Stopped','Unconfirmed'].includes(record.steps.at(-1)?.state??'')){
      targets.add(record.target)
    }
  }
  return targets
}

// The project review and the individual-session review share eligibility.
// Only explicit branch links can hold an otherwise assignable source.
export function guardProjectSessions(rows:NextTask[],projects:ProjectNext[],held:ReadonlySet<string>){
  const linked=new Set(projects.filter(p=>held.has(p.source)).flatMap(p=>p.related))
  return rows.map((t):NextTask=>!linked.has(t.key)||!t.assignable&&!t.needsCheck?t:{
    ...t,version:'project-hold:'+t.version,assignable:false,needsCheck:false,category:'review',prompt:'',
    title:'Check the project plan',reason:'This branch has an active plan or a result to verify. Review the project before assigning the same work again.',
  })
}
