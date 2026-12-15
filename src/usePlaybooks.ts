import { routeProblem } from './projectPolicy'
import {useEffect, useRef, useState} from 'react'
import {invoke, isTauri} from '@tauri-apps/api/core'
import {newIdentifier} from './identifier'
import {usePlaybookBackground} from './usePlaybookBackground'
import {nextStart,type Timing} from './playbookTime'
import {begin, makeBook, outstanding, parseBooks, scopeStatus, transition, zone, type Playbook, type Recipe, type Run} from './playbooks'
import type {Task} from './workbenches'
import type {Workbenches} from './WorkbenchViews'
import type {Revision} from './agentFilesApi'

const native=isTauri()
const git=native&&/Macintosh|Mac OS/.test(navigator.userAgent)
const slot='canvas.playbooks.v1'
type Entry={tip:string|null;data:string}
type Grant={id:string;expiresAt:number;path:string;run:string}
type Change=(books:Playbook[])=>Playbook[]
type Event='due'|'ready'|'accepted'|'failed'
type Notify=(book:Playbook,event:Event)=>void

async function load(commit?:string):Promise<Entry>{
  if(git)return invoke('playbook_read',{commit:commit??null})
  const raw=native?localStorage.getItem(slot):null
  return {data:raw??'[]',tip:raw}
}
async function write(tip:string|null,data:string):Promise<string>{
  if(git){
    // A presence flag avoids starting Git on devices that never scheduled work.
    // Write it first. Failure to save a reminder must not leave an undiscoverable job.
    localStorage.setItem(slot,'git')
    return invoke('playbook_save',{tip,data})
  }
  if(native){
    const put=()=>{
      if(localStorage.getItem(slot)!==tip)throw Error('Schedules changed. Reopen Canvas.')
      localStorage.setItem(slot,data)
      if(localStorage.getItem(slot)!==data)throw Error('Save not confirmed.')
    }
    if(!navigator.locks)throw Error('Storage locking is unavailable on this device.')
    await navigator.locks.request(slot,put)
  }
  return data
}
async function draft(b:Playbook){
  if(!native)return 'Demo · '+b.goal+'\n\nSimulated local draft. No live data or tools were used.'
  const request={node:'managed:'+newIdentifier(),token:newIdentifier(),harness:'ollama',model:b.model,effort:'',history:[],
    prompt:[b.goal,b.criteria].filter(Boolean).join('\n\n')}
  const problem=routeProblem([],request)
  if(problem)throw Error(problem)
  const reply=await invoke<{text:string;model:string|null}>('runtime_turn',{request})
  if(!reply.text?.trim()||reply.text.length>6000||reply.model!==b.model)throw Error('No matching local reply.')
  return reply.text
}
export function usePlaybooks(boards:Workbenches,notify:Notify,openTask:(t:Task)=>void){
  const [books,show]=useState<Playbook[]>([])
  const [requested,request]=useState(()=>{
    if(!git)return true
    try{return localStorage.getItem(slot)==='git'}catch{return false}
  })
  const [loaded,ready]=useState(false)
  const [problem,report]=useState('')
  const [busy,setBusy]=useState(false)
  const [grant,setGrant]=useState<Grant>()
  const current=useRef({books,tip:null as string|null})
  const latest=useRef({boards,notify,openTask})
  latest.current={boards,notify,openTask}
  const queue=useRef(Promise.resolve())
  const active=useRef(new Set<string>())
  const stopped=useRef(false)
  const background=usePlaybookBackground(git,loaded&&!stopped.current&&books.some(b=>b.next!==null))
  const sharing=useRef<Grant|undefined>(undefined)
  const count=useRef(0)
  const history=()=>invoke<Revision[]>('playbook_history')
  const previous=async(commit:string)=>parseBooks((await load(commit)).data)

  function enqueue<T>(fn:()=>Promise<T>){
    count.current++
    setBusy(true)
    const next=queue.current.then(fn).finally(()=>{if(!--count.current)setBusy(false)})
    queue.current=next.then(()=>{},()=>{})
    return next
  }
  async function share(action:'create'|'update'|'revoke',r?:Run){
    const old=sharing.current
    if(action!=='create'&&!old)return
    const status=r?scopeStatus(r):null
    try{
      const value=native?await invoke<Omit<Grant,'run'>|null>('playbook_share',{action,status,id:old?.id??null})
        :action==='revoke'?null:old??{id:'demo',path:'',expiresAt:Date.now()+3600000}
      const next=value&&r?{...value,run:r.id}:undefined
      sharing.current=next
      setGrant(next)
    }catch{
      throw Error('MCP update unconfirmed. Check the local connector and revoke access before retrying.')
    }
  }
  async function commit(change:Change){
    if(stopped.current)throw Error('Reopen Canvas to check local history.')
    const {books:old,tip}=current.current
    const next=change(old)
    if(next===old)return
    const data=JSON.stringify(next)
    parseBooks(data)
    try{
      const revision=await write(tip,data)
      current.current={books:next,tip:revision}
      show(next)
    }catch{
      stopped.current=true
      report('Playbook saves paused. Check storage or other windows and reopen Canvas.')
      throw Error('Save unconfirmed. No new model call started.')
    }
    const shared=sharing.current
    if(shared){
      const find=(books:Playbook[])=>books.find(b=>b.runs[0]?.id===shared.run)?.runs[0]
      const r=find(next)
      if(r!==find(old)||Date.now()>=shared.expiresAt){
        try{if(r&&r.state!=='skipped'&&Date.now()<shared.expiresAt)await share('update',r)
          else await share('revoke')}
        catch{report('MCP refresh failed. The shared state may be stale. Revoke the share.')}
      }
    }
  }
  const replace=(id:string,fn:(b:Playbook)=>Playbook)=>commit(rows=>{
    if(!rows.some(b=>b.id===id))throw Error('Playbook unavailable.')
    return rows.map(b=>b.id===id?fn(b):b)
  })
  async function change(b:Playbook,action:Parameters<typeof transition>[2],result=''){
    await replace(b.id,x=>transition(x,b.runs[0].id,action,Date.now(),result))
    if(action==='ready'||action==='accepted'||action==='failed')latest.current.notify(b,action)
  }
  function launch(b:Playbook){
    const r=b.runs[0]
    if(r.state!=='running')return
    active.current.add(r.id)
    // Never hold the save queue while waiting for an inference.
    void draft(b).then(result=>enqueue(()=>change(b,'ready',result)),
      ()=>{const problem=routeProblem([]);if(problem)report(problem);return enqueue(()=>change(b,'failed'))}).catch(()=>report('Could not record this result. Check the playbook before retrying.'))
      .finally(()=>active.current.delete(r.id))
  }
  async function start(b:Playbook,now:number,manual:boolean){
    const next=begin(b,now,manual)
    if(next===b)return
    await replace(b.id,()=>next)
    if(!manual)latest.current.notify(next,'due')
    if(next.runs[0]!==b.runs[0])launch(next)
  }
  async function tick(){
    if(stopped.current||count.current)return
    const now=Date.now()
    for(const b of current.current.books){
      const r=b.runs[0]
      const task=r?.state==='task'&&latest.current.boards.tasks.find(t=>t.id===r.id)
      if(task&&task.done){
        await enqueue(()=>change(b,'ready',[task.name,task.goal,'Marked complete in Tasks. Review linked deliverables separately.'].filter(Boolean).join('\n')))
      }else if(r?.state==='running'&&!active.current.has(r.id)&&now-r.at>=360000){
        // The previous process may have exited after sending. Do not retry.
        await enqueue(()=>change(b,'failed'))
      }else if(b.next&&b.next<=now){
        await enqueue(async()=>{
          const live=current.current.books.find(x=>x.id===b.id)
          if(live===b)await start(b,now,false)
        })
      }
    }
    if(sharing.current&&now>=sharing.current.expiresAt)await enqueue(()=>share('revoke'))
  }
  useEffect(()=>{
    if(!requested)return
    let live=true
    void load().then(({data,tip})=>{
      if(!live)return
      const books=parseBooks(data)
      if(native&&!git&&books.some(b=>!!b.model))throw Error('Unsupported automatic drafts.')
      current.current={books,tip}
      show(books)
      ready(true)
    }).catch(()=>{if(live)report('Could not verify saved playbooks. No automatic runs will start.')})
    return ()=>{live=false}
  },[requested])
  useEffect(()=>{
    if(!loaded)return
    const wake=()=>void tick().catch(()=>report('Check the latest playbook state. No automatic retries.'))
    wake()
    const timer=window.setInterval(wake,10_000)
    window.addEventListener('focus',wake)
    document.addEventListener('visibilitychange',wake)
    if(git)window.addEventListener('canvas-playbook-wake',wake)
    return ()=>{
      clearInterval(timer)
      window.removeEventListener('focus',wake)
      document.removeEventListener('visibilitychange',wake)
      if(git)window.removeEventListener('canvas-playbook-wake',wake)
    }
  },[loaded,boards.tasks])
  function exact(b:Playbook){
    if(!current.current.books.includes(b))throw Error('This playbook changed. Review the latest run.')
  }
  return {books,loaded,busy,problem,grant,git,history,previous,native,request,background,
    canShare:!native||git||/Linux/.test(navigator.userAgent),
    linked:(id:string)=>boards.tasks.some(t=>t.id===id),
    create:(recipe:Recipe)=>enqueue(async()=>{
      if(recipe.model&&native&&!git)throw Error('Local automatic drafts unavailable.')
      const b=makeBook(recipe,current.current.books,Date.now())
      await commit(rows=>[b,...rows])
      return b.id
    }),
    reschedule:(b:Playbook,timing:Timing)=>enqueue(async()=>{
      exact(b)
      const updated=makeBook({...b,timing},current.current.books.filter(x=>x!==b),Date.now())
      await replace(b.id,x=>({...x,timing,zone:updated.zone,next:x.next?updated.next:null}))
    }),
    pause:(b:Playbook)=>enqueue(async()=>{
      exact(b)
      await replace(b.id,x=>({...x,zone:zone(),next:x.next?null:nextStart(x.timing,Date.now())}))
    }),
    remove:(b:Playbook)=>enqueue(async()=>{
      exact(b)
      if(b.next||outstanding(b.runs[0]))throw Error('Pause and finish the current run first.')
      await commit(rows=>rows.filter(x=>x!==b))
    }),
    now:(b:Playbook)=>enqueue(async()=>{exact(b);await start(b,Date.now(),true)}),
    review:(b:Playbook,decision:'accepted'|'changes_requested'|'skipped')=>enqueue(async()=>{
      exact(b)
      await change(b,decision)
    }),
    asTask:(b:Playbook)=>enqueue(async()=>{
      exact(b)
      const {boards,openTask}=latest.current
      const r=b.runs[0]
      if(!r||!['due','task','ready'].includes(r.state))throw Error('Check the current run.')
      let task=boards.tasks.find(t=>t.id===r.id)
      if(!task){
        if(r.state!=='due'||boards.editing)throw Error('Task unavailable. Check Tasks or restore it first.')
        task={id:r.id,name:b.goal.replace(/\s+/g,' ').slice(0,60).trim()+' · '+r.id.slice(-6),refs:[],goal:b.goal}
        await boards.save([task,...boards.tasks])
      }
      if(r.state==='due')await change(b,'task')
      openTask(task)
    }),
    grantRun:(b:Playbook)=>enqueue(async()=>{
      exact(b)
      if(sharing.current||!b.runs.length||!scopeStatus(b.runs[0]))throw Error('Check the active share first.')
      await share('create',b.runs[0])
    }),
    revoke:()=>enqueue(()=>share('revoke')),
  }
}
export type Playbooks=ReturnType<typeof usePlaybooks>
