import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Activity, CheckCircle2, Circle, CircleAlert, CircleHelp, Clock3, Folder, GitBranch, Hourglass,
  Layers3, Moon, PanelsTopLeft, ChevronDown, ChevronRight, Archive, ListFilter } from 'lucide-react'
import type { Space,Agent } from './types'
import type { Workbenches } from './WorkbenchViews'
import type { Task, Workbench } from './workbenches'
import { cardName, displayName, nameHint, nameKey } from './nodeNames'
import { ancestorSet, buildForest, type Branch } from './layout'
import { initialLayout, layoutKey, parseLayout, sessionSignal, sidebarBuckets, sidebarChildren, states, workspaceStatus, type Layout, type Signal } from './sidebarLayout'
import { SidebarOrganizer } from './SidebarOrganizer'
import { NoteMark, useLanguage } from './WorkspaceNotes'
import './sidebarSpaces.css'

const icons={error:CircleAlert,waiting:Hourglass,working:Activity,quiet:Moon,recent:Clock3,idle:Circle,
  done:CheckCircle2,archived:Archive,unknown:CircleHelp}
const labels={error:'Error',waiting:'Waiting for input',working:'Working',quiet:'Quiet',recent:'Recent',idle:'Idle',
  done:'Done',archived:'Archived',unknown:'Unknown'}
function read(){
  try{
    const raw=localStorage.getItem(layoutKey)
    return {raw,state:parseLayout(raw),issue:''}
  }catch{return {raw:null,state:initialLayout(),issue:'Cannot read the sidebar layout. Saved settings were left untouched.'}}
}

function signals(stats:Map<Signal,number>){
  const keys=states.filter(s=>stats.has(s))
  const title=keys.map(k=>labels[k]+' · '+stats.get(k)).join(', ')||'No sessions'
  const urgent=keys.filter(k=>k==='working'||k==='waiting'||k==='error')
  const visible=urgent.length?urgent:keys.slice(0,1)
  return {title,urgent:!!urgent.length,icon:visible.length?<span title={title} className="ss-signals" aria-label={title} role="img">
    {visible.map(k=>{
      const Icon=icons[k]
      return <span key={k} data-signal={k}><Icon size={14} aria-hidden/>{(stats.get(k)!>1||visible.length>1)&&stats.get(k)}</span>
    })}
  </span>:<Folder size={15} aria-label="No sessions"/>}
}

type Props={spaces:Space[];agents:Agent[];model:Workbenches;active:string|null;
  selected:string|null;hidden:ReadonlySet<string>|null;visit:(key:string)=>void
  choose:(id:string|null)=>void;open:(item:Workbench|Task|null)=>void}
export function SidebarSpaces({spaces,agents,model,active,choose,open,selected,hidden,visit}:Props){
  const l=useLanguage()
  const [expanded,expand]=useState(()=>new Set<string>())
  const previous=useRef(selected)
  const [{state,raw,issue},load]=useState(read)
  const [editing,edit]=useState(false)
  useEffect(()=>{
    const changed=(e:StorageEvent)=>{if(!e.key||e.key===layoutKey)load(read())}
    window.addEventListener('storage',changed)
    return ()=>window.removeEventListener('storage',changed)
  },[])
  function save(next:Layout){
    try{
      if(issue&&raw==null&&localStorage.getItem(layoutKey)!=null)return
      if(localStorage.getItem(layoutKey)!==raw){load(read());return}
      const value=JSON.stringify(next)
      parseLayout(value)
      localStorage.setItem(layoutKey,value)
      load({raw:value,state:next,issue:''})
    }catch{load({state:next,raw,issue:'Layout changed for this window only. Check local storage.'})}
  }
  const {buckets,projects}=useMemo(()=>sidebarBuckets(spaces,model.boards,state),[spaces,model.boards,state])
  const available=useMemo(()=>hidden?.size?agents.filter(a=>!hidden.has(nameKey(a))):agents,[agents,hidden])
  const rows=useMemo(()=>workspaceStatus(available),[available])
  const {roots,parents}=useMemo(()=>{
    const {forest,parents}=buildForest(spaces,available)
    return {roots:new Map(forest.map(root=>[root.space.id,root])),parents}
  },[spaces,available])
  // Follow a selection made outside the sidebar once. Background updates
  // must not reopen rows the user has explicitly closed.
  useEffect(()=>{
    if(previous.current===selected)return
    previous.current=selected
    if(!selected||(!parents.has(selected)&&!selected.startsWith('space:')))return
    const path=ancestorSet(selected,parents)
    expand(current=>[...path].every(key=>current.has(key))?current:new Set([...current,...path]))
  },[selected,parents])

  function toggle(key:string,show=!expanded.has(key)){
    expand(current=>{
      const next=new Set(current)
      if(show)next.add(key)
      else next.delete(key)
      return next
    })
  }
  function chevron(branch:Branch,label:string){
    if(!branch.children.length)return <span className="ss-indent" aria-hidden/>
    const show=expanded.has(branch.key)
    return <button type="button" className="ss-chevron" aria-expanded={show}
      aria-label={(show?l('Collapse children of ','收起子节点 · '):l('Expand children of ','展开子节点 · '))+label}
      onClick={()=>toggle(branch.key)}>
      {show?<ChevronDown size={13}/>:<ChevronRight size={13}/>}
    </button>
  }
  function navigate(e:KeyboardEvent<HTMLButtonElement>,branch:Branch){
    if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||!['ArrowLeft','ArrowRight'].includes(e.key))return
    e.preventDefault()
    e.stopPropagation()
    const right=e.key==='ArrowRight'
    if(branch.children.length&&expanded.has(branch.key)!==right)return toggle(branch.key,right)
    const target=right?branch.children[0]?.key:parents.get(branch.key)
    if(target)e.currentTarget.closest('.ss-tree')?.querySelector<HTMLButtonElement>('[data-tree-key="'+CSS.escape(target)+'"]')?.focus()
  }
  function childRow(branch:Branch,depth:number){
    const agent=branch.agent!
    const label=cardName(agent)
    const count=branch.children.length
    const status=sessionSignal(agent)
    const current=selected===branch.key
    return <div key={branch.key} className="ss-entry ss-child"
      style={{paddingLeft:Math.min(depth,5)*12}} data-depth={depth}>
      {chevron(branch,label)}
      <button type="button" className="ss-agent" data-tree-key={branch.key} aria-current={current?'true':undefined}
        aria-expanded={count?expanded.has(branch.key):undefined}
        title={[nameHint(agent),agent.provider,labels[status],agent.sid.slice(-6)].filter(Boolean).join(' · ')}
        onKeyDown={e=>navigate(e,branch)}
        onClick={()=>{
          if(count)toggle(branch.key,!current||!expanded.has(branch.key))
          visit(branch.key)
        }}>
        <span className={'status-dot status-'+status} role="img" aria-label={labels[status]}/>
        <span className="ss-agent-name">{label}</span>
        {!!count&&<span className="ss-count">{count}</span>}
      </button>
    </div>
  }
  const all=active===null&&!model.active&&!model.home
  const projectButton=(board:Workbench)=><button key={board.id} className="project-open" aria-pressed={model.active?.id===board.id}
    title={'Open workbench · '+board.name} aria-label={'Open workbench '+board.name} onClick={()=>open(board)}>
    <span>{board.name}</span><GitBranch size={13}/>{board.refs.length}
  </button>
  return <>
    <div className="sidebar-heading ss-heading">Workspaces <span>{spaces.length}</span>
      <button title="Organize sidebar · group and reorder" aria-label="Organize sidebar" onClick={()=>edit(true)}>
        <ListFilter size={13}/>Organize</button>
    </div>
    {issue&&<p role="alert" className="ss-issue">{issue}</p>}
    <button className={'space-button all-spaces '+(all?'is-current':'')} aria-pressed={all} onClick={()=>choose(null)}>
      <Layers3 size={16} strokeWidth={1.75}/><span>All workspaces</span><span className="space-count">{available.length+spaces.length+projects.length}</span>
    </button>
    {buckets.map(({id,name,manual,spaces:members,projects:links})=>{
      const closed=state.closed.includes(id)
      const project=links.length===1&&links[0].id===id?links[0]:undefined
      const summary=new Map<Signal,number>()
      if(closed)for(const s of members)rows.get(s.id)?.forEach((n,k)=>summary.set(k,(summary.get(k)??0)+n))
      const badge=signals(summary)
      return <section className="space-group" key={id}>
        <div className={'project-header'+(!project?' ss-label':'')+(closed&&badge.urgent?' ss-summary':'')}>
          <button className="group-label" aria-expanded={!closed} aria-label={(closed?'Expand ':'Collapse ')+name}
            onClick={()=>save({...state,closed:closed?state.closed.filter(k=>k!==id):[...state.closed,id]})}>
            {closed?<ChevronRight size={13}/>:<ChevronDown size={13}/>}
            {manual&&<PanelsTopLeft size={12}/>}
            {!project&&<span title={name}>{name}</span>}
          </button>
          {project&&projectButton(project)}
          {closed&&badge.urgent&&badge.icon}
        </div>
        {!closed&&<>
          {!project&&links.map(projectButton)}
          {members.map(space=>{
            const stats=rows.get(space.id)??new Map<Signal,number>()
            const {title,icon}=signals(stats)
            const root=roots.get(space.id)!
            const count=root.children.length
            const show=expanded.has(root.key)
            const current=active===space.id
            return <div key={space.id} className="ss-tree">
              <div className="ss-entry">
                {chevron(root,displayName(space))}
                <button type="button" className={'space-button ss-row '+(current?'is-current':'')}
                  aria-pressed={current} aria-expanded={count?show:undefined} data-tree-key={root.key}
                  title={[nameHint(space),space.branch,title].filter(Boolean).join(' · ')}
                  onKeyDown={e=>navigate(e,root)}
                  onClick={()=>{if(count)toggle(root.key,!current||!show);choose(space.id)}}>
                  {icon}<span>{displayName(space)}</span><NoteMark space={space}/><span className="space-count">{count}</span>
                </button>
              </div>
              {show&&sidebarChildren(root,expanded).map(({branch,depth})=>childRow(branch,depth))}
            </div>
          })}
          {!members.length&&<button className="ss-empty" onClick={()=>edit(true)}>Add workspaces</button>}
        </>}
      </section>
    })}
    {editing&&<SidebarOrganizer state={state} save={save} issue={issue} buckets={buckets} projects={projects} close={()=>edit(false)}/>}
  </>
}
