import {invoke,isTauri} from '@tauri-apps/api/core'
import {validateWorkflow,workflowId,type Workflow} from './workflowDraft.ts'

export type Revision={id:string;revision:number;savedAt:number;by:'chat'|'canvas';note:string;workflow:Workflow}
export type RunState='requested'|'running'|'waiting'|'review'|'done'|'stopped'|'interrupted'|'declined'
export type RunRole={
  id:string;title:string;state:string;text:string;provider:string;model:string;effort:string
  seconds:number|null;input:number|null;output:number|null;costUsd:number|null;estimate:boolean;rating:''|'accepted'|'rework'
  // Reasoning summaries the executor chose to share while it worked.
  steps?:{at:number;text:string}[]
  applied?:string[]
}
// Recorded by the chat's own program through its official hooks. Names and counts only.
export type Facts={tools:Record<string,number>;failed:number;requests:number;input:number|null;cached:number|null;output:number|null;models:string[]}
export type Activity={host:string;roles:Record<string,Facts>;ended:''|'stop'|'interrupt';at:number;full:boolean}
export type RunControl={action:'stop'}|{action:'rate';role:string;rating:'accepted'|'rework'}|{action:'derive';values:Record<string,string>}|{action:'refuse';note:string}
export type WorkflowRun={
  id:string;workflow:string;revision:number;requestedAt:number;updatedAt:number;by:'chat'|'canvas'|'schedule'
  state:RunState;inputs:Record<string,string>;share:boolean;receipt?:string;task:string;note:string;roles:RunRole[]
  // Calculated here from the inputs. The request itself never changes.
  derived?:Record<string,string>
  // 'chat' when the chat performs the roles itself. Canvas then only records and shows the run.
  executor?:''|'chat';host?:string
}
export const runValues=(r:WorkflowRun):Record<string,string>=>({...r.inputs,...r.derived})
// Only a run that a chat asked for has somewhere to return results to.
export const canShare=(r:WorkflowRun)=>r.executor!=='chat'&&r.by==='chat'&&!!r.receipt
export type Library={stamp:string;workflows:Revision[];damaged:string[];active:WorkflowRun[];focus:string|null}
// `codex` is set when only the Codex inside the ChatGPT app is available.
export type Connection={app:string;codex:string|null}
export type Backend={
  library:(stamp:string)=>Promise<Library|null>
  history:(id:string)=>Promise<[Revision[],WorkflowRun[]]>
  save:(id:string,base:number,note:string,workflow:Workflow)=>Promise<Revision>
  remove:(id:string)=>Promise<void>
  request:(run:WorkflowRun)=>Promise<WorkflowRun>
  progress:(run:WorkflowRun)=>Promise<WorkflowRun>
  control:(run:WorkflowRun,control:RunControl)=>Promise<WorkflowRun>
  activity?:(run:WorkflowRun)=>Promise<Activity>
  connection:()=>Promise<Connection>
}
export const desktopBackend=(client=''):Backend=>{
  const at=client?{client}:{}
  return {
    library:stamp=>invoke('workflow_library',{stamp,...at}),
    history:id=>invoke('workflow_history',{id,...at}),
    save:(id,base,note,workflow)=>invoke('workflow_save',{id,base,note,workflow,...at}),
    remove:id=>invoke('workflow_remove',{id,...at}),
    request:run=>invoke('workflow_request',{run,...at}),
    progress:run=>invoke('workflow_progress',{run,...at}),
    control:(run,control)=>invoke('workflow_control',{workflow:run.workflow,id:run.id,control,...at}),
    activity:run=>invoke('workflow_activity',{workflow:run.workflow,id:run.id,...at}),
    connection:()=>invoke('workflow_connection'),
  }
}
// Each client has its own folder on this computer. In the browser the list holds only the page's own client.
export type Client={id:string;name:string}
export const readClients=():Promise<Client[]>=>isTauri()?invoke('workflow_clients'):Promise.resolve([])
export const addClient=(name:string)=>invoke<Client>('workflow_client_add',{name})
// Browser preview and tests. It keeps the conflict rules but nothing on disk.
export function memoryBackend(seed:Revision[]=[]):Backend{
  const rows=new Map<string,Revision[]>(),runs=new Map<string,WorkflowRun>()
  let version=1
  for(const r of seed)rows.set(r.id,[r])
  const latest=(id:string)=>rows.get(id)?.at(-1)
  return {
    async library(stamp){
      if(stamp===String(version))return null
      return structuredClone({stamp:String(version),damaged:[],focus:null,
        workflows:[...rows.values()].map(r=>r.at(-1)!).sort((a,b)=>b.savedAt-a.savedAt),
        active:[...runs.values()].filter(r=>['requested','running','waiting'].includes(r.state))})
    },
    async history(id){return structuredClone([[...rows.get(id)??[]].reverse(),
      [...runs.values()].filter(r=>r.workflow===id).sort((a,b)=>b.requestedAt-a.requestedAt)])},
    async save(id,base,note,workflow){
      if(!workflowId(id))throw Error('Invalid workflow ID.')
      if((latest(id)?.revision??0)!==base)throw Error(id+' changed after revision '+base+'.')
      const row:Revision=structuredClone({id,revision:base+1,savedAt:Date.now(),by:'canvas',note,workflow:validateWorkflow(workflow)})
      rows.set(id,[...rows.get(id)??[],row]);version++
      return structuredClone(row)
    },
    async remove(id){rows.delete(id);version++},
    async request(run){
      const key=run.workflow+'/'+run.id,old=runs.get(key)
      if(old&&JSON.stringify([old.by,old.revision,old.inputs])!==JSON.stringify([run.by,run.revision,run.inputs]))throw Error('This request was already recorded.')
      if(!old){runs.set(key,structuredClone({...run,share:false}));version++}
      return structuredClone(runs.get(key)!)
    },
    async progress(run){
      const key=run.workflow+'/'+run.id,old=runs.get(key)
      if(!old)throw Error(run.workflow+' has no run named '+run.id+'.')
      if(JSON.stringify(old.inputs)!==JSON.stringify(run.inputs))throw Error('The run request changed. Reopen the workflow.')
      runs.set(key,structuredClone({...run,receipt:old.receipt,share:run.share&&canShare(old),updatedAt:Date.now()}));version++
      return structuredClone(runs.get(key)!)
    },
    async control(run,c){
      const key=run.workflow+'/'+run.id,old=runs.get(key)
      if(!old||old.executor!=='chat')throw Error('This run changed meanwhile. Look at it again.')
      const next=structuredClone(old)
      if(c.action==='stop')next.state='stopped'
      else if(c.action==='rate'){next.roles.find(r=>r.id===c.role)!.rating=c.rating;next.state=next.roles.every(r=>r.rating==='accepted')?'done':'review'}
      else if(c.action==='derive'){next.derived=c.values;next.state='running'}
      else{next.note=c.note;next.state='declined'}
      runs.set(key,next);version++
      return structuredClone(next)
    },
    async connection(){return {app:'/Applications/Agent Canvas.app/Contents/MacOS/universal-agent-canvas',codex:null}},
  }
}

export type LibraryState={ready:boolean;issue:boolean;stamp:string;workflows:Revision[];damaged:string[];active:WorkflowRun[];focus:string|null}
export function createWorkflowStore(backend:Backend){
  let state:LibraryState={ready:false,issue:false,stamp:'',workflows:[],damaged:[],active:[],focus:null}
  const listeners=new Set<()=>void>()
  const publish=(next:LibraryState)=>{state=next;listeners.forEach(f=>f())}
  let reading:Promise<void>|undefined
  async function load(){
    try{
      const next=await backend.library(state.issue?'':state.stamp)
      if(!next)return
      // A file written by a newer build stays untouched and is reported instead.
      const damaged=[...next.damaged]
      const workflows=next.workflows.filter(r=>{
        try{validateWorkflow(r.workflow);return true}catch{damaged.push(r.id);return false}
      })
      publish({...next,ready:true,issue:false,workflows,damaged,focus:next.focus??state.focus})
    }catch{if(!state.issue)publish({...state,issue:true})}
  }
  const refresh=()=>reading??=load().finally(()=>{reading=undefined})
  // Changes made while a read is in progress need a second read.
  const after=async<T>(work:Promise<T>)=>{const value=await work;await reading;await refresh();return value}
  return {
    read:()=>state,
    subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}},
    refresh,
    clearFocus(){if(state.focus)publish({...state,focus:null})},
    history:(id:string)=>backend.history(id),
    save:(id:string,base:number,note:string,workflow:Workflow)=>after(backend.save(id,base,note,validateWorkflow(workflow))),
    remove:(id:string)=>after(backend.remove(id)),
    request:(run:WorkflowRun)=>after(backend.request(run)),
    progress:(run:WorkflowRun)=>after(backend.progress(run)),
    control:(run:WorkflowRun,c:RunControl)=>after(backend.control(run,c)),
    activity:backend.activity?.bind(backend),
    connection:()=>backend.connection(),
  }
}
export type WorkflowStore=ReturnType<typeof createWorkflowStore>
export const workflowStore=createWorkflowStore(isTauri()?desktopBackend():memoryBackend())

// Readable IDs where possible. Chinese titles get a short random suffix.
export function newWorkflowId(title:string,taken:Iterable<string>,random:string){
  const used=new Set(taken)
  const base=title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,36).replace(/-+$/,'')
  if(base.length>2&&!used.has(base))return base
  return (base.length>2?base:'workflow')+'-'+random.slice(0,8)
}
