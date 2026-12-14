import { Graph, alg } from '@dagrejs/graphlib'
import type { Branch, Pull } from './forgeTypes.ts'

type Flag = { text:string; tone:'warning'|'neutral'|'good'|'danger' }
export type BranchFilter = 'all'|'pulls'|'attention'|'local'
export type BranchRow = {
  branch:Branch
  links:{pull:Pull; flags:Flag[]}[]
  isDefault:boolean
  local:boolean
  attention:boolean
  cycle:boolean
  // For each ancestor, does its vertical rail continue past this subtree?
  rails:boolean[]
}

function reviewFlags(pr:Pull, head:Branch, base?:Branch) {
  const flags:Flag[]=[]
  const add=(text:string,tone:Flag['tone']='neutral')=>flags.push({text,tone})
  if(!base)add('Base outside list','warning')
  if(!pr.sha || pr.sha!==head.sha || (base && (!pr.baseSha || base.sha!==pr.baseSha))){
    add('Revision changed','warning')
    return flags
  }
  if(pr.draft || pr.state==='DRAFT')add('Draft')
  switch(pr.state){
    case 'DIRTY': add('Conflict','danger');break
    case 'BLOCKED': add('Blocked','danger');break
    case 'BEHIND': add('Behind base','warning');break
    case 'UNSTABLE': add('Checks unstable','warning');break
    case 'HAS_HOOKS': add('Hooks');break
    case 'CLEAN':case 'DRAFT':break
    default: add('Merge unknown')
  }
  switch(pr.review){
    case 'APPROVED': add('Approved','good');break
    case 'CHANGES_REQUESTED': add('Changes requested','danger');break
    case 'REVIEW_REQUIRED': add('Review required','warning');break
    default: add('Review unknown')
  }
  return flags
}

const compare=(a:string,b:string)=>a<b?-1:a>b?1:0
// A link is a proposed merge from the exact PR head into the stated base.
// Never infer a parent from similar branch names, equal commits or local work.
export function branchMap(branches:Branch[], pulls:Pull[], defaultBranch:string, local:ReadonlySet<string>){
  const lookup=new Map(branches.map(b=>[b.name,b]))
  const nodes=new Map<string,BranchRow>()
  for(const branch of lookup.values()){
    nodes.set(branch.name,{branch,links:[],isDefault:branch.name===defaultBranch,
      local:local.has(branch.name),cycle:false,attention:false,rails:[]})
  }

  // Keep branch names (including "__proto__") out of library graph keys.
  const graph=new Graph()
  const ids=new Map([...lookup.keys()].map((name,i)=>[name,String(i)]))
  let outside=0
  for(const pull of pulls){
    const row=nodes.get(pull.head)
    if(!row){outside++;continue}
    const base=lookup.get(pull.base)
    const flags=reviewFlags(pull,row.branch,base)
    row.links.push({pull,flags})
    if(flags.some(f=>f.tone==='warning'||f.tone==='danger'))row.attention=true
    if(base)graph.setEdge(ids.get(pull.head)!,ids.get(pull.base)!)
  }
  // Graphlib walks directed paths recursively. If a very deep graph exceeds
  // that bound, still show all the explicit PR arrows in a flat list.
  let flat=graph.edgeCount()>1000
  const cycles=new Set<string>()
  if(!flat)try{
    for(const cycle of alg.findCycles(graph))for(const id of cycle)cycles.add(id)
  }catch{flat=true}

  const children=new Map<string,BranchRow[]>()
  const roots:BranchRow[]=[]
  for(const row of nodes.values()){
    row.links.sort((a,b)=>a.pull.number-b.pull.number)
    row.cycle=cycles.has(ids.get(row.branch.name)!)
    if(row.cycle)row.attention=true
    const targets=new Set(row.links.map(link=>link.pull.base))
    const [parent]=targets
    // Only indent a branch under an unambiguous, visible merge target.
    if(flat||row.isDefault||row.cycle||targets.size!==1||!nodes.has(parent))roots.push(row)
    else{
      const list=children.get(parent)??[]
      list.push(row)
      children.set(parent,list)
    }
  }
  const order=(a:BranchRow,b:BranchRow)=>
    Number(b.isDefault)-Number(a.isDefault)||Number(b.attention)-Number(a.attention)||
    Number(children.has(b.branch.name))-Number(children.has(a.branch.name))||
    Number(!!b.links.length)-Number(!!a.links.length)||compare(a.branch.name,b.branch.name)
  const stack=roots.sort(order).reverse()
  const rows:BranchRow[]=[]
  while(stack.length){
    const row=stack.pop()!
    rows.push(row)
    const list=children.get(row.branch.name)?.sort(order)??[]
    for(let i=list.length-1;i>=0;i--){
      const child=list[i]
      child.rails=[...row.rails.slice(-3),i<list.length-1]
      stack.push(child)
    }
  }
  return {rows,outside,flat}
}

export function filterBranches(rows:BranchRow[], filter:BranchFilter, query:string){
  const needle=query.trim().toLowerCase()
  return rows.filter(row=>{
    if(filter==='attention'&&!row.attention||filter==='local'&&!row.local||filter==='pulls'&&!row.links.length)return false
    const match=(text:string)=>text.toLowerCase().includes(needle)
    return !needle||match(row.branch.name)||match(row.branch.sha)||row.links.some(({pull})=>
      match(pull.base)||match('#'+pull.number)||match(pull.title))
  })
}
