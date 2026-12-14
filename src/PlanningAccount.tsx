import { accountPool, type AccountRow } from './accountPool'
import { eligibleForCheck, scopeOf } from './accountRoutes'
import type { Availability } from './taskPlanner'
import type { RoutingInfo } from './routing'
import {providerNames} from './taskKinds'

// An explicit profile in a plan constrains every remote step. Auto may only
// choose another named profile after the user has opted it in.
export function PlanningAccount({rows,scope,change,disabled}:{
  rows:readonly AccountRow[];scope:string;change:(s:string)=>void;disabled:boolean
}){
  if(!scope&&!rows.some(r=>r.profile!=='default'))return null
  return <label className="runtime-label">Plan account
    <select aria-label="Plan account" value={scope} disabled={disabled} onChange={e=>change(e.target.value)}>
      <option value="">Auto · default or approved backups</option>
      {scope&&!rows.some(r=>scopeOf(r)===scope)&&<option disabled value={scope}>Profile unavailable</option>}
      {rows.map(r=><option key={scopeOf(r)} value={scopeOf(r)} disabled={r.method==='api-key'}>
        {providerNames[r.harness]} · {r.label}{r.method==='api-key'?' · API excluded':''}</option>)}
    </select>
  </label>
}

export async function inspectProfiles(data:Availability,info:RoutingInfo|null,local:boolean,scope:string){
  if(local)return
  accountPool.reload()
  for(const h of ['codex','claude'] as const){
    if(!data.installed.includes(h))continue
    accountPool.observe(h,{identity:h==='codex'?info?.identity:data.identities?.[h],state:data.auth[h]??'unknown',method:data.methods?.[h]??'unknown',info:h==='codex'?info:null},data.checkedAt)
  }
  await accountPool.checkAll(row=>data.installed.includes(row.harness)&&eligibleForCheck(row,scope))
}
