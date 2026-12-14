import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ArrowUpRight, CodeXml, Copy, RefreshCw } from 'lucide-react'
import { CodeProtection } from './CodeHistory'
import { watchCode } from './codeProtection'

const native=isTauri()
const key='canvas.source-editor.v1'
type Editor={id:string;name:string}
const sample=[{id:'vscode',name:'VS Code'},{id:'cursor',name:'Cursor'},{id:'zed',name:'Zed'}]
function preference(){
  try{return native?localStorage.getItem(key):null}catch{return null}
}

// Show the exact file and destination together. Merely selecting an artifact
// must never send its address to the operating system.
export function SourceEditor({address,writers,pinned}:{address:string;writers:number;pinned:boolean}){
  const [apps,setApps]=useState<Editor[]>(native?[]:sample)
  const [choice,choose]=useState(preference)
  const [checking,setChecking]=useState(native)
  const [revision,refresh]=useState(0)
  const [sending,setSending]=useState(false)
  const [note,setNote]=useState('')
  const [problem,setProblem]=useState('')
  const active=useRef(false)
  const preferred=apps.find(e=>e.id===choice)
  const selected=preferred??apps[0]
  useEffect(()=>{
    if(!native)return
    let alive=true
    setChecking(true)
    setProblem('')
    setNote('')
    void invoke<Editor[]>('code_editors').then(apps=>{
      if(alive)setApps(apps)
    }).catch(()=>{
      if(alive){setApps([]);setProblem('Could not check installed editors. Try again or copy the path.')}
    }).finally(()=>{if(alive)setChecking(false)})
    return ()=>{alive=false}
  },[revision])
  async function edit(){
    if(!selected||checking||active.current)return
    setProblem('')
    if(!native){watchCode(address);setNote('Demo only. In the desktop app, '+selected.name+' opens the original file.');return}
    setNote('')
    active.current=true
    setSending(true)
    try {
      await invoke('edit_source',{address,editor:selected.id})
      watchCode(address)
      setNote('Open request sent to '+selected.name+'. Save changes there.')
      try{localStorage.setItem(key,selected.id)}catch{setNote('Open request sent. Could not remember this editor.')}
    } catch (e) {
      setProblem(typeof e==='string'?e:'Could not open the file. Check the path and editor.')
    } finally {
      setSending(false)
      active.current=false
    }
  }
  async function copy(){
    setProblem('')
    if(!native){setNote('Demo only. No path was copied.');return}
    try{await navigator.clipboard.writeText(address);setNote('File path copied.')}
    catch{setNote('');setProblem('Select and copy the path above.')}
  }
  return <><section className="source-editor" aria-label="Local editor">
    <div className="source-heading"><CodeXml size={15}/>Local editor
      {native&&<button className="icon-button" aria-label="Refresh editors" title="Refresh editors" disabled={checking||sending} onClick={()=>refresh(n=>n+1)}>
        <RefreshCw size={13} className={checking?'spin':''}/></button>}
    </div>
    {selected && <div className="source-choice">
      <select aria-label="Choose editor" disabled={checking||sending} value={selected.id} onChange={e=>{choose(e.target.value);setNote('');setProblem('')}}>
        {apps.map(e=><option value={e.id} key={e.id}>{e.name}</option>)}
      </select>
      <button className="toolbar-button artifact-primary" disabled={checking||sending} onClick={()=>void edit()} title={'Edit '+address+' in '+selected.name}>
        {sending?'Opening…':native?'Open in editor':'Try opening'}<ArrowUpRight size={13}/>
      </button>
    </div>}
    {checking?<p>Checking installed editors…</p>:!selected?<p>No supported editor found. Copy the path and open it in your IDE.</p>:
      <p>{native?'Save in the editor to change the original file. Canvas remembers your editor here.':'Sample editors only. The desktop app opens the original file for editing.'}</p>}
    {writers>1&&<p className="source-caution">{writers} agents recorded changes. Check for newer edits before saving.</p>}
    <button className="copy-source-path" onClick={()=>void copy()} disabled={sending}><Copy size={12}/>Copy path</button>
    {note&&<p role="status">{note}</p>}
    {problem&&<p role="alert">{problem}</p>}
  </section>
    <CodeProtection address={address} pinned={pinned}/>
  </>
}
