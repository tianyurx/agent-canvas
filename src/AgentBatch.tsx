import { Workflow, Archive, ArchiveRestore, CheckSquare, Pause, Play, Route, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { archiveKey, queueState, readArchive, resolveSelection, saveArchive } from './batchActions'
import { cardName, nameKey } from './nodeNames'
import { agentKey } from './nodes'
import { useLanguage, WorkspaceDialog } from './WorkspaceNotes'
import runtime from './runtimeBridge'
import type { Agent } from './types'
import './agentBatch.css'

type Action='archive'|'restore'|'pause'|'resume'|'handoff'
type Options={
  workflow:(agents:Agent[])=>void
  agents:Agent[]; archived:(keys:Set<string>)=>void
  handoff:(keys:string[])=>boolean; picking:boolean
}
function load(){
  try{return readArchive(localStorage.getItem(archiveKey))}
  catch{return null}
}

export function useAgentBatch({agents,archived,handoff,workflow,picking}:Options){
  const l=useLanguage()
  const [hidden,setHidden]=useState(load)
  const [saved,choose]=useState<Agent[]|null>(null)
  const [action,review]=useState<Action>()
  const [results,show]=useState<string[]>()
  const [error,warn]=useState('')
  const active=saved!==null
  const selected=useMemo(()=>new Set(saved?.map(nameKey)),[saved])
  const rows=useMemo(()=>resolveSelection(saved??[],agents),[saved,agents])
  const stored=useMemo(()=>new Map(agents.map(a=>[nameKey(a),a])),[agents])
  const unavailable=l('Agent changed or unavailable','节点已变化或不可用')
  const storageError=l('Cannot update the local archive. Check device storage.','无法更新本机归档，请检查本机存储。')
  const failed=l('Could not change this queue. Check the agent.','无法更改队列，请检查该 Agent。')
  function clear(){choose(null);review(undefined);show(undefined);warn('')}
  useEffect(()=>{
    const update=(e:StorageEvent)=>{if(!e.key||e.key===archiveKey)setHidden(load())}
    window.addEventListener('storage',update)
    return ()=>window.removeEventListener('storage',update)
  },[])
  useEffect(()=>{
    if(picking)clear()
  },[picking])
  useEffect(()=>{
    if(!active)return
    const escape=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!e.defaultPrevented&&!document.querySelector('dialog[open]'))clear()
    }
    window.addEventListener('keydown',escape)
    return ()=>window.removeEventListener('keydown',escape)
  },[active])
  function toggle(a:Agent){
    if(picking)return
    choose(previous=>previous?.some(item=>nameKey(item)===nameKey(a))
      ? previous.filter(item=>nameKey(item)!==nameKey(a)) : [...previous??[],a])
    warn('')
  }
  function updateArchive(keys:string[],hide:boolean){
    try{
      setHidden(saveArchive(localStorage,keys,hide))
      if(hide)archived(new Set(keys))
      warn('')
      return true
    }catch{warn(storageError);return false}
  }
  const combine=(saved?.length??0)>1
  const titles={
    archive:l('Archive','归档'),restore:l('Archived agents','已归档的 Agent'),
    pause:l('Pause','暂停'),resume:l('Resume','继续'),
    handoff:combine?l('Hand off (combine)','交接（合并上下文）'):l('Hand off','交接'),
  }
  const reasons={
    missing:unavailable, external:l('External session · no queue control','外部会话 · 无法控制队列'),
    held:l('Check this agent first','请先检查这个 Agent'),
    unchanged:action==='pause'?l('Already paused','已暂停'):l('Not paused','未暂停'),
    ready:l('Ready','可操作'),
  }
  const pause=action==='pause'
  const queue=pause||action==='resume'
  const status=rows.map(a=>queue ? queueState(a,runtime.read(),pause) : a?'ready':'missing')
  const count=status.filter(s=>s==='ready').length
  const confirm=()=>{
    if(!saved||!action||results||!count)return
    if(action==='handoff'){
      if(count===saved.length&&handoff(saved.map(a=>agentKey(a.id))))clear()
      else warn(l('Check each source and remove duplicate or unavailable chats.','请检查各来源并移除重复或已失效的会话。'))
    }else if(action==='archive'){
      if(updateArchive(rows.flatMap(a=>a?[nameKey(a)]:[]),true))clear()
    }else if(queue){
      show(rows.map((a,i)=>{
        if(!a||status[i]!=='ready')return reasons[status[i]]
        const current=queueState(a,runtime.read(),pause)
        if(current!=='ready')return reasons[current]
        try{
          runtime.act(a.id,pause?'pause':'resume')
          if(runtime.read().find(r=>r.id===a.id)?.paused!==pause)return failed
          return pause?l('Queue paused','队列已暂停'):l('Queue resumed','队列已继续')
        }catch{return failed}
      }))
    }
  }
  function cancel(){if(results)clear();else{review(undefined);warn('')}}
  const hint=action==='archive'
    ? l('Hide on this device’s canvas. Sessions, files and running work stay intact. Restore from Archived agents.',
        '仅在本机画布隐藏。保留会话和文件，运行中的工作会继续，可从「已归档的 Agent」恢复。')
    :action==='restore'?l('Restore cards to the canvas. Current filters still apply.','恢复节点后仍遵循当前筛选条件。')
    :action==='handoff'&&combine?l('Combine the selected excerpts into one message for one agent. Review it before sending.',
        '将所选节点的上下文合并成一条消息，交给一个 Agent。发送前可预览。')
    :action==='handoff'?l('Choose a destination, then review the message before sending.','请选择接收方，发送前可预览消息。')
    :pause?l('Pause Canvas queues after the current turn. External sessions stay unchanged.','暂停 Canvas 队列，当前轮次会继续执行。外部会话不受影响。')
    :l('Queued messages may run immediately and use model quota.','排队的消息可能立即执行，并使用模型额度。')
  const select=l('Select agents','多选 Agent')
  const modifier=/Mac/.test(navigator.userAgent)?'⌘':'Ctrl'
  const exit=l('Exit selection','退出多选')
  const actionButton=(type:Action,icon:React.ReactNode)=><button type="button" className="toolbar-button"
    disabled={!saved?.length || type==='archive'&&!hidden} onClick={()=>{warn('');review(type)}}>
    {icon}{titles[type]}
  </button>
  return {
    hidden, active,
    graph:{
      hidden,
      active,selected,toggle,
      box:(items:Agent[])=>{if(!picking&&items.length)choose([...new Map(items.map(a=>[nameKey(a),a])).values()])},
      controls:<>
        {!picking&&<button type="button" aria-label={select} aria-pressed={active}
          title={l('Select agents · '+modifier+'-click or Shift-drag','多选 Agent · '+modifier+' 点选或按 Shift 框选')}
          onClick={()=>active?clear():choose([])}><CheckSquare size={15}/><span>{l('Select','多选')}</span></button>}
        {!!hidden?.size&&<button aria-label={titles.restore} title={titles.restore}
          onClick={()=>review('restore')}><ArchiveRestore size={15}/><span>{hidden.size}</span></button>}
      </>,
    },
    bar:active&&!picking&&<div className="batch-bar" role="region" aria-label={select}>
      <strong>{saved.length} {l('selected','个已选')}</strong>
      {!saved.length?<span>{l('Click agents or drag a box. Esc to exit.','点击 Agent 或拖框选择，Esc 退出。')}</span>:<>
        {combine&&<button type="button" className="toolbar-button" disabled={saved.length>48||rows.some(a=>!a)}
          onClick={()=>{if(rows.every(a=>!!a)){workflow(rows);clear()}else warn(unavailable)}}>
          <Workflow size={14}/>{l('Save as workflow','保存为工作流')}</button>}
        {error&&!action&&<span role="alert">{error}</span>}
        {actionButton('pause',<Pause size={13}/>)}{actionButton('resume',<Play size={13}/>)}
        {actionButton('archive',<Archive size={13}/>)}{actionButton('handoff',<Route size={13}/>)}
      </>}
      {!hidden&&<span role="alert">{storageError}</span>}
      <button className="icon-button" aria-label={exit} title={exit} onClick={clear}><X size={15}/></button>
    </div>,
    dialog:action&&<WorkspaceDialog title={titles[action]} subtitle={hint} close={cancel}
      footer={<>
        <button className="toolbar-button" onClick={cancel}>{results||action==='restore'?l('Close','关闭'):l('Cancel','取消')}</button>
        {action!=='restore'&&!results&&<button className="handoff-button" onClick={confirm}
          disabled={!count||action==='handoff'&&count!==saved?.length}>
          {action==='handoff'?l('Choose destination','选择接收方'):l('Confirm ','确认')+titles[action]} · {count}
        </button>}
      </>}>
      {error&&<p className="forward-error" role="alert">{error}</p>}
      {action==='restore'?<>
        {!hidden?.size&&<p>{hidden?l('No archived agents.','没有已归档的 Agent。'):storageError}</p>}
        {hidden&&[...hidden].map(key=>{
          const a=stored.get(key)
          return <div className="batch-row" key={key}>
            <div>{a?cardName(a):l('Not in the current scan','当前扫描未发现')}<small>{a?a.provider+' · '+a.sid.slice(-8):key.slice(-12)}</small></div>
            <button className="toolbar-button" onClick={()=>updateArchive([key],false)}>{l('Restore','恢复')}</button>
          </div>
        })}
        {!!hidden?.size&&<button className="toolbar-button" onClick={()=>updateArchive([...hidden],false)}>{l('Restore all','全部恢复')}</button>}
      </>:saved?.map((original,i)=>{
        const a=rows[i]??original
        return <div key={nameKey(original)} className="batch-row">
          <div>{cardName(a)}<small>{a.provider} · {a.sid.slice(-8)}</small></div>
          <span>{results?.[i]??reasons[status[i]]}</span>
          {!results&&<button className="icon-button" aria-label={l('Deselect ','取消选择 ')+cardName(a)}
            onClick={()=>{toggle(original);if(saved.length===1)cancel()}}><X size={14}/></button>}
        </div>
      })}
    </WorkspaceDialog>
  }
}
