import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { StickyNote, X } from 'lucide-react'
import { chatLanguage } from './CanvasComposer'
import { profiles } from './profileData'
import type { Space } from './types'
import { emptyNotes, fields, hasNotes, noteLimit, readNotes, saveNotes, titles, type Field, type Notes } from './noteStore'
import './workspaceTools.css'

export function useLanguage(){
  const zh=useSyncExternalStore(profiles.subscribe,chatLanguage)
  return (en:string,cn:string)=>zh?cn:en
}

export function WorkspaceDialog({title,subtitle,close,children,footer,busy=false}:{
  title:string;subtitle:string;close:()=>void;children:ReactNode;footer:ReactNode;busy?:boolean
}) {
  const ref=useRef<HTMLDialogElement>(null)
  const l=useLanguage()
  useLayoutEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close()},[])
  return <dialog className="forward-dialog ws-dialog" aria-label={title} ref={ref}
    onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <div className="forward-shell">
      <header className="forward-header"><div><h2>{title}</h2><p title={subtitle}>{subtitle}</p></div>
        <button className="icon-button" disabled={busy} aria-label={l('Close','关闭')} onClick={close}><X size={16}/></button>
      </header>
      <div className="forward-content">{children}</div>
      <footer className="forward-footer">{footer}</footer>
    </div>
  </dialog>
}
function subscribe(fn:()=>void) {
  window.addEventListener('storage',fn)
  window.addEventListener('canvas-notes',fn)
  return ()=>{window.removeEventListener('storage',fn);window.removeEventListener('canvas-notes',fn)}
}
export function NoteMark({space}:{space:Space}) {
  const l=useLanguage()
  const saved=useSyncExternalStore(subscribe,()=>{
    try{return hasNotes(readNotes(space))}catch{return false}
  })
  return saved?<StickyNote className="ws-mark" size={13} aria-label={l('Has workspace notes','有工作区便签')}/>:null
}

function Editor({space,close}:{space:Space;close:()=>void}) {
  const l=useLanguage()
  const [base]=useState(()=>{try{return readNotes(space)}catch{return null}})
  const [draft,set]=useState(base??emptyNotes())
  const [issue,warn]=useState('')
  function save(){
    if(!base)return
    try {
      if(!saveNotes(space,base,draft))return warn(l('Notes changed elsewhere. Copy your edits before reopening.','便签已在别处修改，请先复制编辑内容再重新打开。'))
      close()
    }catch{warn(l('Could not save. Keep a copy and check local storage.','保存失败，请复制内容并检查本机存储。'))}
  }
  return <WorkspaceDialog title={l('Workspace notes','工作区便签')} subtitle={[space.name,space.branch,space.id.slice(-8)].filter(Boolean).join(' · ')} close={close}
    footer={<div className="forward-actions">
      <button className="toolbar-button" onClick={close}>{l('Cancel','取消')}</button>
      <button className="handoff-button" disabled={!base} onClick={save}>{l('Save notes','保存便签')}</button>
    </div>}>
    <p className="forward-hint">{l('Only on this device. Nothing goes to Git or a model. Choose individual sections when reviewing a handoff.','仅保存在本机，不写入 Git，不发送给模型。交接预览时可逐栏勾选分享。')}</p>
    {fields.map(f=><label className="forward-field" key={f}>{l(...titles[f])}
      <textarea value={draft[f]} rows={4} readOnly={!base} maxLength={noteLimit} onChange={e=>set({...draft,[f]:e.target.value})}/>
    </label>)}
    {(!base||issue)&&<p className="forward-error" role="alert">{issue||l('Cannot read these notes. Saved data is unchanged.','无法读取便签，原记录已保留。')}</p>}
  </WorkspaceDialog>
}

export function WorkspaceNotes({space}:{space:Space}) {
  const [open,show]=useState(false)
  const l=useLanguage()
  return <><button className="toolbar-button" onClick={()=>show(true)}><StickyNote size={14}/>{l('Notes','便签')}</button>
    {open&&<Editor space={space} close={()=>show(false)}/>}</>
}

export function NotePicker({notes,chosen,select,zh,busy}:{notes:Notes;chosen:Field[];select:(value:Field[])=>void;zh:boolean;busy:boolean}) {
  if(!hasNotes(notes))return null
  return <details className="nh-files">
    <summary>{zh?'工作区便签（可选）':'Workspace notes (optional)'} · {chosen.length}</summary>
    <div>{fields.filter(f=>notes[f].trim()).map(f=><label key={f}>
      <input type="checkbox" disabled={busy} checked={chosen.includes(f)}
        onChange={e=>select(e.target.checked?[...chosen,f]:chosen.filter(k=>k!==f))}/>
      <span>{titles[f][zh?1:0]}</span><bdi>{notes[f]}</bdi>
    </label>)}</div>
  </details>
}
