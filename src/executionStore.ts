import { get, update } from 'idb-keyval'
import { checkRules, createRun, defaults, digest, finish, next, reserve, safe, type Answer, type Config, type Job, type Limits, type Run } from './execution.ts'
import { newIdentifier } from './identifier.ts'

export type Lesson={name:string;description:string;body:string;kind:'note'|'skill';version:number;from:string}
export type Book={rules:Limits;runs:Run[]}
type Saved<T>={value:T;hash:string}
export interface IO{read:(key:string)=>Promise<unknown>;write:(key:string,f:(old:unknown)=>unknown)=>Promise<void>}
const local:IO={read:get,write:(key,f)=>update(key,f)}
export async function openRecord<T>(key:string,empty:T,io:IO=local){
  const record=await io.read(key) as Saved<T>|undefined
  if(record!==undefined&&(!record?.value||record.hash!==await digest([key,record.value])))throw Error('storage')
  let hash=record?.hash
  let value=record?.value??empty
  return {read:()=>value,async save(next:T){
    const before=hash
    const packed={value:next,hash:await digest([key,next])}
    await io.write(key,old=>{
      if((old===undefined?undefined:(old as Saved<T>)?.hash)!==before||old!==undefined&&!before)throw Error('conflict')
      return packed
    })
    hash=packed.hash
    value=next
  }}
}
export async function openBook(id:string,io?:IO){
  const store=await openRecord<Book>('canvas.execution.v1.'+id,{rules:{...defaults},runs:[]},io)
  const book=store.read()
  checkRules(book.rules)
  if(!Array.isArray(book.runs)||book.runs.length>16)throw Error('storage')
  for(const r of book.runs){
    createRun(r.config)
    if(!Array.isArray(r.steps)||r.steps.length>r.config.limits.calls)throw Error('storage')
  }
  return store
}
export type RunStore=Awaited<ReturnType<typeof openBook>>
export function saveLesson(old:Lesson[],next:Omit<Lesson,'version'>){
  if(!safe(next.name,64)||!safe(next.body,1500)||!safe(next.description,512)||!['skill','note'].includes(next.kind))throw Error('private')
  const versions=old.filter(l=>l.name===next.name&&l.kind===next.kind)
  if(versions[0]?.body===next.body&&versions[0].description===next.description)throw Error('same')
  if(old.length>=48)throw Error('full')
  return [{...next,version:(versions[0]?.version??0)+1},...old]
}
export async function openLessons(workspace:string,io?:IO){
  const store=await openRecord<Lesson[]>('canvas.run-context.v1.'+workspace,[],io)
  const entries=store.read()
  if(!Array.isArray(entries)||entries.length>48)throw Error('storage')
  for(const entry of entries){
    if(!Number.isSafeInteger(entry.version)||entry.version<1)throw Error('storage')
    saveLesson([],entry)
  }
  return store
}
type Hooks={
  guard:(job:Job)=>Promise<void>
  current:()=>boolean
  turn:(job:Job)=>{done:Promise<Answer>;stop:()=>void}
  render:(r:Run)=>void
  signal:AbortSignal
  pause:()=>boolean
}
export async function runLoop(store:RunStore,config:Config,h:Hooks,resume?:string){
  const book=store.read(),prior=book.runs[0]
  if(prior?.pending)throw Error('uncertain')
  if(resume&&(!prior||prior.id!==resume||await digest(prior.config)!==await digest(config)))throw Error('changed')
  if(!resume&&book.runs.length>=16)throw Error('full')
  let current=resume?prior:createRun(config)
  let expected=book
  const rest=book.runs.slice(resume?1:0)
  async function commit(r:Run){
    if(store.read()!==expected)throw Error('conflict')
    const updated={...book,runs:[r,...rest]}
    await store.save(updated)
    expected=updated
    current=r
    h.render(r)
  }
  while(true){
    const state=next(current)
    if(state.state!=='ready'||h.pause()||h.signal.aborted)return current
    const job=state.job
    await h.guard(job)
    if(h.pause()||h.signal.aborted)return current
    if(!h.current())throw Error('changed')
    const id=newIdentifier(),base=current
    await commit(reserve(base,id,Date.now()))
    // The IDB transaction holds the reservation across windows and crashes.
    // Never retry an in-flight or ambiguous submission automatically.
    if(h.signal.aborted||h.pause()||!h.current()||next(base).state!=='ready'){
      await commit(base)
      if(!h.current())throw Error('changed')
      return current
    }
    let answer:Answer
    try{
      const request=h.turn(job)
      let timeout=0
      let interrupted=false
      const cancel=()=>{interrupted=true;request.stop()}
      const abort=new Promise<never>((_,reject)=>{
        const stop=()=>{reject(Error('stopped'));cancel()}
        h.signal.addEventListener('abort',stop,{once:true})
        if(h.signal.aborted)stop()
        timeout=setTimeout(stop,Math.max(1,base.created+config.limits.minutes*60000-Date.now())) as unknown as number
        request.done.finally(()=>h.signal.removeEventListener('abort',stop)).catch(()=>{})
      })
      try{answer=await Promise.race([request.done,abort])}finally{clearTimeout(timeout)}
      if(interrupted||h.signal.aborted||!h.current())throw Error('uncertain')
    }catch{
      await commit({...base,error:h.signal.aborted?'stopped':'uncertain'})
      return current
    }
    await commit(finish(current,id,answer))
  }
}
