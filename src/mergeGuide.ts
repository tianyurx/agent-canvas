import type {Branch, Pull, Snapshot} from './forgeTypes.ts'
import {branchMap} from './branchRelations.ts'

const validOid=(value:string)=>/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)&&!/^0+$/.test(value)
function matches(p:Pull,head:Branch,base:Branch){
  return p.head===head.name&&p.base===base.name&&p.sha===head.sha&&p.baseSha===base.sha&&
    validOid(head.sha)&&validOid(base.sha)&&head.name!==base.name&&head.sha!==base.sha
}

// Manual review can still show a missing decision. The guide requires explicit approval.
export function canMerge(p:Pull,head:Branch,base?:Branch){
  return !!base&&matches(p,head,base)&&!p.draft&&p.state==='CLEAN'&&['APPROVED','UNKNOWN'].includes(p.review)
}

type Hold='partial'|'ambiguous'|'cycle'|'missing'|'stale'|'draft'|'conflict'|'changes'|'behind'|
  'checks'|'blocked'|'unknown'|'approval'|'parent'|'base'
export type GuideRow={pull:Pull;head?:Branch;base?:Branch;parent?:number;children:number;hold?:Hold}

// Relations come only from the current open PRs in one repository. An arrow
// indicates a proposed target, never a branch ancestry claim or permission.
export function mergeGuide(snapshot:Snapshot){
  const {branches,pulls,defaultBranch}=snapshot
  const {rows,flat,outside}=branchMap(branches,pulls,defaultBranch,new Set())
  const byName=new Map(rows.map(row=>[row.branch.name,row]))
  const rank=new Map(rows.map((row,index)=>[row.branch.name,index]))
  const ids=new Set(pulls.map(p=>p.number))
  const incomplete=snapshot.truncated||flat||outside>0||!byName.has(defaultBranch)||
    byName.size!==branches.length||ids.size!==pulls.length||pulls.some(p=>
      !byName.has(p.base)||!Number.isSafeInteger(p.number)||p.number<1)
  const children=new Map<string,number>()
  for(const p of pulls)children.set(p.base,(children.get(p.base)??0)+1)
  const items=pulls.map((pull):GuideRow=>{
    const from=byName.get(pull.head),to=byName.get(pull.base)
    const head=from?.branch,base=to?.branch
    const parent=to?.links.length===1?to.links[0].pull.number:undefined
    function reason():Hold|undefined{
      if(!from||!to||!head||!base)return 'missing'
      if(from.cycle||to.cycle)return 'cycle'
      if(!matches(pull,head,base))return 'stale'
      if(from.links.length>1||to.links.length>1||head.name===defaultBranch)return 'ambiguous'
      if(pull.draft||pull.state==='DRAFT')return 'draft'
      if(pull.state==='DIRTY')return 'conflict'
      if(pull.review==='CHANGES_REQUESTED')return 'changes'
      if(pull.state==='BEHIND')return 'behind'
      if(pull.state==='UNSTABLE')return 'checks'
      if(pull.state==='BLOCKED')return 'blocked'
      if(pull.state!=='CLEAN')return 'unknown'
      if(pull.review!=='APPROVED')return 'approval'
      if(incomplete)return 'partial'
      if(parent!==undefined)return 'parent'
      if(base.name!==defaultBranch)return 'base'
      if(!canMerge(pull,head,base))return 'unknown'
    }
    return {pull,head,base,parent,children:children.get(pull.head)??0,hold:reason()}
  })
  // Prefer a reviewed base with downstream PRs. The tie-break is for display
  // only. Never queue a second operation against the same snapshot.
  items.sort((a,b)=>{
    if(!!a.hold!==!!b.hold)return a.hold?1:-1
    // Among held PRs retain the map's base-first order through deeper stacks.
    const priority=a.hold?(rank.get(a.pull.head)??rows.length)-(rank.get(b.pull.head)??rows.length)
      :b.children-a.children
    return priority||a.pull.number-b.pull.number
  })
  const next=items.find(r=>!r.hold)
  return {items,next,incomplete}
}
