import { routeHold, type Route, type RoutingInfo } from './routing.ts'

export type Provider = 'codex' | 'claude'
export type AccountPin = {
  harness:Provider
  profile:string
  label:string
  identity?:string
  method:'account'|'subscription'
}
export type AccountRow = {
  harness:Provider
  profile:string
  label:string
  identity?:string
  auto:boolean
  state:'signed-in'|'signed-out'|'unknown'
  method:AccountPin['method']|'api-key'|'unknown'
  info:(RoutingInfo & {at:number})|null
  at:number
  busy:''|'check'|'login'|'cancel'
  note:string
}

// Match the planner's five-minute preflight window. The planner depends on this policy.
const checkLifetime=300_000
// Session-scoped equality marker. Never use this for a label or store it with preferences.
export const validMarker = (value:unknown,method?:AccountRow['method']):value is string|undefined =>
  value===undefined || method!=='api-key' && typeof value==='string' && /^[0-9a-f]{64}$/.test(value)
export const validIdentity = (row:AccountRow|AccountPin) =>
  validMarker(row.identity,row.method) &&
  (row.harness==='codex' || row.harness==='claude') &&
  (row.profile==='default' || typeof row.profile==='string' && /^[a-f0-9]{32}$/.test(row.profile)) &&
  typeof row.label==='string' && !!row.label.trim()
const fresh = (at:number, now:number) => Number.isSafeInteger(at) && at>0 &&
  Number.isSafeInteger(now) && now>=at && now-at<checkLifetime
const accountMethod = (method:AccountRow['method']):method is AccountPin['method'] =>
  method==='account' || method==='subscription'

function validWindows(info:AccountRow['info'],now:number) {
  return info && fresh(info.at,now) && Array.isArray(info.windows) && info.windows.every(w=>
    w && Number.isFinite(w.usedPercent) && w.usedPercent>=0 &&
    (w.resetsAt===null || Number.isSafeInteger(w.resetsAt) && w.resetsAt>now/1000))
}

// This is the tightest observed usage window, never a balance or an estimate
// of what a provider might charge. An absent limit is not a full allowance.
export function remaining(row:AccountRow,now:number):number|null {
  const {info}=row
  if(row.harness!=='codex' || row.busy || !validIdentity(row) || row.state!=='signed-in' ||
    !accountMethod(row.method) || !fresh(row.at,now) || !info?.windows?.length || !validWindows(info,now))return null
  return info.windows.reduce((least,w)=>Math.min(least,Math.max(0,100-w.usedPercent)),100)
}

export function accountHold(row:AccountRow,now:number,route?:Route):string {
  if(!validIdentity(row))return 'Check the selected profile.'
  if(row.busy)return 'Wait for the account check or sign-in to finish.'
  if(row.state==='signed-out')return 'Sign in to this profile first.'
  if(row.state!=='signed-in' || !fresh(row.at,now))return 'Refresh this account before assigning.'
  if(row.method==='api-key')return 'API billing is unavailable in Auto. Review billing controls in New agent.'
  if(!accountMethod(row.method))return 'Check the sign-in method before assigning.'
  if(row.harness==='claude')return ''
  const {info}=row
  if(!info || !Array.isArray(info.models) || !info.models.every(m=>m && typeof m.id==='string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9_.:+-]{0,127}$/.test(m.id) && typeof m.default==='boolean' &&
    Array.isArray(m.efforts) && m.efforts.every(e=>typeof e==='string')))return 'Check models for this Codex profile.'
  if(!validWindows(info,now))return 'Codex limits are stale or invalid. Refresh this profile.'
  // Never fall back to the application's global Codex snapshot for a named profile.
  return routeHold('codex',route?.model ? route : undefined,info,now)
}

function unique(rows:readonly AccountRow[],harness:Provider,profile:string) {
  const found=rows.filter(row=>row.harness===harness && row.profile===profile)
  return found.length===1 ? found[0] : undefined
}

export function selectAccount(rows:readonly AccountRow[],harness:Provider,now:number,profile='auto'):AccountRow|undefined {
  if(profile!=='auto'){
    const row=unique(rows,harness,profile)
    return row && !accountHold(row,now) ? row : undefined
  }
  let best:AccountRow|undefined
  let bestRemaining=-1
  for(const row of rows){
    if(row.harness!==harness || row.auto!==true || !unique(rows,harness,row.profile) || accountHold(row,now))continue
    if(row.profile==='default')return row
    const available=remaining(row,now) ?? -1
    if(!best || available>bestRemaining || (available===bestRemaining && row.profile<best.profile)){
      best=row
      bestRemaining=available
    }
  }
  return best
}

export function pinAccount(row:AccountRow):AccountPin {
  const {harness,profile,label,method}=row
  if(!validIdentity(row) || row.state!=='signed-in' || row.busy || !accountMethod(method)){
    throw Error('Choose a signed-in account or subscription profile.')
  }
  return {harness,profile,label,method,...(row.identity?{identity:row.identity}:{})}
}

// An available marker binds the reviewed sign-in as well as the CLI profile.
// Gaining or losing the signal also requires a fresh review.
export function checkPin(rows:readonly AccountRow[],pin:AccountPin,now:number,route?:Route):string {
  const row=unique(rows,pin.harness,pin.profile)
  if(!validIdentity(pin) || !row || pin.label!==row.label || pin.method!==row.method || pin.identity!==row.identity){
    return 'The reviewed account changed or is unavailable. Review the destination again.'
  }
  return accountHold(row,now,route)
}
