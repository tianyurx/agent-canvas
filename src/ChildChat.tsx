import { useRef, useState, useSyncExternalStore } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { ChevronDown, CornerUpLeft, MessageCircle, Quote, Send } from 'lucide-react'
import { chatLanguage } from './CanvasComposer'
import { useMainAgent, type AgentDefaults } from './MainAgent'
import { profiles } from './profileData'
import { displayName } from './nodeNames'
import { replyCitations } from './replyCitations'
import type { Agent, Detail } from './types'
import type { Setup } from './runtime'
import { useNodeMode } from './AgentModeControl'
import './childChat.css'

type Props = {
  agent:Agent; detail:Detail|null; defaults:AgentDefaults
  draft:string; setDraft:(value:string)=>void
  start:(setup:Setup)=>void; parent?:()=>void
}

export function ChildChat({agent,detail,defaults,draft,setDraft,start,parent}:Props) {
  const zh=useSyncExternalStore(profiles.subscribe,chatLanguage)
  const l=(en:string,cn:string)=>zh?cn:en
  const model=useMainAgent(true,zh,defaults,undefined,'chat',agent.provider)
  const {mode,control}=useNodeMode('child-draft:'+agent.id,model.harness,zh,true)
  const setup={...model.setup('Canvas chat · '+displayName(agent)),initialMode:mode}
  const different=model.harness&&model.harness!==agent.provider.toLowerCase()
  const [config,configure]=useState(false)
  const [error,warn]=useState('')
  const input=useRef<HTMLTextAreaElement>(null)
  const last=detail?.events.slice().reverse().find(e=>e.kind==='user'||e.kind==='assistant'||e.error)
  const taskOnly=last?.kind==='user'&&!/^\s*</.test(last.text)
  const canQuote=(last?.kind==='assistant'||taskOnly)&&!last.error&&!!(last.report??last.text).trim()
  const ready=model.ready&&!!draft.trim()&&draft.length<=8000
  const run=(fn:()=>void)=>{
    warn('')
    try { fn() } catch(e) { warn(e instanceof Error?e.message:String(e)) }
  }
  function quote(){
    if(!canQuote)return
    const raw=last.report??last.text
    const chars=Array.from((replyCitations(raw)?.copy??raw).trim().slice(0,4002))
    const text=chars.slice(0,2000).join('')+(chars.length>2000?'…':'')
    const excerpt=text.split(/\r?\n/).map(line=>'> '+line).join('\n')
    const next=(draft?draft+'\n\n':'')+excerpt+'\n\n'
    if(next.length>8000)return warn(l('Shorten the draft before adding a quote.','请先缩短草稿，再加入引用。'))
    warn('')
    setDraft(next)
    input.current?.focus()
    requestAnimationFrame(()=>{
      const box=input.current
      if(box?.value===next){
        box.setSelectionRange(next.length,next.length)
        box.scrollTop=box.scrollHeight
      }
    })
  }
  return <form className="draft conductor-compose session-compose child-chat" onSubmit={e=>e.preventDefault()}>
    <div className="draft-caption">
      <label htmlFor="child-message"><MessageCircle size={14}/>{l('Message','消息')} · Canvas chat</label>
      <button type="button" className="scope-route" aria-expanded={config||!model.ready} title={model.route}
        onClick={()=>configure(!config)}><span>{model.route}</span><ChevronDown size={13}/></button>
    </div>
    {(config||!model.ready)&&<div className="scope-settings">{model.fields}</div>}
    {different&&<p className="child-route-notice">{l('Different client','不同客户端')} · {agent.provider} → {model.client}</p>}
    {model.harness&&control}
    <textarea id="child-message" ref={input} maxLength={8000} value={draft}
      className={draft.split('\n',3).length>2?'child-multiline':undefined}
      placeholder={l('Ask this subagent a follow-up…','继续询问这个子 Agent…')}
      onChange={e=>{warn('');setDraft(e.target.value)}}
      onKeyDown={e=>{
        if(e.key!=='Enter'||!(e.ctrlKey||e.metaKey)||e.shiftKey||e.altKey||e.nativeEvent.isComposing||e.keyCode===229)return
        e.preventDefault()
        if(ready&&!e.repeat)run(()=>start(setup))
      }}/>
    <div className="conductor-row">
      <div className="child-options">
        {canQuote&&<button type="button" onClick={quote}><Quote size={12}/>{taskOnly?l('Quote task','引用任务'):l('Quote reply','引用回复')}</button>}
        {parent&&<button type="button" onClick={()=>run(parent)}><CornerUpLeft size={13}/>{l('Message parent','转到父对话')}</button>}
      </div>
      <button type="button" className="handoff-button" aria-keyshortcuts="Meta+Enter Control+Enter"
        disabled={!ready} onClick={()=>run(()=>start(setup))}><Send size={13}/>{l('Send','发送')}</button>
    </div>
    <p className="conductor-help">{l('New chat. Only the draft is sent. The original subagent and its history stay separate.',
      '这里会新开对话。仅发送草稿，不会自动带上原子节点的历史。')}{' '}
      {!isTauri()?l('Demo only.','仅演示。'):setup.harness==='ollama'?l('Local model.','本机模型。'):l('Uses your model quota.','消耗你的模型额度。')}</p>
    {error&&<p role="alert" className="conductor-login">{error}</p>}
  </form>
}
