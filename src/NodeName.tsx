import { routeProblem, refsFor } from './projectPolicy'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Pencil, Sparkles, X } from 'lucide-react'
import { newIdentifier } from './identifier'
import { nameHint, nameKey, originalName, titlePrompt, validName } from './nodeNames'
import type { Agent, Space } from './types'

const key = 'canvas.node-names.v1'
type Subject = Agent | Space
type Excerpts = {role:string; text:string}[]
function readNames() {
  const entries: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
  if (!Array.isArray(entries) || !entries.every(r => Array.isArray(r) && r.length === 2 &&
    typeof r[0] === 'string' && validName(r[1]))) throw Error()
  return new Map<string,string>(entries as [string,string][])
}
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
let names = new Map<string,string>()
try { names = readNames() } catch { /* Keep native names if storage is unavailable. */ }
export const useNodeNames = () => useSyncExternalStore(subscribe, () => names)
export function withName<T extends Subject>(item:T, labels:Map<string,string>): T {
  const canvasName = labels.size && labels.get(nameKey(item))
  return canvasName ? {...item, canvasName} : item
}
function save(item:Subject, label:string) {
  const next = readNames()
  const id = nameKey(item)
  if (!label || label === originalName(item)) next.delete(id)
  else next.set(id, label)
  if (next.size) localStorage.setItem(key, JSON.stringify([...next]))
  else localStorage.removeItem(key)
  names = next
  listeners.forEach(fn => fn())
}

export function NodeName({item, context}: {item: Subject; context: Excerpts}) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="icon-button node-name-button" title="Edit name or suggest with AI"
      aria-label="Edit canvas name" onClick={() => setOpen(true)}><Pencil size={14}/></button>
    {open && <NameEditor key={nameKey(item)} item={item} context={context} close={() => setOpen(false)}/>}
  </>
}

function NameEditor({item, context, close}: {item:Subject; context:Excerpts; close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(item.canvasName ?? '')
  const [tags, setTags] = useState<string[]>()
  const [model, setModel] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef<{node:string;token:string} | undefined>(undefined)
  const native = isTauri()
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => {
      const job = active.current
      active.current = undefined
      if (job) void invoke('runtime_stop', job).catch(() => {})
      el.close()
    }
  }, [])

  function commit(value:string) {
    try { save(item, value); close() }
    catch { setError('Could not save this name on this device. Check local storage.') }
  }
  async function list() {
    if (tags) return
    const installed = await invoke<string[]>('ollama_models').catch(() => [])
    const allowed = installed.filter(t => /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,127}$/.test(t) && !/cloud/i.test(t))
    setTags(allowed)
    if (allowed.length === 1) setModel(allowed[0])
  }
  async function suggest() {
    if (!native || active.current || !tags?.includes(model) || !context.length) return
    const issue=routeProblem(refsFor(('title' in item?'agent:':'space:')+item.id),{harness:'ollama',model})
    if(issue)return setError(issue)
    const job = {node:'managed:' + newIdentifier(), token:newIdentifier()}
    active.current = job
    setBusy(true); setError(''); setStatus('')
    try {
      const request = {...job, harness:'ollama', model, history:[], suggestName:true, prompt:titlePrompt(context)}
      const reply = await invoke<{text:string;model:string}>('runtime_turn', {request})
      if (active.current !== job) return
      const title = reply.text.trim()
      if (reply.model !== model || !validName(title) || /[<>]|:\/\//.test(title)) throw Error()
      setDraft(title)
      setStatus('Suggested by ' + model + '. Review or edit before saving.')
    } catch {
      if (active.current === job) setError('No usable title returned. Choose a local chat model or type your own name.')
    } finally {
      if (active.current === job) { active.current = undefined; setBusy(false) }
    }
  }

  return <dialog className="artifact-dialog name-editor" aria-label="Canvas name" ref={dialog}
    onCancel={e => { e.preventDefault(); close() }}>
    <form onSubmit={e => { e.preventDefault(); if (!busy && validName(draft)) commit(draft.trim()) }}>
      <header><Pencil size={16}/>Canvas name
        <button className="icon-button" type="button" aria-label="Close name editor" onClick={close}><X size={16}/></button>
      </header>
      <p>Original · {nameHint({...item,canvasName:undefined})}</p>
      <label>Display name
        <input autoFocus maxLength={80} placeholder={originalName(item)} value={draft} disabled={busy}
          onChange={e => { setDraft(e.target.value); setError(''); setStatus('') }}/>
      </label>
      <p>Saved on this device only. The original name stays searchable.</p>
      {native && <details onToggle={e => { if (e.currentTarget.open && context.length) void list() }}>
        <summary><Sparkles size={14}/>Suggest with local AI</summary>
        {context.length ? <>
          <p>Uses only the {'title' in item ? 'recent messages' : 'recent session titles'} shown below. Select an installed Ollama chat model.</p>
          <div className="name-excerpts">{context.map((row,i) => <div key={i}><b>{row.role}</b> {row.text}</div>)}</div>
          {tags?.length ? <div className="name-model">
            <select aria-label="Local Ollama model" value={model} onChange={e => setModel(e.target.value)} disabled={busy}>
              <option value="" disabled>Choose a model</option>
              {tags.map(t => <option key={t}>{t}</option>)}
            </select>
            <button type="button" className="toolbar-button" disabled={!model || busy} onClick={suggest}>{busy ? 'Generating…' : 'Suggest name'}</button>
          </div> : <p>{tags ? 'No local models found. Start Ollama with a chat model and reopen this editor.' : 'Checking local models…'}</p>}
        </> : <p>No recent text available for this node. You can enter a name above.</p>}
      </details>}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
      <footer>
        {item.canvasName && <button className="toolbar-button" type="button" disabled={busy} onClick={() => commit('')}>Use original</button>}
        <span/>
        <button type="button" className="toolbar-button" onClick={close}>Cancel</button>
        <button type="submit" className="toolbar-button artifact-primary" disabled={busy || !validName(draft)}>Save name</button>
      </footer>
    </form>
  </dialog>
}
