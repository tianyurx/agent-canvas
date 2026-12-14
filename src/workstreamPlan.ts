import { Graph, alg } from '@dagrejs/graphlib'
import { buildForest } from './layout.ts'
import { agentKey } from './nodes.ts'
import type { Agent, Handoff, Relation, Space } from './types.ts'

export type StreamInput = { spaces:Space[]; agents:Agent[]; relations:Relation[]; handoffs:Handoff[] }
export type Workstream = {
  kind:'team'|'attention'|'active'|'standby'
  ids:string[]; lead:string|null; roots:number; waiting:number
  ties:number; waits:number; hub:number; fanout:number; cycles:number; shared:number
}
export type StreamPlan = {
  parents?:Map<string,string>; groups:Workstream[]; threads:number; crowded:boolean; revision:string; issue?:'duplicate'|'limit'
}

const compare=(a:string,b:string)=>a<b?-1:a>b?1:0
const live=(a:Agent)=>a.status==='working'||a.status==='recent'
const attention=(a:Agent)=>a.status==='waiting'||a.status==='error'
const unavailable=(issue:'duplicate'|'limit'):StreamPlan=>({groups:[],threads:0,crowded:false,revision:'',issue})

// Use only scoped metadata. Neither parallel use of an artifact nor an attempted
// send is evidence that two threads are working together.
export function planWorkstreams({spaces,agents,relations,handoffs}:StreamInput):StreamPlan {
  // Graphlib walks paths recursively. Refuse oversized graphs as a whole,
  // including oversized evidence lists, rather than silently cutting a group.
  if(agents.length>8192 || spaces.length>8192 || relations.length+handoffs.length>16384)return unavailable('limit')
  const workspaces=new Map<string,Space>()
  for(const s of spaces){
    if(!s.id || s.source==='artifact')continue
    if(workspaces.has(s.id))return unavailable('duplicate')
    workspaces.set(s.id,s)
  }
  const seen=new Set<string>()
  const rows:Agent[]=[]
  for(const a of agents){
    if(!a.id || !workspaces.has(a.space))continue
    if(seen.has(a.id))return unavailable('duplicate')
    seen.add(a.id)
    if(a.history || a.status==='archived')continue
    rows.push(a)
    if(rows.length>1024)return unavailable('limit')
  }
  rows.sort((a,b)=>compare(a.id,b.id))
  // Sorting before normalization also breaks malformed parent cycles consistently.
  const {forest,parents}=buildForest([...workspaces.values()],rows)
  const index=new Map(rows.map((a,i)=>[agentKey(a.id),String(i)]))
  const members=new Map<string,Agent[]>()
  const roots=new Map<string,string>()
  const children=new Map<string,number>()
  for(const space of forest)for(const root of space.children){
    const id=index.get(root.key)!
    const family:Agent[]=[]
    const queue=[root]
    for(let i=0;i<queue.length;i++){
      const branch=queue[i]
      const child=index.get(branch.key)!
      roots.set(child,id)
      children.set(child,branch.children.length)
      family.push(branch.agent!)
      queue.push(...branch.children)
    }
    const first=root.agent!
    members.set(id,[first,...family.slice(1).sort((a,b)=>compare(a.id,b.id))])
  }

  // Dense internal keys keep arbitrary provider IDs out of library graph keys.
  const peers=new Graph({directed:false}).setNodes([...members.keys()])
  const waits=new Graph()
  const owners=new Map<string,Set<string>>()
  const edges=new Set<string>()
  function connect(source:string,target:string,kind:string){
    const from=index.get(source),to=index.get(target)
    if(!from || !to || from===to)return
    edges.add(JSON.stringify([from,kind,to]))
    const left=roots.get(from)!,right=roots.get(to)!
    if(left!==right)peers.setEdge(left,right)
    // Keep wait endpoints at thread level. Opposite team-level edges alone
    // cannot establish a wait cycle between actual sessions.
    if(kind==='wait')waits.setEdge(from,to)
  }
  let events=0
  for(const edge of relations){
    const {source,target,kind,count}=edge
    if(!Number.isSafeInteger(count) || count<1)continue
    if(kind==='artifact' && target.startsWith('space:artifact:') && index.has(source)){
      const id=index.get(source)!
      const assets=owners.get(id)??new Set<string>()
      assets.add(target)
      owners.set(id,assets)
      edges.add(JSON.stringify([id,kind,target]))
    }else if(kind==='message' || kind==='wait')connect(source,target,kind)
    else if(kind==='forward' && edge.timeline){
      events+=edge.timeline.length
      if(events>16384)return unavailable('limit')
      if(edge.timeline.some(step=>step.state==='Submitted' || step.state==='Replied'))connect(source,target,kind)
    }
  }
  for(const h of handoffs){
    if(h.posted!==null && Number.isSafeInteger(h.posted) && h.posted>0)
      connect(agentKey(h.source),agentKey(h.target),'handoff')
  }

  const degrees=new Map(peers.nodes().map(root=>[root,peers.neighbors(root)!.length]))
  const degree=(root:string)=>degrees.get(root)!
  const cycles=new Set<string>()
  const teams:string[][]=[]
  const buckets={attention:[] as string[],active:[] as string[],standby:[] as string[]}
  try {
    for(const component of alg.findCycles(waits))cycles.add(component[0])
    for(const component of alg.components(peers)){
      if(component.length>1){teams.push(component);continue}
      const root=component[0], family=members.get(root)!
      const kind=family.some(attention)?'attention':family.some(live)?'active':'standby'
      buckets[kind].push(root)
    }
  }catch(error){
    if(error instanceof RangeError)return unavailable('limit')
    throw error
  }

  function stream(group:string[],kind:Workstream['kind']):Workstream {
    // Degree counts distinct other roots. Repeated messages cannot inflate
    // leadership, and a busy terminal thread should not take priority.
    const ready=(a:Agent)=>live(a)?0:a.status==='idle'?1:attention(a)?2:3
    group.sort((a,b)=>ready(rows[+a])-ready(rows[+b]) || degree(b)-degree(a) || +a-(+b))
    const result:Workstream={kind,ids:[],lead:kind==='team'?rows[+group[0]].id:null,roots:group.length,
      waiting:0,ties:0,waits:0,hub:0,fanout:0,cycles:0,shared:0}
    const assets=new Map<string,number>()
    for(const root of group){
      result.hub=Math.max(result.hub,degree(root))
      result.ties+=degree(root)
      for(const a of members.get(root)!){
        const id=index.get(agentKey(a.id))!
        result.ids.push(a.id)
        if(a.status==='waiting')result.waiting++
        result.fanout=Math.max(result.fanout,children.get(id)!)
        result.waits+=waits.outEdges(id)?.length??0
        if(cycles.has(id))result.cycles++
        for(const asset of owners.get(id)??[])assets.set(asset,(assets.get(asset)??0)+1)
      }
    }
    result.ties/=2
    result.shared=[...assets.values()].filter(n=>n>1).length
    return result
  }

  const groups=teams.map(team=>stream(team,'team')).sort((a,b)=>
    b.cycles-a.cycles || b.waiting-a.waiting || b.ties-a.ties || compare(a.lead!,b.lead!))
  for(const kind of ['attention','active','standby'] as const){
    if(buckets[kind].length)groups.push(stream(buckets[kind],kind))
  }
  const crowded=rows.length>=8 || groups.some(g=>g.hub>=2 || g.cycles>0 || g.fanout>=4)
  const used=[...new Set(rows.map(a=>a.space))].sort().map(id=>workspaces.get(id)!)
  // Compare topology and scope at approval. Ignore order, timestamps, event
  // counts and titles so a refresh without a structural change is harmless.
  const revision=JSON.stringify([
    used.map(s=>[s.id,s.repository,s.branch,s.source]),
    rows.map(a=>[a.id,a.space,a.kind,a.status,parents.get(agentKey(a.id))]),
    [...edges].sort(),
  ])
  return {groups,threads:rows.length,crowded,revision,parents}
}
