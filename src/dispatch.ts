import { classifyTask } from './taskKinds.ts'

export type Kind='general'|'code'|'writing'|'analysis'
export type Route={runtime:'ollama'|'codex';seconds:number;cents:number;turns:number;quota:number|null}
export type PlanStep={id:string;title:string;kind:Kind;prompt:string;target:string;after:string[];model:string;runtime:Route['runtime'];cents:number}
export type PlanSubmission={id:string;title:string;deadline:number|null;budget:number|null;steps:PlanStep[]}
export type PlanInfo=Omit<PlanSubmission,'steps'>&{after:string[];index:number}
export type Job={
  plan?:PlanInfo
  id:string; title:string; kind:Kind; target:string|null; device:string|null; created:number
  state:'queued'|'running'|'stopping'|'cancelled'|'completed'|'failed'|'unknown'; result:string|null
}
export type Device={route?:Route;observed?:number;id:string; label:string; model:string; specialty:Kind; priority:number; state:'idle'|'busy'|'offline'|'revoked'}
export type Dashboard={devices:Device[]; jobs:Job[]}
export type DispatchRPC=(action:'status'|'plan'|'submit'|'cancel'|'revoke'|'clear',payload:Record<string,unknown>)=>Promise<Dashboard>

export function dispatchId(){
  const bytes=crypto.getRandomValues(new Uint8Array(16))
  bytes[6]=(bytes[6]&15)|64
  bytes[8]=(bytes[8]&63)|128
  return Array.from(bytes,(b,i)=>([4,6,8,10].includes(i)?'-':'')+b.toString(16).padStart(2,'0')).join('')
}
export function suggestKind(prompt:string):Kind {
  if(!prompt.trim())return 'general'
  if(/^(?:please\s+)?write\b.{0,48}\b(?:note|email|article|letter|summary)\b/i.test(prompt.trim()))return 'writing'
  switch(classifyTask(prompt)){
    case 'code':case 'debug':case 'review':return 'code'
    case 'analysis':case 'design':return 'analysis'
    case 'writing':return 'writing'
    default:return 'general'
  }
}
export type RemoteDraft={title:string;prompt:string;plan?:boolean}
export function remoteDraft(raw:string):RemoteDraft|undefined {
  if(/^(?:(?:请|请帮我|帮我)?(?:接着|继续)(?:开发|实现)?(?:这个|当前|我的)?项目|(?:please )?(?:help me )?(?:resume|continue)(?: developing| building)? (?:this|my|the) project\b)/i.test(raw.trim())&&
    /今晚|省钱|节省费用|跨设备|自动分配|\b(?:tonight|across devices|save money|lower cost|asap)\b/i.test(raw))
    return {title:'',prompt:raw.trim(),plan:true}
  const match=/^(?:run remotely|remote task|send to my devices|远程执行|远程布置任务|远程任务|发给我的设备)(?:[：:\s]+|$)([\s\S]*)$/i.exec(raw.trim())
  if(!match)return
  const prompt=match[1].trim()
  // The title outlives the instructions, so don't copy the user's prompt into it.
  return {title:'',prompt}
}

const id=(s:unknown)=>typeof s==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s)
const kind=(s:unknown)=>typeof s==='string' && ['general','code','writing','analysis'].includes(s)
const bounded=(s:unknown,n:number)=>typeof s==='string' && !!s.trim() && [...s].length<=n
const fields=(v:unknown,names:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)
  && Object.keys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k))
const integer=(n:number,low:number,high:number)=>Number.isSafeInteger(n)&&n>=low&&n<=high
const validRoute=(r:Route)=>fields(r,['runtime','seconds','cents','turns','quota'])&&
  ['ollama','codex'].includes(r.runtime)&&integer(r.seconds,1,3600)&&integer(r.cents,0,100000)&&
  integer(r.turns,0,100)&&(r.quota===null||integer(r.quota,0,100))
const validTitle=(s:string)=>bounded(s,80)&&!/[\x00-\x1f\x7f]/.test(s)
const validMeta=(p:Omit<PlanSubmission,'steps'>)=>id(p.id)&&validTitle(p.title)&&
  (p.budget===null||integer(p.budget,0,400000))&&
  (p.deadline===null||integer(p.deadline,1,8639999999999999))
const validEdges=(after:string[],seen:Set<string>)=>Array.isArray(after)&&after.length<=3&&
  new Set(after).size===after.length&&after.every(key=>seen.has(key))
export function validPlan(p:PlanSubmission) {
  if(!fields(p,['id','title','deadline','budget','steps'])||!validMeta(p)||
    !Array.isArray(p.steps)||!integer(p.steps.length,1,4))return false
  const seen=new Set<string>()
  let total=0
  for(const step of p.steps){
    if(!fields(step,['id','title','prompt','kind','target','after','runtime','model','cents'])||
      !id(step.id)||step.id===p.id||seen.has(step.id)||!validTitle(step.title)||!kind(step.kind)||
      !bounded(step.prompt,2000)||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(step.prompt)||!id(step.target)||
      !validEdges(step.after,seen)||!['codex','ollama'].includes(step.runtime)||!bounded(step.model,96)||
      !integer(step.cents,0,100000))return false
    seen.add(step.id)
    total+=step.cents
  }
  return p.budget===null||total<=p.budget
}
export function validDevice(d:Device){
  const names=['id','label','model','priority','specialty','state']
  if(d?.route!==undefined)names.push('route')
  if(d?.observed!==undefined)names.push('observed')
  return fields(d,names)&&id(d.id)&&bounded(d.label,48)&&bounded(d.model,96)&&
    kind(d.specialty)&&integer(d.priority,1,9)&&['idle','offline','busy','revoked'].includes(d.state)&&
    (d.route===undefined||validRoute(d.route))&&
    (d.observed===undefined||!!d.route&&integer(d.observed,1,3600))
}
function validJob(j:Job) {
  const names=['id','kind','title','device','target','state','created','result']
  if(j?.plan!==undefined)names.push('plan')
  return fields(j,names)&&id(j.id)&&kind(j.kind)&&validTitle(j.title)&&
    (j.device===null||id(j.device))&&(j.target===null||id(j.target))&&
    ['queued','running','stopping','cancelled','completed','failed','unknown'].includes(j.state)&&
    integer(j.created,1,8639999999999999)&&(j.result===null||bounded(j.result,8000))&&
    (j.plan===undefined||(fields(j.plan,['id','title','budget','deadline','after','index'])&&validMeta(j.plan)&&
      integer(j.plan.index,0,3)&&!!j.target&&(!j.device||j.device===j.target)))
}
function dashboard(value:unknown):value is Dashboard {
  if(!fields(value,['devices','jobs']))return false
  const {devices,jobs}=value as Dashboard
  if(!Array.isArray(devices)||devices.length>16||!devices.every(validDevice)||
    new Set(devices.map(d=>d.id)).size!==devices.length||!Array.isArray(jobs)||jobs.length>100||
    !jobs.every(validJob)||new Set(jobs.map(j=>j.id)).size!==jobs.length)return false
  const groups=new Map<string,Set<string>>()
  for(const j of jobs.filter(j=>j.plan).sort((a,b)=>a.plan!.index-b.plan!.index)){
    const p=j.plan!
    const seen=groups.get(p.id)??new Set<string>()
    if(p.index!==seen.size||!validEdges(p.after,seen)||!devices.some(d=>d.id===j.target&&d.route))return false
    const first=jobs.find(k=>k.plan?.id===p.id)!.plan!
    if(first.title!==p.title||first.deadline!==p.deadline||first.budget!==p.budget)return false
    seen.add(j.id)
    groups.set(p.id,seen)
  }
  return true
}

// Polls may follow a lost HTTP response. Require every reviewed destination
// and dependency before treating the batch as received.
export function planReceived(board:Dashboard,p:PlanSubmission){
  const rows=board.jobs.filter(j=>j.plan?.id===p.id)
  return rows.length===p.steps.length&&p.steps.every((s,i)=>{
    const row=rows.find(j=>j.id===s.id)
    const d=board.devices.find(d=>d.id===s.target)
    return row?.plan?.index===i&&row.plan.title===p.title&&row.plan.deadline===p.deadline&&
      row.plan.budget===p.budget&&row.target===s.target&&row.kind===s.kind&&row.title===s.title&&
      JSON.stringify(row.plan.after)===JSON.stringify(s.after)&&d?.model===s.model&&
      d.route?.runtime===s.runtime&&d.route.cents===s.cents
  })
}
const rejected={
  unavailable:'A device is unavailable or out of turns. Refresh and review a new plan.',
  deadline:'The time limit has changed or passed. Choose a new deadline.',
  budget:'The plan exceeds the estimated cost limit.',
  capacity:'Not enough room in the queue. Review recent tasks.',
  changed:'The plan or its destination changed. Refresh and check recent tasks.',
}
export class PlanRejected extends Error {}
export function userDispatch(rpc:(action:string,payload:Record<string,unknown>)=>Promise<unknown>):DispatchRPC{
  return async(action,input)=>{
    const p=JSON.parse(JSON.stringify(input))
    const ok=action==='plan'?validPlan(p):
      action==='submit'?fields(p,['id','title','prompt','kind','target'])&&id(p.id)&&validTitle(p.title)
      &&bounded(p.prompt,2000)&&kind(p.kind)&&(p.target===null||id(p.target)):
      action==='revoke'||action==='cancel'?fields(p,['id'])&&id(p.id):
      (action==='status'||action==='clear')&&fields(p,[])
    if(!ok)throw Error('Invalid remote request.')
    const value=await rpc(action,p)
    if(action==='plan'&&fields(value,['rejected'])){
      const issue=(value as {rejected:keyof typeof rejected}).rejected
      if(typeof issue==='string'&&Object.hasOwn(rejected,issue))throw new PlanRejected(rejected[issue])
    }
    if(!dashboard(value))throw Error('Unexpected remote task response.')
    return value
  }
}
