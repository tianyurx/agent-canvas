import { isTauri } from '@tauri-apps/api/core'
import { endpoint, type Directory } from './handoffBrief'
import { scopeRef, refsFor, routeProblem } from './projectPolicy'
import { childKey, spaceIdentity } from './scopePlan'
import { parseTasks, taskKey, type Task } from './workbenches'
import { validMarker } from './accountSelection'
import { accountPool } from './accountPool'
import { agentHold, profileOf, scopeOf } from './accountRoutes'
import { checkModels } from './projectDispatch'
import { cardName, nameKey } from './nodeNames'
import { getSnapshot } from './routing'
import { profiles } from './profileData'
import { digest, type RoutePin } from './execution'
import type { Setup } from './runtime'

export type Owner={id:string;workspace:string;version:string;title:string;goal:string;projects:string[];agentId?:string;task?:Task;locked:boolean}
export function ownerFor(item:Task|string,directory:Directory,hidden:ReadonlySet<string>|null):Owner|undefined{
  if(typeof item!=='string'){
    const projects=item.refs.flatMap(ref=>{
      const matches=directory.spaces.filter(s=>s.repository===ref.repository&&s.branch===ref.branch)
      return matches.length?matches.map(scopeRef):['']
    })
    return {id:'task:'+item.id,title:item.name,goal:item.goal||item.name,task:item,locked:!!item.done,projects,
      workspace:JSON.stringify(['task',item.refs.map(r=>[r.repository,r.branch,r.origin])]),version:JSON.stringify([item.id,item.name,item.goal,item.refs])}
  }
  const row=endpoint(directory,item)
  if(!row||hidden?.has(nameKey(row.agent))||hidden?.has(nameKey(row.chat)))return
  const {chat,agent,space}=row
  return {id:childKey(agent,space),workspace:spaceIdentity(space),version:row.seal,title:cardName(agent),goal:'',
    projects:[...new Set([...refsFor(item),...refsFor('agent:'+chat.id)])],agentId:chat.id,
    locked:[agent,chat].some(a=>!!a.history||['working','waiting','error','archived'].includes(a.status))}
}
export function verifySource(owner:Owner,current:Owner|undefined){
  if(!current||current.locked||owner.version!==current.version||owner.id!==current.id||
    JSON.stringify(owner.projects)!==JSON.stringify(current.projects))return false
  if(owner.task&&isTauri()){
    try{
      const item=parseTasks(localStorage.getItem(taskKey)).find(t=>t.id===owner.task!.id)
      if(!item||item.done||JSON.stringify([item.id,item.name,item.goal,item.refs])!==owner.version)return false
    }catch{return false}
  }
  return true
}

// Resolve a configured default before approval, never during a run.
export function explicit(s:Setup):Setup{
  if(!s.auto&&s.model)return s
  const data=s.account?profileOf(accountPool.read().rows,s.account)?.info:getSnapshot()
  const model=s.harness==='claude'?'sonnet':s.harness==='codex'?data?.models.find(m=>m.default)?.id:''
  return {...s,model:model??'',auto:false}
}
export function eligible(s:Setup,projects:string[]){
  if(!s.model||s.auto||!['claude','codex','ollama'].includes(s.harness)||routeProblem(projects,s))return false
  const a=s.account,p=profiles.read()
  if(p.error||p.data.priority==='local'&&s.harness!=='ollama')return false
  if(s.harness==='ollama')return !a&&!/cloud/i.test(s.model)
  return !!a?.identity&&a.harness===s.harness&&validMarker(a.identity,a.method)&&
    a.method===(s.harness==='codex'?'account':'subscription')&&
    !agentHold(accountPool.read().rows,a,Date.now(),{model:s.model,effort:s.effort??'',reason:'Manual',level:'standard'})
}
export async function pin(s:Setup):Promise<RoutePin>{
  const a=s.account
  return {client:s.harness,model:s.model,effort:s.effort??'',accountHash:await digest(a?[a.profile,a.identity,a.method,a.budgetCents]:['local'])}
}
export async function checkClient(s:Setup,projects:string[]){
  const a=s.account,data=await checkModels(s.harness==='ollama',a?scopeOf(a):'')
  if(!data.installed.includes(s.harness)||!eligible(s,projects))throw Error('route')
  if(s.harness==='ollama'&&!data.tags.includes(s.model))throw Error('model')
  if(s.harness==='codex'&&(!a||!profileOf(accountPool.read().rows,a)?.info?.models.some(m=>m.id===s.model)))throw Error('model')
}
