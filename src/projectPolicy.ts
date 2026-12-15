import { validMarker } from './accountSelection.ts'
import type { AgentAccount } from './accountRoutes.ts'
import { agentKey, spaceKey } from './nodes.ts'
import { spaceIdentity } from './scopePlan.ts'
import type { Agent, Space } from './types.ts'
import { validRepository, type Workbench } from './workbenches.ts'

export type Permission={provider:string;model:string}
export type Rule={repository:string;allow:Permission[]}
export const policyKey='canvas.project-models.v1'
export const providers=['codex','claude','ollama']
export const validPair=(p:Permission)=>p&&providers.includes(p.provider)&&typeof p.model==='string'&&
  /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,127}$/.test(p.model)&&p.model!=='auto'&&
  !(p.provider==='ollama'&&/cloud/i.test(p.model))
export function parseRules(raw:string|null):Rule[]{
  if(raw===null)return []
  const rules=JSON.parse(raw)
  if(!Array.isArray(rules)||!rules.every(r=>r&&validRepository(r.repository)&&Array.isArray(r.allow)&&
    r.allow.every(validPair))||new Set(rules.map(r=>r.repository)).size!==rules.length)throw Error('Invalid project rules')
  return rules
}

type Route={harness:string;model:string;account?:AgentAccount}
let language=()=>false
const reason=(en:string,zh:string)=>language()?'项目限制 · '+zh:'Project rules · '+en

// Bind a reviewed scope to both the repository and the workspace incarnation.
// The model receives neither these keys nor the policy itself.
export const scopeRef=(s:Space)=>JSON.stringify([spaceIdentity(s),s.created??null])
let repositories=new Map<string,string>()
let owners=new Map<string,string[]>()
export function indexProjects(spaces:Space[],agents:Agent[],boards:Map<string,Workbench>,
  managed:readonly {id:string;projects?:string[]}[],zh:()=>boolean){
  language=zh
  const refs=new Map<string,string>()
  const keys=new Map<string,string[]>()
  const live=new Map<string,string>()
  for(const s of spaces){
    const ref=scopeRef(s)
    if(s.source.toLowerCase()==='conductor'&&validRepository(s.repository))live.set(ref,s.repository)
    refs.set(s.id,refs.has(s.id)?'':ref)
    keys.set(spaceKey(s.id),[refs.get(s.id)!])
  }
  for(const a of agents){
    const key=agentKey(a.id)
    keys.set(key,keys.has(key)?['']:[refs.get(a.space)??''])
  }
  for(const row of managed)if(row.projects?.length)keys.set(agentKey(row.id),row.projects)
  for(const b of boards.values())if(b.kind==='task'){
    keys.set('agent:project:'+b.id,b.missing||!b.members.size?['']:Array.from(b.members,id=>refs.get(id)??''))
  }
  repositories=live
  owners=keys
}
export function refsFor(key:string){
  const task=/^(agent:project:[a-f0-9]{32}):p[1-4]$/.exec(key)
  return owners.get(task?.[1]??key)??['']
}
export function routeProblem(scope:readonly string[],route?:Route){
  let rules
  try{rules=parseRules(localStorage.getItem(policyKey))}
  catch{return reason('Cannot verify saved permissions. Check local storage.','无法核实已保存的许可，请检查本地存储。')}
  if(!rules.length)return ''
  const ids=scope.map(ref=>repositories.get(ref))
  if(!ids.length||ids.some(id=>!id))return reason('Project unknown or changed. Select a verified workspace.','项目未知或已变更，请选择可核实的工作区。')
  const applicable=rules.filter(r=>ids.includes(r.repository))
  if(!applicable.length)return ''
  if(!route)return reason('Cannot verify the external account and model. Keep the draft or use a managed agent.','无法核实外部账户和模型，请保留草稿或使用托管 Agent。')
  const {harness,model,account}=route
  if(!validPair({provider:harness,model}))return reason('Select an explicit supported provider and model.','请选择明确且受支持的服务商和模型。')
  if(!applicable.every(r=>r.allow.some(p=>p.provider===harness&&p.model===model)))
    return reason('This provider and model are not allowed for every project involved.','所选服务商或模型未获所有相关项目许可。')
  // Runtime validates the fresh account snapshot and the CLI checks again before the turn.
  // Ollama is accountless. Native code requires a locally installed, non-cloud chat tag.
  if(harness!=='ollama'&&(!account||harness!==account.harness||!account.identity||
      !validMarker(account.identity,account.method)||!['account','subscription'].includes(account.method)))
    return reason('Use a verified signed-in account.','请使用已核实的登录账户。')
  return ''
}

export function requireExternal(...ids:string[]){
  const issue=routeProblem(ids.flatMap(id=>refsFor(agentKey(id))))
  if(issue)throw Error(issue)
}
