import type { WorkStyle } from './canvasMemory.ts'
import type { Sample } from './canvasInsights.ts'
import type { Profile } from './profileData.ts'
import { classifyTask, type PlanPriority, type TaskKind } from './taskKinds.ts'

export const blankStyle:WorkStyle = {purpose:'',priority:''}

// Local classification only. Never pass the description to an agent, save it in
// a plan record, or interpret an example as authority to enable a provider.
export function purposeKind(text:string):TaskKind {
  if(!text.trim())return 'general'
  const kind=classifyTask(text)
  if(kind!=='general')return kind
  if(/(?:撰写|写|整理).{0,10}(?:周报|月报|报告)|\b(?:writing|write)\b.{0,20}\b(?:reports?|articles?)\b/i.test(text))return 'writing'
  if(/\b(?:software|web|app) development\b|\bprogramming\b/i.test(text))return 'code'
  return 'general'
}

export function planningHints(text:string, profile:Profile, style?:WorkStyle, task:TaskKind|''='', manual:PlanPriority|null=null) {
  const detected = classifyTask(text)
  const fallback = !task && text.trim() && detected==='general' && style?.purpose
    ? purposeKind(style.purpose) : 'general'
  const kind = task || (fallback==='general' ? detected : fallback)
  const specific = profile.byTask[kind]
  // A fallback category must never widen a local-only route.
  const localOnly = profile.priority==='local' || specific==='local' || profile.byTask[detected]==='local'
  const fromPriority = !manual && !localOnly && !specific && profile.priority==='balanced' && !!style?.priority
  const priority = localOnly ? 'local' : manual ?? specific ?? (fromPriority ? style!.priority || profile.priority : profile.priority)
  return {kind,priority,localOnly,fromPriority,fromPurpose:fallback!=='general'}
}

// Recompute a bounded summary from the existing, user-rated history. No second
// copy survives clearing history or opting out. Ignore raw prompts and replies.
export function recentWork(rows:readonly Sample[]) {
  const rated=rows.filter(row=>row.category==='chat' && row.plan && row.outcome==='replied' && row.check!==null).slice(0,20)
  if (!rated.length) return null
  const accepted=rated.filter(row=>row.check==='accepted')
  const counts=new Map<TaskKind,number>()
  const priorities=new Map<PlanPriority,number>()
  for(const {plan} of accepted)if(plan){
    counts.set(plan.task,(counts.get(plan.task)??0)+1)
    priorities.set(plan.priority,(priorities.get(plan.priority)??0)+1)
  }
  const frequent=<T>(entries:Map<T,number>)=>
    [...entries].find(([,n])=>n>=3 && n*3>=2*accepted.length)?.[0]
  return {accepted:accepted.length, rated:rated.length, common:frequent(counts), priority:frequent(priorities)}
}
