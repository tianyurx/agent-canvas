import { receiptGuard } from './agentLibrary.ts'
import { unscopedSource, type ForwardRecord } from './forwardJournal.ts'
import type { Runner } from './runtime.ts'
import type { TaskKind } from './taskKinds.ts'

export function assignmentHold(records:readonly ForwardRecord[],source:string,target?:string) {
  const legacy=unscopedSource(source)
  if(legacy && legacy!==source && receiptGuard(records.filter(r=>r.source===legacy)))
    return 'Check the older receipt before retrying. Its source platform is unknown.'
  const guard=receiptGuard(records.filter(r=>r.source===source || r.target===source ||
    (target && (r.source===target || r.target===target))))
  return guard==='verify'?'Verify delivery before retrying.':guard==='follow'?'Follow the pending assignment.':''
}

// An active window can attest to a Canvas runner, never to a provider session
// or the CLI account behind it. Offer only an explicit, history-free assignment.
export function findManaged<T extends Runner>(source:string, task:TaskKind, runners:readonly T[],
  records:readonly ForwardRecord[], drafts:Record<string,string>) {
  const hold=assignmentHold(records,source)
  const candidates:{runner:T;reason:string;rank:number}[]=[]
  if(!hold)for(const t of runners){
    const id='agent:'+t.id
    if(t.role || (t.choices && !t.route) || id===source || t.busy || t.queued || t.paused || t.stopping || t.error ||
      drafts[id]?.trim() || assignmentHold(records,source,id))continue
    const prior=records.find(row=>row.target===id)
    const same=prior?.source===source && prior.steps.at(-1)?.state==='Replied'
    const matching=t.note?.record.task===task && t.note.outcome==='replied'
    if(same || matching || !t.started)candidates.push({runner:t,rank:same?0:matching?1:2,reason:same?
      'Replied to this source earlier.':matching?'Used for this task type.':'Unused agent in this window.'})
  }
  candidates.sort((a,b)=>a.rank-b.rank)
  return {hold,match:candidates[0]??null}
}
