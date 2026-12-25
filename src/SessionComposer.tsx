import { useMessageModel } from './MessageModel'
import { useNodeMode } from './AgentModeControl'
import { nodeMode, type ToolMode } from './agentMode'
import { chatLanguage } from './CanvasComposer'
import { CliInstall, useCliRevision } from './CliInstall'
import { requireExternal } from './projectPolicy'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Copy, Plus, Send, TextCursorInput } from 'lucide-react'
import { newIdentifier } from './identifier'
import { ActivityEvent } from './ReportChat'
import type { Agent, Detail } from './types'
import './conductorComposer.css'

type Props = {
  agents: Agent[]; agent: Agent; detail: Detail | null; draft: string; setDraft: (value: string) => void
  currentDraft: () => string; refresh: () => void; newAgent: () => void
}
type Result = { kind: 'pending' | 'sent' | 'unknown' | 'blocked'; note: string; answer?: string }
const clients: Record<string,string> = {
  codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity', muse: 'Muse Code', copilot: 'Copilot CLI',
}
// Keep pending and unconfirmed states across inspector unmounts. No disk storage.
const results = new Map<string,Result>()
const revisions = new Map<string,number>()
const listeners = new Set<() => void>()
function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }
function publish(id: string, result?: Result) {
  if (result) results.set(id,result)
  else results.delete(id)
  listeners.forEach(fn => fn())
}

export function sessionCandidate(agent:Agent){
  return isTauri() && Object.hasOwn(clients,agent.provider) && !agent.sideOf && !agent.history && agent.status!=='archived' &&
    agent.kind==='local' && agent.linked && !agent.parent && agent.id.startsWith('l:'+agent.provider+':') && !!agent.sid
}
export function sessionActive(agent:Agent, detail:Detail|null){
  return !['quiet','recent','idle'].includes(agent.status) ||
    (agent.status==='recent' && agent.provider!=='codex' && !!detail && detail.events.at(-1)?.kind!=='assistant')
}
export function sessionHeld(id:string){
  const kind=results.get(id)?.kind
  return kind==='pending'||kind==='unknown'
}
// The reply of the last turn sent from this window, while it is kept.
export const sessionReply=(id:string)=>results.get(id)?.answer??''
// Claim the same slot as the composer before navigating to another node.
export function postSession(agent:Agent,text:string,mode:ToolMode=nodeMode(agent.id,agent.provider),model?:string){
  const {id,updated,provider}=agent
  requireExternal(id)
  if(!sessionCandidate(agent)||sessionHeld(id))throw Error('Review this agent before sending.')
  publish(id,{kind:'pending',note:'Waiting for '+clients[provider]+'…'})
  return invoke<string>('session_message',{id,updated,text,token:newIdentifier(),mode,model}).then(answer=>{
    if(typeof answer!=='string')throw Error()
    publish(id,{kind:'sent',note:answer?'Replied in the original chat.':'Turn completed in the original chat.',answer})
    return 'sent' as const
  }).catch(e=>{
    const error=e as {delivery?:string;message?:string}|null
    const blocked=error?.delivery==='not_sent'
    publish(id,blocked
      ? {kind:'blocked',note:'Not sent. '+(error.message||'Check the selected chat.')}
      : {kind:'unknown',note:'Delivery unconfirmed. Check the original chat before sending again.'})
    return blocked?'blocked' as const:'unknown' as const
  })
}

export function SessionComposer({agent,agents,detail,draft,setDraft,currentDraft,refresh,newAgent}: Props) {
  const {id,updated,provider} = agent
  const {mode,control}=useNodeMode(id,provider,chatLanguage())
  const selection=useMessageModel(agent,agents)
  const client = clients[provider]
  const result = useSyncExternalStore(subscribe, () => results.get(id))
  const [note,setNote] = useState('')
  const [installed,setInstalled] = useState<boolean>()
  const cliRevision=useCliRevision()
  const [attempt,recheck] = useState(0)
  const archived = agent.history || agent.status === 'archived'
  const candidate = sessionCandidate(agent)
  useEffect(() => {
    if (!candidate) return
    let live = true
    setInstalled(undefined)
    void invoke<string[]>('runtime_detect').then(ids => {
      if (live) setInstalled(ids.includes(provider))
    }).catch(() => { if (live) setInstalled(false) })
    return () => { live = false }
  },[candidate,provider,attempt,cliRevision])

  const busy = result?.kind === 'pending'
  const uncertain = result?.kind === 'unknown'
  const revision = useSyncExternalStore(subscribe, () => revisions.get(id))
  const changed = !!draft && revision !== undefined && revision !== updated
  const active = sessionActive(agent,detail)
  const ready = !!detail && !!detail.events.length
  const direct = candidate && installed
  const enabled = direct && selection.valid && !!draft.trim() && !busy && !uncertain && !changed && !active && ready
  const acp = provider !== 'codex' && provider !== 'claude'
  const hint = archived ? 'Archived chat. A new agent starts with just your draft.'
    : agent.sideOf ? 'Use Open in Codex to continue this side chat. A new agent receives only your draft.'
    : !candidate ? 'Original chat unavailable. Copy your message or start a new agent with just your draft.'
    : installed === undefined ? 'Checking for the local client…'
    : !installed ? client + ' CLI unavailable. Copy your message or choose a new agent.'
    : active ? 'Wait for this agent to finish or respond to its request first.'
    : !ready ? 'Waiting for verified chat history. You can still copy this draft.'
    : (acp ? 'Requires the client to load this exact chat. Configured tools may run.'
      : provider === 'codex' ? 'Original Codex thread.' : 'Original Claude Code chat.')
      + ' Default CLI account. Model charges may apply.'

  async function send() {
    if (!enabled || currentDraft() !== draft || sessionHeld(id)) return
    setNote('')
    try {
      if (await postSession(agent,draft,mode,selection.model)==='sent' && currentDraft()===draft) { revisions.delete(id); setDraft('') }
    } catch(e) { setNote(e instanceof Error?e.message:'Check this chat.') } finally { refresh() }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(draft); setNote('Draft copied.') }
    catch { setNote('Clipboard unavailable. Select and copy the text manually.') }
  }

  // Some clients deliver the reply before the history file catches up.
  const answer = result?.answer
  const saved = answer && detail?.events.some(e => e.kind === 'assistant' && (e.report ?? e.text).trim() === answer.trim())
  useEffect(()=>{
    if (saved && result && results.get(id) === result) publish(id,{...result,answer:undefined})
  },[saved,id,result])
  return <form className="draft conductor-compose session-compose" onSubmit={e => e.preventDefault()}>
    <div className="draft-caption">
      <label htmlFor="session-message"><TextCursorInput size={13}/>Message</label>
      <div className="conductor-actions">
        {candidate && installed === false && <button type="button" className="conductor-mode" onClick={()=>recheck(n=>n+1)}>Check again</button>}
        {direct && <button type="button" className="conductor-mode" disabled={busy || uncertain || !draft.trim()} onClick={newAgent}>
          <Plus size={13}/>New agent</button>}
      </div>
    </div>
    {direct&&selection.control(!!uncertain||busy)}
    {direct&&control}
    <textarea id="session-message" value={draft} readOnly={busy} maxLength={8000}
      placeholder={direct ? 'Message this chat…' : 'Write a message…'}
      onChange={e => {
        const text = e.target.value
        if (!text) revisions.delete(id)
        else if (!draft) revisions.set(id,updated)
        if (!uncertain) publish(id)
        setNote(''); setDraft(text)
      }}
      onKeyDown={e => {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.nativeEvent.isComposing || e.keyCode === 229) return
        e.preventDefault()
        if (!e.repeat) void send()
      }}/>
    <div className="conductor-row">
      <button type="button" disabled={!draft.trim() || busy} onClick={()=>void copy()}><Copy size={12}/>Copy draft</button>
      {uncertain ? <button className="toolbar-button" type="button" onClick={()=>{publish(id);refresh()}}>I checked the chat</button>
        : direct && changed && !busy ? <button type="button" className="toolbar-button" onClick={()=>{
          revisions.set(id,updated); setNote('Draft kept. Review it before sending.'); publish(id)
        }}>Use updated chat</button>
        : direct ? <button type="button" className="handoff-button" disabled={!enabled} onClick={()=>void send()}>
          <Send size={13}/>{busy ? 'Sending…' : 'Send'}</button>
        : <button type="button" className="handoff-button" disabled={!draft.trim() || busy} onClick={newAgent}><Plus size={13}/>New agent</button>}
    </div>
    {candidate && installed===false && <CliInstall id={provider}/>}
    <p className="conductor-help">{direct && !busy && changed ? 'Chat updated while you were writing. Check the latest messages first.' : hint}</p>
    {result && <p role="status" className={uncertain || result.kind === 'blocked' ? 'conductor-login' : 'conductor-help'}>{result.note}</p>}
    {note && <p role="status" className="conductor-help">{note}</p>}
    {answer && !saved && <details className="conductor-option"><summary>View reply</summary>
      <ActivityEvent chat event={{kind:'assistant',text:answer,at:0,name:'',error:false}}/>
    </details>}
  </form>
}
