import { isTauri } from '@tauri-apps/api/core'
import { createInsights, type Sample } from './canvasInsights.ts'
import { isPlanRecord, priorityLabels, taskLabels, type PlanPriority, type TaskKind } from './taskKinds.ts'

export type Profile={
  v:1;language:'system'|'en'|'zh';axis:'topic'|'source'|'frequency'|'state'
  priority:PlanPriority;byTask:Partial<Record<TaskKind,PlanPriority>>
}
export type ProductReport={
  v:1;attempts:number;replies:number;accepted:number;rework:number;fallbacks:number;assignments:number;hidden:number
}
type State={enabled:boolean;data:Profile;assignments:number;hidden:number;error:string}
const key='canvas.profile.v1', modelKey='canvas.insights.v1'
const max=1_000_000
const kinds=Object.keys(taskLabels)
const priorities=Object.keys(priorityLabels)
const countOK=(v:unknown):v is number=>typeof v==='number' && Number.isSafeInteger(v) && v>=0 && v<=max
const oneOf=(v:unknown,choices:string[])=>typeof v==='string'&&choices.includes(v)
function fields(value:unknown,keys:string[],partial=false):value is Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))return false
  const proto=Object.getPrototypeOf(value)
  if(proto!==null && proto!==Object.prototype)return false
  const own=Reflect.ownKeys(value)
  return (partial||own.length===keys.length)&&own.every(k=>{
    const d=Object.getOwnPropertyDescriptor(value,k)
    return typeof k==='string'&&keys.includes(k)&&!!d?.enumerable&&'value' in d
  })
}
const profileKeys=['v','language','axis','priority','byTask']
export function validProfile(data:unknown):data is Profile {
  return fields(data,profileKeys) && data.v===1 && oneOf(data.language,['system','en','zh'])
    && oneOf(data.axis,['topic','source','frequency','state']) && oneOf(data.priority,priorities)
    && fields(data.byTask,kinds,true) && Object.values(data.byTask).every(v=>oneOf(v,priorities))
}
export function validReport(data:unknown):data is ProductReport {
  return fields(data,['v','attempts','replies','accepted','rework','fallbacks','assignments','hidden'])
    && data.v===1 && countOK(data.attempts)&&countOK(data.replies)&&countOK(data.accepted)
    && countOK(data.rework)&&countOK(data.fallbacks)&&countOK(data.assignments)&&countOK(data.hidden)
    && data.replies<=data.attempts && data.accepted+data.rework<=data.replies && data.fallbacks<=data.attempts
}
function copy(data:Profile):Profile {
  return Object.freeze({...data,byTask:Object.freeze({...data.byTask})})
}
export const defaultProfile:Profile=copy({v:1,language:'system',axis:'topic',priority:'balanced',byTask:{}})
function empty(enabled=false,error=''):State {
  return {enabled,data:defaultProfile,assignments:0,hidden:0,error}
}

export function createProfileStore(storage:Pick<Storage,'getItem'|'setItem'>|null,demo=false){
  let state=Object.freeze(empty())
  const listeners=new Set<()=>void>()
  function publish(next:State){
    state=Object.freeze(next)
    for(const listener of listeners){
      try{listener()}catch{ /* A view failure must not interrupt a dispatch. */ }
    }
  }
  // Reuse the history validator when inheriting a pre-existing choice.
  // Keep all samples outside this store and never change the model history.
  function readStorage():State{
    if(!storage)throw Error()
    const raw=storage.getItem(key)
    if(raw===null){
      const inherited=createInsights({
        getItem:k=>storage.getItem(k),setItem:()=>{throw Error()},removeItem:()=>{throw Error()},
      }).read()
      if(inherited.error)throw Error()
      return empty(inherited.enabled)
    }
    if(raw.length>2048)throw Error()
    const entry:unknown=JSON.parse(raw)
    if(fields(entry,['enabled']) && entry.enabled===false)return empty()
    if(!fields(entry,['enabled','data','assignments','hidden'])||entry.enabled!==true||
        !validProfile(entry.data)||!countOK(entry.assignments)||!countOK(entry.hidden))throw Error()
    return {...empty(true),data:copy(entry.data),assignments:entry.assignments,hidden:entry.hidden}
  }
  function reload(){
    if(demo)return
    try{publish(readStorage())}
    catch{publish(empty(false,'Preferences unavailable. Clear saved preferences to reset.'))}
  }
  if(demo)publish(empty(true))
  else reload()

  // Re-read before any edit. An older window must never revive data that
  // another window disabled or cleared while a settings panel was open.
  function current(){
    if(demo)return true
    try{
      const stored=readStorage()
      if(JSON.stringify(stored)===JSON.stringify(state))return true
      publish(stored)
    }catch{publish(empty(false,'Preferences unavailable. Clear saved preferences to reset.'))}
    return false
  }
  function save(next:State){
    if(demo){publish(next);return}
    try{
      if(!storage)throw Error()
      const {enabled,data,assignments,hidden}=next
      const raw=JSON.stringify(enabled?{enabled,data,assignments,hidden}:{enabled:false})
      storage.setItem(key,raw)
      if(storage.getItem(key)!==raw)throw Error()
      publish(next)
    }catch{publish(empty(false,'Storage failed. Preferences are off. Older data may remain. Retry clearing.'))}
  }
  function restore(data:Profile){
    if(!validProfile(data)||!state.enabled||!current())return
    save({...state,data:copy(data)})
  }
  return {
    read:()=>state,
    subscribe(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener)}},
    reload,restore,
    enable(value:boolean){
      if(typeof value!=='boolean'||state.error||value===state.enabled)return
      if(!value||current())save(empty(value))
    },
    clear(){
      if(state.error||current())save(empty(state.enabled))
    },
    update(patch:Partial<Profile>){
      if(fields(patch,profileKeys,true))restore({...state.data,...patch})
    },
    remember(kind:TaskKind,priority:PlanPriority,overrideDefault=false){
      if(!oneOf(kind,kinds)||!oneOf(priority,priorities))return
      // Using the default should not create an override or a sync invitation.
      const active=state.data.priority==='local'?'local':state.data.byTask[kind]??state.data.priority
      if(priority!==active || (overrideDefault && !state.data.byTask[kind] && active==='balanced'))
        restore({...state.data,byTask:{...state.data.byTask,[kind]:priority}})
    },
    count(event:'assignments'|'hidden'){
      if((event==='assignments'||event==='hidden')&&state.enabled&&current()&&state[event]<max)
        save({...state,[event]:state[event]+1})
    },
  }
}

const demo=typeof window!=='undefined'&&!isTauri()
export const profiles=createProfileStore(typeof window==='undefined'||demo?null:{
  getItem:k=>window.localStorage.getItem(k),
  setItem:(k,v)=>window.localStorage.setItem(k,v),
},demo)
if(typeof window!=='undefined'&&!demo)window.addEventListener('storage',event=>{
  if(event.key===null||event.key===key||event.key===modelKey)profiles.reload()
})

export function productReport(rows:Sample[],state:ReturnType<typeof profiles.read>):ProductReport {
  const totals:ProductReport={v:1,attempts:0,replies:0,accepted:0,rework:0,fallbacks:0,
    assignments:state.enabled?state.assignments:0,hidden:state.enabled?state.hidden:0}
  for(const row of rows.slice(0,max)){
    totals.attempts++
    if(row.outcome==='replied'){
      totals.replies++
      if(row.check==='accepted')totals.accepted++
      if(row.check==='rework')totals.rework++
    }
    const plan=row.plan
    if(isPlanRecord(plan)&&plan.preferred!==plan.selected
      && !['manual','primary','local-only'].includes(plan.reason))totals.fallbacks++
  }
  return totals
}
