import type { RepairIssue } from './repairIntent.ts'
import type { Repair } from './assistantPlan.ts'

export type Bug = {
  v:1
  build:string
  issue:RepairIssue|'render'
  action:Repair|'remount'|'none'
  outcome:'verified'|'applied'|'unresolved'|'failed'|'blocked'
}
export type Delivery='local'|'pending'|'sent'|'demo'|'unconfirmed'|'skipped'
type Transport={ userId():string; shareBug(data:Bug):Promise<void>; removeBug():Promise<void> }
type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
export function validBug(value:unknown):value is Bug {
  if(!value || typeof value!=='object' || Object.getPrototypeOf(value)!==Object.prototype) return false
  if(Reflect.ownKeys(value).length!==5 || !['v','build','issue','action','outcome'].every(k=>{
    const d=Object.getOwnPropertyDescriptor(value,k)
    return d?.enumerable && 'value' in d
  }))return false
  const b=value as Bug
  return b.v===1 && typeof b.build==='string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(b.build)
    && ['visibility','links','layout','discovery','unknown','privileged','render'].includes(b.issue)
    && ['fit','layout','clear','refresh','remount','none'].includes(b.action)
    && ['verified','applied','unresolved','failed','blocked'].includes(b.outcome)
}

// Capture authority when a check starts. Reconnecting, switching accounts, turning
// reports off or deleting a report invalidates even unsubmitted receipts.
export function bugChannel(client:Transport|null,host:string,preview:boolean,
  storage:()=>Store=()=>localStorage) {
  let id='', epoch=0, enabled=false, sending=false, simulated=false
  let last='', sentAt=0
  const key=()=>'canvas.bugs.v1.'+host+'.'+id
  const active=()=>Boolean(id && client && client.userId()===id)
  function read(){
    if(!active())return false
    try{return preview?simulated:storage().getItem(key())==='on'}catch{return false}
  }
  function invalidate(){
    epoch++
    enabled=false
    last=''
  }
  function choose(on:boolean){
    invalidate()
    if(!active())throw Error('Sign in again.')
    try{
      if(preview)simulated=on
      else {
        const store=storage()
        if(on)store.setItem(key(),'on')
        else store.removeItem(key())
        if(store.getItem(key())!==(on?'on':null))throw Error()
      }
      enabled=on
    }catch{throw Error('Reports paused here. Could not save this choice. Check storage before signing in again.')}
  }
  const allowed=()=>enabled && read()
  return {
    connect(){invalidate();id=client?.userId()??'';enabled=read();return enabled},
    disconnect(){invalidate();id=''},
    revokeIfChanged(changed:string|null){
      if(enabled && (!changed || changed===key()) && !read()){invalidate();return true}
      return false
    },
    choose,
    async remove(){
      choose(false)
      if(sending)throw Error('Reports stopped. Wait for the current request to finish, then delete again.')
      await client!.removeBug()
    },
    capture(){
      const ticket=epoch, approved=allowed()
      let used=false
      return async (report:Bug):Promise<Delivery>=>{
        if(used || !approved || ticket!==epoch || !client || !allowed())return 'local'
        used=true
        if(!validBug(report))return 'local'
        const fingerprint=JSON.stringify(report)
        if(sending || (last===fingerprint && Date.now()-sentAt<60_000))return 'skipped'
        sending=true
        last=fingerprint
        sentAt=Date.now()
        try{
          await client.shareBug(report)
          if(ticket!==epoch || !allowed())return 'unconfirmed'
          return preview?'demo':'sent'
        }catch{return 'unconfirmed'}
        finally{sending=false}
      }
    }
  }
}
