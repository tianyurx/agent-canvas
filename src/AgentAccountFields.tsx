import { useEffect, useState, useSyncExternalStore } from 'react'
import { accountPool } from './accountPool'
import { selectAccount, type AccountRow } from './accountSelection'
import { agentHold, otherAccounts, scopeOf, manualAccount, profileOf, type AgentAccount } from './accountRoutes'
import { getSnapshot, routeHold, routable, type Route } from './routing'
import type { Runner } from './runtime'

type Effort=''|'low'|'medium'|'high'

export function useAccountChoice(harness:string,model:string){
  const {rows,issue}=useSyncExternalStore(accountPool.subscribe,accountPool.read)
  const [key,select]=useState('auto')
  const [budget,setBudget]=useState('')
  const [approval,approve]=useState<AccountRow>()
  const [effort,think]=useState<Effort>('')
  const [advanced,open]=useState(false)
  const [,update]=useState(0)
  useEffect(()=>{
    const id=setInterval(()=>update(i=>i+1),15000)
    return ()=>clearInterval(id)
  },[])
  const now=Date.now()
  const related=rows.filter(r=>r.harness===harness)
  const def=related.find(r=>r.profile==='default')
  const named=related.length>1
  const managed=routable(harness)&&!!(issue||advanced||named||key!=='auto'||budget||def?.at||def?.busy||def?.note)
  const selected=managed&&(key==='auto'?selectAccount(related,harness,now):related.find(r=>r.profile===key))
  const paid=!!approval&&approval===selected
  const consent=(value:boolean)=>approve(value&&selected?selected:undefined)
  let pin:AgentAccount|undefined,problem=''
  if(managed){
    if(issue)problem=issue
    else if(!selected)problem=key==='auto'?'Check profiles or select a signed-in account.':'Review this profile before starting.'
    else if(approval&&selected.method!=='api-key')problem='The billing method changed. Check profiles to review this account.'
    else try{pin=manualAccount(selected,now,budget,paid)}catch(e){problem=(e as Error).message}
  }
  const info=selected?selected.info:null
  if(pin&&model){
    problem=agentHold(rows,pin,now,{model,effort,level:'standard',reason:'Manual'})
  }
  const api=!!selected&&selected.method==='api-key'
  const busy=related.some(r=>r.busy)
  const change=(value:string)=>{select(value);consent(false);setBudget('');think('')}
  const control=routable(harness)&&<details className="agent-profile" open={advanced} onToggle={e=>open(e.currentTarget.open)}>
    <summary>Account · {key==='auto'?'Auto':(selected&&selected.label)||'Unavailable'}
      {key==='auto'&&selected&&' · '+selected.label}</summary>
    <div className="agent-choice">
      <label className="runtime-label">Agent account
        <select aria-label="Agent account" value={key} onChange={e=>change(e.target.value)} disabled={busy}>
          <option value="auto">Auto · default or approved backups</option>
          {related.map(row=><option key={row.profile} value={row.profile}>{row.label}{row.method==='api-key'?' · API key':''}</option>)}
        </select>
      </label>
      <button type="button" className="toolbar-button" disabled={busy}
        onClick={()=>{if(!api)consent(false);void accountPool.checkAll(r=>r.harness===harness&&(key==='auto'?r.auto:r.profile===key))}}>
        {busy?'Checking…':'Check profiles'}</button>
    </div>
    {model&&<label className="runtime-label">Reasoning effort
      <select aria-label="Reasoning effort" value={effort} onChange={e=>{think(e.target.value as Effort);consent(false)}}>
        <option value="">Provider default</option>
        {['low','medium','high'].map(v=><option value={v} key={v}
          disabled={harness==='codex'&&!info?.models.find(m=>m.id===model)?.efforts.includes(v)}>{v}</option>)}
      </select></label>}
    {harness==='claude'&&<>
      <label className="runtime-label">Estimated spending stop per turn (USD)
        <input type="text" aria-label="Estimated spending stop per turn (USD)" inputMode="decimal" maxLength={7}
          placeholder={api?'Required for API use':'Optional'} value={budget}
          onChange={e=>{setBudget(e.target.value);consent(false)}}/></label>
      <small>Claude checks its estimate after calls. Actual charges can exceed this amount.</small>
      {api&&<label><input type="checkbox" checked={paid} onChange={e=>consent(e.target.checked)}/>
        Allow paid API calls on this agent at this setting</label>}
    </>}
    {harness==='codex'&&<small>API billing excluded. The CLI has no verified per-turn spending stop here.</small>}
    <small>Choose a profile before creating this agent. A running conversation stays on its original CLI profile.</small>
  </details>
  return {pin,problem,info,control,managed,effort:model?effort||undefined:undefined,
    reset:()=>{change('auto');open(false)},clearEffort:()=>{think('');consent(false)}}
}

export function useRouteHold(enabled: boolean, harness: string, route: Runner['route'], snapshot: ReturnType<typeof getSnapshot>) {
  const [, notify] = useState(0)
  useEffect(() => {
    if (!enabled || harness !== 'codex' || !snapshot) return
    const deadline = Math.min(snapshot.at + 900000, ...snapshot.windows.flatMap(w => w.resetsAt == null ? [] : [w.resetsAt * 1000]))
    const timer = window.setTimeout(() => notify(i => i + 1), Math.max(deadline - Date.now() + 1, 0))
    return () => window.clearTimeout(timer)
  }, [enabled, harness, snapshot])
  return enabled && routeHold(harness, route, snapshot)
}

export function usePinnedAccount(runner:Runner){
  const {rows}=useSyncExternalStore(accountPool.subscribe,accountPool.read)
  const [,update]=useState(0)
  useEffect(()=>{
    if(!runner.account)return
    const id=setInterval(()=>update(i=>i+1),15000)
    return ()=>clearInterval(id)
  },[runner.account])
  const pin=runner.account
  const route:Route|undefined=runner.route??(runner.model?{model:runner.model,effort:runner.effort??'',level:'standard',reason:'Manual'}:undefined)
  const row=pin?profileOf(rows,pin):undefined
  const hold=pin?agentHold(rows,pin,Date.now(),route):''
  const alternate=pin&&hold?selectAccount(otherAccounts(rows,scopeOf(pin),pin.identity),pin.harness,Date.now()):undefined
  return {hold,info:row?.info??null,alternate,row}
}
