import { nameKey } from './nodeNames.ts'
import type { Agent, Space, Relation, Handoff } from './types.ts'

export const modes = { smart: 'Smart order', recent: 'Recently opened', frequent: 'Most opened · 7 days', created: 'Newest created' }
export type Mode = keyof typeof modes
type Visit = [string,number]
export type Order = {mode: Mode; pins: string[]; visits: Visit[]; remember: boolean}
const day = 86_400_000
const storageKey = 'canvas.branch-order.v1'
const validKey = (k:unknown):k is string => typeof k === 'string' && k.length > 0 && k.length <= 1024
const validVisit = (v:unknown):v is Visit => Array.isArray(v) && v.length === 2 && validKey(v[0]) && Number.isSafeInteger(v[1])
const current = (visits:Visit[], now:number) => visits.filter(v => validVisit(v) && v[1] > now - 7*day && v[1] <= now).slice(-4096)

export function readOrder(now=Date.now()):Order {
  const empty:Order = {mode:'smart', pins:[], visits:[], remember:true}
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (!raw) return empty
    return {
      mode: Object.hasOwn(modes,raw.mode) ? raw.mode : 'smart',
      pins: Array.isArray(raw.pins) ? raw.pins.filter(validKey).slice(0,1024) : [],
      remember: raw.remember !== false,
      visits: raw.remember !== false && Array.isArray(raw.visits) ? current(raw.visits,now) : [],
    }
  } catch { return {...empty,remember:false} }
}
export function storeOrder(order:Order) {
  try { localStorage.setItem(storageKey,JSON.stringify(order)); return true }
  catch { return false }
}

export function recordOpen(order:Order, node:Agent|Space, now=Date.now()): Order {
  if (!order.remember) return order
  const id = nameKey(node)
  const last = order.visits.at(-1)
  if (!validKey(id) || (last && last[0]===id && now-last[1]<1500)) return order
  return {...order,visits:current([...order.visits,[id,now]],now)}
}

type Rank = { pin:number; tier:number; activity:number; count:number; last:number; created:number }
export type Ranks = ReadonlyMap<string,Rank>
export function ranksFor(order:Order, spaces:Space[], agents:Agent[], relations:Relation[], handoffs:Handoff[], now=Date.now()): Ranks {
  const stats = new Map<string,{last:number;count:number}>()
  for (const [id,at] of current(order.visits,now)) {
    const prior=stats.get(id)
    stats.set(id,{last:Math.max(prior?.last??0,at),count:(prior?.count??0)+1})
  }
  const pins = new Map(order.pins.map((key,i)=>[key,i+1]))
  const byKey = new Map(agents.map(a=>['agent:'+a.id,a]))
  const blockers = new Set<string>()
  for(const link of relations) {
    if(link.kind !== 'wait' || link.source===link.target || !(link.count>0)) continue
    const source=byKey.get(link.source), target=byKey.get(link.target)
    // A historical wait by itself cannot establish a live dependency.
    if(source?.status==='waiting' && target && !['done','archived'].includes(target.status)
      && link.at >= target.updated && link.at>0) blockers.add(link.target)
  }
  const latest = new Map<string,Handoff>()
  for(const h of handoffs) {
    const key='agent:'+h.target
    if((latest.get(key)?.at ?? -1) < h.at) latest.set(key,h)
  }
  const ranks = new Map<string,Rank>()
  function add(key:string,item:Agent|Space, updated:number, status?:string) {
    const id=nameKey(item)
    const {last,count}=stats.get(id)??{last:0,count:0}
    const handoff=latest.get(key)
    // Viewing a result clears the recency hint, never the actual review state.
    const unseenResult = status==='done' && updated>Math.max(now-day,last,handoff?.review?.at ?? 0)
    const tier = status==='archived' ? 5
      : status==='waiting'||status==='error'||blockers.has(key) ? 0
      : status==='working' ? 1
      : (handoff?.replied && !handoff.review) || unseenResult ? 2
      : status==='recent'||count || (status==='idle' && updated>now-day) ? 3 : 4
    // Recency leads. Frequent visits can lift a similarly fresh sibling by at most four hours.
    const activity=Math.max(updated,last)+Math.min(count,16)*900_000
    ranks.set(key,{pin:pins.get(id)??0,tier,activity,count,last,created:item.created??0})
  }
  for(const [key,a] of byKey) add(key,a,a.updated,a.status)
  for(const s of spaces) if(s.source!=='artifact') add('space:'+s.id,s,0)
  return ranks
}

export function compareRanks(mode:Mode,a:Rank,b:Rank,workspace:boolean) {
  if(a.pin!==b.pin) return (a.pin||Infinity)-(b.pin||Infinity)
  if(mode==='created') return b.created-a.created
  if(mode==='frequent') return b.count-a.count || b.last-a.last
  if(mode==='recent') return b.last-a.last
  // Workspace overview already has an aggregate activity order.
  if(workspace) return 0
  return a.tier-b.tier || b.activity-a.activity || b.count-a.count
}
