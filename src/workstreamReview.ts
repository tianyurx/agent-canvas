import { agentKey } from './nodes.ts'
import { planWorkstreams, type StreamInput, type Workstream } from './workstreamPlan.ts'
import { taskSuggestions } from './workstreamTasks.ts'
import type { Agent, Space } from './types.ts'
import type { Task } from './workbenches.ts'

// Only open a preview. Chat text never counts as approval.
export function asksToOrganize(text:string){
  const q=text.normalize('NFKC').trim().toLowerCase().replace(/[?!.。]+$/g,'').replace(/\s+/g,' ')
  if(!q || q.length>320 || /(?:\b(?:not|never|don'?t|delete|stop|skip|cancel|pause|send|approve|apply)\b|别|不要|不用|不能|不想|停止|暂停|删除|关闭|发送|取消|同意|批准|执行|排期|定时|schedule|ignore|do nothing|无需|不必|不要|跳过)/u.test(q))return false
  const noun=/(?:\b(?:agents?|threads?|workstreams?|agent architecture|workspaces?|conversations?)\b|线程|架构|协作|智能体|会话|工作区|工作流|关系图|(?:^|[^a-z])agents?(?:$|[^a-z]))/
  if(!noun.test(q))return false
  if(/(?:\b(?:organi[zs]e|reorgani[zs]e|group|simplify|optimi[sz]e|declutter|streamline|messy|tangled|chaotic|crowded|too many|architecture review|review architecture)\b|梳理|整理|分组|优化|太多|比较多|有点多|太乱|复杂|比较乱|很乱|理一下|混乱|精简|重组|管理架构)/.test(q))return true
  return /^(?:workstreams|工作流|架构建议|协作建议|优化建议)$/.test(q)
}

export type ReviewInput=StreamInput & {allSpaces:Space[]; tasks:Task[]; scope:string; allowTasks:boolean}
function compare(a:string,b:string){return a<b?-1:a>b?1:0}

export function workstreamReview(input:ReviewInput){
  const plan=planWorkstreams(input)
  const byId=new Map(input.agents.map(a=>[a.id,a]))
  const spaces=new Map(input.spaces.map(s=>[s.id,s]))
  const tasks=input.allowTasks && !plan.issue ? taskSuggestions({...input,spaces:input.allSpaces,groups:plan.groups}):[]
  // Revalidate the labels and exact checkout membership shown for approval.
  // Keep provider/account identifiers in memory only. Never persist the snapshot.
  const identities=plan.groups.flatMap(group=>group.ids).sort().map(id=>{
    const a=byId.get(id)!
    return [id,a.sid,a.provider,a.space,a.title,spaces.get(a.space)?.name]
  })
  const layoutRevision=JSON.stringify([input.scope,plan.revision,identities])
  const checkouts=tasks.length?input.allSpaces.filter(s=>s.repository && s.branch).slice()
    .sort((a,b)=>compare(a.id,b.id)).map(s=>[s.id,s.repository,s.branch,s.repoLabel,s.name]):[]
  const approval=JSON.stringify([tasks,checkouts,input.allowTasks])
  const waitTargets=new Map<string,Set<string>>()
  const protectedIds=new Set<string>()
  for(const r of input.relations)if(r.kind==='wait' || r.kind==='message' || r.kind==='forward' || r.kind==='artifact'){
    if(r.kind==='wait' && r.source!==r.target && Number.isSafeInteger(r.count) && r.count>0){
      const targets=waitTargets.get(r.source)??new Set<string>()
      targets.add(r.target)
      waitTargets.set(r.source,targets)
    }
    protectedIds.add(r.source)
    protectedIds.add(r.target)
  }
  for(const h of input.handoffs){
    protectedIds.add(agentKey(h.source))
    protectedIds.add(agentKey(h.target))
  }
  const groups=plan.groups.map(g=>{
    const members=g.ids.map(id=>byId.get(id)!)
    const ids=new Map(members.map(a=>[agentKey(a.id),a]))
    const parentOf=new Map<string,string>()
    const waitsList:{from:Agent;to:Agent}[]=[]
    for(const a of members){
      if(a.parent && plan.parents?.get(agentKey(a.id))===agentKey(a.parent))parentOf.set(a.id,a.parent)
      for(const key of waitTargets.get(agentKey(a.id))??[]){
        const to=ids.get(key)
        if(to)waitsList.push({from:a,to})
      }
    }
    const roots=members.filter(a=>!parentOf.has(a.id))
    const parents=new Set(parentOf.values())
    // Fold only terminal leaves. Never sever an ancestor chain or hide a
    // wait endpoint, a sender, a handoff participant or an artifact owner.
    const folded=new Set(members.filter(a=>a.status==='done' && a.kind==='child' && parentOf.has(a.id) && a.id!==g.lead &&
      !parents.has(a.id) && !protectedIds.has(agentKey(a.id))).map(a=>a.id))
    return {...g,members,parentOf,waitsList,rootsList:roots,folded,coordinator:g.lead?byId.get(g.lead):undefined}
  })
  const layout=JSON.stringify([layoutRevision,groups.map(g=>[...g.folded])])
  const revision=JSON.stringify([layout,approval])
  return {...plan,groups,tasks,layoutRevision:layout,revision,spaces}
}
export type Review=ReturnType<typeof workstreamReview>
export type Lane=Review['groups'][number]
export type Choice={group:number;root?:string;all:boolean}
export const initialChoice=(group=0):Choice=>({group,all:false})
export function focusMembers(group:Lane,choice:Choice){
  let ids=group.ids
  if(choice.root && group.rootsList.some(a=>a.id===choice.root)){
    const children=new Map<string,string[]>()
    for(const [child,parent] of group.parentOf){
      const list=children.get(parent)??[]
      list.push(child)
      children.set(parent,list)
    }
    const path=new Set([choice.root])
    for(const id of path)for(const sub of children.get(id)??[])path.add(sub)
    ids=ids.filter(id=>path.has(id))
  }
  const focus=ids.filter(id=>choice.all || !group.folded.has(id))
  return new Set(focus.length?focus:ids)
}
export function filterStream<T extends {spaces:Space[];nodes:Agent[];working:number;waiting:number}>(base:T,ids:Set<string>|undefined){
  if(!ids)return base
  const nodes=base.nodes.filter(a=>ids.has(a.id))
  const occupied=new Set(nodes.map(a=>a.space))
  return {...base,nodes,spaces:base.spaces.filter(s=>occupied.has(s.id)),
    working:nodes.filter(a=>a.status==='working').length,waiting:nodes.filter(a=>a.status==='waiting').length}
}
export function groupName(g:Workstream,i:number,zh:boolean){
  if(g.kind==='team')return (zh?'协作组 ':'Team ')+(i+1)
  return {
    attention:zh?'待跟进':'Needs attention',
    active:zh?'独立进行':'Independent work',
    standby:zh?'其他会话':'Other threads',
  }[g.kind]
}
