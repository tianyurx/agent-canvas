import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Gauge, RefreshCw, X } from 'lucide-react'
import { accountPool, type AccountRow } from './accountPool'
import { remaining } from './accountSelection'
import { authMethod, windowName } from './AccountProfiles'
import { managedMeter, providerName, sampleIds, tokens, usageRows } from './providerUsage'
import type { Agent, Detail, TokenMeter } from './types'
import './usagePanel.css'

const native=isTauri()
const compact=new Intl.NumberFormat(undefined,{notation:'compact',maximumFractionDigits:1})
const exact=new Intl.NumberFormat()
const count=(n?:number|null)=>tokens(n)==null?'—':exact.format(n!)
const when=(n:number)=>Number.isFinite(new Date(n).getTime())?
  new Date(n).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Unknown'

export function SessionUsage({agent,detail,open}:{agent:Agent;detail:Detail|null;open:()=>void}){
  const meter=detail&&(agent.id.startsWith('managed:')?managedMeter(agent.provider,detail):detail.meter)
  const total=tokens(agent.total)??tokens(meter?.total)
  const output=tokens(meter?.output)??tokens(detail?.output)
  const input=tokens(meter?.input)
  const context=agent.context!=null&&Number.isFinite(agent.context)?Number(agent.context.toFixed(1))+'%':null
  const estimate=agent.estimateUsd
  const headline=total!=null?compact.format(total):output!=null?compact.format(output)+' latest output':input!=null?compact.format(input)+' latest input':''
  return <details className="report-usage">
    <summary>Token usage{headline&&' · '+headline}{context&&' · Context '+context}
      {estimate!=null&&Number.isFinite(estimate)&&estimate>=0?' · Est. $'+estimate.toFixed(2):''}</summary>
    <dl className="usage" aria-label="Token usage">
      <div><dt>Total tokens</dt><dd>{count(total)}</dd></div>
      <div><dt>Context</dt><dd>{context??'—'}</dd></div>
      <div><dt>{meter?.total!=null?'Output':'Page output'}</dt><dd>{count(output)}</dd></div>
      {input!=null&&<><div><dt>{meter?.total!=null?'Input':'Page input'}</dt><dd>{count(input)}</dd></div>
        <div><dt>Of which cached</dt><dd>{count(meter?.cached)}</dd></div></>}
    </dl>
    <button className="usage-link" onClick={open}>View platform usage</button>
    {meter?.total==null&&<span> · Page counts cover recent records only.</span>}
  </details>
}

function AccountUsage({row,now}:{row:AccountRow;now:number}){
  const known=remaining(row,now)!=null
  const hint=row.busy?'Checking…':!row.at?(row.note?'Check unavailable':'Not checked'):row.state==='signed-out'?'Sign in required':
    row.state!=='signed-in'?'Check unavailable':row.method==='api-key'?'Metered API · see provider billing':
    row.info?.windows?.length?'Expired · refresh':row.harness==='claude'?'Limits unavailable · check /usage in Claude Code':'No limits reported'
  return <article className="up-account">
    <header><strong>{providerName(row.harness)}</strong><span>{row.label}</span>
      {!!row.at&&<small>{authMethod(row)} · {when(row.at)}</small>}</header>
    {known?row.info!.windows.map((w,i)=>{
      const left=Math.max(0,100-w.usedPercent)
      return <div key={i} className={'up-limit'+(left<=10?' up-low':'')}>
        <span>{windowName(w.durationMins)}</span>
        <progress max={100} value={left} aria-label={providerName(row.harness)+' '+row.label+' '+windowName(w.durationMins)+' remaining'}/>
        <strong>{Number(left.toFixed(2))}% left</strong>
        <span>{w.resetsAt?'Resets '+when(w.resetsAt*1000):'Reset unknown'}</span>
      </div>
    }):<p>{hint}</p>}
  </article>
}

type Props={agents:Agent[];managed:readonly {id:string;detail:Detail}[];local:boolean;close:()=>void;accounts:()=>void}

export function UsagePanel({agents,managed,local,close,accounts}:Props){
  const dialog=useRef<HTMLDialogElement>(null)
  const pool=useSyncExternalStore(accountPool.subscribe,accountPool.read)
  const [now,tick]=useState(Date.now)
  const [busy,setBusy]=useState(false)
  const [selection,select]=useState(()=>({agents,managed,at:Date.now()}))
  const [reading,read]=useState(true)
  const [failed,fail]=useState(false)
  const [meters,setMeters]=useState(new Map<string,TokenMeter>())
  useLayoutEffect(()=>{
    const el=dialog.current!
    el.showModal()
    const timer=setInterval(()=>tick(Date.now()),1000)
    return ()=>{clearInterval(timer);el.close()}
  },[])
  useEffect(()=>{
    let live=true
    const result=new Map<string,TokenMeter>()
    for(const t of selection.managed){
      const agent=selection.agents.find(a=>a.id===t.id)
      const meter=agent&&managedMeter(agent.provider,t.detail)
      if(meter)result.set(t.id,meter)
    }
    async function collect(){
      read(true);fail(false)
      const ids=sampleIds(selection.agents)
      try{
        if(native)for(let i=0;i<ids.length&&live;i+=6){
          const batch=ids.slice(i,i+6)
          const counts=await invoke<Record<string,TokenMeter>>('usage_samples',{ids:batch})
          for(const id of batch)if(counts?.[id])result.set(id,counts[id])
        }
      }catch{if(live)fail(true)}
      finally{if(live){setMeters(result);read(false)}}
    }
    void collect()
    return ()=>{live=false}
  },[selection])
  const rows=useMemo(()=>usageRows(selection.agents,meters),[selection,meters])
  async function check(){
    setBusy(true)
    try{await accountPool.checkAll()}finally{setBusy(false);tick(Date.now())}
  }
  return <dialog className="up-dialog" ref={dialog} aria-labelledby="usage-heading" onCancel={e=>{e.preventDefault();close()}}>
    <header><Gauge size={19}/><h2 id="usage-heading">Usage</h2>
      {!native&&<span className="up-demo">Demo · simulated data</span>}
      <button className="icon-button" aria-label="Close usage" onClick={close}><X size={16}/></button></header>
    <div className="up-scroll">
      <div className="up-heading"><h3>Account limits</h3>
        <button className="toolbar-button" disabled={busy||pool.rows.some(r=>!!r.busy)} onClick={()=>void check()}>
          <RefreshCw size={13} className={busy?'spin':''}/>Refresh limits</button></div>
      <p>Refresh checks connected profiles through their CLIs and may contact providers. No prompt is sent.</p>
      {pool.rows.map(row=><AccountUsage key={row.harness+row.profile} row={row} now={now}/>)}
      {pool.issue&&<p role="alert">{pool.issue}</p>}
      <div className="up-heading"><h3>Tokens by platform</h3>
        <button className="toolbar-button" disabled={reading} onClick={()=>{setMeters(new Map());select({agents,managed,at:Date.now()})}}>
          <RefreshCw size={13} className={reading?'spin':''}/>Refresh local</button></div>
      <p>{when(selection.at)} · Current index, across accounts. Excludes archived and child sessions.</p>
      {!local&&<p>To include standalone chats, enable Filter → Standalone sessions.</p>}
      {failed&&<p role="alert">Some local records could not be read.</p>}
      {reading?<p role="status">Checking local counters…</p>:rows.length?<table>
        <thead><tr><th>Platform</th><th>Session totals</th><th>Latest pages only</th></tr></thead>
        <tbody>{rows.map(r=><tr key={r.provider}><th>{r.provider}<small>{r.sessions} {r.sessions===1?'session':'sessions'}</small></th>
          <td>{r.totals?<><strong>{count(r.total)}</strong><small>{r.totals} of {r.sessions} sessions</small></>:'—'}</td>
          <td>{r.pages?<>{r.input!=null&&<span>In {count(r.input)} </span>}{r.output!=null&&<span>Out {count(r.output)}</span>}
            <small>{r.pages} of {r.sessions} sessions{r.cached!=null?' · '+count(r.cached)+' cache reads included':''}</small></>:r.totals===0?'Unavailable':'—'}</td>
        </tr>)}</tbody>
      </table>:<p>No sessions in the current index.</p>}
      <p>For missing totals, Canvas checks recent records from up to 48 supported chats and available Canvas turns. Page counts stay separate from totals. These figures cannot determine your subscription balance or bill.</p>
    </div>
    <footer><button className="usage-link" onClick={accounts}>Accounts &amp; usage settings</button>
      <button className="toolbar-button" onClick={close}>Done</button></footer>
  </dialog>
}
