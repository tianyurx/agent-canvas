import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ArrowRight, Check, FilePlus2, MousePointer2, Route, X } from 'lucide-react'
import { conductorHeld, conductorReady, postConductor } from './ConductorComposer'
import { postSession, sessionActive, sessionCandidate, sessionHeld } from './SessionComposer'
import { chatLanguage } from './CanvasComposer'
import { profiles } from './profileData'
import { useMainAgent, type AgentDefaults } from './MainAgent'
import { contextFor, currentEndpoint, endpoint, handoffText, type Directory, type Endpoint } from './handoffBrief'
import { displayName } from './nodeNames'
import { pendingRoute } from './handoffs'
import { agentKey } from './nodes'
import runtime from './runtimeBridge'
import type { Setup } from './runtime'
import type { Artifact } from './artifacts'
import type { Detail, Handoff } from './types'
import './nodeHandoff.css'

type Props = Directory & {
  defaults:AgentDefaults; mac:boolean; artifacts:Artifact[]; records:Handoff[]
  fresh:()=>Promise<Directory>; detail:(id:string)=>Promise<Detail>
  occupied:(key:string)=>boolean; draft:(key:string,text:string)=>void
  startChild:(to:Endpoint,setup:Setup,text:string,source:string)=>void
  visit:(key:string)=>void; recorded:(from:Endpoint,to:Endpoint)=>void
}
type Pair={from:Endpoint;to:Endpoint}
type Mode='managed'|'child'|'standalone'|'conductor'|'draft'
type Review={mode:Mode;context:ReturnType<typeof contextFor>;source:string}
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e)
const managed=(a:Endpoint)=>a.chat.id.startsWith('managed:')

function check(props:Props,pair:Pair,zh:boolean){
  const from=currentEndpoint(props,pair.from),to=currentEndpoint(props,pair.to)
  if(!from||!to)throw Error(zh?'节点已变化，请重新选择。':'A node changed. Select the pair again.')
  const b=to.chat
  if(from.key===to.key||from.chat.id===b.id)throw Error(zh?'请选择另一个 Agent。':'Choose a different agent.')
  if(b.history||b.status==='archived'||to.agent.history)throw Error(zh?'目标已归档。':'The destination is archived.')
  if(sessionHeld(b.id)||conductorHeld(b.id))throw Error(zh?'请先在目标对话核对上次发送。':'Check the previous delivery in the target chat first.')
  if(props.occupied(to.draftKey))throw Error(zh?'目标已有草稿。请先处理草稿，或选择其他节点。':'The destination has an unsent draft. Keep it and choose another agent, or review it first.')
  if(!['idle','quiet','recent'].includes(b.status) && !(to.child&&!to.child.id&&b.status==='done'))
    throw Error(zh?'目标正忙或需要处理，请稍后重试。':'The destination is busy or needs attention.')
  if(managed(to)){
    const row=runtime.read().find(t=>t.id===b.id)
    if(!row||row.busy||row.queued||row.paused||row.stopping||row.error||row.at!==b.updated)
      throw Error(zh?'请先检查目标对话。':'Check the target conversation first.')
  }
  const issue=runtime.assignmentIssue(from.key,agentKey(b.id))
  if(issue)throw Error(issue)
}

// Local reads only. Run once for review, then again immediately before dispatch.
async function prepare(props:Props,pair:Pair,zh:boolean):Promise<Review>{
  check(props,pair,zh)
  const {from,to}=pair
  const detail=managed(from)?runtime.read().find(t=>t.id===from.chat.id)?.detail:await props.detail(from.chat.id)
  if(!detail)throw Error(zh?'无法读取来源。':'Source unavailable.')
  const context=contextFor(detail,zh)
  const b=to.chat
  let mode:Mode='draft'
  if(managed(to))mode='managed'
  else if(to.child)mode='child'
  else if(b.kind==='session'&&props.mac&&to.space.source==='conductor'&&await conductorReady(b))mode='conductor'
  else if(sessionCandidate(b)){
    const installed=await invoke<string[]>('runtime_detect').catch<string[]>(()=>[])
    if(installed.includes(b.provider)){
      const target=await props.detail(b.id)
      if(!target.events.length||target.warning||sessionActive(b,target))
        throw Error(zh?'目标记录不完整或仍在运行。':'The target history is unavailable or still active.')
      mode='standalone'
    }
  }
  return {mode,context,source:detail.source}
}

function Card({row,tag}:{row:Endpoint;tag:string}){
  const {agent,space}=row
  return <div className="nh-card">
    <b>{tag}</b><div><strong title={displayName(agent)}>{displayName(agent)}</strong>
      <small title={agent.id}>{agent.provider} · {displayName(space)} · {agent.id.slice(-8)}</small>
    </div>
  </div>
}

function ReviewDialog({app,pair,close,back,zh}:{app:Props;pair:Pair;close:()=>void;back:()=>void;zh:boolean}){
  const {from,to}=pair
  const l=(en:string,cn:string)=>zh?cn:en
  const dialog=useRef<HTMLDialogElement>(null)
  const lock=useRef(false)
  const [review,setReview]=useState<Review>()
  const [problem,warn]=useState('')
  const [busy,checking]=useState(false)
  const [brief,edit]=useState('')
  const [instruction,ask]=useState('')
  const [preview,show]=useState(false)
  const [included,include]=useState(false)
  const [used,add]=useState<string[]>([])
  const [acknowledged,acknowledge]=useState('')
  const prior=pendingRoute(app.records,from.agent.id,to.agent.id)
  const mode=review?.mode
  const model=useMainAgent(mode==='child',zh,app.defaults,undefined,'chat',to.agent.provider)
  const setup=model.setup('Canvas chat · '+displayName(to.agent))
  const live=useRef({app,setup})
  useLayoutEffect(()=>{live.current={app,setup}})
  useLayoutEffect(()=>{
    const el=dialog.current!
    el.showModal()
    let active=true
    void prepare(live.current.app,pair,zh).then(r=>{
      if(active){setReview(r);edit(r.context.latest)}
    },e=>{if(active)warn(errorText(e))})
    return ()=>{active=false;el.close()}
  },[pair,zh])
  const files=app.artifacts.filter(item=>item.links.some(link=>link.key===agentKey(from.chat.id)))
  const message=handoffText(from,brief,instruction,zh)
  const ready=review&&!problem&&!busy&&brief.trim()&&message.length<=8000&&(mode!=='child'||model.ready)&&
    (!prior.key||prior.key===acknowledged)
  const hint=mode==='draft'?l('This chat has no direct send. Open a draft in the target without sending.','此对话暂时无法直发，只会在目标输入框放入草稿。')
    :mode==='child'?l('Start a separate Canvas chat for this report. The parent receives nothing.','给此子 Agent 新建独立的 Canvas 对话，不会发给父节点。')
    :mode==='managed'?l('Continue in the selected Canvas chat with its recent context.','保留目标 Canvas 对话的近期上下文。')
    :mode==='conductor'?l('Send through Conductor. It may briefly come forward.','通过 Conductor 发送，窗口可能短暂切换。')
    :to.chat.provider==='codex'?l('Original Codex thread · read-only sandbox.','原 Codex 线程 · 只读沙箱。')
    :to.chat.provider==='claude'?l('Original Claude Code chat · tools disabled.','原 Claude Code 对话 · 工具已禁用。')
    :l('The local client must load this exact chat. Configured tools may run.','本机客户端须匹配这条会话，可能运行已配置的工具。')

  async function confirm(){
    if(!ready||lock.current)return
    lock.current=true
    checking(true)
    try{
      const refreshed=await prepare(app,pair,zh)
      const index=await app.fresh()
      if(!dialog.current?.open)return
      const current=live.current.app
      check({...current,...index},pair,zh)
      check(current,pair,zh)
      if(pendingRoute(current.records,from.agent.id,to.agent.id).key!==prior.key||
        JSON.stringify(refreshed)!==JSON.stringify(review)||
        (mode==='child'&&JSON.stringify(live.current.setup)!==JSON.stringify(setup)))
        throw Error(l('The context or destination changed. Review again before sending.','上下文或目标已变化，请重新核对。'))
      if(mode==='draft')current.draft(to.draftKey,message)
      else if(mode==='child')current.startChild(to,setup,message,from.key)
      else if(mode==='managed')runtime.assign(to.chat.id,message,from.key,to.chat.updated,false)
      else {
        const pending=mode==='conductor'?postConductor(to.chat,message):postSession(to.chat,message)
        void pending.then(result=>{
          if(result==='sent')current.recorded(from,to)
          else if(result==='blocked'&&!current.occupied(to.draftKey))current.draft(to.draftKey,message)
        })
      }
      close()
      current.visit(to.key)
    }catch(e){
      warn(errorText(e))
      checking(false)
      lock.current=false
    }
  }
  return <dialog ref={dialog} className="forward-dialog nh-review" aria-labelledby="nh-title"
    onCancel={e=>{e.preventDefault();if(!lock.current)close()}}>
    <div className="forward-shell">
      <header className="forward-header">
        <span className="forward-mark"><Route size={18}/></span>
        <div><h2 id="nh-title">{l('Review handoff','确认交接')}</h2>
          <p>{l('Only the reviewed message goes to the destination.','目标只会收到你确认的这条消息。')}</p></div>
        <button type="button" disabled={busy} className="icon-button" aria-label={l('Cancel handoff','取消交接')} onClick={close}><X size={17}/></button>
      </header>
      <div className="forward-content">
        <div className="nh-pair"><Card row={from} tag="A"/><ArrowRight size={17}/><Card row={to} tag="B"/></div>
        {problem&&<p className="forward-error" role="alert">{problem}</p>}
        {!review&&!problem&&<p role="status">{l('Checking both chats…','正在核对两个会话…')}</p>}
        {review&&<>
          {preview?<pre className="forward-preview" tabIndex={0}>{message}</pre>:<>
            <label className="forward-field">{l('Context from A','来自 A 的交接内容')}
              <textarea value={brief} rows={7} readOnly={busy} onChange={e=>edit(e.target.value)}
                placeholder={l('No recent exchange found. Write a brief here.','未找到近期对话，请填写交接内容。')}/>
            </label>
            <div className="nh-extras">
              {review.context.earlier&&!included&&<button className="toolbar-button" disabled={busy}
                onClick={()=>{edit(review.context.earlier+'\n\n'+brief);include(true)}}>{l('Add earlier turns','加入更早的对话')}</button>}
              {!!files.length&&<details><summary><FilePlus2 size={13}/>{l('Add reference','添加引用')} · {files.length}</summary>
                {files.map(f=><button key={f.id} title={f.address} disabled={busy||used.includes(f.id)}
                  onClick={()=>{edit(brief+'\n\n'+f.name+' · '+f.address);add([...used,f.id])}}>{f.name} · {f.address}</button>)}
              </details>}
              <span className="forward-hint">{l('Text only. Files stay on this device.','只交接文字和所选路径，不上传文件。')}</span>
            </div>
            <label className="forward-field">{l('Question or next step for B (optional)','给 B 的问题或下一步任务（可选）')}
              <textarea value={instruction} readOnly={busy} rows={2} onChange={e=>ask(e.target.value)}
                placeholder={l('Leave blank for B to acknowledge and wait.','留空则让 B 确认接收，等你继续提问。')}/>
            </label>
          </>}
          <div className="forward-draft-tools">
            <button type="button" className="toolbar-button" disabled={busy} onClick={()=>show(!preview)}>
              {preview?l('Edit','编辑'):l('Preview full message','预览完整消息')}</button>
            <span className={message.length>8000?'forward-error':'forward-count'}>{message.length} / 8,000</span>
          </div>
          {mode==='child'&&model.fields}
          {prior.key&&<label className="forward-warning">
            <input type="checkbox" disabled={busy} checked={prior.key===acknowledged}
              onChange={e=>acknowledge(e.target.checked?prior.key:'')}/>
            {l(' I reviewed the outstanding Conductor handoff on this route and want another one.',
              ' 我已核对 A 到 B 尚未结束的 Conductor 交接，仍要再交接一次。')}
          </label>}
          <p className={mode==='draft'?'forward-warning':'forward-hint'}>{hint}{' '}
            {mode!=='draft'&&(isTauri()?l('Uses B’s model quota.','使用 B 的模型额度。'):l('Demo only.','仅演示。'))}</p>
        </>}
      </div>
      <footer className="forward-footer">
        <button type="button" className="toolbar-button" disabled={busy} onClick={back}>{l('Choose another','重选目标')}</button>
        <div className="forward-actions">
          <button type="button" className="toolbar-button" disabled={busy} onClick={close}>{l('Cancel','取消')}</button>
          <button type="button" className="handoff-button" disabled={!ready} onClick={()=>void confirm()}>
            <Check size={14}/>{busy?l('Checking…','核对中…'):mode==='draft'?l('Open draft in B','在 B 打开草稿'):l('Confirm handoff','确认交接')}</button>
        </div>
      </footer>
    </div>
  </dialog>
}

export function useNodeHandoff(app:Props){
  const zh=useSyncExternalStore(profiles.subscribe,chatLanguage)
  const [source,start]=useState<Endpoint>()
  const [pair,review]=useState<Pair>()
  const [hint,warn]=useState('')
  const l=(en:string,cn:string)=>zh?cn:en
  function cancel(){start(undefined);review(undefined);warn('')}
  useEffect(()=>{
    if(!source||pair)return
    const escape=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!e.defaultPrevented&&!document.querySelector('dialog[open]'))cancel()
    }
    window.addEventListener('keydown',escape)
    return ()=>window.removeEventListener('keydown',escape)
  },[source,pair])
  const stale=source&&!currentEndpoint(app,source)
  return {
    begin:(key:string)=>{
      const selected=endpoint(app,key)
      start(selected)
      warn(selected?'':l('Cannot identify this chat. Refresh and select it again.','无法确认这个会话，请刷新后重新选择。'))
    },
    label:l('Hand off','交接'),
    pick:source&&!pair?(key:string)=>{
      const to=endpoint(app,key)
      if(!to||to.chat.id===source.chat.id)return warn(l('Select a different agent.','请选择另一个 Agent。'))
      if(stale)return
      review({from:source,to});warn('')
    }:undefined,
    banner:!source?hint&&<div className="nh-pick" role="alert">{hint}
      <button className="toolbar-button" onClick={cancel}>{l('Dismiss','关闭')}</button>
    </div>:<div className="nh-pick" role="status">
      <MousePointer2 size={15}/><strong title={displayName(source.agent)}>A · {displayName(source.agent)}</strong>
      <span>{stale?l('Source changed. Start again.','来源发生变化，请重新发起。')
        :hint||l('Select agent B on the canvas. You can switch workspaces.','请在画布上点选接收方 B，可切换工作区。')}</span>
      <button className="toolbar-button" onClick={cancel}>{l('Cancel','取消')} <kbd>Esc</kbd></button>
    </div>,
    dialog:pair&&<ReviewDialog app={app} pair={pair} close={cancel} back={()=>review(undefined)} zh={zh}/>,
  }
}
