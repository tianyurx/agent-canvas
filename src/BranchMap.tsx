import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowRight, GitBranch, GitPullRequest, Search } from 'lucide-react'
import type { Branch, Pull } from './forgeTypes'
import { branchMap, filterBranches, type BranchFilter, type BranchRow } from './branchRelations'
import './branchMap.css'

type Props = {
  branches:Branch[]; pulls:Pull[]; defaultBranch:string; local:ReadonlySet<string>
  selected:string; choose:(branch:string)=>void
}

function Entry({row,selected,tree,choose,tabStop}:{
  row:BranchRow;selected:boolean;tree:boolean;choose:Props['choose'];tabStop:boolean
}){
  const info=useId()
  const {branch,links}=row
  return <button type="button" className="bm-row" aria-label={branch.name} aria-pressed={selected}
    aria-describedby={info} tabIndex={tabStop?0:-1} onClick={()=>choose(branch.name)}>
    {tree&&row.rails.length>0&&<span className="bm-rails" aria-hidden="true">
      {row.rails.map((next,i)=><i key={i} data-next={next}/>)}
    </span>}
    <span className="bm-node" aria-hidden="true"><GitBranch size={14}/></span>
    <span className="bm-content">
      <span className="bm-line">
        <bdi title={branch.name}>{branch.name}</bdi>
        <code title={branch.sha}>{branch.sha.slice(0,7)}</code>
      </span>
      <span id={info} className="bm-info">
        {(row.isDefault||row.local||row.cycle)&&<span className="bm-labels">
          {row.isDefault&&<span>Default</span>}
          {row.local&&<span data-tone="good">Local</span>}
          {row.cycle&&<span data-tone="warning">Merge cycle</span>}
        </span>}
        {links.map(({pull,flags})=><span className="bm-pr" key={pull.number}>
          <span className="bm-target" title={pull.title}>
            <GitPullRequest size={12} aria-hidden="true"/>#{pull.number}
            <ArrowRight size={12} aria-hidden="true"/><span className="bm-sr">targets</span>
            <bdi title={pull.base}>{pull.base}</bdi>
          </span>
          {flags.map(({text,tone})=><span key={text} data-tone={tone}>{text}</span>)}
        </span>)}
      </span>
    </span>
  </button>
}

export function BranchMap({branches,pulls,defaultBranch,local,selected,choose}:Props){
  const [query,search]=useState('')
  const [filter,change]=useState<BranchFilter>('all')
  const {rows,outside,flat}=useMemo(()=>branchMap(branches,pulls,defaultBranch,local),
    [branches,pulls,defaultBranch,local])
  const visible=filterBranches(rows,filter,query)
  const filtering=filter!=='all'||!!query.trim()
  const list=useRef<HTMLDivElement>(null)
  useEffect(()=>{if(list.current)list.current.scrollTop=0},[query,filter])
  const current=visible.find(row=>row.branch.name===selected)
  const active=current??visible[0]
  function navigate(event:KeyboardEvent<HTMLDivElement>){
    if(event.altKey||event.metaKey||event.ctrlKey)return
    const buttons=event.currentTarget.querySelectorAll('button')
    const i=Array.prototype.indexOf.call(buttons,event.target)
    if(i<0)return
    const next=event.key==='ArrowDown'?i+1:event.key==='ArrowUp'?i-1:
      event.key==='Home'?0:event.key==='End'?buttons.length-1:null
    if(next===null)return
    event.preventDefault()
    buttons[next]?.focus()
  }
  return <section className="branch-map" aria-label="Branch map">
    <div className="bm-tools">
      <label><Search size={14} aria-hidden="true"/>
        <input type="search" aria-label="Find a branch or pull request" placeholder="Branch or PR" maxLength={256}
          value={query} onChange={e=>search(e.target.value)}/>
      </label>
      <select aria-label="Branch filter" value={filter} onChange={e=>change(e.target.value as BranchFilter)}>
        <option value="all">All branches</option>
        <option value="pulls">Open PRs</option>
        <option value="attention">Attention</option>
        <option value="local">Local</option>
      </select>
    </div>
    <div className="bm-meta" role="status">
      <span>{filtering?visible.length+' of ':''}{rows.length} {rows.length===1?'branch':'branches'}</span>
      {pulls.length>0&&<span>{pulls.length} open {pulls.length===1?'PR':'PRs'}</span>}
      {outside>0&&<span>{outside} outside list</span>}
      {flat&&<span>Flat view</span>}
      {filtering&&selected&&!current&&<span className="bm-hidden">Selection outside filter · <bdi title={selected}>{selected}</bdi></span>}
    </div>
    <div ref={list} className="bm-results" onKeyDown={navigate}>
      {visible.map(row=><Entry key={row.branch.name} row={row} tree={!filtering} tabStop={row===active}
        selected={row.branch.name===selected} choose={choose}/>)}
      {!visible.length&&<p>{rows.length?'No branches match these filters.':'No branches to show.'}</p>}
    </div>
  </section>
}
