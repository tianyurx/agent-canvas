import { parseDocument } from 'yaml'
import { assertions, lines, safe, stats, type Config, type Run } from './execution.ts'
import { layout, validateTeam, type Team } from './agentTeam.ts'
import type { Piece } from './projectSplit.ts'
import type { Lesson } from './executionStore.ts'

// Support the passive Agent Skills format. No tool grants, scripts, path
// resolution, shell expansion, YAML custom tags or network fetches.
export function readSkill(markdown:string):Omit<Lesson,'version'>{
  if(markdown.length>12000)throw Error('skill')
  const match=markdown.replace(/\r\n/g,'\n').match(/^---\n([\s\S]{1,6000}?)\n---\n([\s\S]+)$/)
  if(!match)throw Error('skill')
  const doc=parseDocument(match[1],{schema:'failsafe',uniqueKeys:true})
  if(doc.errors.length||doc.warnings.length)throw Error('skill')
  const fields=doc.toJS({maxAliasCount:0,mapAsMap:true})
  if(!(fields instanceof Map)||[...fields.keys()].some(k=>!['name','description','metadata','compatibility','license'].includes(k)))throw Error('skill')
  const name=fields.get('name'),description=fields.get('description'),body=match[2].trim()
  if(!safe(name,64)||!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)||!safe(description,512)||!safe(body,1500))throw Error('skill')
  return {kind:'skill',name,description,body,from:'SKILL.md'}
}
export function relevant(parts:Piece[],lesson:Lesson){
  const words=(lesson.name+' '+lesson.description).toLowerCase().match(/[a-z0-9]{4,}|[\u4e00-\u9fff]{2,}/g)??[]
  const terms=words.flatMap(w=>/[\u4e00-\u9fff]/.test(w)?Array.from(w.slice(1),(_,i)=>w.slice(i,i+2)):[w])
  return parts.filter(p=>terms.some(w=>![ 'this','with','that','from','when','your','using','text','task','review','draft','part','only','根据','以下','目标','项目','说明','缺少','信息','交付','文字','部分'].includes(w)&&
    (p.title+' '+p.kind+' '+p.instruction).toLowerCase().includes(w))).map(p=>p.id)
}
export function asTeam(name:string,parts:Piece[]):Team{
  if(!safe(name,64))throw Error('goal')
  // Save structure and acceptance criteria only, never destinations or grants.
  return validateTeam({name,parts,positions:layout(parts),targets:parts.map(()=>null),reviewSharing:false,priority:null})
}

// Promptfoo can interpret file references and templates. Only export data
// with no interpolation, external references or active assertions.
function literal(value:string){
  if(!safe(value,5000)||/[{}]|file:|https?:|env:|javascript:|[\\$]|^!|{%/im.test(value))throw Error('export')
  return value
}
export function promptfooConfig(c:Config,part:string,text:string){
  const checks=assertions(c,part)
  if(!checks.length)throw Error('rules')
  return {sharing:false,prompts:['{{sample}}'],providers:['echo'],tests:[{
    vars:{sample:literal(text)},assert:checks.map(({type,value})=>({type,value:literal(value)}))}]}
}
export function metricTrace(r:Run){
  const totals=stats(r)
  return {format:'canvas.metrics.v1',...totals,steps:r.steps.map(({role,round,start,end,decision,score})=>
    ({role,round,elapsed:end-start,decision,score}))}
}
export function evaluationCase(r:Run,index:number){
  const step=r.steps[index]
  if(!step||step.role!=='worker'||!safe(step.response,5000))throw Error('export')
  const checks=assertions(r.config,step.part)
  if(!checks.length)throw Error('rules')
  return {format:'canvas.checks.v1',sample:step.response,checks}
}
export function skillMarkdown(lesson:Lesson){
  if(!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(lesson.name))throw Error('skill')
  return ['---','name: '+lesson.name,'description: '+JSON.stringify(lesson.description),'---',lesson.body].join('\n')
}
export function adkPlan(parts:Piece[]){
  return {format:'canvas.adk.v1',steps:parts.map(({id,instruction,after,acceptance},i)=>({
    id:'p'+(i+1),instruction,acceptance,after:after.map(parent=>'p'+(parts.findIndex(x=>x.id===parent)+1))
  }))}
}
export const toolSources={
  'Agent Skills':'agentskills/agentskills',LangGraph:'langchain-ai/langgraph',
  'Playwright MCP':'microsoft/playwright-mcp','Guardrails AI':'guardrails-ai/guardrails',
  Promptfoo:'promptfoo/promptfoo',DeepEval:'confident-ai/deepeval',Langfuse:'langfuse/langfuse','Google ADK':'google/adk-python'
}
