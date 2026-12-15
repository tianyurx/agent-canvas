import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowUpRight, ChevronDown, Copy, FolderOpen, Terminal } from 'lucide-react'
import type { Agent } from './types'
import { canHandoff } from './handoffs'
import './originalChat.css'

type Route = { id:string; label:string; mode:'thread'|'conductor'|'app' }

function original(agent:Agent, agents:Agent[], mac:boolean):Route|undefined {
  // A Claude report can have several levels of parents. Codex children with
  // their own rollout have a thread ID of their own.
  let target=agent
  const seen=new Set<string>()
  while(target.kind==='child' && !target.id.startsWith('cx:')){
    seen.add(target.id)
    const parent=agents.find(a=>a.id===target.parent && a.space===agent.space)
    if(!parent || seen.has(parent.id))return
    target=parent
  }
  const {id}=target
  const prefix=target===agent?'Open in ':'Open parent in '
  if(target.kind==='session'){
    if(mac && canHandoff(target))return {id,label:prefix+'Conductor',mode:'conductor'}
    return
  }
  if(id.startsWith('l:codex:')||id.startsWith('cx:'))return {id,label:prefix+'Codex',mode:'thread'}
  if(id.startsWith('l:claude:'))return {id,label:prefix+'Claude',mode:'thread'}
  if(!mac || target!==agent)return
  if(id.startsWith('l:antigravity:app:'))return {id,label:'Open Antigravity',mode:'app'}
  if(id.startsWith('l:antigravity:ide:'))return {id,label:'Open Antigravity IDE',mode:'app'}
  if(id.startsWith('l:vscode:'))return {id,label:'Open VS Code',mode:'app'}
}

function resumeCommand({sid,id}:Agent){
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sid))return
  if(id==='l:codex:'+sid || id==='cx:'+sid)return 'codex resume '+sid
  if(id==='l:claude:'+sid)return 'claude --resume '+sid
  if(id==='l:copilot:'+sid)return 'copilot --resume='+sid
}

export function OriginalChat({agent,agents,mac}:{agent:Agent;agents:Agent[];mac:boolean}){
  const route=original(agent,agents,mac)
  const folder=mac?'Show in Finder':'Show log folder'
  const resume=resumeCommand(agent)
  const [expanded,setExpanded]=useState(false)
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const group=useRef<HTMLDivElement>(null)
  const toggle=useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    if(!expanded)return
    const outside=(e:Event)=>{if(!group.current?.contains(e.target as Node))setExpanded(false)}
    const dismiss=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.stopPropagation();setExpanded(false);toggle.current?.focus()}
    }
    document.addEventListener('keydown',dismiss,true)
    document.addEventListener('pointerdown',outside)
    document.addEventListener('focusin',outside)
    return ()=>{
      document.removeEventListener('keydown',dismiss,true)
      document.removeEventListener('pointerdown',outside)
      document.removeEventListener('focusin',outside)
    }
  },[expanded])

  const reveal=agent.linked
  const label=route?.label ?? (reveal?folder:'Copy session ID')
  const hint=route?.mode==='app'?'Opens the app only. Use the menu for the exact session log.'
    :route?label+' · '+(route.id===agent.id?agent.title:'This subagent has no separate window.')
    :reveal?'Locate the original session log':'No separate window or log available.'
  async function run(action:'open'|'log'|'id'|'resume'){
    if(busy)return
    setBusy(true)
    setNotice('')
    setExpanded(false)
    try{
      if(action==='id'||action==='resume'){
        const text=action==='resume' ? resume : agent.sid
        if(!text)return
        await navigator.clipboard.writeText(text)
        setNotice(action==='id'?'Session ID copied.':'Resume command copied. Run it in the original project.')
        setExpanded(true)
      }else if(action==='log'){
        await invoke('open_original',{id:agent.id,reveal:true})
      }else if(route?.mode==='conductor'){
        // No draft, clipboard write, send, or handoff record.
        await invoke('handoff',{id:route.id,text:''})
      }else if(route){
        await invoke('open_original',{id:route.id,reveal:false})
      }
    }catch(error){
      setNotice(typeof error==='string' ? error : 'Could not complete the action. Check the original app.')
      setExpanded(true)
    }finally{setBusy(false)}
  }
  if(!route && !reveal && !agent.sid)return null
  return <div className="original-chat" ref={group}>
    <button type="button" title={hint} aria-busy={busy} disabled={busy}
      onClick={()=>void run(route?'open':reveal?'log':'id')}>
      {label}{route?<ArrowUpRight size={14}/>:reveal?<FolderOpen size={13}/>:<Copy size={13}/>}
    </button>
    <button type="button" aria-label="Original session options" aria-expanded={expanded} ref={toggle}
      title="Original session options" disabled={busy} onClick={()=>{setNotice('');setExpanded(!expanded)}}>
      <ChevronDown size={13}/>
    </button>
    {expanded && <div className="original-options">
      {notice && <p role="status">{notice}</p>}
      {route?.mode==='app' && <p>{hint}</p>}
      {agent.sid && <button type="button" onClick={()=>void run('id')}><Copy size={13}/>Copy session ID</button>}
      {resume && <button type="button" title={resume} onClick={()=>void run('resume')}><Terminal size={13}/>Copy resume command</button>}
      {reveal && <button type="button" onClick={()=>void run('log')}><FolderOpen size={13}/>{folder}</button>}
    </div>}
  </div>
}
