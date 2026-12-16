import type { Branch } from './layout.ts'
import type { Agent, Space } from './types.ts'
import { repositoryBoard, type Workbench } from './workbenches.ts'

export const layoutKey='canvas.sidebar.layout.v1'
export type Group={id:string;name:string}
export type Layout={
  groups:Group[];projects:Record<string,string>;placements:Record<string,string>
  order:string[];spaceOrder:string[];closed:string[];flat:boolean
}
export const initialLayout=():Layout=>({groups:[],projects:{},placements:{},order:[],spaceOrder:[],closed:[],flat:false})
export const spaceRef=(s:Space)=>JSON.stringify([s.repository??'',s.source.toLowerCase(),s.id,s.created??null])
export const validLabel=(s:unknown):s is string=>typeof s==='string'&&s.trim()===s&&!!s&&s.length<=60&&!/[\p{Cc}\p{Cf}]/u.test(s)
const key=(id:unknown)=>typeof id==='string'&&id.length>0&&id.length<=2048
const list=(v:unknown)=>Array.isArray(v)&&v.length<20000&&v.every(key)&&new Set(v).size===v.length

export function parseLayout(raw:string|null):Layout {
  if(raw===null)return initialLayout()
  const invalid=()=>{throw Error('Sidebar settings could not be read. Saved layout preserved.')}
  if(raw.length>2_000_000)invalid()
  const v=JSON.parse(raw) as Layout
  if(!v||!Array.isArray(v.groups)||v.groups.length>100||!v.groups.every(g=>
    g&&typeof g.id==='string'&&/^custom:[a-f0-9]{32}$/.test(g.id)&&validLabel(g.name))||
    !list(v.groups.map(g=>g.id))||![v.order,v.spaceOrder,v.closed].every(list)||typeof v.flat!=='boolean')invalid()
  const targets=new Set(v.groups.map(g=>g.id))
  for(const record of [v.projects,v.placements]){
    if(!record||typeof record!=='object'||Array.isArray(record)||
      !Object.entries(record).every(([k,id])=>key(k)&&(targets.has(id)||(record===v.placements&&id===''))))invalid()
  }
  return v
}

// A manual assignment changes presentation only. An explicit empty override
// lets a single workspace return to its project even if the whole project moved.
export function assignSpace(state:Layout,space:Space,group:string){
  const placements={...state.placements}
  const ref=spaceRef(space)
  if(group===(space.repository&&state.projects[space.repository]||''))delete placements[ref]
  else placements[ref]=group
  return {...state,placements,closed:state.closed.filter(id=>id!==group)}
}
export function assignProject(state:Layout,repo:string,group:string){
  const projects={...state.projects}
  if(group)projects[repo]=group
  else delete projects[repo]
  // Include currently filtered workspaces. Never infer a project from its label.
  const placements=Object.fromEntries(Object.entries(state.placements).filter(([k])=>{
    try{return JSON.parse(k)[0]!==repo}catch{return false}
  }))
  return {...state,projects,placements,closed:state.closed.filter(id=>id!==group&&id!==repo)}
}
export function dissolve(state:Layout,id:string):Layout{
  const remove=(x:string)=>x!==id
  const without=(m:Record<string,string>)=>Object.fromEntries(Object.entries(m).filter(([,v])=>remove(v)))
  return {...state,groups:state.groups.filter(g=>remove(g.id)),projects:without(state.projects),placements:without(state.placements),
    closed:state.closed.filter(remove),order:state.order.filter(remove)}
}

function ordered<T>(items:T[],keys:string[],id:(item:T)=>string){
  const rank=new Map(keys.map((key,i)=>[key,i]))
  return items.sort((a,b)=>(rank.get(id(a))??Infinity)-(rank.get(id(b))??Infinity))
}

// Only reorder the visible siblings. Retain hidden slots across filters and
// refreshes, and append newly discovered workspaces in their source order.
export function move(keys:string[],visible:string[],from:string,to:string){
  const a=visible.indexOf(from),b=visible.indexOf(to)
  if(a<0||b<0||a===b)return keys
  const next=visible.slice()
  next.splice(a,1);next.splice(b,0,from)
  const scope=new Set(visible)
  let i=0
  return [...keys.map(k=>scope.has(k)?next[i++]:k),...next.slice(i)]
}

export type Bucket=Group&{manual:boolean;spaces:Space[];projects:Workbench[]}
export function sidebarBuckets(spaces:Space[],boards:ReadonlyMap<string,Workbench>,state:Layout){
  const buckets=new Map<string,Bucket>()
  for(const group of state.groups)buckets.set(group.id,{...group,manual:true,spaces:[],projects:[]})
  const projects=new Map<string,Workbench>()
  for(const space of spaces){
    const board=repositoryBoard(space,boards)
    if(board)projects.set(board.id,board)
    const base=state.flat?'flat':board?.id||'auto:'+(space.project||'Other workspaces')
    const assigned=state.placements[spaceRef(space)]??(board&&state.projects[board.id])
    const id=assigned&&buckets.get(assigned)?.manual?assigned:base
    if(!buckets.has(id))buckets.set(id,{id,manual:false,spaces:[],projects:[],
      name:state.flat?'Ungrouped':board?.name||space.project||'Other workspaces'})
    buckets.get(id)!.spaces.push(space)
  }
  for(const bucket of buckets.values())ordered(bucket.spaces,state.spaceOrder,spaceRef)
  // Keep every project accessible exactly once even when its members split.
  for(const board of projects.values()){
    const destination=buckets.get(state.projects[board.id])??buckets.get(board.id)??
      [...buckets.values()].find(g=>g.spaces.some(s=>board.members.has(s.id)))
    destination?.projects.push(board)
  }
  return {buckets:ordered([...buckets.values()],state.order,b=>b.id),projects:[...projects.values()]}
}

export const states=['error','waiting','working','idle','recent','quiet','done','archived','unknown'] as const
export type Signal=typeof states[number]
// Use the same verified forest as the graph, without its card budget. Only
// walk open paths, even when a report contains thousands of descendants.
export function sidebarChildren(root:Branch,expanded:ReadonlySet<string>){
  const rows:{branch:Branch;depth:number}[]=[]
  if(!expanded.has(root.key))return rows
  const pending=[{branch:root,depth:0}]
  while(pending.length){
    const item=pending.pop()!
    if(item.depth)rows.push(item)
    if(!expanded.has(item.branch.key))continue
    const siblings=item.branch.children
    for(let i=siblings.length-1;i>=0;i--)pending.push({branch:siblings[i],depth:item.depth+1})
  }
  return rows
}

export function sessionSignal(agent:Agent):Signal{
  return agent.history?'archived':states.find(s=>s===agent.status)??'unknown'
}

export function workspaceStatus(agents:Agent[]){
  const index=new Map<string,Map<Signal,number>>()
  for(const a of agents){
    const status=sessionSignal(a)
    const row=index.get(a.space)??new Map<Signal,number>()
    row.set(status,(row.get(status)??0)+1)
    index.set(a.space,row)
  }
  return index
}
