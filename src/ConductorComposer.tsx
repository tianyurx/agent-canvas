import { useMessageModel } from './MessageModel'
import { useLanguage } from './teamLanguage'
import { requireExternal } from './projectPolicy'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { getName } from '@tauri-apps/api/app'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ArrowUpRight, Check, ChevronRight, LockKeyhole, Route, Send, TextCursorInput } from 'lucide-react'
import { revision } from './handoffs'
import type { Agent, Detail } from './types'
import './conductorComposer.css'

type Props = {
  agents:Agent[]; rescan:()=>void; agent: Agent; detail:Detail|null; draft:string; setDraft:(value:string)=>void; allowDirect:boolean
  currentDraft:()=>string; refresh:()=>void; compose:()=>void
}
type Status = { kind:'opening'|'pending'|'posted'|'manual'|'blocked'|'unknown'; text:string }
type Receipt = {state:'posted'|'unconfirmed'} | {state:'blocked';reason:string}

// Window-local status survives switching away while the desktop is posting.
// No draft text or transcript is stored here or included in preferences.
const status = new Map<string,Status>()
const draftRoutes = new Map<string,string>()
const listeners = new Set<()=>void>()
function subscribe(fn:()=>void) { listeners.add(fn); return ()=>{listeners.delete(fn)} }
function publish(id:string, value?:Status) {
  if (value) status.set(id,value)
  else status.delete(id)
  listeners.forEach(fn=>fn())
}
const held = (s?:Status) => s?.kind==='pending'||s?.kind==='opening'||s?.kind==='unknown'
const preference='canvas.conductor.send.v1'
type Mode = 'click'|'on'|'off'
function readMode():Mode {
  try {
    const value=localStorage.getItem(preference)
    return value==='on'||value==='off' ? value : 'click'
  } catch { return 'click' }
}

// A transcript can describe an earlier login failure, never current credentials.
function loginHint(detail:Detail|null) {
  if(!detail || detail.warning) return false
  for(let i=detail.events.length-1;i>=0;i--) {
    const event=detail.events[i]
    if(event.kind==='user') break
    if(event.kind==='assistant' && event.text.trim()) {
      return /^not logged in\s*[·.:\-]?\s*please run \/login[.!]?$/i.test(event.text.trim())
    }
  }
  return false
}
const uncertain:Status={kind:'unknown',text:'Delivery unconfirmed. Check this chat in Conductor before trying again.'}

export const conductorHeld=(id:string)=>held(status.get(id))
export const conductorCandidate=(agent:Agent)=>!!revision(agent,false)&&/^s:[a-f0-9-]{36}$/i.test(agent.id)
export async function conductorReady(agent:Agent){
  return conductorCandidate(agent)&&readMode()!=='off'&&
    await invoke<boolean>('conductor_access',{prompt:false}).catch(()=>false)===true
}
export function postConductor(agent:Agent,text:string,model?:string){
  const {id}=agent
  requireExternal(id)
  if((model!==undefined&&model!==agent.model)||conductorHeld(id)||!conductorCandidate(agent)||agent.status!=='idle'||text.trimStart().startsWith('/')||readMode()==='off')
    throw Error('Review this Conductor chat before sending.')
  publish(id,{kind:'pending',text:'Checking the Conductor tab and waiting for a receipt…'})
  return invoke<Receipt>('conductor_send',{id,revision:revision(agent,false),text:text.trim(),...(model===undefined?{}:{model})}).then(receipt=>{
    if(receipt?.state==='posted'){
      publish(id,{kind:'posted',text:'Sent · Recorded in this Conductor chat'})
      return 'sent' as const
    }
    if(receipt?.state==='blocked'){
      publish(id,{kind:'blocked',text:receipt.reason})
      return 'blocked' as const
    }
    publish(id,uncertain)
    return 'unknown' as const
  }).catch(()=>{publish(id,uncertain);return 'unknown' as const})
}

export function ConductorComposer({agents,rescan,agent,detail,allowDirect,draft,setDraft,currentDraft,refresh,compose}:Props) {
  const id=agent.id
  const l=useLanguage()
  const route=revision(agent,false)
  const available=allowDirect && conductorCandidate(agent)
  const selection=useMessageModel(agent,agents,true,available)
  const [failedModel,setFailedModel]=useState<string>()
  const rescanRef=useRef(rescan)
  rescanRef.current=rescan
  useEffect(()=>{
    if(selection.matches)return
    const checkHost=()=>rescanRef.current()
    window.addEventListener('focus',checkHost)
    return ()=>window.removeEventListener('focus',checkHost)
  },[selection.matches])
  const result=useSyncExternalStore(subscribe,()=>status.get(id))
  const [mode,setMode]=useState(readMode)
  const choose=(value:Mode)=>{
    try { localStorage.setItem(preference,value) } catch { /* window only */ }
    setMode(value)
  }
  const signIn=useMemo(()=>loginHint(detail),[detail])
  const generation=useRef(0)
  const [checking,setChecking]=useState(false)
  const [permission,setPermission]=useState<boolean|null>(null)
  const [settings,setSettings]=useState(false)
  const [asked,setAsked]=useState(false)
  const [appName,setAppName]=useState('')
  const [routeAtEdit,recordRoute]=useState(()=>draftRoutes.get(id)??route)
  const setRouteAtEdit=(value:string)=>{
    if(value) draftRoutes.set(id,value)
    else draftRoutes.delete(id)
    recordRoute(value)
  }
  const changed=!!draft && routeAtEdit!==route
  const active=available && mode!=='off' && permission===true
  const direct=active && agent.status==='idle'
  const idle=available && agent.status==='idle'
  const setup=idle && mode!=='off' && permission!==true
  const enterSends=direct && mode==='on'
  const busy=held(result)
  const hasText=!!draft.trim()
  const slash=draft.trimStart().startsWith('/')
  const canSend=selection.matches && direct && !changed && hasText && !busy && !slash
  const check=useCallback(async (prompt=false)=>{
    const n=++generation.current
    if(prompt) setAsked(true)
    setChecking(true)
    const ok=await invoke<boolean>('conductor_access',{prompt}).catch(()=>false)
    if(n!==generation.current) return
    setChecking(false)
    setPermission(ok===true)
  },[])
  useEffect(()=>{
    if (!available || mode==='off') {
      setPermission(null)
      setChecking(false)
      return
    }
    const recheck=()=>void check()
    recheck()
    window.addEventListener('focus',recheck)
    return ()=>{generation.current++;window.removeEventListener('focus',recheck)}
  },[available,check,mode])
  useEffect(()=>{
    if (!setup || appName) return
    // System Settings lists the requesting bundle, not the chat or the window title.
    let current=true
    getName().then(name=>{
      if (current && typeof name==='string') setAppName(name.trim())
    }).catch(()=>{ /* Older shells may not expose their display name. */ })
    return ()=>{current=false}
  },[setup,appName])

  // Apply has no message parameter. Only an exact model-only revision change
  // can rebind an existing draft. Other route changes still need review.
  async function applyModel(){
    const model=selection.model
    if(!direct||!model||!selection.valid||selection.matches||settings||held(status.get(id)))return
    if(readMode()==='off')return
    try{requireExternal(id)}
    catch(e){publish(id,{kind:'blocked',text:e instanceof Error?e.message:l('Check the project policy.','请检查项目规则。')});return}
    publish(id,{kind:'opening',text:l('Checking the Conductor model…','正在核对 Conductor 模型…')})
    try{
      const next=await invoke<string>('conductor_select_model',{id,revision:route,model})
      if(!/^[0-9a-f]{64}$/.test(next)||next===route)throw Error()
      if(!changed&&draft&&draftRoutes.get(id)===route&&currentDraft()===draft)setRouteAtEdit(next)
      setFailedModel(undefined)
    }catch{setFailedModel(model)}
    finally{publish(id);rescan()}
  }
  async function send() {
    if (settings || !canSend || held(status.get(id)) || currentDraft()!==draft) return
    try {
      if(await postConductor(agent,draft,selection.model)==='sent'){
        if(currentDraft()===draft) {draftRoutes.delete(id);setDraft('')}
        refresh()
      }
    } catch (e) { publish(id,{kind:'blocked',text:e instanceof Error?e.message:'Review this Conductor chat before sending.'}) }
  }
  async function manual(review=false) {
    if (held(status.get(id)) && !review) return
    const text=review || !selection.matches || !hasText ? '' : draft
    if (!review) publish(id,{kind:'opening',text:'Opening Conductor…'})
    try {
      if(text)requireExternal(id)
      const message=isTauri() ? await invoke<string>('handoff',{id,text})
        : text ? 'Demo only. The desktop app would copy the draft and open this chat.' : 'Demo only. The desktop app would open this chat.'
      if (!review) publish(id,{kind:'manual',text:message})
    } catch (error) {
      if (!review) publish(id,{kind:'blocked',text:String(error)})
      else publish(id,{...uncertain,text:'Could not open the chat. Check it manually in Conductor.'})
    }
  }
  const copyDraft=hasText&&selection.matches
  const manualName=copyDraft?'Copy draft and open Conductor':'Open chat in Conductor'
  const openChat=<button type="button" disabled={busy} onClick={()=>void manual()} title={manualName}>
    {copyDraft?'Copy & open':'Open chat'}<ArrowUpRight size={12}/></button>
  return <form className="draft conductor-compose" onSubmit={event=>event.preventDefault()}>
    <div className="draft-caption">
      <label htmlFor="draft-text"><TextCursorInput size={13}/>{direct||setup?'Message':'Message · draft'}</label>
      <div className="conductor-actions">
        {available && <button type="button" className="conductor-mode" aria-expanded={settings} disabled={busy}
          onClick={()=>setSettings(!settings)}>{active?'Direct send':'Send options'}<ChevronRight size={11}/></button>}
        <button type="button" className="relay-create" title="Choose where to continue this task"
          disabled={busy} onClick={compose}><Route size={13}/>Hand off</button>
      </div>
    </div>
    {available&&selection.control(busy||settings)}
    {available&&selection.valid&&!selection.matches&&<div className="conductor-option model-switch">
      <p role="status">{failedModel===selection.model
        ?l('Switch unverified. Choose this model in Conductor, then refresh.','切换未核实。请在 Conductor 选择该模型后刷新。')
        :direct?l('Changes this chat’s model in Conductor. Your draft stays here.','将更改这条 Conductor 会话的模型，草稿留在这里。')
          :l('Select the model in Conductor, then refresh.','请在 Conductor 中选择模型后刷新。')}</p>
      {direct&&<button type="button" disabled={busy||settings} onClick={()=>void applyModel()}>{l('Apply in Conductor','在 Conductor 中切换')}</button>}
      <button type="button" disabled={busy} onClick={()=>rescan()}>{l('Check model','核对模型')}</button>
    </div>}
    {settings && available && <div className="conductor-option">
      <p>Canvas checks this chat and sends in the background when possible. Conductor may briefly come forward. Normal model charges apply.</p>
      {mode==='off'?<button type="button" onClick={()=>{choose('click');setSettings(false)}}>Enable direct send</button>:<>
        {active&&<label><input type="checkbox" checked={mode==='on'}
          onChange={event=>choose(event.target.checked?'on':'click')}/>Send with Enter</label>}
        <button type="button" onClick={()=>{choose('off');setSettings(false)}}>Use drafts only</button>
      </>}
    </div>}
    {available && signIn && result?.kind!=='posted' && <p className="conductor-login">
      Last reply requested sign-in. If still needed, sign in to {agent.provider} in Conductor first.
    </p>}
    <textarea id="draft-text" aria-label="Instruction draft" maxLength={8000} readOnly={busy}
      placeholder={enterSends?'Message this chat · Shift + Enter for a new line':direct||setup?'Message this chat…':'Write a draft to send in Conductor…'}
      value={draft} onChange={event=>{
        if(!draft || !event.target.value) setRouteAtEdit(event.target.value?route:'')
        setDraft(event.target.value)
        if(!held(status.get(id))) publish(id)
      }}
      onKeyDown={event=>{
        if (event.key!=='Enter'||event.nativeEvent.isComposing||event.keyCode===229 || event.shiftKey || event.altKey) return
        if (!enterSends && !(event.metaKey||event.ctrlKey)) return
        event.preventDefault()
        if (event.repeat||busy||!hasText||settings) return
        if (enterSends) void send()
        else if(!available || mode==='off') void manual()
      }}/>
    {result?.kind==='unknown' ? <div className="conductor-review">
      <button type="button" onClick={()=>void manual(true)}>Review in Conductor</button>
      <button type="button" onClick={()=>publish(id)}>I checked the chat</button>
    </div> : setup ? <>
      <div className="conductor-row">
        {openChat}
        <button type="button" className="handoff-button" disabled={busy||checking||permission===null||settings}
          onClick={()=>void check(!asked)}>
          <LockKeyhole size={13}/>{checking||permission===null?'Checking…':asked?'Check again':'Allow Send on Mac'}
        </button>
      </div>
      <p className="conductor-help">
        {asked ? 'System Settings → Privacy & Security → Accessibility. ' : 'In Accessibility, '}
        {asked ? 'Enable' : 'enable'} only <strong>{appName || 'this copy of Canvas'}</strong>.{' '}
        {asked ? 'Return here to send.' : 'This allows control of other apps. It won’t send your draft.'}
      </p>
    </> : direct ? <>
      {changed && selection.matches && <div className="conductor-option">The destination changed. Review the selected chat. <button type="button" onClick={()=>setRouteAtEdit(route)}>Use this chat</button></div>}
      <div className="conductor-row">
        {openChat}
        <button className="handoff-button" type="button" disabled={!canSend||settings}
          title={enterSends?'Send to this Conductor chat (Enter)':'Send to this Conductor chat'} onClick={()=>void send()}>
          <Send size={13}/>{result?.kind==='pending'?'Sending…':'Send'}</button>
      </div>
      {!result && selection.matches && <p className="conductor-help">{slash?'Use Copy & open for slash commands.':
        'Sends through Conductor. Normal model charges apply.'}</p>}
    </> : <>
      <button className="handoff-button" disabled={busy} type="button" onClick={()=>void manual()}>
        <ArrowUpRight size={14}/>{result?.kind==='opening'?'Opening…':manualName}
      </button>
      {!result && available && !idle && <p className="conductor-help">Direct send is available when this chat is idle.</p>}
      {!result && allowDirect && !available && <p className="conductor-help">Direct send needs a verified chat. Refresh and reselect the session.</p>}
    </>}
    {result && <p role="status" className={'handoff-message'+(['blocked','unknown'].includes(result.kind)?' is-error':'')}>
      {result.kind==='posted' && <Check size={11}/>} {result.text}</p>}
  </form>
}
