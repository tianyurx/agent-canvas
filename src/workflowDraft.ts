import {Graph,alg} from '@dagrejs/graphlib'
import {layout,validateTeam,type Team} from './agentTeam.ts'
import type {Material} from './attachmentData.ts'
import type {Piece} from './projectSplit.ts'
import {taskLabels,type TaskKind} from './taskKinds.ts'
import type {Timing} from './playbookTime.ts'

// The same document is checked by src-tauri/src/workflow_store.rs.
// tests/fixtures/workflows.json keeps both sides in step.
export const workflowFormat='canvas.workflow.v1'
export const runRoles=4,runInstruction=1200,inputText=5000,maxRoles=48,maxInstruction=8000
export const marks=['source','inferred','user','missing'] as const
export type Mark=typeof marks[number]
export const fields=['title','instruction','kind','after','reportsTo','acceptance','output','skills'] as const
export type Field=typeof fields[number]|'setup'
// How the person wants a role to work. It travels with the workflow. Who can honour it is checked per run.
export type Setup={provider:string;model:string;effort:string;tools:string[];memory:string}
export const noSetup:Setup={provider:'',model:'',effort:'',tools:[],memory:''}
export const sources=['chat','agent-companies','text','template','agents','manual'] as const
export type Role={
  id:string;title:string;instruction:string;kind:TaskKind;after:string[];reportsTo:string|null
  acceptance:string;output:string;skills:string[];marks:Partial<Record<Field,Mark>>
  setup?:Setup
}
export type Input={id:string;label:string;hint:string;required:boolean;roles:string[]}
export type Workflow={
  format:typeof workflowFormat;title:string;language:'en'|'zh-CN';goal:string;description:string
  source:{kind:typeof sources[number];label:string;version:string;license:string;fingerprint:string;location:string;note:string}
  roles:Role[];inputs:Input[];gaps:string[];skipped:string[];schedule:Timing|null
  rules?:string[] // Calculations done by Canvas, see dailyReport.ts
}
export type Issue={code:'too-many-roles'|'long-instruction'|'missing-acceptance'|'long-acceptance'|'same-instruction'|'confirm-order';role?:string}

const hidden=/[\x00-\x08\x0b-\x1f\x7f-\x9f‪-‮⁦-⁩\ud800-\udfff]/u
const line=/[\x00-\x1f\x7f-\x9f‪-‮⁦-⁩\ud800-\udfff]/u
export const roleId=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)
export const workflowId=(id:unknown):id is string=>typeof id==='string'&&/^[a-z0-9][a-z0-9-]{0,47}$/.test(id)
export class DraftError extends Error{
  en:string;zh:string
  constructor(en:string,zh:string){super(en);this.en=en;this.zh=zh}
}
const fail=(en:string,zh:string):never=>{throw new DraftError(en,zh)}
function text(en:string,zh:string,value:unknown,max:number,required=false,multiline=false){
  if(typeof value!=='string')fail(en+' is not text.',zh+'不是文字。')
  const s=value as string
  if(required&&!s.trim())fail(en+' is empty.',zh+'不能为空。')
  if(s.length>max)fail(`${en} has ${s.length} characters. The limit is ${max}.`,`${zh}有 ${s.length} 个字符，上限 ${max}。`)
  if((multiline?hidden:line).test(s))fail(en+' contains hidden control characters.',zh+'包含隐藏控制字符。')
}
const shape=(v:unknown,keys:readonly string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const list=(v:unknown,max:number):v is unknown[]=>Array.isArray(v)&&v.length<=max
// User-supplied names never become Graphlib keys.
function graph(roles:Role[],next:(r:Role)=>string[]){
  const index=new Map(roles.map((r,i)=>[r.id,String(i)]))
  const g=new Graph().setNodes([...index.values()])
  for(const r of roles)for(const id of next(r))g.setEdge(index.get(id)!,index.get(r.id)!)
  return g
}
export function validateWorkflow(value:unknown):Workflow{
  const w=value as Workflow
  const broken=()=>fail('This file is not a complete workflow.','此文件不是完整的工作流。')
  const keys=['format','title','language','goal','description','source','roles','inputs','gaps','skipped','schedule']
  if(!shape(w,w&&Object.hasOwn(w,'rules')?[...keys,'rules']:keys)||
    w.format!==workflowFormat||!['en','zh-CN'].includes(w.language))broken()
  if(w.rules!==undefined&&(!list(w.rules,4)||new Set(w.rules).size!==w.rules.length||
    !w.rules.every(r=>typeof r==='string'&&r.length<=48&&/^[a-z0-9]+(\.[a-z0-9]+)+$/.test(r))))
    fail('A calculation rule has an invalid name.','计算规则名称无效。')
  text('The title','名称',w.title,80,true)
  text('The goal','目标',w.goal,500,true,true)
  text('The description','说明',w.description,400,false,true)
  const src=['kind','label','version','license','fingerprint','location','note'] as const
  if(!shape(w.source,src)||!sources.includes(w.source.kind))broken()
  for(const [k,max] of [['label',120],['version',80],['license',80],['fingerprint',80],['location',400],['note',400]] as const)
    text('Source '+k,'来源信息',w.source[k],max)
  if(!list(w.roles,maxRoles)||!w.roles.length)fail(`Use 1 to ${maxRoles} roles.`,`角色数量须为 1 到 ${maxRoles} 个。`)
  const ids=new Set<string>()
  for(const r of w.roles){
    if(!shape(r,['id',...fields,'marks',...(r&&Object.hasOwn(r,'setup')?['setup']:[])]))broken()
    if(!roleId(r.id)||ids.has(r.id))fail('A role ID is invalid or repeated.','角色 ID 无效或重复。')
    ids.add(r.id)
  }
  for(const r of w.roles){
    const at=r.title||r.id
    text('A role name','角色名称',r.title,80,true)
    text('Instructions for '+at,at+' 的职责',r.instruction,maxInstruction,true,true)
    text('Acceptance for '+at,at+' 的验收条件',r.acceptance,1200,false,true)
    text('Output of '+at,at+' 的交付物',r.output,400,false,true)
    if(typeof r.kind!=='string'||!Object.hasOwn(taskLabels,r.kind))broken()
    if(!list(r.after,maxRoles)||new Set(r.after).size!==r.after.length||
      [...r.after,...(r.reportsTo===null?[]:[r.reportsTo])].some(id=>id===r.id||!ids.has(id)))
      fail(at+' refers to a role that is not here.',at+' 引用了不存在的角色。')
    if(!list(r.skills,24))broken()
    for(const s of r.skills)text('A skill name','技能名称',s,120,true)
    if(r.setup!==undefined){
      const s=r.setup
      if(!shape(s,Object.keys(noSetup))||!list(s.tools,24)||typeof s.provider!=='string'||!/^[a-z0-9-]{0,40}$/.test(s.provider)||
        typeof s.model!=='string'||!/^(?:[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127})?$/.test(s.model)||typeof s.effort!=='string'||!/^[a-z0-9_-]{0,24}$/.test(s.effort))
        fail('The settings of '+at+' are not valid.',at+' 的设置无效。')
      for(const t of s.tools)text('A tool name','工具名称',t,120,true)
      text('Memory of '+at,at+' 的记忆',s.memory,4000,false,true)
    }
    if(!shape(r.marks,Object.keys(r.marks??{}))||Object.entries(r.marks).some(([k,v])=>
      ![...fields,'setup'].includes(k)||!marks.includes(v)))broken()
  }
  if(!alg.isAcyclic(graph(w.roles,r=>r.after)))fail('The run order contains a loop.','执行顺序存在循环。')
  if(!alg.isAcyclic(graph(w.roles,r=>r.reportsTo===null?[]:[r.reportsTo])))fail('The reporting lines contain a loop.','汇报关系存在循环。')
  if(!list(w.inputs,12)||!list(w.gaps,60)||!list(w.skipped,200))broken()
  const inputs=new Set<string>()
  for(const i of w.inputs){
    if(!shape(i,['id','label','hint','required','roles'])||typeof i.required!=='boolean'||!roleId(i.id)||inputs.has(i.id))broken()
    inputs.add(i.id)
    text('An input name','输入项名称',i.label,80,true)
    text('An input hint','输入项提示',i.hint,240)
    if(!list(i.roles,maxRoles)||!i.roles.length||new Set(i.roles).size!==i.roles.length||i.roles.some(id=>!ids.has(id)))
      fail(i.label+' needs at least one recipient.',i.label+' 至少需要一个接收角色。')
  }
  for(const s of [...w.gaps,...w.skipped])text('A note','备注',s,300,true)
  if(w.schedule!==null){
    const t=w.schedule
    if(!shape(t,['cadence','day','time'])||!['daily','weekdays','weekly'].includes(t.cadence)||
      !Number.isInteger(t.day)||t.day<0||t.day>6||typeof t.time!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t.time))broken()
  }
  return w
}
const sameText=(s:string)=>s.trim().replace(/\s+/g,' ').replace(/[.。]+$/,'').toLowerCase()
// A chat does the roles itself, so it takes more of them and their full instructions.
export const chatRoles=12
export function issues(w:Workflow,chat=false):Issue[]{
  const out:Issue[]=[]
  if(w.roles.length>(chat?chatRoles:runRoles))out.push({code:'too-many-roles'})
  const seen=new Set<string>()
  for(const r of w.roles){
    const add=(code:Issue['code'])=>out.push({code,role:r.id})
    if(!chat&&r.instruction.length>runInstruction)add('long-instruction')
    if(!r.acceptance.trim())add('missing-acceptance')
    else if(!chat&&r.acceptance.length>240)add('long-acceptance')
    if(seen.has(sameText(r.instruction)))add('same-instruction')
    seen.add(sameText(r.instruction))
    if(r.marks.after==='missing')add('confirm-order')
  }
  return out
}
export function issueText(i:Issue,w:Workflow,l:(en:string,zh:string)=>string,chat=false){
  const limit=chat?chatRoles:runRoles
  const r=w.roles.find(r=>r.id===i.role),name=r?r.title+' · ':''
  return name+({
    'too-many-roles':l(`All ${w.roles.length} roles are saved. One run supports up to ${limit}. Combine roles, or make a smaller copy to run.`,
      `${w.roles.length} 个角色已完整保存。单次运行最多支持 ${limit} 个，请合并角色，或另存一份精简版再运行。`),
    'long-instruction':l(`Instructions have ${r?.instruction.length} characters. A run supports ${runInstruction}.`,
      `职责有 ${r?.instruction.length} 个字符，运行上限 ${runInstruction}。原文已完整保留，请精简后运行。`),
    'missing-acceptance':l('Add an acceptance check.','请补充验收条件。'),
    'long-acceptance':l('Shorten the acceptance check to 240 characters.','验收条件请精简到 240 个字符以内。'),
    'same-instruction':l('Give each role different instructions.','不同角色的职责不能完全相同。'),
    'confirm-order':l('The source does not say when this role runs. Confirm its order.','原文没有说明执行顺序，请确认这个角色要等待谁。'),
  })[i.code]
}
// Execution waves, with stable source order inside each wave.
export function ordered(roles:Role[]):Role[]{
  const done=new Set<string>(),out:Role[]=[]
  while(out.length<roles.length){
    const next=roles.filter(r=>!done.has(r.id)&&r.after.every(id=>done.has(id)))
    if(!next.length)return fail('The run order contains a loop.','执行顺序存在循环。')
    for(const r of next){done.add(r.id);out.push(r)}
  }
  return out
}
// Short portable names. Never cut a surrogate pair in half.
const clip=(s:string,n:number)=>s.trim().slice(0,n).replace(/[\ud800-\udbff]$/,'').trim()
export function toTeam(w:Workflow,reviewSharing=true):{team:Team;order:string[]}{
  validateWorkflow(w)
  if(issues(w).length)fail('Resolve the open items before running.','请先处理待确认项，再运行。')
  const roles=ordered(w.roles)
  const id=(r:string)=>'p'+(roles.findIndex(x=>x.id===r)+1)
  const parts:Piece[]=roles.map(r=>({id:id(r.id),title:r.title.trim(),instruction:r.instruction.trim(),kind:r.kind,
    after:r.after.map(id),acceptance:r.acceptance.trim()}))
  const team=validateTeam({name:clip(w.title,64),parts,positions:layout(parts),targets:parts.map(()=>null),
    reviewSharing,priority:null})
  return {team,order:roles.map(r=>r.id)}
}
export function inputProblem(w:Workflow,values:Record<string,string>,l:(en:string,zh:string)=>string){
  const missing=w.inputs.find(i=>i.required&&!values[i.id]?.trim())
  // Quoted, because the label can be in the workflow's language rather than the page's.
  if(missing)return l('Fill in “'+missing.label+'”.','请填写「'+missing.label+'」。')
  for(const r of w.roles){
    const size=w.inputs.filter(i=>i.roles.includes(r.id)).reduce((n,i)=>n+(values[i.id]?.length??0),0)
    if(size>inputText)return l(`${r.title} receives ${size} characters. Shorten the material to ${inputText}.`,
      `${r.title} 会收到 ${size} 个字符，请精简到 ${inputText} 以内。`)
  }
  if(Object.values(values).some(v=>hidden.test(v)))return l('Remove hidden control characters from the material.','请移除材料中的隐藏控制字符。')
  return ''
}
export function materials(w:Workflow,values:Record<string,string>,order:string[]):Material[]{
  return w.inputs.filter(i=>values[i.id]?.trim()).map(i=>({id:i.id,name:i.label+'.txt',text:values[i.id],
    roles:i.roles.map(id=>'p'+(order.indexOf(id)+1))}))
}
export function blankWorkflow(zh:boolean):Workflow{
  return {format:workflowFormat,title:zh?'新工作流':'New workflow',language:zh?'zh-CN':'en',
    goal:zh?'说明要完成的事情。':'Describe the outcome.',description:'',
    source:{kind:'manual',label:'',version:'',license:'',fingerprint:'',location:'',note:''},
    roles:[{id:'r1',title:zh?'第一个角色':'First role',instruction:zh?'说明这个角色要做什么。':'Describe what this role does.',
      kind:'general',after:[],reportsTo:null,acceptance:'',output:'',skills:[],marks:{acceptance:'missing'}}],
    inputs:[],gaps:[],skipped:[],schedule:null}
}
export function fromTeam(team:Team,goal:string,zh:boolean,kind:'template'|'agents'='template'):Workflow{
  return validateWorkflow({...blankWorkflow(zh),title:team.name,goal,source:{kind,label:team.name,version:'',license:'',fingerprint:'',location:'',note:''},
    roles:team.parts.map(p=>({...structuredClone(p),reportsTo:null,output:'',skills:[],
      marks:{title:'source',instruction:'source',after:'source',acceptance:'source'}}))})
}
// A visual edit always outranks the source or an earlier guess.
export function editRole(w:Workflow,id:string,patch:Partial<Pick<Role,Field>>):Workflow{
  return {...w,roles:w.roles.map(r=>{
    if(r.id!==id)return r
    const marks={...r.marks}
    for(const k of Object.keys(patch) as Field[])marks[k]=k==='acceptance'&&!patch.acceptance?.trim()?'missing':'user'
    return {...r,...patch,marks}
  })}
}
export function addRole(w:Workflow,zh:boolean):{workflow:Workflow;id:string}{
  let n=w.roles.length+1
  while(w.roles.some(r=>r.id==='r'+n))n++
  const id='r'+n
  return {id,workflow:{...w,roles:[...w.roles,{id,title:zh?'新角色':'New role',
    instruction:zh?'说明角色 '+n+' 要做什么。':'Describe what role '+n+' does.',kind:'general',after:[],reportsTo:null,
    acceptance:'',output:'',skills:[],marks:{title:'user',instruction:'user',after:'user',acceptance:'missing'}}]}}
}
// Followers inherit the removed role's prerequisites so the remaining order is kept.
export function removeRole(w:Workflow,id:string):Workflow{
  const gone=w.roles.find(r=>r.id===id)
  if(!gone||w.roles.length===1)return w
  return {...w,roles:w.roles.filter(r=>r!==gone).map(r=>({...r,
    after:r.after.includes(id)?[...new Set([...r.after.filter(x=>x!==id),...gone.after])]:r.after,
    reportsTo:r.reportsTo===id?gone.reportsTo:r.reportsTo})),
    inputs:w.inputs.map(i=>({...i,roles:i.roles.filter(x=>x!==id)})).filter(i=>i.roles.length)}
}
// Linking two roles in the graph. Returns undefined when it would create a loop.
export function link(w:Workflow,from:string,to:string,kind:'after'|'reportsTo'):Workflow|undefined{
  const r=w.roles.find(r=>r.id===to)
  if(!r||from===to||kind==='after'&&r.after.includes(from))return
  const next=editRole(w,to,kind==='after'?{after:[...r.after,from]}:{reportsTo:from})
  try{validateWorkflow(next);return next}catch{return}
}
export type Change={role?:string;kind:'added'|'removed'|'changed';fields:string[]}
export function compare(a:Workflow,b:Workflow):Change[]{
  const out:Change[]=[]
  const top=(['title','goal','description','inputs','gaps','schedule'] as const).filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k]))
  if(top.length)out.push({kind:'changed',fields:top})
  for(const r of b.roles){
    const old=a.roles.find(x=>x.id===r.id)
    if(!old){out.push({role:r.title,kind:'added',fields:[]});continue}
    const changed=([...fields,'setup'] as Field[]).filter(k=>JSON.stringify(old[k])!==JSON.stringify(r[k]))
    if(changed.length)out.push({role:r.title,kind:'changed',fields:changed})
  }
  for(const r of a.roles)if(!b.roles.some(x=>x.id===r.id))out.push({role:r.title,kind:'removed',fields:[]})
  return out
}
