import { projectStep, type ForwardRecord } from './forwardJournal.ts'
import { agentKey, spaceKey, type AgentNode } from './nodes.ts'
import type { ProjectNext } from './projectNext.ts'
import type { Agent, Handoff, Relation } from './types.ts'

export type Scope =
  | { kind:'task'; project:ProjectNext; workers:ReadonlySet<string>; workspace?:string }
  | { kind:'workspace'; id:string }

export function recordedTime(at:number) {
  return Number.isSafeInteger(at) && at > 0 && at <= 8.64e15 ? at : 0
}

const priority = ['waiting','error','working']
export function currentWork(scope:Scope, nodes:ReadonlyMap<string,AgentNode>, questions:ReadonlySet<string>) {
  // Next up already rejects ambiguous identities and branches shared by several tasks.
  const workspace = scope.kind==='workspace' ? scope.id : scope.workspace
  const members = scope.kind==='task' ? new Set(scope.project.ambiguous ? [] :
    [...scope.project.related,...scope.workers]) : null
  const keys = new Set<string>()
  if (scope.kind==='workspace') keys.add(spaceKey(scope.id))
  const sessions:Agent[] = []
  const rank = (a:Agent) => {
    if (questions.has(a.id)) return -1
    const i = priority.indexOf(a.status)
    return i < 0 ? priority.length : i
  }
  for (const node of nodes.values()) {
    const a = node.agent
    if (!a || a.history || a.status === 'archived') continue
    if ((workspace && node.space.id!==workspace) || (members && !members.has(node.key))) continue
    keys.add(spaceKey(node.space.id))
    keys.add(node.key)
    sessions.push(a)
  }
  sessions.sort((a,b) => rank(a)-rank(b) || recordedTime(b.updated)-recordedTime(a.updated) || a.id.localeCompare(b.id))
  return {keys, sessions, working:sessions.filter(a=>a.status==='working'),
    attention:sessions.filter(a=>rank(a)<2)}
}

type Evidence =
  | { kind:'link'; link:Relation }
  | { kind:'handoff'; record:Handoff }
  | { kind:'receipt'; record:ForwardRecord; step?:number; recovered:boolean }
  | { kind:'child'; key:string }

export type CollaborationEvent = {
  at:number; source:string; target:string; action:string; count:number; evidence:Evidence
}

type Inputs = {
  nodes:ReadonlyMap<string,AgentNode>; relations:readonly Relation[]; sent:readonly Relation[]
  handoffs:readonly Handoff[]; journal:readonly ForwardRecord[]
}

export function collaborationEvents(scope:Scope, work:ReturnType<typeof currentWork>,
  {nodes,relations,sent,handoffs,journal}:Inputs) {
  const events:CollaborationEvent[] = []
  const inside = (key:string) => work.keys.has(key) && nodes.has(key)
  const pair = (a:string,b:string) => a!==b && inside(a) && inside(b)
  const add = (source:string,target:string,action:string,at:number,evidence:Evidence,count=1) =>
    events.push({source,target,action,at:recordedTime(at),evidence,count})
  const creations = new Set<string>()
  for (const link of relations) {
    if (!pair(link.source,link.target) ||
      !['create','fork','link','message','wait','request','read','cancel','import'].includes(link.kind)) continue
    // A native count and MAX(created_at) do not describe individual occurrences.
    add(link.source,link.target,link.kind,link.at,{kind:'link',link},link.count)
    if (link.kind==='create' || link.kind==='fork') creations.add(link.target)
  }
  for (const a of work.sessions) {
    const key = agentKey(a.id)
    if (a.kind==='child' && a.parent && pair(agentKey(a.parent),key) && !creations.has(key))
      add(agentKey(a.parent),key,'child',a.created ?? 0,{kind:'child',key})
  }
  // Only the window's own handoffs here. The runtime's forward graph edges
  // are summaries of journal records and would double count them.
  for (const link of sent) {
    if (!pair(link.source,link.target)) continue
    const steps = link.timeline ?? []
    for (const item of steps)
      add(link.source,link.target,item.state,item.at,{kind:'link',link})
    if (link.count > steps.length)
      add(link.source,link.target,'older',0,{kind:'link',link},link.count-steps.length)
  }
  for (const record of handoffs) {
    const source = agentKey(record.source), target = agentKey(record.target)
    if (!pair(source,target)) continue
    const evidence = {kind:'handoff',record} as const
    add(source,target,'draft',record.at,evidence)
    if (record.posted != null) {
      add(source,target,'Posted',record.posted,evidence)
      if (record.replied != null) {
        add(source,target,'Replied',record.replied,evidence)
        if (record.review) add(source,target,record.review.result,record.review.at,evidence)
      }
    }
  }
  for (const record of journal) {
    const {source,target} = record
    const step = projectStep(source)
    // A previous assignment stays with its original task. Do not resolve a
    // reused worker's current name, activity or link from the old receipt.
    if (source.startsWith('agent:project:')) {
      if (scope.kind!=='task' || scope.workspace || scope.project.ambiguous ||
        (source!==scope.project.source && step?.task!==scope.project.task.id)) continue
    } else if (!pair(source,target)) continue
    record.steps.forEach((item,i) => {
      const recovered = !!record.recovered && i===record.steps.length-1
      add(source,target,item.state,recovered ? 0 : item.at,
        {kind:'receipt',record,step:step?.index,recovered})
    })
  }
  return events.sort((a,b)=>b.at-a.at)
}
