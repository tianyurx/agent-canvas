import {useLayoutEffect,useMemo,useRef,useState} from 'react'
import {isTauri} from '@tauri-apps/api/core'
import {newIdentifier} from './identifier'
import {appendTasks,undoTasks} from './workstreamTasks'
import {focusMembers,initialChoice,workstreamReview,type Choice,type Review} from './workstreamReview'
import type {Workbenches} from './WorkbenchViews'
import type {Task} from './workbenches'
import type {StreamInput} from './workstreamPlan'

type Applied={revision:string;choice:Choice|null;created:Task[];zh:boolean}
type Options=StreamInput & {
  snapshot:object; boards:Workbenches;allSpaces:StreamInput['spaces'];scope:string;safe:boolean
  refresh:()=>Promise<unknown>; activate:()=>void; leaveTask:()=>void
}
export type Workstreams=ReturnType<typeof useWorkstreams>
export function useWorkstreams(options:Options){
  const {boards,spaces,agents,relations,handoffs,allSpaces,scope,safe}=options
  const plan=useMemo(()=>workstreamReview({spaces,agents,relations,handoffs,scope,allSpaces,
    tasks:boards.tasks,allowTasks:safe && !boards.issue}),[spaces,agents,relations,handoffs,scope,allSpaces,boards.tasks,boards.issue,safe])
  const [applied,setApplied]=useState<Applied>()
  const [problem,setProblem]=useState('')
  const latest=useRef({options,plan,applied})
  const writing=useRef(false)
  useLayoutEffect(()=>{latest.current={options,plan,applied}})
  const stale=!!applied && plan.layoutRevision!==applied.revision
  useLayoutEffect(()=>{
    if(stale && applied?.choice)setApplied({...applied,choice:null})
  },[stale,applied])
  const choice=stale?null:applied?.choice
  const group=choice?plan.groups[choice.group]:undefined
  const focused=useMemo(()=>group && choice?focusMembers(group,choice):undefined,[group,choice])
  const choose=(c:Choice|null)=>{
    if(applied)setApplied({...applied,choice:c})
  }
  async function undo(){
    if(!applied || writing.current)return
    writing.current=true
    try{
      if(applied.created.length){
        await boards.save(undoTasks(boards.tasks,applied.created),()=>latest.current.applied===applied)
        if(applied.created.some(t=>t.id===boards.active?.id))options.leaveTask()
      }
      setApplied(undefined)
      setProblem('')
    }catch{
      setProblem(applied.zh?'任务已更改或无法写入，未确认撤销。请检查主任务和本机历史记录。':
        'Undo unconfirmed. Check Main tasks, local storage and task history.')
    }finally{writing.current=false}
  }

  // Re-read the existing sources immediately before a local write. Wait for
  // the matching React commit, then compare the reviewed membership and refs.
  async function apply(review:Review,save:boolean,zh:boolean,live:()=>boolean){
    const changed=zh?'成员、关系或分支已变化，请重新查看方案。':'Threads, links or branches changed. Review the updated plan.'
    const failed=zh?'无法核对最新数据，请刷新后重试。':'Could not verify the latest data. Refresh and try again.'
    if(writing.current || !live() || review.revision!==latest.current.plan.revision || !review.threads)return changed
    writing.current=true
    let timer:ReturnType<typeof setTimeout>|undefined
    try{
      const previous=latest.current.options.snapshot
      const fresh=await Promise.race([options.refresh(),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),8500)})])
      if(fresh!==true || !live())return failed
      for(let i=0;i<40 && latest.current.options.snapshot===previous && live();i++)await new Promise(resolve=>setTimeout(resolve,25))
      const {plan:current,options:now,applied:old}=latest.current
      if(!live() || now.snapshot===previous)return failed
      if(current.revision!==review.revision || old!==applied || (save && !now.safe))return changed
      let created:Task[]=[]
      if(save && current.tasks.length){
        const before=now.boards.tasks
        try{
          const next=appendTasks(before,current.tasks,newIdentifier)
          await now.boards.save(next,()=>live() && latest.current.options.safe &&
            latest.current.plan.revision===review.revision && latest.current.applied===old)
          created=next.slice(before.length)
        }catch{
          return zh?'未能确认主任务已保存。请核对本机存储和历史记录，或取消勾选保存后仅分组。':
            'Could not confirm saved tasks. Check storage and task history or uncheck saving to group only.'
        }
      }
      setProblem('')
      setApplied({revision:current.layoutRevision,choice:initialChoice(),created:[...(old?.created??[]),...created],zh})
      now.activate()
      return ''
    }catch{return failed}
    finally{clearTimeout(timer);writing.current=false}
  }
  return {
    plan,applied,stale,group,focused,choice,choose,apply,undo,problem,
    dismiss:()=>{setProblem('');setApplied(undefined)},
    suggest:plan.crowded && !applied,
    preview:!isTauri(),
  }
}
