import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { BellRing } from 'lucide-react'
import type { Question } from './questionInbox'
import messages from './alertMessages.json' with {type:'json'}

type Provider = 'telegram' | 'discord'
const labels = {
  question:'Questions and approvals',error:'Runs needing attention',reply:'New replies',
  due:'Playbook reminders',ready:'Playbook results ready for review',accepted:'Playbook results you accept',
}
type Kind = keyof typeof labels
const defaults:Kind[]=['question','error']
type Connection = {provider:Provider; ticket:string; enabled:Kind[]}
type Target = {provider:'telegram';secret:string;chat:string} | {provider:'discord';secret:string}

// The Settings panel can close while a test is pending. Keep only its ticket, never
// a token or recipient, in the component tree. Native state checks event consent too.
export function usePushAlerts(native:boolean, questions:Question[]){
  const current=useRef<Connection|null>(null)
  const [route,setRoute]=useState<Connection|null>(null)
  const [pending,setPending]=useState(false)
  const [problem,setProblem]=useState('')
  const [last,setLast]=useState('')
  const busy=useRef(false)
  const change=(value:Connection|null)=>{current.current=value;setRoute(value)}
  async function configure(action:()=>Promise<void>,failure:string){
    if(busy.current)return
    busy.current=true
    setPending(true)
    setProblem('')
    setLast('')
    try{await action()}catch{setProblem(failure)}
    finally{busy.current=false;setPending(false)}
  }
  const test=(destination:Target)=>configure(async()=>{
    if(current.current)return
    const ticket=native?await invoke<string>('alert_test',{destination}):'preview'
    if(!ticket)throw Error()
    change({provider:destination.provider,ticket,enabled:[]})
  },'Test unconfirmed. Check the destination and credentials before trying again. No automatic retry.')
  const enable=(enabled:Kind[])=>configure(async()=>{
    const value=current.current
    if(!value||value.enabled.length||!enabled.length)return
    if(native)await invoke('alert_enable',{ticket:value.ticket,events:enabled})
    change({...value,enabled})
  },'Could not enable alerts. Disconnect and test again.')
  const disconnect=()=>configure(async()=>{
    // Stop accepting events before making the call. Keep a way to retry removal.
    if(current.current)change({...current.current,enabled:[]})
    if(native)await invoke('alert_disconnect')
    change(null)
  },'Could not clear the destination. Disconnect again or quit Canvas.')

  const notify=useCallback((event:Kind)=>{
    const active=current.current
    if(!native||!active?.enabled.includes(event))return
    void invoke<boolean>('alert_send',{ticket:active.ticket,event}).then(accepted=>{
      if(active!==current.current)return
      setLast(accepted?'Provider accepted an alert. Read status is unknown.':'Similar alerts grouped within 30 seconds.')
    }).catch(()=>{
      if(active!==current.current)return
      change({...active,enabled:[]})
      setLast('')
      setProblem('Delivery unconfirmed. Alerts paused. Disconnect and test again. Check Canvas for updates.')
    })
  },[native])

  // Track withdrawn questions by their opaque identity until expiry. Polling,
  // reconnects and turning on a destination do not replay earlier requests.
  const seen=useRef(new Map<string,number>())
  useEffect(()=>{
    const now=Date.now()
    for(const [key,expiry] of seen.current)if(expiry<=now)seen.current.delete(key)
    let fresh=false
    for(const q of questions){
      if(q.expiresAt<=now)continue
      const key=JSON.stringify([q.node,q.harness,q.id,q.expiresAt])
      if(!seen.current.has(key)){seen.current.set(key,q.expiresAt);fresh=true}
    }
    if(fresh)notify('question')
  },[questions,notify])
  return {native,route,pending,problem,last,test,enable,disconnect,notify}
}

export function PushAlerts({push:p}:{push:ReturnType<typeof usePushAlerts>}){
  const [provider,choose]=useState<Provider>(p.route?.provider??'telegram')
  const [kinds,select]=useState<Kind[]>(defaults)
  const secret=useRef<HTMLInputElement>(null)
  const chat=useRef<HTMLInputElement>(null)
  const [hint,report]=useState('')
  const enabled=p.route?.enabled??[]
  const on=enabled.length>0
  const name=(p.route?.provider??provider)==='telegram'?'Telegram':'Discord'
  const blocked=!!p.route&&!!p.problem
  function test(){
    const key=secret.current?.value.trim()??''
    const id=chat.current?.value.trim()??''
    if(p.native&&(!key||provider==='telegram'&&!id)){
      report(provider==='telegram'?'Enter the bot token and private chat ID.':'Enter a Discord webhook URL.')
      return
    }
    report('')
    if(secret.current)secret.current.value=''
    if(chat.current)chat.current.value=''
    void p.test(provider==='telegram'?{provider,secret:key,chat:id}:{provider,secret:key})
  }
  return <details className="push-alerts" open={!!p.route||!!p.problem||!p.native}>
    <summary><BellRing size={15}/>Telegram &amp; Discord <small>{!p.native?'Offline preview':on?name+' · On':p.route?'Paused':'Off'}</small></summary>
    <p>{p.native?'One destination until you quit Canvas.':'Simulation only. No credentials or messages leave this preview.'} Only status and timing are shared. No task titles, code or chat text.</p>
    {!p.route&&<>
      <label className="runtime-label">Send alerts to
        <select value={provider} disabled={p.pending} onChange={e=>{choose(e.target.value as Provider);report('')}}>
          <option value="telegram">Telegram · private chat</option><option value="discord">Discord · channel</option>
        </select>
      </label>
      {p.native&&<div key={provider} className="push-credentials" onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}>
        <p>{provider==='telegram'?'Create a bot with @BotFather and start a private chat with it. Use your numeric chat ID.':'Use a dedicated incoming webhook. Everyone in that channel can see alerts.'}</p>
        <label className="runtime-label">{provider==='telegram'?'Bot token':'Discord webhook URL'}
          <input ref={secret} type="password" autoComplete="off" maxLength={220} disabled={p.pending}/>
        </label>
        {provider==='telegram'&&<label className="runtime-label">Private chat ID
          <input ref={chat} type="password" inputMode="numeric" autoComplete="off" maxLength={16} disabled={p.pending}/>
        </label>}
      </div>}
      <small>Test message</small><blockquote>{messages.test}</blockquote>
      <button type="button" disabled={p.pending} className="toolbar-button" onClick={test}>{p.native?'Send test to '+name:'Simulate test'}</button>
    </>}
    {p.route&&!blocked&&<>
      {!on&&<p>Check that the test reached the intended {name} destination. Enable only if you received it.</p>}
      <fieldset disabled={on||p.pending}>
        <legend>{on?'Enabled for this session':'Choose alerts'}</legend>
        {(Object.keys(labels) as Kind[]).map(k=><label className="hub-toggle" key={k}>
          <input type="checkbox" checked={(on?enabled:kinds).includes(k)} onChange={e=>select(e.target.checked?[...kinds,k]:kinds.filter(v=>v!==k))}/>
          {labels[k]}</label>)}
      </fieldset>
      {(on?enabled:kinds).includes('due')&&<p>Reminders tell you when a playbook is due. Check Canvas to see if it ran.</p>}
      <p>Quiet mode only affects local alerts. Similar alerts are grouped for 30 seconds. Remote workers have their own settings.</p>
    </>}
    {p.route&&<div className="push-actions">
      {!on&&!blocked&&<button type="button" className="handoff-button" disabled={!kinds.length||p.pending} onClick={()=>void p.enable(kinds)}>
        {p.native?'Received · Enable '+name:'Simulate enabling '+name}</button>}
      <button type="button" className="toolbar-button" disabled={p.pending} onClick={()=>{select(defaults);void p.disconnect()}}>Disconnect</button>
      {on&&<small>Disconnect stops future alerts. An alert already in transit may still arrive.</small>}
    </div>}
    {p.pending&&<p role="status">Checking…</p>}
    {p.last&&<p role="status">{p.last}</p>}
    {(hint||p.problem)&&<p className="runtime-error" role="alert">{hint||p.problem}</p>}
  </details>
}
