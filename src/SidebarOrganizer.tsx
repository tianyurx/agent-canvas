import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, GripVertical, Pencil, Plus, RotateCcw, Ungroup, X } from 'lucide-react'
import { drag } from 'd3-drag'
import { select } from 'd3-selection'
import { displayName } from './nodeNames'
import { newIdentifier } from './identifier'
import { assignProject, assignSpace, dissolve, move, spaceRef, validLabel, type Bucket, type Layout } from './sidebarLayout'
import type { Workbench } from './workbenches'

type Props={state:Layout;save:(state:Layout)=>void;buckets:Bucket[];projects:Workbench[];close:()=>void;issue:string}
type Reorder={id:string;scope:string;siblings:string[];name:string;change:(from:string,to:string)=>void}

function Controls({id,scope,siblings,name,change}:Reorder){
  const grip=useRef<HTMLSpanElement>(null)
  const index=siblings.indexOf(id)
  const latest=useRef(change)
  useLayoutEffect(()=>{latest.current=change})
  useLayoutEffect(()=>{
    const el=grip.current!
    const root=el.closest('.so-scroll')!
    let marked:HTMLElement|null=null
    const clear=()=>{marked?.removeAttribute('data-drop');marked=null}
    const behavior=drag<HTMLSpanElement,unknown>().container(()=>root as HTMLElement)
      .on('start',()=>el.classList.add('is-dragging'))
      .on('drag',event=>{
        const e=event.sourceEvent.changedTouches?.[0]??event.sourceEvent
        const hit=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-sort-id]')
        clear()
        if(hit&&root.contains(hit)&&hit.dataset.sortScope===scope&&hit.dataset.sortId!==id){
          marked=hit
          hit.dataset.drop=el.compareDocumentPosition(hit)&Node.DOCUMENT_POSITION_FOLLOWING?'after':'before'
        }
        const bounds=root.getBoundingClientRect()
        if(e.clientY<bounds.top+25)root.scrollTop-=12
        if(e.clientY>bounds.bottom-25)root.scrollTop+=12
      }).on('end',()=>{
        const target=marked?.dataset.sortId
        clear();el.classList.remove('is-dragging')
        if(el.isConnected&&target)latest.current(id,target)
      })
    select(el).call(behavior)
    return ()=>{clear();select(el).on('.drag',null)}
  },[scope,id])
  return <div className="so-controls">
    <span className="so-grip" title={'Drag to reorder '+name} ref={grip}><GripVertical size={16}/></span>
    <button type="button" aria-label={'Move '+name+' up'} disabled={index<=0} onClick={()=>change(id,siblings[index-1])}><ArrowUp size={13}/></button>
    <button type="button" aria-label={'Move '+name+' down'} disabled={index>=siblings.length-1} onClick={()=>change(id,siblings[index+1])}><ArrowDown size={13}/></button>
  </div>
}

export function SidebarOrganizer({state,save,buckets,projects,close,issue}:Props){
  const dialog=useRef<HTMLDialogElement>(null)
  const [edit,rename]=useState('')
  const [name,type]=useState('')
  const [remove,request]=useState('')
  const [error,warn]=useState('')
  const input=useRef<HTMLInputElement>(null)
  useLayoutEffect(()=>{const el=dialog.current!;el.showModal();return()=>el.close()},[])
  const order=buckets.map(b=>b.id)
  const projectNames=new Map(projects.map(p=>[p.id,p.name]))
  const exceptions=new Set<string>()
  for(const b of buckets)for(const s of b.spaces)
    if(s.repository&&Object.hasOwn(state.placements,spaceRef(s)))exceptions.add(s.repository)
  function reset(){type('');rename('');warn('');request('')}
  function update(){
    const label=name.trim()
    if(!validLabel(label)||state.groups.some(g=>g.id!==edit&&g.name.toLowerCase()===label.toLowerCase())){
      warn('Use a unique group name of 1–60 characters.');return
    }
    if(edit)save({...state,groups:state.groups.map(g=>g.id===edit?{...g,name:label}:g)})
    else{
      const group={name:label,id:'custom:'+newIdentifier()}
      save({...state,groups:[...state.groups,group],order:[group.id,...state.order]})
    }
    reset()
  }
  function choice(title:string,value:string,change:(v:string)=>void,project=false,mixed=false){
    return <select aria-label={title} value={mixed?'mixed':value} onChange={e=>change(e.target.value)}>
      {mixed&&<option value="mixed" disabled>{state.groups.find(g=>g.id===value)?.name??'Automatic'} · exceptions</option>}
      <option value="">{project?'Automatic':'Ungrouped'}</option>
      {state.groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
    </select>
  }
  return <dialog className="so-dialog" ref={dialog} aria-labelledby="so-title" onCancel={e=>{e.preventDefault();close()}}>
    <header><div><h2 id="so-title">Organize sidebar</h2><p>Local to Canvas. Moving a project includes all its workspaces, including future ones.</p></div>
      <button type="button" className="icon-button" aria-label="Close organizer" onClick={close}><X size={16}/></button></header>
    <form onSubmit={e=>{e.preventDefault();update()}}>
      <input ref={input} aria-label="Group name" maxLength={60} placeholder={edit?'Rename group':'New group name'}
        value={name} onChange={e=>{type(e.target.value);warn('')}}/>
      <button className="toolbar-button" disabled={!name.trim()||(!edit&&state.groups.length>=100)}>
        {edit?<Check size={14}/>:<Plus size={14}/>}{edit?'Save name':'Create group'}</button>
      {edit&&<button type="button" className="toolbar-button" onClick={reset}>Cancel</button>}
    </form>
    {(issue||error)&&<p role="alert">{issue||error}</p>}
    <div className="so-scroll">
      {!!projects.length&&<section className="so-projects"><h3>Whole projects</h3>
        {projects.map(project=><div className="so-line" key={project.id}>
          <strong>{project.name}</strong><small>{project.members.size} workspaces</small>
          {choice('Project group for '+project.name,state.projects[project.id]??'',id=>save(assignProject(state,project.id,id)),true,exceptions.has(project.id))}
        </div>)}</section>}
      <h3>Groups &amp; workspaces</h3>
      <p>Drag the handles or use the arrows to reorder. Use a menu to change groups.</p>
      {buckets.map(bucket=>{
        const {id,name:title}=bucket
        const ids=bucket.spaces.map(spaceRef)
        return <section className="so-bucket" key={id}>
          <div className="so-line so-head" data-sort-id={id} data-sort-scope="groups">
            <Controls id={id} name={title} siblings={order} scope="groups"
              change={(a,b)=>save({...state,order:move(state.order,order,a,b)})}/>
            <strong>{title}</strong><small>{bucket.manual?'Custom':'Automatic'} · {ids.length}</small>
            {bucket.manual&&(remove===id?<><button className="toolbar-button" onClick={()=>{save(dissolve(state,id));reset()}}>Dissolve group</button>
              <button className="toolbar-button" onClick={reset}>Cancel</button></>:<>
              <button className="icon-button" aria-label={'Rename '+title} title="Rename group" onClick={()=>{
                reset();rename(id);type(title);input.current?.focus();input.current?.select()
              }}><Pencil size={14}/></button>
              <button className="icon-button" aria-label={'Dissolve '+title} title="Dissolve group · keep every workspace and task"
                onClick={()=>{reset();request(id)}}><Ungroup size={15}/></button></>)}
          </div>
          {bucket.spaces.map(space=>{
            const key=spaceRef(space),label=displayName(space)
            const note=[projectNames.get(space.repository??'')??space.project,space.branch].filter(Boolean).join(' · ')
            return <div key={key} className="so-line so-space" data-sort-id={key} data-sort-scope={id}>
              <Controls id={key} scope={id} name={label} siblings={ids}
                change={(a,b)=>save({...state,spaceOrder:move(state.spaceOrder,ids,a,b)})}/>
              <div title={note}><strong>{label}</strong><small>{note}</small></div>
              {choice('Workspace group for '+label,bucket.manual?id:'',target=>save(assignSpace(state,space,target)))}
            </div>
          })}
          {!ids.length&&<p>Choose this group in a project or workspace menu.</p>}
        </section>
      })}
    </div>
    <footer><label><input type="checkbox" checked={state.flat} onChange={e=>save({...state,flat:e.target.checked})}/>One list for ungrouped workspaces</label>
      <button type="button" className="toolbar-button" onClick={()=>save({...state,order:[],spaceOrder:[]})}><RotateCcw size={13}/>Reset order</button>
      <button type="button" className="toolbar-button" onClick={close}>Done</button>
    </footer>
  </dialog>
}
