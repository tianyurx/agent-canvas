import { useLayoutEffect, useRef, useState } from 'react'
import { modeExplanation } from './agentMode'
import { GitBranch, X } from 'lucide-react'
import { useMainAgent, type AgentDefaults } from './MainAgent'
import { displayName } from './nodeNames'
import { branchName, branchPrefix, type BranchSnapshot } from './branchContext'
import { endpoint, type Directory, type Endpoint } from './handoffBrief'
import { projectContext, sourceHistory, type ReadPage } from './handoffContext'
import { withLocations } from './handoffFiles'
import { childKey } from './scopePlan'
import { scopeRef } from './projectPolicy'
import type { Artifact } from './artifacts'
import type { Task } from './workbenches'
import type { Setup } from './runtime'
import runtime from './runtimeBridge'
import './nodeBranch.css'

type Props={
  directory:Directory; from:Endpoint; defaults:AgentDefaults; zh:boolean; artifacts:Artifact[]
  detail:ReadPage; tasks:Task[]; close:()=>void
  create:(setup:Setup,snapshot:BranchSnapshot)=>void
}
type Snapshot={body:string; partial:boolean}
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e)

async function capture({directory,from,artifacts,tasks,detail,zh}:Props,signal:AbortSignal):Promise<Snapshot>{
  const id=from.chat.id
  const row=runtime.read().find(r=>r.id===id)
  if(id.startsWith('managed:')&&(!row||row.detail.warning))throw Error(zh?'来源已不可用。':'Source unavailable.')
  const previous=directory.placements.get(id)?.branch
  if(row&&!row.started&&previous)return {body:previous.body,partial:false}
  const history=row?{pages:[row.detail],partial:row.detail.before!=null}:await sourceHistory(id,detail,zh,signal)
  signal.throwIfAborted()
  const context=projectContext(from,history,artifacts,tasks,zh)
  const files=context.files.filter(f=>context.selected.includes(f.path))
  return {body:withLocations(context.body,files,zh),partial:context.partial||context.shortened||context.fileLimit}
}

// Capture once. A later update to a working source cannot change a reviewed draft.
export function NodeBranch(props:Props){
  const {directory,from,zh,defaults,close,create}=props
  const l=(en:string,cn:string)=>zh?cn:en
  const dialog=useRef<HTMLDialogElement>(null)
  const locked=useRef(false)
  const [problem,warn]=useState('')
  const [loaded,setLoaded]=useState<Snapshot>()
  const [body,edit]=useState('')
  const source=displayName(from.agent)||l('Untitled','未命名')
  const provider=runtime.read().find(t=>t.id===from.chat.id)?.harness??from.chat.provider.toLowerCase()
  const agent=useMainAgent(true,zh,defaults,undefined,'branch',provider)
  const now=endpoint(directory,from.key)
  const stale=!now||scopeRef(now.space)!==scopeRef(from.space)||
    childKey(now.agent,now.space)!==childKey(from.agent,from.space)||
    childKey(now.chat,now.space)!==childKey(from.chat,from.space)
  const title=branchName(source,directory.agents.filter(a=>a.space===from.space.id).flatMap(a=>[a.title,displayName(a)]))
  const snapshot={title:source,body:body.trim(),zh}
  const room=8000-branchPrefix(snapshot).length
  const ready=!!loaded&&agent.ready&&!stale&&room>=1
  useLayoutEffect(()=>{
    const modal=dialog.current!
    const abort=new AbortController()
    modal.showModal()
    void capture(props,abort.signal).then(data=>{
      if(!abort.signal.aborted){setLoaded(data);edit(data.body)}
    },e=>{if(!abort.signal.aborted)warn(errorText(e))})
    return ()=>{abort.abort();modal.close()}
  },[from])
  function confirm(){
    if(!ready||locked.current)return
    locked.current=true
    try{create(agent.setup(title),snapshot)}
    catch(e){warn(errorText(e));locked.current=false}
  }
  return <dialog ref={dialog} className="branch-review" aria-labelledby="branch-heading"
    onCancel={e=>{e.preventDefault();close()}}>
    <header>
      <GitBranch size={18}/><h2 id="branch-heading">{l('New branch','创建分支')}</h2>
      <button type="button" className="icon-button" aria-label={l('Close','关闭')} onClick={close}><X size={16}/></button>
    </header>
    <div className="branch-content">
      <div className="branch-path">
        <span title={source}>{source} · {from.agent.provider} · {displayName(from.space)}</span>
        <strong><GitBranch size={15}/>{title}</strong>
      </div>
      <p>{l('Creates a separate chat for this Canvas window. The original stays unchanged.','在当前 Canvas 窗口中新建独立对话。原会话保持不变。')}</p>
      {agent.fields}
      {agent.harness&&<p>{agent.route} · Agent · {modeExplanation(agent.harness,'agent',zh,true)}</p>}
      <label className="branch-history">{l('Starting context','继承的背景')}
        <textarea rows={7} disabled={!loaded} value={body} onChange={e=>edit(e.target.value)}
          placeholder={!loaded?l('Reading conversation…','正在读取对话…'):l('Start without history or add context.','可留空或手动添加背景。')}/>
      </label>
      {loaded&&<p>{loaded.partial&&l('History was shortened. ','已摘录部分历史。')}
        {l('Review or remove this text. It will accompany your first message. Files stay on this device.',
          '可编辑或清空。以上文字会随你的第一条消息发送，文件保留在本机。')}</p>}
      {room<1&&<p role="alert">{l('Shorten the context to leave room for a message.','请缩短背景，为新消息留出空间。')}</p>}
      {(stale||problem)&&<p role="alert">{stale?l('The source changed. Select it again.','来源已变化，请重新选择。'):problem}</p>}
    </div>
    <footer>
      <span>{l('No message sent on creation','创建时不发送消息')}</span>
      <button className="toolbar-button" type="button" onClick={close}>{l('Cancel','取消')}</button>
      <button className="handoff-button" disabled={!ready} type="button" onClick={confirm}>
        <GitBranch size={14}/>{l('Create branch','创建分支')}
      </button>
    </footer>
  </dialog>
}
