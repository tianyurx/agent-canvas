import { codingTag, localModels, technicalTask } from './clientModels.ts'
import { resolveAccount } from './accountRoutes.ts'
import type { AccountRow, AccountPin, Provider } from './accountSelection.ts'
import { getSnapshot, recommend, routeHold, type Route } from './routing.ts'
import { classifyTask, type PlanPriority, type PlanProvider, type PlanReason, type PlanRecord, type TaskKind } from './taskKinds.ts'
import type { Sample } from './canvasInsights.ts'

export type Availability = {
  installed: string[]
  accounts?:readonly AccountRow[]
  identities?:Partial<Record<Provider,string>>
  methods?:Partial<Record<Provider,AccountRow['method']>>
  scope?:string
  auth: Partial<Record<'codex'|'claude','signed-in'|'signed-out'|'unknown'>>
  tags: string[]
  checkedAt: number
}
type Catalog = ReturnType<typeof getSnapshot>
type Outcome = { rated:number; accepted:number; median:number; cost:number|null }
export type Option = { provider:PlanProvider; route:Route; basis:string; stats:Outcome|null }
export type Decision = { record:PlanRecord; route:Route; basis:string; account?:AccountPin; accountSummary?:string }
export type PlannedStart = Decision & { prompt:string; rememberPriority?:'explicit'|'override-memory' }
type Blocker = Exclude<PlanReason,'primary'|'manual'|'local-only'>
type Unavailable = Partial<Record<PlanProvider,Blocker>>

// Cold-start preferences are intentionally small, visible and overridable. They are not benchmarks.
const order:Record<TaskKind, PlanProvider[]> = {
  code:['codex','claude','ollama'], debug:['codex','claude','ollama'], general:['codex','claude','ollama'],
  review:['claude','codex','ollama'], design:['claude','codex','ollama'],
  writing:['claude','codex','ollama'], analysis:['claude','codex','ollama'],
}
const valid = (id:string) => /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/.test(id)
export const checkLifetime = 300_000
export const optionKey = (item:Option) => item.provider + '/' + item.route.model
const middle = (values:number[]) => {
  const sorted = [...values].sort((a,b)=>a-b)
  return (sorted[Math.floor((sorted.length-1)/2)] + sorted[Math.floor(sorted.length/2)]) / 2
}

// Compare only the same task, provider, model, requested effort and explicitly rated replies.
// An alias may resolve to several versions. Do not pool their outcomes.
function observed(rows:Sample[], task:TaskKind, provider:PlanProvider, route:Route):Outcome|null {
  const matches = rows.filter(row=>row.plan?.task===task && row.harness===provider && row.category==='chat'
    && row.outcome==='replied' && row.check!==null && row.reported && row.model!=='other' && row.effort===route.effort
    && (row.model===route.model || (provider==='claude' && row.model.startsWith('claude-'+route.model+'-'))))
  const comparable = matches.filter(row=>row.model===matches[0].model)
  if (comparable.length<3) return null
  return {
    rated:comparable.length, accepted:comparable.filter(r=>r.check==='accepted').length,
    median:middle(comparable.map(row=>row.seconds)),
    cost:comparable.every(r=>r.costUsd!==null) ? middle(comparable.map(row=>row.costUsd!)) : null,
  }
}

// Reorder only slots with comparable feedback. Sparse or unobserved alternatives keep their positions.
function adapt(options:Option[], priority:PlanPriority) {
  const rated = options.filter(option=>option.stats)
  if (rated.length<2) return
  const withCost = priority==='cost' && rated.every(item=>item.stats!.cost!==null)
  const quality = (option:Option) => (option.stats!.accepted+1)/(option.stats!.rated+2)
  // Anchor each band at its strongest member so near ties cannot create cyclic comparisons.
  rated.sort((a,b)=>quality(b)-quality(a))
  for (let i=0;i<rated.length;) {
    let end=i+1
    if (priority==='speed' || withCost) {
      while (end<rated.length && quality(rated[i])-quality(rated[end])<=0.1) end++
    }
    if (end>i+1) {
      const band=rated.slice(i,end).sort((a,b)=>withCost ? a.stats!.cost!-b.stats!.cost! : a.stats!.median-b.stats!.median)
      rated.splice(i,band.length,...band)
    }
    i=end
  }
  let next=0
  for (const [index,option] of options.entries()) {
    if (!option.stats) continue
    const selected=rated[next++]
    const stats=selected.stats!
    const metric=withCost ? ' · $'+stats.cost!.toFixed(4)+' median reported' : priority==='cost' ? ' · Cost comparison unavailable' : ' · '+stats.median+'s median'
    options[index]={...selected,basis:'Local ratings · '+stats.accepted+'/'+stats.rated+' accepted'+metric}
  }
}

type Input = {
  text:string; kind?:TaskKind; priority:PlanPriority; availability:Availability
  catalog:Catalog; rows:Sample[]; now?:number; chosen?:string; teamChoices?:boolean
}
export function planTask(input:Input) {
  const { text, priority, availability, catalog, rows, chosen, now=Date.now() }=input
  const task = input.kind ?? classifyTask(text)
  const preferred = order[task][0]
  const localOnly = priority==='local'
  const stale = now<availability.checkedAt || now-availability.checkedAt>=checkLifetime
  const blocked:Unavailable={}
  const accounts:Partial<Record<Provider,{account:AccountPin;summary:string}>>={}
  const options:Option[]=[]
  const first = recommend('claude',text)
  const deep = first.level==='complex' || first.level==='demanding' || task==='design'
  const technical = technicalTask(task)
  // A faster/cheaper profile is only a hint for low-risk writing and general questions.
  const light = !deep && !technical && task!=='analysis' &&
    (priority==='cost' || priority==='speed' || first.level==='routine')
  const level = deep ? 'complex' : light ? 'routine' : 'standard'
  function add(provider:PlanProvider, route:Route, basis:string) {
    if (!valid(route.model) || options.some(item=>item.provider===provider && item.route.model===route.model)) return
    options.push({provider,route,basis,stats:observed(rows,task,provider,route)})
  }

  for (const provider of order[task]) {
    // A manual account targets one exact provider and profile. No cross-provider substitution.
    if(!localOnly&&availability.scope&&(!availability.accounts||!availability.scope.startsWith(provider+':')||
      !/^(?:codex|claude):(?:default|[0-9a-f]{32})$/.test(availability.scope)))continue
    if (localOnly && provider!=='ollama') continue
    if (!availability.installed.includes(provider)) { blocked[provider]='missing'; continue }
    if (stale) { blocked[provider]='unknown'; continue }
    if (provider==='ollama') {
      const tags=localModels(availability.tags,technical)
      for (const model of tags) add(provider, {model,effort:'',reason:'Local model',level},
        technical && codingTag(model) ? 'Local coding tag · verify chat support' : 'Installed local tag · verify chat support')
      if (!tags.length) blocked[provider]='model'
      continue
    }
    const selected=resolveAccount(provider,availability,input.catalog,now)
    if(selected?.problem){blocked[provider]=selected.problem;continue}
    if(selected?.account)accounts[provider]=selected
    const catalog=selected?selected.catalog:input.catalog
    if (!selected && availability.auth[provider]!=='signed-in') {
      blocked[provider]=availability.auth[provider]==='signed-out'?'signed-out':'unknown'
      continue
    }
    if (provider==='codex') {
      const hold = routeHold('codex',undefined,catalog,now)
      if (hold || !catalog) {
        blocked[provider]=hold.startsWith('Codex limit reached')?'quota':'catalog'
        continue
      }
      const model = recommend(provider,text,level,catalog,now)
      const specialized = technical && !deep && catalog.models.find(m=>/-codex(?:$|-)/i.test(m.id) && valid(m.id)
        && m.efforts.includes('medium'))
      if (specialized) add(provider,{...model,model:specialized.id,effort:'medium'},'Listed coding model')
      add(provider,model,light?'Lightest eligible Codex model':deep?'Deep Codex model':'Default model for this Codex account')
      if (light) add(provider,recommend(provider,text,'standard',catalog,now),'Standard Codex model')
      // Offer other IDs only from this account's current catalog. No
      // additional ID is ever chosen as a fallback for a saved role.
      if(input.teamChoices)for(const entry of catalog.models){
        const effort=['medium','high','low'].find(v=>entry.efforts.includes(v))??''
        add(provider,{...model,model:entry.id,effort},'Listed for this Codex account')
      }
      if (!options.some(item=>item.provider===provider)) blocked[provider]='model'
    } else {
      add(provider,recommend(provider,text,level),light?'Light Claude model':deep?'Deep Claude model':'Standard Claude model')
      if (light) add(provider,recommend(provider,text,'standard'),'Standard Claude model')
      if(input.teamChoices)add(provider,{model:'opus',level,effort:'',reason:'Manual'},'Claude CLI alias · availability and version not confirmed')
    }
  }
  adapt(options, priority)
  const winner = options.find(item=>optionKey(item)===chosen) ?? options[0]
  let decision:Decision|null=null
  if (winner && text.trim() && text.length<=8000 && !stale) {
    const selected=winner.provider
    const reason:PlanReason=winner!==options[0] ? 'manual' : localOnly ? 'local-only' :
      (selected!==preferred && blocked[preferred]) || 'primary'
    const profile=selected!=='ollama'&&accounts[selected]
    decision = {...(profile?{account:profile.account,accountSummary:profile.summary}:{}),record:{task,preferred:reason==='primary'?selected:preferred,selected,priority,reason},
      route:winner.route, basis:winner.basis}
  }
  return {task,options,blocked,decision,stale}
}
