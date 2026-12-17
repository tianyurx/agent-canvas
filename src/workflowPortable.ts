import {parseDocument} from 'yaml'
import {choiceKey,type ModelChoice,type Team} from './agentTeam.ts'

import {providerNames} from './taskKinds.ts'
import {DraftError,roleId,validateWorkflow,workflowId,type Workflow} from './workflowDraft.ts'

// The method travels. Who runs it, accounts, material, results and schedules stay behind.
export const maxFile=2_000_000
export function exportWorkflow(w:Workflow){
  return JSON.stringify({...validateWorkflow(w),schedule:null},null,2)+'\n'
}
function depth(raw:string){
  let level=0,max=0,quoted=false
  for(let i=0;i<raw.length;i++){
    const c=raw[i]
    if(quoted){if(c==='\\')i++;else if(c==='"')quoted=false;continue}
    if(c==='"')quoted=true
    else if(c==='{'||c==='[')max=Math.max(max,++level)
    else if(c==='}'||c===']')level--
  }
  return max
}
export function importWorkflow(raw:string):Workflow{
  if(raw.length>maxFile)throw new DraftError('This file is larger than 2 MB.','文件超过 2 MB。')
  let value:unknown
  try{
    const text=raw.replace(/^﻿/,'')
    if(depth(text)>8)throw Error('Too deep')
    value=JSON.parse(text)
    // JSON.parse keeps the last of two equal keys. A reader would see the first.
    if(parseDocument(text,{uniqueKeys:true}).errors.length)throw Error('Repeated keys')
  }catch{throw new DraftError('This file is damaged or is not a workflow file.','文件已损坏，或不是工作流文件。')}
  const w=validateWorkflow(value)
  // An older export may still suggest a time. A new place always chooses its own.
  return {...w,schedule:null}
}
// Changes only when the work itself changes, so runs by different executors stay comparable.
export function methodKey(w:Workflow){
  return JSON.stringify([w.goal,w.roles.map(r=>[r.id,r.title,r.instruction,r.kind,[...r.after].sort(),r.reportsTo,r.acceptance,r.output,[...r.skills].sort()]),
    w.inputs.map(i=>[i.id,i.required,[...i.roles].sort()]),w.rules??[]])
}

// Local to this device. Never written to the shared library or to an export.
export type Executors=Record<string,ModelChoice>
const key='canvas.workflow-executors.v1'
const validChoice=(v:unknown):v is ModelChoice=>{
  const c=v as ModelChoice
  return !!c&&typeof c==='object'&&Object.keys(c).sort().join()==='effort,model,provider'&&typeof c.provider==='string'&&
    Object.hasOwn(providerNames,c.provider)&&typeof c.model==='string'&&typeof c.effort==='string'&&
    (
      /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/.test(c.model)&&/^[a-z0-9_-]{0,24}$/.test(c.effort))
}
export function createExecutors(storage:()=>Pick<Storage,'getItem'|'setItem'>){
  const listeners=new Set<()=>void>()
  let raw:string|null=null,state=new Map<string,Executors>()
  function load(){
    const next=storage().getItem(key)
    if(next===raw)return
    raw=next;state=new Map()
    try{
      for(const [id,rows] of Object.entries(JSON.parse(next??'{}') as Record<string,Executors>))
        if(workflowId(id))state.set(id,Object.fromEntries(Object.entries(rows).filter(([r,c])=>roleId(r)&&validChoice(c))))
    }catch{state=new Map()}
  }
  load()
  return {
    read:()=>state,
    subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}},
    save(id:string,rows:Executors){
      if(!workflowId(id)||!Object.entries(rows).every(([r,c])=>roleId(r)&&validChoice(c)))throw Error('Invalid executor')
      load() // Another window may have saved a different workflow.
      const next=new Map(state)
      if(Object.keys(rows).length)next.set(id,rows);else next.delete(id)
      raw=JSON.stringify(Object.fromEntries(next))
      storage().setItem(key,raw)
      state=next;listeners.forEach(f=>f())
    },
  }
}
export type ExecutorStore=ReturnType<typeof createExecutors>
// Removed roles keep no choice. A pinned executor is never replaced by another one here.
export function bind(team:Team,order:string[],rows:Executors|undefined):Team{
  return rows?{...team,targets:order.map(id=>rows[id]??null)}:team
}
export type Standing='auto'|'ready'|'unavailable'|'unchecked'
export function standing(choice:ModelChoice|undefined,choices:ModelChoice[]|undefined):Standing{
  if(!choices)return choice?'unchecked':'auto'
  if(!choice)return 'auto'
  return choices.some(c=>choiceKey(c)===choiceKey(choice))?'ready':'unavailable'
}
