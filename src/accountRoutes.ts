import { validIdentity, validMarker, accountHold, checkPin, pinAccount, remaining, selectAccount, type AccountPin, type AccountRow, type Provider } from './accountSelection.ts'
import type { Availability } from './taskPlanner.ts'
import type { Route, RoutingInfo } from './routing.ts'

export type AgentAccount=Omit<AccountPin,'method'> & {
  method:AccountPin['method']|'api-key'; budgetCents?:number; apiConsent?:true
}
export const sameAccount=(a?:AgentAccount,b?:AgentAccount)=>a?.profile===b?.profile&&a?.harness===b?.harness&&
  validMarker(a?.identity,a?.method)&&a?.identity===b?.identity&&a?.method===b?.method&&a?.label===b?.label&&
  a?.budgetCents===b?.budgetCents&&a?.apiConsent===b?.apiConsent
export const scopeOf=(r:Pick<AccountRow,'harness'|'profile'>)=>r.harness+':'+r.profile
// Do not propose the source again through another label for the same provider login.
export const otherAccounts=(rows:readonly AccountRow[],exclude:string,identity?:string)=>
  rows.filter(r=>scopeOf(r)!==exclude && !(identity&&r.identity===identity&&exclude.startsWith(r.harness+':')))
export const profileOf=(rows:readonly AccountRow[],pin:AgentAccount)=>rows.find(r=>scopeOf(r)===scopeOf(pin))
export const eligibleForCheck=(row:AccountRow,scope?:string)=>row.profile!=='default'&&
  (scope?scope===scopeOf(row):row.auto)
export function costStop(text:string){
  if(!/^\d{1,4}(?:\.\d{1,2})?$/.test(text))return
  const cents=Math.round(Number(text)*100)
  if(cents>=1&&cents<=100000)return cents
}
export function manualAccount(row:AccountRow,now:number,amount:string,consent:boolean):AgentAccount {
  if(!validIdentity(row))throw Error('Check the selected profile.')
  const budgetCents=amount?costStop(amount):undefined
  if(amount&&(!budgetCents||row.harness!=='claude'))throw Error('Choose a Claude spending stop from $0.01 to $1,000 per turn.')
  if(row.method==='api-key'){
    if(row.harness!=='claude'||!budgetCents||!consent)throw Error('API billing needs a supported spending stop and explicit approval.')
    const pin:AgentAccount={harness:row.harness,profile:row.profile,label:row.label,method:row.method,budgetCents,apiConsent:true}
    const issue=agentHold([row],pin,now)
    if(issue)throw Error(issue)
    return pin
  }
  if(consent)throw Error('The billing method changed. Check the selected profile again.')
  const hold=accountHold(row,now)
  if(hold)throw Error(hold)
  return {...pinAccount(row),...(budgetCents?{budgetCents}:{})}
}

export function agentHold(rows:readonly AccountRow[],pin:AgentAccount,now:number,route?:Route) {
  if(pin.budgetCents!==undefined&&(pin.harness!=='claude'||!Number.isInteger(pin.budgetCents)||
    pin.budgetCents<1||pin.budgetCents>100000))return 'Review the spending stop.'
  if(pin.method==='api-key'){
    const row=profileOf(rows,pin)
    if(pin.identity!==undefined||row?.identity!==undefined||pin.harness!=='claude'||!pin.apiConsent||
      !pin.budgetCents||!row||row.label!==pin.label||
      row.method!==pin.method||row.busy||row.state!=='signed-in'||!Number.isSafeInteger(row.at)||
      row.at<=0||now<row.at||now-row.at>=300_000)return 'Refresh and verify the approved Claude API profile.'
    return ''
  }
  if(pin.apiConsent)return 'Check the billing method.'
  return checkPin(rows,{...pin,method:pin.method},now,route)
}

// The default CLI snapshot belongs only to its own home. A named profile
// must supply its own capabilities and limits even for the same model ID.
export function resolveAccount(harness:Provider,data:Availability,defaultCatalog:(RoutingInfo & {at:number})|null,now:number){
  if(!data.accounts)return data.methods?.[harness]==='api-key'?{problem:'billing'} as const:undefined
  const rows=data.accounts.map((r):AccountRow=>{
    if(r.profile!=='default'||r.harness!==harness||r.busy||r.at>data.checkedAt)return r
    const identity=harness==='codex'?defaultCatalog?.identity:data.identities?.[harness]
    return {...r,identity,state:data.auth[harness]??'unknown',method:data.methods?.[harness]??'unknown',
      at:data.checkedAt,info:harness==='codex'?defaultCatalog:null}
  })
  const requested=data.scope?.split(':')[1]
  const row=selectAccount(rows,harness,now,requested)
  const base=rows.find(r=>r.profile===(requested??'default')&&r.harness===harness)
  if(!row)return {problem:base?.method==='api-key'?'billing':base?.info?.windows.some(w=>w.usedPercent>=100)?'quota':
    base?.state==='signed-out'?'signed-out':harness==='codex'&&!base?.info?'catalog':'unknown'} as const
  const left=remaining(row,now)
  const reason=data.scope?'Pinned profile':row.profile==='default'?'Default CLI':
    base?.info?.windows.some(w=>w.usedPercent>=100)?'Default limit reached':'Default unavailable'
  return {account:pinAccount(row),catalog:row.info,summary:row.label+' · '+reason+
    (left!==null?' · '+Number(left.toFixed(1))+'% left':' · Quota unknown')} as const
}
