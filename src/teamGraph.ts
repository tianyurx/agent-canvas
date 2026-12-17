import {Graph,alg} from '@dagrejs/graphlib'
import {taskLabels,type TaskKind} from './taskKinds.ts'
import {skillIds,type SkillId} from './skillMatch.ts'
import {officialIds,type TeamDocument} from './teamDocument.ts'
import type {Piece} from './projectSplit.ts'

// Store recipe references, never prompts from a user, an imported document or a reply.
const jobs={
  gameLead:['Game design','游戏策划','Define the game loop, controls and measurable checks','设计玩法、操作和验收标准'],
  gameBuild:['Web implementation','网页实现','Plan input, rendering and browser game implementation','设计输入、渲染和网页游戏实现方案'],
  gameArt:['Art direction','美术素材','Describe the original artwork and the asset list','规划原创美术素材和资源清单'],
  gameTest:['Browser testing','浏览器测试','Design mobile browser interaction checks and flag missing evidence','设计手机浏览器交互用例，标明缺失的证据'],
  design:['Plan and review','规划与验收','Define the constraints and checks','列出约束和验收项'],
  code:['Implementation','实现','Draft the procedure','起草实现步骤'],
  review:['Independent review','独立复核','Check assumptions and evidence','核对假设与证据'],
  analysis:['Analysis','分析','Compare the alternatives','比较备选方案'],
  writing:['Writer','撰写','Draft the deliverable','起草交付物'],
  debug:['Diagnosis','诊断','Identify possible causes','列出可能原因'],
  general:['Coordinator','协调','Outline the required inputs','整理所需输入'],
  eligibility:['Rules','规则分析','Define eligibility at the threshold','资格规则与门槛'],
  exceptions:['Rules','规则分析','List exceptions and invalid inputs','异常路径与无效输入'],
  amount:['Calculation','计算逻辑','Draft the pricing pseudocode','计价伪代码'],
  repeat:['Calculation','计算逻辑','Check repeated clicks for idempotence','重复点击的幂等检查'],
  expectations:['Test design','测试设计','Compute boundary expectations independently','独立计算边界预期'],
  compare:['Test design','测试设计','Compare predictions with pseudocode and flag missing execution evidence','对照复核伪代码与预期，指出缺失的执行证据'],
} as const
export const assignments=Object.keys(jobs)
export type Person={skill?:SkillId;id:string;group:string;owner:string;job:string;waits:string[]}
export type EventStep={key:string;id:string;stage:'plan'|'work'|'review';needs:string[]}
export const capacity=24
const validId=(x:string)=>typeof x==='string'&&/^[a-z][a-zA-Z0-9_-]{0,30}$/.test(x)&&!Object.hasOwn(Object.prototype,x)
export function exact(x:unknown,fields:string){
  return !!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(' ')===fields
}
function recipe(job:string){
  if(Object.hasOwn(jobs,job))return true
  // Persisted v1 role references must exist even before a preview mounts.
  const sizes:Record<typeof officialIds[number],number>={
    'google-equity':4,'equity-lab':4,'feedback-triage':3,'pricing-study':3,'release-check':4,
    'short-video':4,'opening-review':4,'store-listing':4,'opus-astra':4,'dual-review':2,
  }
  return officialIds.some(name=>[0,1,2,3].some(i=>i<sizes[name]&&name+'.'+i===job))
}
function check(g:Graph){
  if(alg.isAcyclic(g))return
  const stack:string[]=[],seen=new Set<string>()
  function visit(id:string){
    const i=stack.indexOf(id)
    if(i>=0)throw Error('Cycle / 循环 · '+[...stack.slice(i),id].join(' → '))
    if(seen.has(id))return
    seen.add(id);stack.push(id)
    for(const next of g.successors(id)||[])visit(next)
    stack.pop()
  }
  g.nodes().forEach(visit)
}
export function compileTeam(people:Person[]){
  if(!Array.isArray(people)||!people.length||people.length>capacity)throw Error('1–24 agents / 仅支持 1–24 人')
  const tree=new Graph(),dag=new Graph(),groups=new Map<string,string>()
  for(const p of people){
    const valid=exact(p,'group id job owner waits')||
      exact(p,'group id job owner skill waits')&&!!p.skill&&skillIds.includes(p.skill)
    if(!valid||!validId(p.id)||tree.hasNode(p.id)||!validId(p.group)||
      typeof p.job!=='string'||!recipe(p.job)||typeof p.owner!=='string'||!Array.isArray(p.waits)||
      new Set(p.waits).size!==p.waits.length||p.waits.length>=people.length||
      groups.has(p.group)&&groups.get(p.group)!==p.owner)throw Error('Invalid role / 角色无效')
    tree.setNode(p.id);groups.set(p.group,p.owner)
  }
  for(const p of people){
    for(const id of [...p.waits,...(p.owner?[p.owner]:[])])
      if(!validId(id)||!tree.hasNode(id))throw Error('Missing agent / 缺少成员 · '+p.id)
    if(p.owner)tree.setEdge(p.owner,p.id)
  }
  check(tree)
  const depth=new Map<string,number>()
  const start=(id:string)=>id+(tree.outEdges(id)?.length?'.plan':'.work')
  const finish=(id:string)=>id+(tree.outEdges(id)?.length?'.review':'.work')
  for(const id of alg.topsort(tree)){
    const p=people.find(x=>x.id===id)!
    depth.set(id,1+(depth.get(p.owner)??0))
    dag.setNode(start(id));dag.setNode(finish(id))
    if(p.owner){
      dag.setEdge(start(p.owner),start(id))
      dag.setEdge(finish(id),finish(p.owner))
    }
    for(const from of p.waits)dag.setEdge(finish(from),start(id))
  }
  check(dag)
  const steps:EventStep[]=alg.topsort(dag).map(key=>{
    const [id,stage]=key.split('.')
    return {id,key,stage:stage as EventStep['stage'],needs:dag.predecessors(key)||[]}
  })
  return {steps,depth,levels:Math.max(...depth.values()),waits:people.reduce((n,p)=>n+p.waits.length,0)}
}

export function fromPieces(parts:Piece[],official?:string){
  // This authored hierarchy is specific to the bundled example. An import
  // claiming the same name always retains flat v1 dependencies.
  const lead=official==='opus-astra'
  return parts.map((p,i)=>({id:p.id,group:p.id,job:official?official+'.'+i:p.kind,
    owner:lead&&i?parts[0].id:'',waits:lead?[]:[...p.after]}))
}
export function describe(p:Person,docs:TeamDocument[],zh:boolean,legacy?:Piece[]):Piece{
  const [name,i]=p.job.split('.')
  const original=i?docs.find(d=>d.name===name)?.parts[Number(i)]:legacy?.find(r=>r.id===p.id&&r.kind===p.job)
  if(original)return {...original,id:p.id,after:p.waits}
  const entry=jobs[name as keyof typeof jobs]
  if(!entry)throw Error('Unknown role / 未知角色')
  const kind:TaskKind=Object.hasOwn(taskLabels,name)?name as TaskKind:
    ['amount','repeat','gameBuild'].includes(name)?'code':name==='compare'||name==='gameTest'?'review':name==='gameLead'?'design':'analysis'
  const instruction=entry[zh?3:2]
  return {id:p.id,title:entry[zh?1:0],instruction,kind,after:p.waits,
    acceptance:zh?'逐项核对「'+instruction+'」，标记假设、证据和未验证项。':'Check “'+instruction+'”. Identify assumptions, evidence and gaps.'}
}
export function addMember(rows:Person[],p:Person,mode:'peer'|'child'|'same',job:string){
  let n=1
  while(rows.some(r=>r.id==='a'+n||r.group==='a'+n))n++
  const id='a'+n
  return [...rows,{id,owner:mode==='child'?p.id:p.owner,group:mode==='same'?p.group:id,job,waits:[]}]
}
export function expandGroups(rows:Person[],join:boolean){
  const leaders=rows.filter(p=>p.owner&&!rows.some(a=>a.owner===p.id))
  const jobs=[['eligibility','exceptions'],['amount','repeat'],['expectations','compare']]
  if(!rows.every(p=>p.job.startsWith('opus-astra.'))||leaders.length!==3||rows.length!==4||new Set(leaders.map(p=>p.owner)).size!==1)
    throw Error('Select a lead and three groups / 请先选一名负责人和三个组')
  let next=rows
  leaders.forEach((p,i)=>{
    next=addMember(next,p,'child',jobs[i][0])
    next=addMember(next,next.at(-1)!,'same',jobs[i][1])
  })
  if(join)next.at(-1)!.waits=[next[6].id,next[8].id]
  return next
}
export function visibleTeam(rows:Person[],folded:Set<string>){
  const byId=new Map(rows.map(r=>[r.id,r]))
  const root=(p:Person)=>{
    let id=p.id
    while(p.owner){
      p=byId.get(p.owner)!
      if(folded.has(p.id))id=p.id
    }
    return id
  }
  return rows.filter(p=>root(p)===p.id).map(p=>{
    const members=rows.filter(x=>root(x)===p.id)
    const links=members.flatMap(x=>x.waits.map(id=>({from:id,to:x.id,anchor:root(byId.get(id)!)})))
    return {p,members,links}
  })
}
