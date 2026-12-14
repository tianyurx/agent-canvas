import { invoke, isTauri } from '@tauri-apps/api/core'
import { newIdentifier } from './identifier.ts'
import { setSnapshot, type RoutingInfo } from './routing.ts'
import { validMarker, accountHold, type AccountRow, type Provider } from './accountSelection.ts'
export type { AccountRow, Provider } from './accountSelection.ts'

export const accountKey='canvas.provider-profiles.v1'
export const reviewKey='canvas.provider-auto.v1'
type Entry=Pick<AccountRow,'harness'|'profile'|'label'|'auto'>
type Result=Pick<AccountRow,'state'|'method'|'identity'> & {info:RoutingInfo|null;autoBinding?:string}
type Action='check'|'login'|'cancel'
type Driver=(action:Action,id:Pick<Entry,'profile'|'harness'>)=>Promise<unknown>
type StorageLike=Pick<Storage,'getItem'|'setItem'>
const labelKey=(s:string)=>s.normalize('NFKC').trim().toLowerCase()
const validName=(s:unknown):s is string=>typeof s==='string'&&!!s.trim()&&s.length<=40&&s.trim()===s&&
  !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s)&&!/^default$/i.test(labelKey(s))&&!/^(?:sk-|ghp_|bearer )/i.test(s)
const validProvider=(s:unknown):s is Provider=>s==='codex'||s==='claude'
const blank=(harness:Provider,profile='default',label='Default',auto=true):AccountRow=>({
  harness,profile,label,auto,at:0,state:'unknown',method:'unknown',info:null,busy:'',note:'',
})
const empty=()=>[blank('codex'),blank('claude')]
const maximum=12
function decode(raw:string|null){
  const rows=empty()
  if(raw===null)return rows
  const list:Entry[]=JSON.parse(raw)
  if(!Array.isArray(list)||list.length>maximum)throw Error()
  for(const e of list){
    if(!e||!validProvider(e.harness)||!validName(e.label)||typeof e.profile!=='string'||!/^[a-f0-9]{32}$/.test(e.profile)||
      typeof e.auto!=='boolean'||Object.keys(e).length!==4||rows.some(r=>r.profile===e.profile||
        r.harness===e.harness&&labelKey(r.label)===labelKey(e.label)))throw Error()
    // A legacy flag has no evidence of which login the user reviewed.
    const row=blank(e.harness,e.profile,e.label,false)
    if(e.auto)row.note='Refresh and allow this profile again to use Auto after the update.'
    rows.push(row)
  }
  return rows
}
// Keep labels readable on downgrade. Older clients see Auto off. Invalid
// sidecar data never enables a profile or hides the manual account list.
function readReviews(raw:string|null,rows:AccountRow[]){
  const tags=new Map<string,string>()
  if(raw===null)return tags
  try{
    const entries=JSON.parse(raw)
    if(!Array.isArray(entries)||entries.length>maximum)throw Error()
    for(const e of entries){
      if(!e||!validProvider(e.harness)||typeof e.profile!=='string'||!/^[a-f0-9]{32}$/.test(e.profile)||
        typeof e.tag!=='string'||!validMarker(e.tag)||Object.keys(e).length!==3||tags.has(e.profile))throw Error()
      if(rows.some(r=>r.profile===e.profile&&r.harness===e.harness&&!r.note))tags.set(e.profile,e.tag)
    }
  }catch{
    tags.clear()
    for(const r of rows)if(r.profile!=='default')r.note='Could not verify saved Auto choices. Refresh to review.'
  }
  return tags
}
function response(value:unknown,row:AccountRow,at:number):Pick<AccountRow,'state'|'method'|'info'|'at'|'identity'>{
  const data=value as Result
  if(!data||!['signed-in','signed-out','unknown'].includes(data.state))throw Error()
  const state=data.state
  const catalogIdentity=row.harness==='codex'?data.info?.identity:undefined
  if(!validMarker(data.identity,data.method)||!validMarker(catalogIdentity,data.method)||
    (data.identity&&catalogIdentity&&data.identity!==catalogIdentity))throw Error()
  const identity=state==='signed-in'?data.identity??catalogIdentity:undefined
  const method=state==='signed-in'&&['api-key','subscription','account'].includes(data.method)?data.method:'unknown'
  if(data.autoBinding!==undefined&&(!identity||data.autoBinding===identity||row.profile==='default'||
    !validMarker(data.autoBinding,method)||method==='unknown'))throw Error()
  const info=row.harness==='codex'&&state==='signed-in'&&data.info&&Array.isArray(data.info.models)&&
    Array.isArray(data.info.windows)&&data.info.windows.every(w=>w&&Number.isFinite(w.usedPercent)&&w.usedPercent>=0&&
      (w.resetsAt===null||Number.isSafeInteger(w.resetsAt)))&&data.info.models.every(m=>m&&typeof m.id==='string'&&
      typeof m.default==='boolean'&&Array.isArray(m.efforts)&&m.efforts.every(s=>typeof s==='string'))
    ? {...(identity?{identity}:{}),models:data.info.models.map(m=>({id:m.id,default:m.default,efforts:[...m.efforts]})),
       windows:data.info.windows.map(w=>({usedPercent:w.usedPercent,durationMins:Number.isFinite(w.durationMins)?w.durationMins:null,resetsAt:w.resetsAt})),at}:null
  return {state,method,info,at,identity}
}

// Persist labels, opaque IDs and routing consent only. Credentials stay in each CLI.
// A saved association never implies a current login or a fresh quota report.
export function makeAccountPool(storage:StorageLike|null,driver:Driver,updateCatalog:(v:RoutingInfo|null)=>void=()=>{}){
  let snapshot={rows:empty(),issue:''}, revision:string|null=null, reviews:string|null=null
  let approved=new Map<string,string>()
  // No durable value on AccountRow, AccountPin, catalog or routed requests.
  const checked=new Map<string,string>()
  const invalidated={codex:0,claude:0}
  // Retain the last successful observation across temporary CLI errors. A failed
  // check clears the public row, but cannot reset the identity behind Auto.
  const observed=new Map<string,Pick<AccountRow,'identity'|'method'>>()
  const unsavedRevocations=new Set<string>()
  const listeners=new Set<()=>void>()
  function publish(rows:AccountRow[],issue=snapshot.issue){
    snapshot={rows,issue}
    for(const cb of listeners)cb()
  }
  function reload(){
    if(!storage)return
    try{
      const raw=storage.getItem(accountKey), saved=storage.getItem(reviewKey)
      if(raw===revision&&saved===reviews&&!snapshot.issue)return
      const rows=decode(raw)
      approved=readReviews(saved,rows)
      checked.clear()
      for(const row of rows){
        if(row.profile==='default')continue
        row.auto=approved.has(row.profile)&&!unsavedRevocations.has(row.profile)
        if(row.auto)row.note='Auto will verify this login before recommending it.'
      }
      revision=raw
      reviews=saved
      publish(rows,'')
    }catch{
      publish(empty(),'Could not verify saved profiles. Check local storage before making changes.')
    }
  }
  reload()
  function unchanged(){
    return !storage||storage.getItem(accountKey)===revision&&storage.getItem(reviewKey)===reviews
  }
  function save(rows:AccountRow[],grant?:string){
    const entries=rows.filter(r=>r.profile!=='default')
    const raw=JSON.stringify(entries.map(({harness,profile,label})=>({harness,profile,label,auto:false})))
    const grants=entries.flatMap(({harness,profile,auto})=>{
      const tag=profile===grant?checked.get(profile):approved.get(profile)
      return auto&&tag?[{harness,profile,tag}]:[]
    })
    const saved=grants.length||reviews!==null?JSON.stringify(grants):null
    if(storage){
      let same
      try{same=unchanged()}catch{reload();throw Error('Cannot verify the profile list on this device.')}
      if(snapshot.issue||!same){reload();throw Error('Profiles changed. Review this list again.')}
      try{
        // Clear old flags before granting. Revoke before forgetting a label.
        if(grant&&raw!==revision)storage.setItem(accountKey,raw)
        if(saved!==null&&saved!==reviews)storage.setItem(reviewKey,saved)
        if(!grant&&raw!==revision)storage.setItem(accountKey,raw)
      }catch{reload();throw Error('Could not save the profile on this device.')}
    }
    revision=raw
    reviews=saved
    approved=new Map(grants.map(g=>[g.profile,g.tag]))
    unsavedRevocations.clear()
    publish(rows)
  }
  function replace(row:AccountRow,patch:Partial<AccountRow>,persist=false){
    if(!snapshot.rows.includes(row))throw Error('The profile changed. Check the current entry.')
    const next={...row,...patch}
    const rows=snapshot.rows.map(r=>r===row?next:r)
    if(persist)save(rows,patch.auto?row.profile:undefined);else publish(rows)
    return next
  }
  function add(harness:Provider,input:string){
    const label=input.trim()
    if(!validProvider(harness)||!validName(label))throw Error('Use a label up to 40 characters. Default is reserved. Never use a key.')
    if(snapshot.rows.length>=maximum+2)throw Error('Forget an unused profile before adding another.')
    if(snapshot.rows.some(r=>r.harness===harness&&labelKey(r.label)===labelKey(label)))throw Error('Choose a distinct label for this provider.')
    const row=blank(harness,newIdentifier(),label,false)
    save([...snapshot.rows,row])
    return row
  }
  function allow(row:AccountRow,auto:boolean){
    if(row.profile==='default'||row.busy||typeof auto!=='boolean')throw Error('Check this profile first.')
    if(auto&&accountHold(row,Date.now()))throw Error('Refresh and check eligibility before allowing Auto.')
    if(!snapshot.rows.includes(row))throw Error('The profile changed. Check the current entry.')
    if(!auto)unsavedRevocations.add(row.profile)
    try{
      replace(row,{auto,note:auto&&!checked.has(row.profile)?'Auto is on for this window only.':''},true)
    }catch(error){
      if(!auto&&snapshot.rows.includes(row)){
        replace(row,{auto:false,note:'Auto is off in this window. Could not save this change.'})
      }
      throw error
    }
  }
  function forget(row:AccountRow){
    if(row.profile==='default'||row.busy||!snapshot.rows.includes(row))throw Error('Check the profile or wait for sign-in.')
    save(snapshot.rows.filter(r=>r!==row))
    observed.delete(row.profile)
    checked.delete(row.profile)
  }
  async function action(row:AccountRow,kind:Action){
    // A late cancel must never target a subsequent login for the same profile.
    if(!snapshot.rows.includes(row)||kind==='login'&&row.profile==='default'||
      (kind==='cancel'?row.busy!=='login':!!row.busy))return
    const {harness,profile}=row
    const current=replace(row,{identity:undefined,busy:kind,info:null,note:'',state:'unknown',method:'unknown',at:0})
    if(profile==='default'&&harness==='codex')updateCatalog(null)
    let revoke=false
    try{
      const data=await driver(kind,{harness,profile})
      if(!snapshot.rows.includes(current))return
      if(profile!=='default'&&!unchanged()){reload();return}
      if(kind==='cancel'){replace(current,{busy:'',note:'Sign-in cancellation requested. Refresh before use.'});return}
      const patch=response(data,current,Date.now())
      const named=profile!=='default'
      const previous=named?observed.get(profile):row.state==='signed-in'?row:undefined
      const tag=(data as Result).autoBinding
      const mismatch=named&&row.auto&&approved.has(profile)&&approved.get(profile)!==tag
      const drift=mismatch||!!previous&&(previous.identity!==patch.identity||previous.method!==patch.method)
      revoke=drift && named && row.auto
      const note=drift?'Sign-in changed or could not be verified. Review this profile.'+(revoke?' Auto turned off.':''):
        patch.state==='unknown'?'Unable to confirm access. Check the CLI.':
        named&&patch.state==='signed-in'&&patch.method!=='api-key'&&!tag?
          (row.auto?'Auto is on for this window only.':'Auto can only be enabled for this window.'):''
      if(named){if(tag)checked.set(profile,tag);else checked.delete(profile)}
      if(revoke)unsavedRevocations.add(profile)
      replace(current,{...patch,busy:'',note,...(revoke?{auto:false}:{})},revoke)
      if(named&&patch.state==='signed-in')observed.set(profile,{identity:patch.identity,method:patch.method})
      if(!named&&harness==='codex')updateCatalog(patch.info)
    }catch{
      if(snapshot.rows.includes(current))replace(current,{busy:'',...(revoke?
        {auto:false,note:'Sign-in changed. Auto is off in this window. Could not save this change.'}:
        {note:'Could not confirm the profile. Refresh or check the provider CLI.'})})
    }
  }
  const queues={codex:Promise.resolve(),claude:Promise.resolve()}
  // Single-row and bulk refreshes share the same per-CLI status probe lock.
  function enqueue(harness:Provider,run:()=>Promise<void>){
    return queues[harness]=queues[harness].then(run,run)
  }
  function check(row:AccountRow){
    return enqueue(row.harness,()=>action(row,'check'))
  }
  async function checkAll(include:(r:AccountRow)=>boolean=()=>true){
    await Promise.all((['codex','claude'] as const).map(h=>{
      const requested=snapshot.rows.filter(r=>r.harness===h&&include(r)).map(r=>r.profile)
      const run=async()=>{
        for(const id of requested){
          const row=snapshot.rows.find(r=>r.harness===h&&r.profile===id)
          if(row&&include(row))await action(row,'check')
        }
      }
      return enqueue(h,run)
    }))
  }
  function invalidate(harness:Provider){
    const row=snapshot.rows.find(r=>r.harness===harness&&r.profile==='default')!
    invalidated[harness]=Date.now()
    replace(row,{...blank(harness),identity:undefined})
    if(harness==='codex')updateCatalog(null)
  }
  function observe(harness:Provider,result:Result,at:number){
    const row=snapshot.rows.find(r=>r.profile==='default'&&r.harness===harness)!
    if(row.busy||row.at>at||at<invalidated[harness])return
    try{
      const next=response(result,row,at)
      const drift=row.state==='signed-in' && (row.identity!==next.identity||row.method!==next.method)
      replace(row,{...next,note:drift?'Sign-in changed. Review this profile.':''})
    }catch{invalidate(harness)}
  }
  return {read:()=>snapshot,subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}},
    add,forget,allow,checkAll,reload,invalidate,observe,check,
    login:(r:AccountRow)=>action(r,'login'),cancel:(r:AccountRow)=>action(r,'cancel')}
}

const native=typeof window!=='undefined'&&isTauri()
const demos=new Set<string>()
const demo:Driver=async(kind,{profile,harness})=>{
  if(kind==='login')demos.add(profile)
  if(profile!=='default'&&!demos.has(profile))return {state:'signed-out',method:'unknown',info:null}
  return {state:'signed-in',method:harness==='codex'?'account':'subscription',info:harness==='codex'?{
    models:[{id:'gpt-5.4',default:true,efforts:['low','medium','high']},{id:'gpt-5.4-mini',default:false,efforts:['low','medium','high']}],
    windows:[{usedPercent:profile==='default'?24:16,durationMins:300,resetsAt:Math.floor(Date.now()/1000)+5700},
      {usedPercent:profile==='default'?56:29,durationMins:10080,resetsAt:Math.floor(Date.now()/1000)+259200}]}:null}
}
export const accountPool=makeAccountPool(native?{
  getItem:key=>window.localStorage.getItem(key),setItem:(key,value)=>window.localStorage.setItem(key,value),
}:null,native?(kind,id)=>invoke('account_'+kind,id):demo,setSnapshot)
if(native)window.addEventListener('storage',e=>{if(e.key===null||e.key===accountKey||e.key===reviewKey)accountPool.reload()})

if(!native&&typeof window!=='undefined'&&window.location.hash==='#accounts'){
  const example=accountPool.add('codex','Studio')
  void accountPool.login(example).then(async()=>{
    const checked=accountPool.read().rows.find(r=>r.profile===example.profile)
    if(checked)accountPool.allow(checked,true)
    await accountPool.checkAll()
  })
}
