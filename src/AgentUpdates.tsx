import { useEffect, useRef, useState } from 'react'
import { getCurrentWindow, UserAttentionType } from '@tauri-apps/api/window'
import { Bell, BellOff, ChevronRight, CircleAlert, MessageCircle, X } from 'lucide-react'
import { agentKey } from './nodes'
import type { Activity, Detail } from './types'
import './agentUpdates.css'

type Mode = 'in-app' | 'quiet' | 'attention'
type Thread = {id: string; title: string; name: string; detail: Detail}
type Update = {id: string; title: string; name: string; label: string; at: number; error: boolean}
const storageKey = 'uac.managedUpdates.v1'
const time = new Intl.DateTimeFormat('en-US',{hour:'numeric', minute:'2-digit'})

function initialMode(native: boolean): Mode {
  if (native) {
    try {
      const stored = localStorage.getItem(storageKey)
      if (stored === 'attention' || stored === 'quiet') return stored
    } catch { /* In-app only if settings are unavailable. */ }
  }
  return 'in-app'
}

function useForeground() {
  const [active,set] = useState(() => document.hasFocus() && !document.hidden)
  useEffect(() => {
    const blur = () => set(false)
    const sync = () => set(document.hasFocus() && !document.hidden)
    window.addEventListener('blur',blur)
    window.addEventListener('focus',sync)
    document.addEventListener('visibilitychange',sync)
    sync()
    return () => {
      window.removeEventListener('blur',blur)
      window.removeEventListener('focus',sync)
      document.removeEventListener('visibilitychange',sync)
    }
  },[])
  return active
}

// A single informational signal per background interval. No message, title,
// session identifier or description is passed to the window manager.
async function attention(active: boolean) {
  await getCurrentWindow().requestUserAttention(active ? UserAttentionType.Informational : null)
}

export function useAgentUpdates(managed: Thread[], viewing: string | null, native: boolean) {
  const [mode, setMode] = useState<Mode>(()=>initialMode(native))
  const [queue,setQueue] = useState<Update[]>([])
  const [open,setOpen] = useState(false)
  const [storageIssue,setStorageIssue] = useState(false)
  const [attentionIssue,setAttentionIssue] = useState(false)
  const foreground = useForeground()
  const latest = useRef(new Map<string,Activity>())
  const signaled = useRef(false)

  function choose(value: Mode) {
    if (!native && value === 'attention') return
    setMode(value)
    setAttentionIssue(false)
    if (native) {
      try {
        localStorage.setItem(storageKey, value)
        setStorageIssue(false)
      } catch { setStorageIssue(true) }
    }
  }

  useEffect(() => {
    // A selected chat underneath a modal or in a background window isn't visible.
    const visible = foreground && !open && !document.querySelector('dialog[open]') ? viewing : null
    const arrived: Update[] = []
    for (const row of managed) {
      // A subsequent queued prompt may be the most recent event already.
      const event = row.detail.events.slice().reverse().find(e => e.kind === 'assistant' || e.kind === 'system')
      if (!event || latest.current.get(row.id) === event) continue
      latest.current.set(row.id,event)
      if (visible !== agentKey(row.id)) arrived.push({
        id:row.id, title:row.title, name:row.name, at:event.at, error:!!event.error,
        label:event.error ? 'Needs attention' : 'Reply ready',
      })
    }
    if (arrived.length || visible) {
      setQueue(previous => {
        const retained = previous.filter(item => agentKey(item.id) !== visible && !arrived.some(a => a.id===item.id))
        return arrived.length ? [...retained,...arrived] : retained.length===previous.length ? previous : retained
      })
    }
    if (arrived.length && !foreground && native && mode==='attention' && !signaled.current) {
      signaled.current = true
      void attention(true).catch(() => setAttentionIssue(true))
    }
  },[managed,viewing,foreground,open,native,mode])

  useEffect(() => {
    if (signaled.current && (foreground || mode!=='attention')) {
      signaled.current = false
      void attention(false).catch(() => setAttentionIssue(true))
    }
  }, [mode,foreground])

  function dismiss(id: string) { setQueue(items=>items.filter(item=>item.id!==id)) }
  return {native, queue, open, setOpen, mode, choose, dismiss, clear:()=>setQueue([]),
    storageIssue, attentionIssue, notice:mode==='quiet' || open ? undefined : queue[0]}
}

type Model = ReturnType<typeof useAgentUpdates>
export function UpdatesButton({updates}: {updates: Model}) {
  const count=updates.queue.length
  return <button className="icon-button updates-trigger" type="button" aria-label="Agent updates" aria-haspopup="dialog"
    aria-expanded={updates.open} title={count ? 'Agent updates · '+count : 'Agent updates'}
    onClick={()=>updates.setOpen(true)}>
    {updates.mode==='quiet'?<BellOff size={16}/>:<Bell size={16}/>}
    {count>0 && <span aria-label={count+' agents with updates'}>{count}</span>}
  </button>
}

export function UpdatesDialog({updates:u,visit}: {updates: Model; visit:(key:string)=>void}) {
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  const close=()=>u.setOpen(false)
  return <dialog ref={ref} className="agent-updates" aria-labelledby="updates-title"
    onCancel={event=>{event.preventDefault();close()}}>
    <header>
      <h2 id="updates-title">Agent updates</h2>
      <button className="icon-button" onClick={close} aria-label="Close updates"><X size={16}/></button>
    </header>
    <div className="updates-mode">
      <label htmlFor="updates-mode">Alerts</label>
      <select id="updates-mode" value={u.mode} onChange={event=>u.choose(event.target.value as Mode)}>
        <option value="in-app">In Canvas</option>
        <option value="quiet">Quiet · badge only</option>
        {u.native && <option value="attention">In Canvas + window alert</option>}
      </select>
    </div>
    <p>{u.mode==='attention'?'Requests attention once while Canvas is in the background. Your system controls how it appears. No message text is shared.'
      :u.mode==='quiet'?'The bell keeps a count without showing banners or requesting window alerts.'
      :'Canvas shows a banner for replies and errors from managed agents you aren’t viewing.'}</p>
    {u.storageIssue && <p role="status">This alert choice could not be saved on this device.</p>}
    {u.attentionIssue && <p role="status">The window alert could not be confirmed. Check your updates here.</p>}
    <section aria-label="Pending updates">
      <div className="updates-count"><strong>Unread · {u.queue.length}</strong>
        {u.queue.length>0 && <button onClick={u.clear}>Mark all read</button>}</div>
      <div className="updates-list">
        {!u.queue.length && <div className="updates-empty"><Bell size={20}/>You’re caught up</div>}
        {u.queue.map(item=><button key={item.id} className="update-item" onClick={()=>{
          u.dismiss(item.id); close(); visit(agentKey(item.id))
        }}>
          {item.error?<CircleAlert size={17}/>:<MessageCircle size={17}/>}
          <span><strong>{item.title}</strong><small>{item.label} · {item.name} · {item.id.slice(-8)}</small></span>
          <time dateTime={new Date(item.at).toISOString()}>{time.format(item.at)}</time>
          <ChevronRight size={15}/>
        </button>)}
      </div>
    </section>
    <p>One update per agent. Marking updates read leaves chats and handoff receipts intact.</p>
  </dialog>
}
