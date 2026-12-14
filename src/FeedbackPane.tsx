import { useState } from 'react'
import { ArrowUpRight, Copy, Lightbulb, Bug, CircleHelp, ShieldCheck } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'

// A draft stays in the settings dialog. Only fixed destinations can reach the opener.
const routes = {
  idea: {label:'Suggest a feature',icon:Lightbulb,where:'GitHub Ideas',path:'discussions/new?category=ideas',
    hint:'What would you like to do? How would it help?'},
  bug: {label:'Report a bug',icon:Bug,where:'GitHub Issues',path:'issues/new',
    hint:'What happened? What did you expect? Include the steps, app version and OS if useful.'},
  help: {label:'Ask a question',icon:CircleHelp,where:'GitHub Q&A',path:'discussions/new?category=q-a',
    hint:'What are you trying to do? Where did you get stuck?'},
} as const
export type FeedbackDraft = {kind:keyof typeof routes; text:string}

export function FeedbackPane({draft,change,preview}:{
  draft:FeedbackDraft; change:(value:FeedbackDraft)=>void; preview:boolean
}){
  const [notice,setNotice]=useState('')
  const [fallback,setFallback]=useState('')
  const [busy,setBusy]=useState(false)
  const route=routes[draft.kind]
  const base='https://github.com/tianyurx/agent-canvas/'
  function update(value:FeedbackDraft){
    setNotice('')
    setFallback('')
    change(value)
  }
  async function copy(){
    setBusy(true)
    try {
      await navigator.clipboard.writeText(draft.text)
      setNotice('Draft copied. Nothing sent.')
    } catch {
      setNotice('Clipboard unavailable. Select the draft and copy it manually.')
    } finally { setBusy(false) }
  }
  async function open(path:string){
    const address=base+path
    if(preview){setFallback(address);setNotice('Demo only. No website opened.');return}
    setBusy(true)
    setFallback('')
    try {
      await invoke('open_artifact',{address})
      setNotice('Browser requested. Canvas did not send your draft.')
    } catch {
      setFallback(address)
      setNotice('Could not open the browser. Open this link manually.')
    } finally { setBusy(false) }
  }
  return <div className="runtime-dialog-content hub-pane feedback-pane">
    <h3>How can we improve Canvas?</h3>
    <div className="feedback-kinds" role="group" aria-label="Feedback type">
      {(Object.keys(routes) as FeedbackDraft['kind'][]).map(kind=>{
        const {icon:Icon,label}=routes[kind]
        return <button type="button" key={kind} aria-pressed={draft.kind===kind} disabled={busy}
          onClick={()=>update({...draft,kind})}><Icon size={16} aria-hidden/>{label}</button>
      })}
    </div>
    <p>Posts on {route.where} are public. Leave out personal details, private chats, file paths and keys.</p>
    <label className="runtime-label">Your draft
      <textarea rows={5} spellCheck={false} autoComplete="off" readOnly={busy} placeholder={route.hint}
        value={draft.text} onChange={e=>update({...draft,text:e.target.value})}/>
    </label>
    <p>Closing Settings clears this draft. Canvas adds no logs or account details.</p>
    <div className="hub-actions">
      <button type="button" className="toolbar-button" disabled={!draft.text.trim()||busy} onClick={copy}><Copy size={14}/>Copy draft</button>
      <button type="button" className="toolbar-button feedback-open" disabled={busy} onClick={()=>open(route.path)}>
        {preview?'Preview':'Open'} {route.where}<ArrowUpRight size={14}/></button>
    </div>
    <p>{preview?'The demo only shows the destination.':'Paste your draft on GitHub, review it and choose whether to post.'}</p>
    <div role="status">{notice}{fallback&&<code>{fallback}</code>}</div>
    <button type="button" className="hub-link" disabled={busy} onClick={()=>open('blob/main/SECURITY.md')}>
      <ShieldCheck size={17} aria-hidden/><span><strong>Report a security issue privately</strong>
        <small>{preview?'Preview the link to':'Open'} the private reporting instructions on GitHub.</small></span><ArrowUpRight size={16}/>
    </button>
  </div>
}
