import { useEffect, useMemo, useState } from 'react'
import { Activity, CheckCircle2, Circle, CircleAlert, CircleHelp, Clock3, Folder, GitBranch, Hourglass,
  Layers3, Moon, PanelsTopLeft, ChevronDown, ChevronRight, Archive, ListFilter } from 'lucide-react'
import type { Space,Agent } from './types'
import type { Workbenches } from './WorkbenchViews'
import type { Task, Workbench } from './workbenches'
import { displayName, nameHint } from './nodeNames'
import { initialLayout, layoutKey, parseLayout, sidebarBuckets, states, workspaceStatus, type Layout, type Signal } from './sidebarLayout'
import { SidebarOrganizer } from './SidebarOrganizer'
import { NoteMark } from './WorkspaceNotes'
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
  choose:(id:string|null)=>void;open:(item:Workbench|Task|null)=>void}
export function SidebarSpaces({spaces,agents,model,active,choose,open}:Props){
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
  const rows=useMemo(()=>workspaceStatus(agents),[agents])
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
      <Layers3 size={16} strokeWidth={1.75}/><span>All workspaces</span><span className="space-count">{agents.length+spaces.length+projects.length}</span>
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
            const count=[...stats.values()].reduce((sum,n)=>sum+n,0)
            return <button key={space.id} className={'space-button ss-row '+(active===space.id?'is-current':'')}
              aria-pressed={active===space.id} title={[nameHint(space),space.branch,title].filter(Boolean).join(' · ')} onClick={()=>choose(space.id)}>
              {icon}<span>{displayName(space)}</span><NoteMark space={space}/><span className="space-count">{1+count}</span>
            </button>
          })}
          {!members.length&&<button className="ss-empty" onClick={()=>edit(true)}>Add workspaces</button>}
        </>}
      </section>
    })}
    {editing&&<SidebarOrganizer state={state} save={save} issue={issue} buckets={buckets} projects={projects} close={()=>edit(false)}/>}
  </>
}
