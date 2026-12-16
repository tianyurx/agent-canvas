import { modeLabel,modeExplanation,nodeMode } from './agentMode'
import { requireExternal } from './projectPolicy'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ArrowRight, Check, FilePlus2, MousePointer2, Route, X } from 'lucide-react'
import { conductorHeld, conductorReady, postConductor } from './ConductorComposer'
import { postSession, sessionActive, sessionCandidate, sessionHeld } from './SessionComposer'
import { chatLanguage } from './CanvasComposer'
import { profiles } from './profileData'
import { useMainAgent, type AgentDefaults } from './MainAgent'
import { currentEndpoint, endpoint, handoffText, type Directory, type Endpoint } from './handoffBrief'
import { combinedBrief, projectContext, sourceHistory, type ReadPage } from './handoffContext'
import { locationLine, withLocations } from './handoffFiles'
import { NotePicker } from './WorkspaceNotes'
import { emptyNotes, readNotes, selectedNotes, type Field } from './noteStore'
import { spaceRef } from './sidebarLayout'
import type { Task } from './workbenches'
import { displayName } from './nodeNames'
import { pendingRoute } from './handoffs'
import { agentKey } from './nodes'
import runtime from './runtimeBridge'
import type { Setup } from './runtime'
import type { Artifact } from './artifacts'
import type { Handoff } from './types'
import './nodeHandoff.css'

type Props = Directory & {
  defaults:AgentDefaults; mac:boolean; artifacts:Artifact[]; records:Handoff[]
  fresh:()=>Promise<Directory>; detail:ReadPage; sourceTasks:(id:string)=>Task[]
  occupied:(key:string)=>boolean; draft:(key:string,text:string)=>void
  startChild:(to:Endpoint,setup:Setup,text:string,source:string,others:string[])=>void
  visit:(key:string)=>void; recorded:(from:Endpoint[],to:Endpoint)=>void
}
type Pair={from:Endpoint;to:Endpoint;others:Endpoint[]}
const sources=(pair:Pair)=>[pair.from,...pair.others]
function priorKey(records:Handoff[],pair:Pair){
  return sources(pair).map(a=>pendingRoute(records,a.agent.id,pair.to.agent.id).key).filter(Boolean).join('|')
}
type Mode='managed'|'child'|'standalone'|'conductor'|'draft'
type Review={mode:Mode;context:ReturnType<typeof projectContext>}
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e)
const managed=(a:Endpoint)=>a.chat.id.startsWith('managed:')

function check(props:Props,pair:Pair,zh:boolean){
  const {to}=pair
  for(const from of sources(pair))checkOne(props,from,to,zh)
}
function checkOne(props:Props,saved:Endpoint,target:Endpoint,zh:boolean){
  const from=currentEndpoint(props,saved),to=currentEndpoint(props,target)
  if(!from||!to||spaceRef(from.space)!==spaceRef(saved.space)||spaceRef(to.space)!==spaceRef(target.space))
    throw Error(zh?'节点已变化，请重新选择。':'A node changed. Select the pair again.')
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
async function prepare(props:Props,pair:Pair,zh:boolean,signal?:AbortSignal):Promise<Review>{
  check(props,pair,zh)
  const {to}=pair
  const all=sources(pair)
  const context=all.length===1?await readSource(props,all[0],zh,signal):
    await combinedBrief(all,a=>readSource(props,a,zh,signal),zh)
  const b=to.chat
  let mode:Mode='draft'
  if(managed(to))mode='managed'
  else if(to.child)mode='child'
  else if(b.kind==='session'&&props.mac&&to.space.source==='conductor'&&await conductorReady(b))mode='conductor'
  else if(sessionCandidate(b)){
    const installed=await invoke<string[]>('runtime_detect').catch<string[]>(()=>[])
    if(installed.includes(b.provider)){
      const target=await props.detail(b.id,null)
      if(!target.events.length||target.warning||sessionActive(b,target))
        throw Error(zh?'目标记录不完整或仍在运行。':'The target history is unavailable or still active.')
      mode='standalone'
    }
  }
  return {mode,context}
}

async function readSource(props:Props,from:Endpoint,zh:boolean,signal?:AbortSignal){
  const id=from.chat.id
  const local=managed(from)?runtime.read().find(t=>t.id===id)?.detail:undefined
  if(managed(from)&&(!local||local.warning))throw Error(zh?'无法读取来源。':'Source unavailable.')
  const history=local?{pages:[local],partial:local.before!=null}:await sourceHistory(id,props.detail,zh,signal)
  signal?.throwIfAborted()
  return projectContext(from,history,props.artifacts,props.sourceTasks(id),zh)
}

function Card({row,tag}:{row:Endpoint;tag:string}){
  const {agent,space}=row
  return <div className="nh-card">
    <b>{tag}</b><div><strong title={displayName(agent)}>{displayName(agent)}</strong>
      <small title={agent.id}>{agent.provider} · {displayName(space)} · {agent.id.slice(-8)}</small>
    </div>
  </div>
}

function EarlierMessages({rows,brief,append,busy,zh}:{
  rows:string[];brief:string;append:(text:string)=>void;busy:boolean;zh:boolean
}){
  const [query,search]=useState('')
  const [index,select]=useState(0)
  const matches=query.trim()?rows.filter(r=>r.toLowerCase().includes(query.trim().toLowerCase())):rows
  const row=matches[index]
  const included=row&&brief.includes(row)
  const prompt=zh?'查找早期消息':'Find earlier messages'
  return <details className="nh-history">
    <summary>{prompt} · {rows.length}</summary>
    <input aria-label={prompt} placeholder={zh?'搜索要求、决定或文件名':'Search requests, decisions or filenames'}
      type="search" value={query} onChange={e=>{search(e.target.value);select(0)}}/>
    {row?<div>
      <pre key={row} tabIndex={0}>{row}</pre>
      <div className="nh-navigation">
        <button className="toolbar-button" disabled={!index} onClick={()=>select(index-1)}>{zh?'上一条':'Previous'}</button>
        <span>{index+1} / {matches.length}</span>
        <button className="toolbar-button" disabled={index+1>=matches.length} onClick={()=>select(index+1)}>{zh?'下一条':'Next'}</button>
        <button className="toolbar-button" disabled={busy||!!included}
          onClick={()=>append(brief.trimEnd()+'\n\n'+(zh?'补充背景':'Additional background')+'\n'+row)}>
          {included?(zh?'已在正文中':'In brief'):(zh?'补入正文':'Add to brief')}
        </button>
      </div>
    </div>:<p>{zh?'未找到匹配消息。':'No matching messages.'}</p>}
  </details>
}

function ReviewDialog({app,pair,close,back,zh}:{app:Props;pair:Pair;close:()=>void;back:()=>void;zh:boolean}){
  const {from,to,others}=pair
  const multi=others.length>0
  const l=(en:string,cn:string)=>zh?cn:en
  const dialog=useRef<HTMLDialogElement>(null)
  const lock=useRef(false)
  const [review,setReview]=useState<Review>()
  const [problem,warn]=useState('')
  const [busy,checking]=useState(false)
  const [brief,edit]=useState('')
  const [instruction,ask]=useState('')
  const [preview,show]=useState(false)
  const [latest,editLatest]=useState('')
  const [recentOnly,chooseRecent]=useState(false)
  const [paths,selectPaths]=useState<string[]>([])
  const [notes]=useState(()=>{if(multi)return emptyNotes();try{return readNotes(from.space)}catch{return emptyNotes()}})
  const [chosen,choose]=useState<Field[]>([])
  const [acknowledged,acknowledge]=useState('')
  const prior=priorKey(app.records,pair)
  const mode=review?.mode
  const model=useMainAgent(mode==='child',zh,app.defaults,undefined,'chat',to.agent.provider)
  const setup=model.setup('Canvas chat · '+displayName(to.agent))
  const live=useRef({app,setup})
  useLayoutEffect(()=>{live.current={app,setup}})
  useLayoutEffect(()=>{
    const el=dialog.current!
    el.showModal()
    const controller=new AbortController()
    setReview(undefined)
    void prepare(live.current.app,pair,zh,controller.signal).then(r=>{
      if(controller.signal.aborted)return
      setReview(r);edit(r.context.body);editLatest(r.context.latest);selectPaths(r.context.selected)
    },e=>{if(!controller.signal.aborted)warn(errorText(e))})
    return ()=>{controller.abort();el.close()}
  },[pair,zh])
  const files=review?.context.files??[]
  const selected=files.filter(f=>paths.includes(f.path))
  const body=recentOnly?latest:brief
  const excerpt=selectedNotes(notes,chosen,zh)
  const content=recentOnly?latest:withLocations(brief,selected,zh)
  const message=handoffText(from,[content,excerpt].filter(Boolean).join('\n\n'),instruction,zh,multi?others.length+1:undefined)
  const ready=(!multi||preview)&&review&&!problem&&!busy&&body.trim()&&message.length<=8000&&(mode!=='child'||model.ready)&&
    (!prior||prior===acknowledged)
  const managedTarget=runtime.read().find(row=>row.id===to.chat.id)
  const provider=managedTarget?.harness??(mode==='child'?model.harness:to.chat.provider)
  const restricted=mode==='child'||!!managedTarget?.restricted
  const access=nodeMode(to.chat.id,provider,restricted)
  const toolHint=modeLabel(access,zh)+' · '+modeExplanation(provider,access,zh,mode==='managed'||mode==='child')
  const hint=mode==='draft'?l('This chat has no direct send. Open a draft in the target without sending.','此对话暂时无法直发，只会在目标输入框放入草稿。')
    :mode==='child'?l('Start a separate Canvas chat for this report. The parent receives nothing.','给此子 Agent 新建独立的 Canvas 对话，不会发给父节点。')+' '+toolHint
    :mode==='managed'?l('Continue in the selected Canvas chat with its recent context. ','保留目标 Canvas 对话的近期上下文。')+toolHint
    :mode==='conductor'?l('Send through Conductor. It may briefly come forward.','通过 Conductor 发送，窗口可能短暂切换。')
    :to.chat.provider==='codex'?l('Original Codex thread · ','原 Codex 线程 · ')+toolHint
    :to.chat.provider==='claude'?l('Original Claude Code chat · ','原 Claude Code 会话 · ')+toolHint
    :l('The local client must load this exact chat. Configured tools may run.','本机客户端须匹配这条会话，可能运行已配置的工具。')

  async function confirm(pointer:boolean){
    if(!ready||lock.current)return
    lock.current=true
    const started=performance.now()
    checking(true)
    try{
      const refreshed=await prepare(live.current.app,pair,zh)
      const index=await app.fresh()
      if(!dialog.current?.open)return
      const current=live.current.app
      check({...current,...index},pair,zh)
      check(current,pair,zh)
      if(chosen.length&&selectedNotes(readNotes(from.space),chosen,zh)!==excerpt)
        throw Error(l('Workspace notes changed. Reopen the handoff to review.','工作区便签有变化，请重新打开交接预览。'))
      if(priorKey(current.records,pair)!==prior||
        JSON.stringify(refreshed)!==JSON.stringify(review)||
        (mode==='child'&&JSON.stringify(live.current.setup)!==JSON.stringify(setup)))
        throw Error(l('The context or destination changed. Review again before sending.','上下文或目标已变化，请重新核对。'))
      if(mode!=='managed'&&mode!=='child')requireExternal(...sources(pair).flatMap(a=>[a.agent.id,a.chat.id]),to.chat.id)
      if(mode==='draft')current.draft(to.draftKey,message)
      else if(mode==='child')current.startChild(to,{...setup,restricted:true},message,from.key,others.map(a=>a.key))
      else if(mode==='managed')runtime.assign(to.chat.id,message,from.key,to.chat.updated,false,others.map(a=>a.key))
      else {
        const pending=mode==='conductor'?postConductor(to.chat,message):postSession(to.chat,message,access)
        void pending.then(result=>{
          if(result==='sent')current.recorded(sources(pair),to)
          else if(result==='blocked'&&!current.occupied(to.draftKey))current.draft(to.draftKey,message)
        })
      }
      // Dispatch once, then keep the disabled modal over the destination for
      // the rest of a double click. Otherwise the second press can open a client.
      const remaining=500-(performance.now()-started)
      if(pointer&&remaining>0)await new Promise(resolve=>window.setTimeout(resolve,remaining))
      if(!dialog.current?.open)return
      close()
      live.current.app.visit(to.key)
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
        <div><h2 id="nh-title">{multi?l('Review combined handoff','确认合并交接'):l('Review handoff','确认交接')}</h2>
          <p>{l('Only the reviewed message goes to the destination.','目标只会收到你确认的这条消息。')}</p></div>
        <button type="button" disabled={busy} className="icon-button" aria-label={l('Cancel handoff','取消交接')} onClick={close}><X size={17}/></button>
      </header>
      <div className="forward-content">
        <div className="nh-pair"><div className="nh-sources">{sources(pair).map((a,i)=>
          <Card key={a.key} row={a} tag={multi?'A'+(i+1):'A'}/>)}</div><ArrowRight size={17}/><Card row={to} tag="B"/></div>
        {problem&&<p className="forward-error" role="alert">{problem}</p>}
        {!review&&!problem&&<p role="status">{l('Reviewing A’s history and file references…','正在核对 A 的历史对话和文件位置…')}</p>}
        {review&&<>
          {preview?<pre className="forward-preview" tabIndex={0}>{message}</pre>:<>
            {multi&&<p className="nh-coverage">{l('One message for all sources. Check the excerpts and file paths, then preview to confirm.',
              '多个来源合成一条消息。请检查各段摘录及文件路径，预览后再确认。')}</p>}
            <div className="nh-options">
              <div role="group" aria-label={l('Context scope','交接范围')}>
                <button disabled={busy} aria-pressed={!recentOnly} onClick={()=>chooseRecent(false)}>{l('Project brief','项目背景')}</button>
                <button disabled={busy} aria-pressed={recentOnly} onClick={()=>chooseRecent(true)}>{l('Latest only','仅最近一轮')}</button>
              </div>
              <span>{l('Messages reviewed','已查看消息')} · {review.context.count}</span>
            </div>
            {(!recentOnly||multi)&&(review.context.partial||review.context.shortened||review.context.fileLimit)&&<p className="nh-coverage">
              {review.context.partial&&l('Some earlier history was unavailable. ','部分早期记录未读到。')}
              {review.context.shortened&&l('Excerpts shown. Review important details. ','已节选，请核对关键信息。')}
              {review.context.fileLimit&&l('File list limited.','文件清单已精简。')}
            </p>}
            <label className="forward-field">{multi?l('Combined context','合并上下文'):l('Context from A','来自 A 的交接内容')}
              <textarea value={body} rows={7} readOnly={busy} onChange={e=>(recentOnly?editLatest:edit)(e.target.value)}
                placeholder={l('No recent exchange found. Write a brief here.','未找到近期对话，请填写交接内容。')}/>
            </label>
            {!recentOnly&&review.context.shortened&&!!review.context.earlier.length&&
              <EarlierMessages rows={review.context.earlier} brief={brief} append={edit} busy={busy} zh={zh}/>}
            {!recentOnly&&!!files.length&&<details className="nh-files" open={review.context.selected.length>0}>
              <summary><FilePlus2 size={13}/>{l('File locations','文件位置')} · {selected.length} / {files.length}</summary>
              <div>{files.map(f=><label key={f.path}>
                <input type="checkbox" checked={paths.includes(f.path)} disabled={busy}
                  onChange={e=>selectPaths(e.target.checked?[...paths,f.path]:paths.filter(path=>path!==f.path))}/>
                <span>{locationLine(f,zh)}</span><bdi>{f.path}</bdi>
              </label>)}</div>
            </details>}
            {!multi&&<NotePicker notes={notes} chosen={chosen} select={choose} zh={zh} busy={busy}/>}
            <p className="forward-hint">{l('Check the text and selected paths before sharing. Files stay on this device.','请核对正文和勾选的路径。只分享文字，不上传文件。')}</p>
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
          {prior&&<label className="forward-warning">
            <input type="checkbox" disabled={busy} checked={prior===acknowledged}
              onChange={e=>acknowledge(e.target.checked?prior:'')}/>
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
          <button type="button" className="handoff-button" disabled={!ready} onClick={e=>void confirm(e.detail>0)}>
            <Check size={14}/>{busy?l('Checking…','核对中…'):mode==='draft'?l('Open draft in B','在 B 打开草稿'):l('Confirm handoff','确认交接')}</button>
        </div>
      </footer>
    </div>
  </dialog>
}

export function useNodeHandoff(app:Props){
  const zh=useSyncExternalStore(profiles.subscribe,chatLanguage)
  const [group,start]=useState<Endpoint[]>([])
  const [source,...others]=group
  const [pair,review]=useState<Pair>()
  const [hint,warn]=useState('')
  const l=(en:string,cn:string)=>zh?cn:en
  function cancel(){start([]);review(undefined);warn('')}
  useEffect(()=>{
    if(!source||pair)return
    const escape=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!e.defaultPrevented&&!document.querySelector('dialog[open]'))cancel()
    }
    window.addEventListener('keydown',escape)
    return ()=>window.removeEventListener('keydown',escape)
  },[source,pair])
  const stale=group.some(row=>!currentEndpoint(app,row))
  return {
    cancel,
    beginMany:(keys:string[])=>{
      const rows=keys.map(key=>endpoint(app,key)).filter((a):a is Endpoint=>!!a)
      if(!rows.length||rows.length!==keys.length||new Set(rows.map(a=>a.chat.id)).size!==rows.length)return false
      cancel();start(rows)
      return true
    },
    begin:(key:string)=>{
      const selected=endpoint(app,key)
      start(selected?[selected]:[])
      warn(selected?'':l('Cannot identify this chat. Refresh and select it again.','无法确认这个会话，请刷新后重新选择。'))
    },
    label:l('Hand off','交接'),
    pick:source&&!pair?(key:string)=>{
      const to=endpoint(app,key)
      if(!to||group.some(row=>to.chat.id===row.chat.id||to.key===row.key))return warn(l('Select a different agent.','请选择另一个 Agent。'))
      if(stale)return
      review({from:source,to,others});warn('')
    }:undefined,
    banner:!source?hint&&<div className="nh-pick" role="alert">{hint}
      <button className="toolbar-button" onClick={cancel}>{l('Dismiss','关闭')}</button>
    </div>:<div className="nh-pick" role="status">
      <MousePointer2 size={15}/><strong title={group.map(a=>displayName(a.agent)).join(", ")}>A · {others.length?group.length+l(" agents"," 个 Agent"):displayName(source.agent)}</strong>
      <span>{stale?l('Source changed. Start again.','来源发生变化，请重新发起。')
        :hint||l('Select agent B on the canvas. You can switch workspaces.','请在画布上点选接收方 B，可切换工作区。')}</span>
      <button className="toolbar-button" onClick={cancel}>{l('Cancel','取消')} <kbd>Esc</kbd></button>
    </div>,
    dialog:pair&&<ReviewDialog app={app} pair={pair} close={cancel} back={()=>review(undefined)} zh={zh}/>,
  }
}
