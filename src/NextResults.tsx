import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, ArrowUpRight, ChevronRight, FileText, GitFork, Search } from 'lucide-react'
import type { Activity, Detail } from './types'
import type { NextTask } from './nextTasks'
import { displayName, nameHint } from './nodeNames'
import { spaceKey } from './nodes'
import type { Artifact } from './artifacts'
import { ArtifactMark, type useArtifacts } from './ArtifactViews'
import { ActivityEvent, Deliverables, ReportResources, WorkGroup } from './ReportChat'

type Library=ReturnType<typeof useArtifacts>
type Reader={library:Library;visit:(key:string)=>void;detail:(id:string)=>Promise<Detail>}
type View='overview'|'children'|'files'|'assign'
export const taskName=(t:NextTask)=>displayName(t.agent)||'Untitled session'

// This index only joins existing task metadata. Opening a long list should
// never trigger a transcript read per row or cross a workspace boundary.
export function taskIndex(rows:NextTask[], files:Artifact[]) {
  const parents=new Map(rows.map(row=>[row.agent.id,row]))
  const groups=new Map<string,NextTask[]>()
  for(const row of rows) {
    const parent=row.agent.parent && parents.get(row.agent.parent)
    if(!parent || parent===row || parent.space.id!==row.space.id) continue
    const group=groups.get(parent.key)??[]
    group.push(row)
    groups.set(parent.key,group)
  }
  const links=new Map<string,Artifact[]>()
  for(const file of files) for(const {key} of file.links){
    const list=links.get(key)??[]
    list.push(file)
    links.set(key,list)
  }
  return {groups,links}
}

function Latest({row,reader,files,more}:{row:NextTask;reader:Reader;files:Artifact[];more:()=>void}) {
  const [result,set]=useState<Detail|null>()
  const load=useRef(reader.detail)
  useEffect(()=>{
    let active=true
    const read=load.current
    void read(row.agent.id).then(d=>{if(active)set(d)},()=>{if(active)set(null)})
    return ()=>{active=false}
  },[row.agent.id])
  // A previous turn's answer must never masquerade as an answer to a new request.
  const {reply,tools}=useMemo(()=>{
    const tools:Activity[]=[]
    let reply:Activity|undefined
    if(result && !result.warning) for(let i=result.events.length-1;i>=0;i--){
      const event=result.events[i]
      if(event.kind==='user' && !/^\s*<task-notification>/.test(event.text)) break
      if(event.kind==='assistant' && !reply && (event.report??event.text).trim()) reply=event
      if(event.kind==='tool'||event.kind==='result') tools.push(event)
    }
    return {reply,tools:tools.reverse()}
  },[result])
  return <ReportResources.Provider value={{library:reader.library,files,visit:reader.visit}}>
    <div className="nu-latest report-chat">
      {reply?<ActivityEvent event={reply} chat latest/>:<p className="nu-no-reply" role="status">
        {result===undefined?'Loading latest reply…':!result||result.warning?'Reply unavailable. Open the source to check this session.':
          'No agent reply in the latest exchange.'}</p>}
      {!!tools.length&&<WorkGroup rows={tools}/>}
      <Deliverables owner={row.agent.id} more={more} label="Linked to this agent"/>
    </div>
  </ReportResources.Provider>
}

type Props=Reader & {
  row:NextTask; index:ReturnType<typeof taskIndex>; busy:boolean; children?:ReactNode
  when:(at:number)=>string
}
export function NextResults({row,index,busy,children,when,...reader}:Props) {
  const [view,show]=useState<View>('overview')
  const [prepared,prepare]=useState(false)
  const [search,filter]=useState('')
  const [limit,setLimit]=useState(20)
  const [opened,expand]=useState('')
  const group=index.groups.get(row.key)??[]
  const matches=group.filter(t=>nameHint(t.agent).toLowerCase().includes(search.trim().toLowerCase()))
  const files=useMemo(()=>{
    const byId=new Map<string,{file:Artifact;owners:NextTask[]}>()
    for(const task of [row,...(index.groups.get(row.key)??[])]) for(const file of index.links.get(task.key)??[]){
      const entry=byId.get(file.id)??{file,owners:[]}
      entry.owners.push(task)
      byId.set(file.id,entry)
    }
    return [...byId.values()]
  },[row,index])
  const change=(next:View)=>{
    if(busy) return
    if(next==='assign') prepare(true)
    show(next)
    if(next!=='children'){filter('');setLimit(20);expand('')}
  }
  const linked=(task:NextTask)=>index.links.get(task.key)??[]
  const list=(tasks:NextTask[])=>tasks.map(t=>{
    const active=opened===t.key
    const count=linked(t).length
    return <div key={t.key} className="nu-child">
      <button type="button" className="nu-child-name" aria-expanded={active}
        onClick={()=>expand(active?'':t.key)}>
        <ChevronRight size={14}/><span title={nameHint(t.agent)}>{taskName(t)}</span>
        {!!count&&<small><FileText size={11}/>{count}</small>}
        <small data-status={t.agent.status}>{t.agent.status}</small>
      </button>
      {active&&<div className="nu-child-report">
        <div className="nu-line"><small>{t.agent.provider} · {when(t.agent.updated)}</small>
          <button type="button" onClick={()=>reader.visit(t.key)}>Open subagent <ArrowUpRight size={13}/></button></div>
        <Latest key={t.version} row={t} reader={reader} files={linked(t)} more={()=>change('files')}/>
      </div>}
    </div>
  })
  const current=view==='children'&&!group.length||view==='files'&&!files.length||view==='assign'&&!children?'overview':view
  return <>
    <div className="nu-nav" role="group" aria-label="Task details">
      <button type="button" disabled={busy} aria-pressed={current==='overview'} onClick={()=>change('overview')}>Overview</button>
      {!!group.length&&<button type="button" disabled={busy} aria-pressed={current==='children'} onClick={()=>change('children')}>Subagents <b>{group.length}</b></button>}
      {!!files.length&&<button type="button" disabled={busy} aria-pressed={current==='files'} onClick={()=>change('files')}>Artifacts <b>{files.length}</b></button>}
      {children&&<button type="button" disabled={busy} className="nu-prepare" aria-pressed={current==='assign'}
        onClick={()=>change('assign')}>{prepared?'Assignment':'Prepare assignment'}<ArrowRight size={14}/></button>}
    </div>
    {current==='overview'&&<>
      <Latest row={row} reader={reader} files={linked(row)} more={()=>change('files')}/>
      {!!group.length&&<section className="nu-family" aria-label="Recent subagents">
        <div className="nu-line"><strong><GitFork size={14}/>Subagents</strong>
          {group.length>3&&<button type="button" onClick={()=>change('children')}>View all {group.length}<ChevronRight size={13}/></button>}</div>
        {list(group.slice(0,3))}
      </section>}
    </>}
    {current==='children'&&<section className="nu-family" aria-label="All subagents">
      {group.length>6&&<label className="nu-child-search"><Search size={14}/><input type="search" aria-label="Find a subagent"
        placeholder="Find a subagent" value={search} onChange={e=>{filter(e.target.value);setLimit(20);expand('')}}/></label>}
      {list(matches.slice(0,limit))}
      {!matches.length&&<p>No matching subagents.</p>}
      {matches.length>limit&&<button className="nu-reply" onClick={()=>setLimit(limit+20)}>Show more · {matches.length-limit}</button>}
    </section>}
    {current==='files'&&<section className="nu-files report-files" aria-label="Task artifacts">
      {files.map(({file,owners})=>{
        const changed=file.links.some(link=>link.kind==='output' && owners.some(t=>t.key===link.key))
        return <button key={file.id} type="button" title={file.address} onClick={()=>reader.visit(spaceKey(file.id))}>
          <ArtifactMark item={file}/><span>{file.name}<small>{owners.map(taskName).join(' · ')}</small></span>
          <small>{changed?'File change':file.links.some(link=>link.kind==='reference'&&owners.some(t=>t.key===link.key))?'Mentioned':'Linked'}</small>
          <ChevronRight size={14}/>
        </button>
      })}
    </section>}
    {prepared&&children&&<div hidden={current!=='assign'}>{children}</div>}
  </>
}
