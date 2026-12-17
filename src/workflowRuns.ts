import {finished,projectRuns,type Batch} from './projectRun.ts'
import {unsafeTransfer} from './plannerReview.ts'
import {DraftError,toTeam} from './workflowDraft.ts'
import {newIdentifier} from './identifier.ts'
import {applyRules,isFigures} from './dailyReport.ts'
import {workflowStore,type RunRole,type RunState,type WorkflowRun,type WorkflowStore} from './workflowStore.ts'

// Connects one recorded workflow run to the live batch of its Canvas task.
// The batch stays the only executor. This file only copies observable state.
const keep=60_000
function clip(text:string){
  return text.length<=keep?text:text.slice(0,keep-24).replace(/[\ud800-\udbff]$/,'')+'\n… [truncated]'
}
export function runState(b:Batch):RunState{
  if(b.phase==='review')return b.steps.length>0&&b.steps.every(s=>s.rating==='accepted')?'done':'review'
  if(b.phase==='interrupted')return b.reason.startsWith('Stopped')?'stopped':'interrupted'
  return b.phase==='sharing'||b.phase==='paused'?'waiting':'running'
}
export function runRecord(run:WorkflowRun,order:string[],b:Batch):WorkflowRun{
  const roles:RunRole[]=b.steps.map((s,i)=>{
    const sample=s.result?.sample,d=s.decision
    return {id:order[i],title:s.piece.title,state:s.state,text:clip(s.result?.text??''),
      provider:d?.record.selected??'',model:s.reported||sample?.model||d?.route.model||'',effort:d?.route.effort??'',
      seconds:sample?.seconds??null,input:sample?.input??null,output:sample?.output??null,
      costUsd:sample?.costUsd??null,estimate:!!sample?.estimate,rating:s.rating??''}
  })
  return {...run,state:runState(b),roles,note:clip(b.reason).slice(0,400)}
}
export const privateResult=(run:WorkflowRun)=>run.roles.some(r=>unsafeTransfer(r.text))

const runKey=(r:Pick<WorkflowRun,'workflow'|'id'>)=>r.workflow+'/'+r.id

type Live={run:WorkflowRun;order:string[];last:string;ended:boolean}
export function createWorkflowRuns(store:WorkflowStore,batches:Pick<typeof projectRuns,'read'|'subscribe'>){
  const live=new Map<string,Live>()
  // The newest record of each run that is not on disk yet. Nothing leaves this list until it is saved.
  const unsaved=new Map<string,{run:WorkflowRun;create:boolean}>()
  const listeners=new Set<()=>void>()
  let writing=Promise.resolve(),failed=false
  const report=(value:boolean)=>{if(failed!==value){failed=value;listeners.forEach(f=>f())}}
  async function write(){
    let issue=false
    for(const [key,item] of [...unsaved]){
      try{
        if(item.create){await store.request({...item.run,state:'requested',roles:[],note:''});item.create=false}
        await store.progress(item.run)
        if(unsaved.get(key)===item)unsaved.delete(key)
      }catch{
        // A removed workflow has no history left to update.
        if(store.read().ready&&!store.read().issue&&!store.read().workflows.some(w=>w.id===item.run.workflow))unsaved.delete(key)
        else issue=true
      }
    }
    report(issue)
  }
  const flush=()=>writing=writing.then(write)
  function put(run:WorkflowRun,create=false){
    const key=runKey(run)
    unsaved.set(key,{run,create:create||!!unsaved.get(key)?.create})
    return flush()
  }
  const saved=(run:WorkflowRun)=>!unsaved.has(runKey(run))
  function record(item:Live,next:WorkflowRun,create=false){
    // A shared run never releases text that looks private. The person can still read it here.
    if(next.share&&privateResult(next))next={...next,share:false,
      note:'Results were not returned to the chat because they may contain private text. / 结果可能包含私密内容，未回传给聊天。'}
    const key=JSON.stringify([next.state,next.roles,next.share,next.note])
    if(key===item.last)return writing
    item.last=key;item.run=next
    return put(next,create)
  }
  function sync(){
    const state=batches.read()
    for(const [source,item] of live){
      const batch=state.get(source)
      if(batch?.role!=='work')continue
      // The same task can run again, from its locked version or to redo the work. Each round is
      // its own record, so an earlier attempt keeps its result and its cost.
      if(item.ended&&!batch.editionId&&batch.steps.length!==item.order.length)continue
      const fresh=item.ended&&!finished(batch)
      if(fresh){
        const at=Date.now(),values=batch.materials
        // Sharing was a choice about one round. A new round starts private and has no chat behind it.
        item.run={...item.run,id:'run-'+newIdentifier().slice(0,12),by:batch.editionId?'schedule':'canvas',state:'requested',
          requestedAt:at,updatedAt:at,note:'',roles:[],share:false,receipt:'',
          ...values&&{inputs:Object.fromEntries(values.filter(m=>!isFigures(m)).map(m=>[m.id,m.text])),
            derived:Object.fromEntries(values.filter(isFigures).map(m=>[m.id,m.text]))}}
        item.last='';item.ended=false
      }
      void record(item,runRecord(item.run,item.order,batch),fresh)
      if(finished(batch))item.ended=true
    }
  }
  batches.subscribe(sync)
  return {
    // Work may only start once its record is on disk. Otherwise the request would look unanswered.
    async begin(source:string,run:WorkflowRun,order:string[]){
      const next:WorkflowRun={...run,state:'waiting'}
      await store.progress(next)
      live.set(source,{run:next,order,last:'',ended:false})
      sync()
    },
    // Resolves once the choice is on disk, so the screen never shows a change that was not saved.
    async share(run:WorkflowRun,share:boolean){
      const item=[...live.values()].find(i=>runKey(i.run)===runKey(run))
      if(!item){await store.progress({...run,share});return}
      const before=item.run.share
      await record(item,{...item.run,share})
      if(!saved(item.run))await writing
      if(saved(item.run))return
      // Never grant access later by surprise. A withdrawal stays queued until it is saved.
      if(share&&!before)void record(item,{...item.run,share:false})
      throw new DraftError(share?'This choice could not be saved. The chat cannot read the results.':'This could not be saved yet. The chat may still be able to read the results. Try again.',
        share?'这次选择没有保存成功，聊天仍然读不到结果。':'撤销还没有保存成功，聊天可能仍能读到结果，请重试。')
    },
    source:(run:Pick<WorkflowRun,'workflow'|'id'>)=>[...live].find(([,i])=>runKey(i.run)===runKey(run))?.[0],
    unsaved:()=>failed,
    subscribe(f:()=>void){listeners.add(f);return ()=>{listeners.delete(f)}},
    retry:()=>unsaved.size?flush():writing,
    // Work from an earlier window cannot be observed any more. Never retry it.
    // Keep its task linked so a locked schedule, once approved again, stays in this history.
    async reconcile(){
      for(const row of store.read().workflows){
        let runs:WorkflowRun[],order:Map<number,string[]>
        try{
          const [revisions,rows]=await store.history(row.id)
          runs=rows
          order=new Map(revisions.flatMap(r=>{try{return [[r.revision,toTeam(r.workflow).order] as const]}catch{return []}}))
        }catch{continue}
        for(let run of runs){
          const source='agent:project:'+run.task
          // A chat performs these and may still be working. Only its reports or the person end them.
          if(run.executor==='chat')continue
          if(run.state==='requested'&&run.by==='chat'||unsaved.has(runKey(run))||[...live.values()].some(i=>runKey(i.run)===runKey(run)))continue
          // A request from this app that never got further was not dispatched.
          if(['requested','running','waiting'].includes(run.state)){
            run={...run,state:'interrupted',note:'Canvas closed before this run ended. / Canvas 在本次运行结束前关闭。'}
            void put(run)
          }
          const roles=order.get(run.revision)
          if(run.task&&roles&&!live.has(source)&&!batches.read().has(source))live.set(source,{run,order:roles,last:'',ended:true})
        }
      }
      await writing
    },
    settled:()=>writing,
  }
}
// Canvas calculates the figures of a run that a chat performs, so the chat cannot invent them.
export function prepareChatRuns(store:Pick<WorkflowStore,'read'|'history'|'control'>){
  const seen=new Set<string>()
  return async()=>{
    for(const run of store.read().active){
      const key=runKey(run)
      if(run.executor!=='chat'||run.by!=='chat'||run.state!=='requested'||seen.has(key))continue
      seen.add(key)
      try{
        const w=(await store.history(run.workflow))[0].find(r=>r.revision===run.revision)?.workflow
        if(!w){seen.delete(key);continue}
        let figures:string
        try{figures=applyRules(w,run.inputs).values.figures}
        catch(e){await store.control(run,{action:'refuse',note:(e instanceof DraftError?e.en+' / '+e.zh:'The figures could not be calculated. / 无法计算数字。').slice(0,400)});continue}
        await store.control(run,{action:'derive',values:{figures}})
      }catch{
        // Another window may have done it. If not, the next read tries again.
        seen.delete(key)
      }
    }
  }
}
export const prepareRuns=prepareChatRuns(workflowStore)
export const workflowRuns=createWorkflowRuns(workflowStore,projectRuns)
