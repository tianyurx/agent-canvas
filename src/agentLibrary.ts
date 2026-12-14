// Offline metadata only. An approved definition carries no session or host permissions.
import type { ForwardRecord, ForwardState } from './forwardJournal.ts'
import type { TaskKind, PlanPriority } from './taskKinds.ts'
import type { Route } from './routing.ts'

export type LibraryScope = {
  project:string; workspace:string; provider:string; account:string; branch:string; baseCommit:string
}
type Revision = { id:string; version:string }
type Profile = Pick<Route,'model'|'effort'>
type Requirements = { skills:Revision[]; tools:string[] }
export type LibraryOutcome = Profile & {
  scope:LibraryScope; roleId:string; roleVersion:string; kind:TaskKind
  result:'accepted'|'rework'|'rejected'; seconds:number|null; costUsd:number|null
}
export type LibraryRole = Revision & Profile & Requirements & {
  name:string; scope:LibraryScope; approved:boolean; archived:boolean; capabilities:string[]
  quotaRemaining:number|null; estimateUsd:number|null; history:LibraryOutcome[]
}
export type LibrarySession = Profile & Requirements & {
  id:string; scope:LibraryScope; taskId:string; roleId:string; roleVersion:string
  authorized:boolean; hostSessionId:string|null; resumable:boolean
  checkpoint:{id:string; verified:boolean}|null; estimateUsd:number|null
}
export type LibraryInstance = {
  id:string; scope:LibraryScope; sessionId:string; status:'idle'|'busy'|'unknown'
  completed:boolean; receipt:ForwardState; pinned:boolean
}
// Globally unique assignment identifiers survive route changes and retries.
// A new review round uses a new assignment ID while retaining the task ID.
export type LibraryAssignment = {
  assignmentId:string; target:string; state:ForwardState
}
export type LibraryRequest = Requirements & {
  scope:LibraryScope; taskId:string; assignmentId:string; kind:TaskKind; priority:PlanPriority
  authorized:boolean; writeConflict:boolean; allowCreate:boolean; budgetUsd:number|null
  capabilities:string[]; availableTools:string[]; approvedSkills:Revision[]
  profiles:Profile[]
}
export type AgentLibrary = {
  request:LibraryRequest; roles:LibraryRole[]; sessions:LibrarySession[]
  instances:LibraryInstance[]; assignments:LibraryAssignment[]
}
export type AgentOption = {
  action:'reuse'|'resume'|'fresh'; role:LibraryRole; session:LibrarySession|null
  instance:LibraryInstance|null; reason:string; estimateUsd:number|null
  stats:{rated:number; accepted:number; rework:number; medianSeconds:number|null; costUsd:number|null}|null
}
export type AgentRecommendation = {
  action:AgentOption['action']|'follow'|'verify'|'blocked'|'create'; reason:string
  choice:AgentOption|null; alternatives:AgentOption[]; exclusions:string[]
}

function guard(states:(ForwardState|undefined)[]) {
  if(states.some(s=>s===undefined || s==='Unconfirmed' || s==='Stopped'))return 'verify'
  if(states.some(s=>s==='Queued'||s==='Submitted'))return 'follow'
  return null
}

// The caller establishes relevance. A forward record alone has no reliable assignment ID.
export function receiptGuard(records:readonly ForwardRecord[]):'follow'|'verify'|null {
  return guard(records.map(row=>row.steps.at(-1)?.state))
}

const scopeFields = ['project','workspace','provider','account','branch','baseCommit'] as const
const sameScope = (a:LibraryScope,b:LibraryScope)=>scopeFields.every(k=>!!a[k]?.trim() && a[k]===b[k])
const sameProfile = (a:Profile,b:Profile)=>a.model===b.model && a.effort===b.effort
const includesAll = (list:string[],required:string[])=>required.every(id=>!!id.trim() && list.includes(id))
const hasSkills = (list:Revision[],required:Revision[])=>required.every(r=>
  !!r.id.trim() && !!r.version.trim() && list.some(s=>s.id===r.id && s.version===r.version))
const measured = (n:number|null):n is number=>n!==null && Number.isFinite(n) && n>=0
const verified = (s:LibrarySession)=>!!s.checkpoint?.verified && !!s.checkpoint.id.trim()
const forSession = (i:LibraryInstance,s:LibrarySession)=>i.sessionId===s.id && sameScope(i.scope,s.scope)
const idle = (i:LibraryInstance)=>i.status==='idle' && i.completed && i.receipt==='Replied'
const targetKey = (s:LibrarySession)=>JSON.stringify([s.scope.provider,s.scope.account,s.id])
const targetHeld = (list:LibraryAssignment[],s:LibrarySession)=>guard(list.filter(a=>a.target===targetKey(s)).map(a=>a.state))

function median(values:(number|null)[]) {
  if(!values.length || !values.every(measured))return null
  values.sort((a,b)=>a-b)
  return (values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2
}

function outcomes(role:LibraryRole,kind:TaskKind) {
  const matches=role.history.filter(row=>row.kind===kind && sameScope(row.scope,role.scope)
    && row.roleId===role.id && row.roleVersion===role.version && sameProfile(row,role))
  if(!matches.length)return null
  return {
    rated:matches.length, accepted:matches.filter(row=>row.result==='accepted').length,
    rework:matches.filter(row=>row.result==='rework').length,
    medianSeconds:median(matches.map(row=>row.seconds)), costUsd:median(matches.map(row=>row.costUsd)),
  }
}

// Like taskPlanner, keep sparse options in their original slots and compare complete metrics only.
function rank(options:AgentOption[],request:LibraryRequest) {
  const ranked:AgentOption[]=[]
  for(const action of ['reuse','resume','fresh']) {
    const group=options.filter(o=>o.action===action)
    const delta=(a:number|null,b:number|null)=>a===b?0:(a??Infinity)-(b??Infinity)
    const price=(a:AgentOption,b:AgentOption)=>delta(a.estimateUsd,b.estimateUsd)
    const profile=(a:AgentOption)=>request.profiles.findIndex(p=>sameProfile(p,a.role))
    group.sort((a,b)=>(request.priority==='cost'?price(a,b):0) || profile(a)-profile(b)
      || price(a,b) || delta(b.role.quotaRemaining,a.role.quotaRemaining))
    const rated=group.filter(o=>o.stats && o.stats.rated>=3)
    const latency=rated.every(o=>o.stats!.medianSeconds!==null)
    const cost=rated.every(o=>o.stats!.costUsd!==null)
    rated.sort((a,b)=>{
      const x=a.stats!, y=b.stats!
      return (y.accepted+1)/(y.rated+2)-(x.accepted+1)/(x.rated+2)
        || x.rework/x.rated-y.rework/y.rated
        || (cost && request.priority==='cost'?delta(x.costUsd,y.costUsd):0)
        || (latency?delta(x.medianSeconds,y.medianSeconds):0)
    })
    let index=0
    for(const option of group)ranked.push(option.stats && option.stats.rated>=3?rated[index++]:option)
  }
  return ranked
}

function roleIssue(r:LibraryRequest,role:LibraryRole) {
  if(!sameScope(r.scope,role.scope))return 'Another project, account or checkout is outside this scope.'
  if(role.archived)return 'This role is archived.'
  if(!role.approved || !role.id.trim() || !role.version.trim())return 'Role revision needs approval.'
  if(!includesAll(role.capabilities,r.capabilities))return 'A required capability is missing.'
  if(!hasSkills(role.skills,r.skills) || !hasSkills(r.approvedSkills,role.skills))return 'Required skill or approved revision is missing.'
  if(!includesAll(r.availableTools,role.tools))return 'A tool required by this role is unavailable.'
  if(!role.model.trim() || !r.profiles.some(p=>sameProfile(p,role)))return 'Model or effort is unavailable.'
  if(role.estimateUsd!==null && !measured(role.estimateUsd))return 'Invalid cost estimate.'
  if(!measured(role.quotaRemaining) || role.quotaRemaining<=0)return 'Quota exhausted or unknown.'
}

function sessionIssue(s:LibrarySession,role:LibraryRole,r:LibraryRequest) {
  if(s.taskId!==r.taskId)return 'Different task. Keep the previous conversation separate.'
  if(!s.authorized || !s.id.trim() || s.hostSessionId!==s.id)return 'Stale session ID or access unverified.'
  if(s.roleVersion!==role.version || !sameProfile(s,role))return 'Session used another role revision, model or effort.'
  if(!hasSkills(s.skills,role.skills) || !hasSkills(role.skills,s.skills)
    || !includesAll(s.tools,[...role.tools,...r.tools]))return 'Session lacks the approved skill revision or required tools.'
  if(s.estimateUsd!==null && !measured(s.estimateUsd))return 'Invalid session cost estimate.'
  if(!verified(s))return 'No verified checkpoint.'
  if(measured(role.estimateUsd) && measured(s.estimateUsd) && s.estimateUsd>role.estimateUsd)
    return 'Transferring context costs more than a clean start.'
}

export function recommendAgent(library:AgentLibrary,startFresh=false):AgentRecommendation {
  const {request:r,assignments}=library
  const exclusions=new Set<string>()
  const hold=(action:AgentRecommendation['action'],reason:string):AgentRecommendation=>
    ({action,reason,choice:null,alternatives:[],exclusions:[...exclusions]})
  const prior=assignments.filter(a=>a.assignmentId===r.assignmentId).map(a=>a.state)
  if(guard(prior)==='verify')return hold('verify','Verify the previous delivery before retrying.')
  if(guard(prior)==='follow')return hold('follow','This assignment is already queued or running.')
  if(prior.includes('Replied'))return hold('follow','Review the existing reply before opening another round.')
  if(!r.authorized || !r.assignmentId.trim() || !r.taskId.trim() || !sameScope(r.scope,r.scope))
    return hold('blocked','Verify the assignment, checkout and current account permissions.')
  if(r.priority==='local' && r.scope.provider.toLowerCase()!=='ollama')return hold('blocked','Local-only routing is required.')
  if(r.budgetUsd!==null && !measured(r.budgetUsd))return hold('blocked','Verify the budget limit.')
  if(r.writeConflict)return hold('blocked','Resolve overlapping writes before delegating.')
  if(!includesAll(r.availableTools,r.tools))return hold('blocked','Required tool unavailable on the receiving host.')
  if(!hasSkills(r.approvedSkills,r.skills))return hold('blocked','Required skill revision lacks approval in this scope.')
  const options:AgentOption[]=[]
  const affordable=(cost:number|null)=>r.budgetUsd===null || (measured(r.budgetUsd) && measured(cost) && cost<=r.budgetUsd)
  let matched=false
  for(const definition of library.roles) {
    const issue=roleIssue(r,definition)
    if(issue){exclusions.add(issue); continue}
    const role={...definition,history:definition.history.filter(row=>sameScope(row.scope,r.scope) && row.roleId===definition.id)}
    matched=true
    const stats=outcomes(role,r.kind)
    let fallback=''
    function skip(reason:string) {
      exclusions.add(reason)
      fallback ||= reason
    }
    if(!startFresh)for(const session of library.sessions) {
      if(session.roleId!==role.id || !sameScope(session.scope,r.scope))continue
      if(library.sessions.some(s=>s!==session && targetKey(s)===targetKey(session))){
        skip('Session identity is ambiguous.');continue
      }
      const issue=sessionIssue(session,role,r)
      if(issue){skip(issue);continue}
      if(targetHeld(assignments,session)){skip('Session reserved or awaiting a receipt.'); continue}
      const workers=library.instances.filter(i=>forSession(i,session))
      const instance=workers[0]??null
      if(workers.length>1 || (instance && (!instance.id.trim() || !idle(instance)))){skip('Worker busy or completion unverified.');continue}
      if(!instance && !session.resumable){skip('Host cannot resume this session.');continue}
      if(!affordable(session.estimateUsd)){skip('Session cost exceeds budget or is unknown.');continue}
      options.push({action:instance?'reuse':'resume',role,session,instance,stats,estimateUsd:session.estimateUsd,
        reason:instance?'Idle reviewer with a verified checkpoint for this task.':'Resume this task from its verified checkpoint.'})
    }
    if(affordable(role.estimateUsd))options.push({
      action:'fresh',role,session:null,instance:null,estimateUsd:role.estimateUsd,stats,
      reason:(fallback?fallback+' ':'')+'Use the approved role in a clean session.',
    })
    else skip('Clean session cost exceeds budget or is unknown.')
  }
  const [choice,...alternatives]=rank(options,r)
  if(choice)return {action:choice.action,reason:choice.reason,choice,alternatives,exclusions:[...exclusions]}
  if(!matched && r.allowCreate)return hold('create','No eligible role. Review a new definition before use.')
  return hold('blocked',[...exclusions].at(0)??'No eligible roles in this scope.')
}

// Explicit pressure simulation. Never infer completion or resumability from silence.
export function reclaimIdle(library:AgentLibrary):AgentLibrary {
  const released=new Set<LibrarySession>()
  const instances=library.instances.filter(i=>{
    if(!sameScope(i.scope,library.request.scope) || !library.request.authorized || !idle(i) || i.pinned)return true
    const sessions=library.sessions.filter(s=>forSession(i,s))
    const [s]=sessions
    if(sessions.length!==1 || !i.id.trim() || !s.id.trim() || !s.authorized || s.hostSessionId!==s.id || targetHeld(library.assignments,s)
      || library.instances.filter(other=>forSession(other,s)).length!==1)return true
    released.add(s)
    return false
  })
  return {...library,instances,sessions:library.sessions.map(s=>
    released.has(s) && !verified(s)?{...s,checkpoint:null,resumable:false}:s)}
}

function binding(library:AgentLibrary,option:AgentOption) {
  const {request:r}=library
  const {action,role,instance,session}=option
  return JSON.stringify([scopeFields.map(k=>r.scope[k]),r.taskId,r.assignmentId,r.kind,r.capabilities,r.skills,r.tools,
    action,role.id,role.version,role.model,role.effort,role.skills,role.tools,session?.id,session?.checkpoint?.id,instance?.id])
}

// One synchronous critical section per simulated transition. No durable locks or provider I/O.
// The host supplies an updated snapshot for the second check. Failed checks release both keys.
export function makeReservationTrial() {
  type Entry = LibraryAssignment & { binding:string; fresh:boolean }
  const entries=new Map<number,Entry>()
  function snapshot():LibraryAssignment[] {
    return [...entries.values()].map(({assignmentId,target,state})=>({assignmentId,target,state}))
  }
  function check(library:AgentLibrary,expected:string,fresh:boolean,except?:Entry) {
    const assignments=[...library.assignments,...[...entries.values()].filter(row=>row!==except)]
    const result=recommendAgent({...library,assignments},fresh)
    return result.choice && [result.choice,...result.alternatives].some(o=>binding(library,o)===expected)
  }
  function reserve(library:AgentLibrary,choice:AgentOption) {
    const {scope}=library.request
    if(!sameScope(choice.role.scope,scope) || (choice.session && !sameScope(choice.session.scope,scope))
      || (choice.instance && !sameScope(choice.instance.scope,scope)))return null
    const key=binding(library,choice)
    const fresh=choice.action==='fresh'
    if(!check(library,key,fresh))return null
    const token=entries.size+1
    const target=choice.session?targetKey(choice.session):'isolated-'+token
    entries.set(token,{assignmentId:library.request.assignmentId,target,state:'Queued',binding:key,fresh})
    return token
  }
  function submit(token:number,current:AgentLibrary) {
    const row=entries.get(token)
    if(row?.state!=='Queued')return false
    row.state=check(current,row.binding,row.fresh,row)?'Submitted':'Cleared'
    return row.state==='Submitted'
  }
  function receipt(token:number,result:'Replied'|'Unconfirmed'|'Stopped'|'Not sent') {
    const row=entries.get(token)
    if(!row || (row.state!=='Submitted' && !(['Unconfirmed','Stopped'].includes(row.state)
      && ['Replied','Not sent'].includes(result))))return false
    row.state=result
    return true
  }
  return {reserve,submit,receipt,snapshot}
}

export type LibraryScenario='same'|'different'|'busy'|'stale'|'missing'|'archived'|'running'|'uncertain'|'released'|'models'
type Project='Atlas'|'Beacon'
function projectScope(project:Project):LibraryScope {
  const atlas=project==='Atlas'
  return {workspace:project,project,provider:atlas?'Codex':'Claude',account:atlas?'local-a':'local-b',
    branch:'main',baseCommit:atlas?'b720849':'ca9371a'}
}
function reviewRole(project:Project):LibraryRole {
  const scope=projectScope(project)
  const profile={model:project==='Atlas'?'gpt-5-codex':'sonnet',effort:'medium'}
  const id='handoff-reviewer'
  return {
    ...profile,id,name:id,version:'1',scope,approved:true,archived:false,capabilities:['review','handoff'],
    skills:[{id:'check-handoff',version:'1'}],tools:['mcp:list_tools'],quotaRemaining:4,estimateUsd:0.09,
    history:[22,34,47,29].map((seconds,index)=>({
      scope:{...scope},...profile,roleId:id,roleVersion:'1',kind:'review',
      seconds,result:index===2?'rework':'accepted',costUsd:null,
    })),
  }
}
export function demoLibrary(scenario:LibraryScenario='same',project:Project='Atlas'):AgentLibrary {
  if(scenario==='models'){
    const data=demoLibrary('different',project)
    const normal=data.roles[0]
    normal.history.forEach(row=>row.costUsd=0.09)
    const profile={model:project==='Atlas'?'sample-compact':'sample-light',effort:'low'}
    data.roles.push({...normal,...profile,estimateUsd:0.05,
      history:normal.history.map(row=>({...row,...profile,seconds:row.seconds!+10,costUsd:0.05}))})
    data.request.profiles.push(profile)
    return data
  }
  const role=reviewRole(project)
  if(scenario==='archived')role.archived=true
  const request:LibraryRequest={
    scope:projectScope(project),kind:'review',priority:'balanced',taskId:scenario==='different'?'review-18':'review-17',
    assignmentId:project+(scenario==='different'?'-18-first':'-17-followup'),authorized:true,writeConflict:false,
    budgetUsd:0.12,allowCreate:false,capabilities:['handoff','review'],tools:['mcp:list_tools'],
    availableTools:['mcp:list_tools'],skills:[{id:'check-handoff',version:'1'}],
    approvedSkills:scenario==='missing'?[]:[{id:'check-handoff',version:'1'}],
    profiles:[{model:role.model,effort:role.effort}],
  }
  const session:LibrarySession={
    scope:projectScope(project),id:'review-session-17',roleId:role.id,roleVersion:'1',taskId:'review-17',
    hostSessionId:scenario==='stale'?null:'review-session-17',authorized:true,resumable:true,
    skills:[{id:'check-handoff',version:'1'}],tools:['mcp:list_tools'],model:role.model,effort:role.effort,
    checkpoint:{id:'review-17-accepted',verified:true},estimateUsd:0.04,
  }
  const pending=scenario==='running'||scenario==='uncertain'
  const receipt=scenario==='uncertain'?'Unconfirmed':'Submitted'
  const library:AgentLibrary={
    request,roles:[role,reviewRole(project==='Atlas'?'Beacon':'Atlas')],sessions:[session],
    instances:[{id:'worker-1',scope:projectScope(project),sessionId:session.id,pinned:false,
      status:scenario==='busy'||pending?'busy':'idle',completed:scenario!=='busy'&&!pending,receipt:pending?receipt:'Replied'}],
    assignments:pending?[{assignmentId:request.assignmentId,target:targetKey(session),state:receipt}]:[],
  }
  return scenario==='released'?reclaimIdle(library):library
}
