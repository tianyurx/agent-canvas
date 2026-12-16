import { validatePieces, type Piece } from './projectSplit.ts'
import { priorityLabels, providerNames, type PlanPriority, type PlanProvider } from './taskKinds.ts'
import type { ProjectPlan } from './projectRun.ts'

export type ModelChoice = {provider:PlanProvider; model:string; effort:string}
export type Point = {x:number;y:number}
export type Team = {
  name:string; parts:Piece[]; targets:(ModelChoice|null)[]; positions:Point[]
  reviewSharing:boolean; priority:PlanPriority|null
}
export const libraryKey='canvas.agent-teams.v1'
export const choiceKey=(t:ModelChoice|null)=>t?[t.provider,t.model,t.effort].join('|'):''
export const choiceText=(t:ModelChoice)=>[providerNames[t.provider],t.model,t.effort].filter(Boolean).join(' · ')
export const teamLimit=40

// Coordinates describe the template only. Never serialize a React Flow node or a live runner.
export function layout(parts:Piece[],columnStep=194,rowStep=80):Point[]{
  const depth=new Map<string,number>()
  const columns=parts.map(p=>{
    const n=Math.max(0,...p.after.map(id=>(depth.get(id)??0)+1))
    depth.set(p.id,n)
    return n
  })
  return columns.map((n,i)=>{
    const row=columns.slice(0,i).filter(d=>d===n).length
    const count=columns.filter(d=>d===n).length
    return {x:n*columnStep,y:(row-(count-1)/2)*rowStep}
  })
}

export function captureTeam(plan:ProjectPlan):Team{
  if(plan.role!=='work')throw Error('Select a work plan')
  const parts=validatePieces(plan.steps.map(s=>s.piece))
  return {name:'',parts,positions:layout(parts),reviewSharing:!!plan.reviewSharing,priority:plan.preference,
    targets:plan.steps.map(({decision:d})=>d?{provider:d.record.selected,model:d.route.model,effort:d.route.effort}:null)}
}

function exact(obj:unknown,fields:string[]){
  return !!obj&&typeof obj==='object'&&Object.keys(obj).length===fields.length&&fields.every(k=>Object.hasOwn(obj,k))
}
const invalid=():never=>{throw Error('Invalid team template')}
export function validateTeam(team:Team):Team{
  if(!exact(team,['name','parts','positions','targets','reviewSharing','priority'])||
    typeof team.name!=='string'||!team.name.trim()||team.name.length>64||/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(team.name)||
    typeof team.reviewSharing!=='boolean'||(team.priority!==null&&(typeof team.priority!=='string'||!Object.hasOwn(priorityLabels,team.priority))))invalid()
  const parts=validatePieces(team.parts)
  // Reject reordering instead of accidentally moving a model selection to another role.
  if(!Array.isArray(team.positions)||!Array.isArray(team.targets)||team.targets.length!==parts.length||team.positions.length!==parts.length)invalid()
  for(const [i,p] of parts.entries()){
    if(p.id!==team.parts[i].id)invalid()
    const point=team.positions[i],t=team.targets[i]
    if(!exact(point,['x','y'])||![point.x,point.y].every(v=>Number.isFinite(v)&&Math.abs(v)<=2000))invalid()
    if(t!==null&&(!exact(t,['provider','model','effort'])||typeof t.provider!=='string'||!Object.hasOwn(providerNames,t.provider)||
      typeof t.model!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/.test(t.model)||
      typeof t.effort!=='string'||!/^[a-z0-9_-]{0,24}$/.test(t.effort)))invalid()
  }
  return {...team,name:team.name.trim(),parts}
}
export function readTeams(raw:unknown):Team[]{
  if(raw===undefined)return []
  if(!Array.isArray(raw)||raw.length>teamLimit)return invalid()
  const rows=Array.from(raw,validateTeam)
  if(new Set(rows.map(t=>t.name.toLowerCase())).size!==rows.length)invalid()
  return rows
}
export function replaceTeam(raw:unknown,previous:Team|undefined,next:Team|undefined){
  const rows=readTeams(raw)
  const idx=previous?rows.findIndex(t=>t.name===previous.name):-1
  if(previous&&(idx<0||JSON.stringify(previous)!==JSON.stringify(rows[idx])))throw Error('Changed in another window')
  if(idx>=0)rows.splice(idx,1)
  return readTeams(next?[next,...rows]:rows)
}

export function sampleTeam(zh:boolean):Team{
  const parts:Piece[]=[
    {id:'p1',kind:'design',after:[],title:zh?'项目策划':'Lead',
      instruction:zh?'根据本次目标梳理用户、范围和约束。':'Define the audience, scope and constraints for this brief.',
      acceptance:zh?'列出优先级和待确认的假设。':'List priorities and unconfirmed assumptions.'},
    {id:'p2',kind:'code',after:['p1'],title:zh?'工程方案':'Engineer',
      instruction:zh?'根据策划拟定实施方案和测试步骤。':'Propose implementation steps and tests based on the plan.',
      acceptance:zh?'覆盖正常路径和至少一个失败场景。':'Cover the normal path and at least one failure case.'},
    {id:'p3',kind:'writing',after:['p1'],title:zh?'文案':'Writer',
      instruction:zh?'按目标用户起草一份简明的使用说明。':'Draft concise instructions for the intended audience.',
      acceptance:zh?'包括一个可操作的使用示例。':'Include one actionable example.'},
    {id:'p4',kind:'review',after:['p2','p3'],title:zh?'交付验收':'Reviewer',
      instruction:zh?'对照项目目标审阅两份草稿，指出冲突和遗漏。':'Check both drafts against the project goal for inconsistencies and gaps.',
      acceptance:zh?'逐项给出判断及需要返工的部分。':'Give a verdict for each draft and identify rework.'},
  ]
  return {name:zh?'策划、并行起草与验收':'Plan, draft and review',parts,positions:layout(parts),
    targets:parts.map(()=>null),reviewSharing:true,priority:null}
}
