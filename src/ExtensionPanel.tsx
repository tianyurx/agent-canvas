import { useEffect, useMemo, useRef, useState } from 'react'
import { SettingHistory } from './SettingHistory'
import { invoke } from '@tauri-apps/api/core'
import { ArrowUpRight, BookOpen, ChevronRight, FolderSearch, Package, RefreshCw, Search, Unplug } from 'lucide-react'
import { examples, groupKey, groupsFor, hostLabel, inCache, kindLabels, switchable,
  type Extension, type ExtensionKind, type ExtensionsData } from './extensions'
import './extensions.css'

type Props = {preview:boolean; publishing:boolean; setPublishing:(value:boolean)=>void}
type Change = {item:Extension; enabled:boolean; revision:string; undo:boolean}
const labels = {enabled:'Enabled',disabled:'Disabled',present:'Found',configured:'Configured',unknown:'Check source'}
const icons = {plugin:Package,mcp:Unplug,skill:BookOpen}
const explanations:Record<string,string> = {
  'Matching files':'Same SKILL.md bytes. Scripts, resources and access can still differ.',
  'Different files':'Same skill name, different SKILL.md contents. Compare before copying.',
  'Different transports':'Same server name, different connection types. Endpoints and credentials stay private.',
  'Different IDs':'Check the full identifier and marketplace before treating these as the same plugin.',
  'Multiple versions':'These version labels differ. A cached version may no longer be in use.',
  'Cache only':'Only local cache evidence was found. Check the original app for the active version.',
}
const hints = {
  mcp:'A server name does not identify its endpoint or prove a connection.',
  plugin:'Check each app for the loaded version. Cached files can remain after a change.',
  skill:'A file on disk may be unavailable to a particular session.',
}
const blank:ExtensionsData={items:[],sources:[]}
export function Extensions({preview,publishing,setPublishing}:Props) {
  const mac=!preview && /Macintosh|Mac OS/.test(navigator.userAgent)
  const [data,setData]=useState<ExtensionsData>(blank)
  const [busy,setBusy]=useState(true)
  const [failure,setFailure]=useState(false)
  const [host,setHost]=useState('')
  const [type,setType]=useState<ExtensionKind|''>('')
  const [query,setQuery]=useState('')
  const [compare,setCompare]=useState(false)
  const [sources,setSources]=useState(false)
  const [selected,select]=useState('')
  const [change,setChange]=useState<Change|null>(null)
  const [undo,setUndo]=useState<Change|null>(null)
  const [notice,say]=useState('')
  const [generation,refresh]=useState(0)
  const lock=useRef(false)
  const example=useRef<ExtensionsData|null>(null)
  const details=useRef<HTMLDivElement>(null)
  const list=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    let current=true
    setBusy(true);setFailure(false);setChange(null)
    async function load(){
      try{
        const result=preview?(example.current??=examples()):await invoke<ExtensionsData>('extension_inventory')
        if(current)setData(result)
      }catch{
        if(current){setData(blank);setFailure(true)}
      }finally{if(current)setBusy(false)}
    }
    void load()
    return ()=>{current=false}
  },[generation,preview])
  const all=useMemo(()=>groupsFor(data.items),[data])
  const byId=useMemo(()=>new Map(data.items.map(i=>[i.id,i])),[data])
  const hosts=[...new Set(data.items.map(i=>i.host))].sort((a,b)=>hostLabel(a).localeCompare(hostLabel(b)))
  const search=query.trim().toLowerCase()
  const filtered=all.filter(g=>(!compare||g.compare) && g.rows.some(r=>(!host || r.host===host)
    && (!search || [r.name,r.source,hostLabel(r.host),r.version??'',r.transport??'',byId.get(r.parent??'')?.name??''].join(' ').toLowerCase().includes(search))))
  const rows=filtered.filter(g=>!type||g.kind===type)
  const group=rows.find(g=>g.key===selected)??rows[0]
  const problems=data.sources.filter(s=>s.status==='partial'||s.status==='unavailable').length
  const paused=busy||publishing||!!change
  useEffect(()=>{if(details.current)details.current.scrollTop=0},[group?.key,change])
  useEffect(()=>{if(list.current)list.current.scrollTop=0},[type,host,compare,query])
  function clear(){setHost('');setQuery('');setCompare(false);setType('')}
  function jump(item:Extension){clear();setType(item.kind);select(groupKey(item));setSources(false);say('')}
  async function open(host:string) {
    try{
      await invoke('open_schedule_app',{source:host==='claude-desktop'?'claude':host})
      say('Requested the original app. Check the selected account there, then refresh.')
    }catch{say('Open the original app to manage this entry.')}
  }
  async function review(item:Extension){
    if(lock.current || paused || !switchable(item))return
    lock.current=true;setPublishing(true);say('')
    const enabled=item.state==='disabled'
    try{
      const revision=preview?'sample':await invoke<string>('review_extension_switch',{kind:item.kind,name:item.name,enabled})
      setChange({item,enabled,revision,undo:false})
    }catch{
      say('Could not verify this switch. Refresh or manage the setting in Codex.')
    }finally{lock.current=false;setPublishing(false)}
  }
  async function apply(){
    if(!change || lock.current)return
    const {item,enabled,revision}=change
    lock.current=true;setPublishing(true);say('')
    try{
      const inverse=preview?'sample':await invoke<string>('apply_extension_switch',{kind:item.kind,name:item.name,enabled,revision})
      if(preview)example.current={...data,items:data.items.map(r=>r.id===item.id?{...r,state:enabled?'enabled':'disabled'}:r)}
      setUndo(change.undo?null:{item,enabled:!enabled,revision:inverse,undo:true})
      say((preview?'Sample updated. ':'Saved and verified. ')+item.name+(enabled?' enabled.':' disabled.')+(preview?'':' Reopen Codex to check the active session.'))
    }catch{
      setUndo(null)
      say('Change unconfirmed. Check the current file in Codex before trying again.')
    }finally{
      setBusy(true);setChange(null);refresh(n=>n+1);lock.current=false;setPublishing(false)
    }
  }
  function card(r:Extension){
    const parent=r.parent?byId.get(r.parent):null
    const children=r.kind==='plugin'?data.items.filter(c=>c.parent===r.id):[]
    const edit=(mac||preview)&&switchable(r)
    return <section className="ex-card" key={r.id}>
      <div className="ex-line"><strong><i data-host={r.host}/>{hostLabel(r.host)}</strong>
        <span className="ex-state" data-state={r.state}>{inCache(r)?'Cached':labels[r.state]}</span></div>
      {(r.name!==group.name || r.transport || r.version || r.nested) &&
        <div className="ex-meta">{[r.name!==group.name?r.name:'',r.transport?.toUpperCase(),r.version?'v'+r.version.replace(/^v/,''):'',r.nested?'Nested folder':''].filter(Boolean).join(' · ')}</div>}
      <code>{r.source}</code>
      {r.host==='shared' && <div className="ex-meta">One shared folder. Check Codex, OpenCode, Cursor, Copilot, Gemini CLI, Pi or Kimi Code for session access.</div>}
      {parent && <button type="button" className="ex-link" disabled={paused} onClick={()=>jump(parent)}>From {parent.name} {parent.version}<ChevronRight size={12}/></button>}
      {!!children.length && <div className="ex-bundled">{children.map(c=><button type="button" disabled={paused} key={c.id} onClick={()=>jump(c)}>
        {c.kind==='skill'?'Skill':'MCP'} · {c.name}<ChevronRight size={12}/></button>)}</div>}
      {(edit || mac && ['claude','claude-desktop','codex'].includes(r.host)) && <div className="ex-actions">
        {edit && <button type="button" disabled={paused} className="toolbar-button" onClick={()=>void review(r)}>{r.state==='disabled'?'Enable…':'Disable…'}</button>}
        {mac && <button type="button" disabled={paused} className="ex-link" onClick={()=>void open(r.host)}>Open {r.host==='codex'?'Codex':'Claude'} <ArrowUpRight size={13}/></button>}
      </div>}
      {mac && edit && <SettingHistory key={r.id+r.state} name={r.name} kind={r.kind} enabled={r.state==='enabled'} disabled={paused} review={()=>void review(r)}/>}
    </section>
  }
  return <div className="ex-root">
    <div className="ex-bar">
      <label><Search size={14}/><input type="search" value={query} aria-label="Search extensions" placeholder="Search extensions" disabled={paused||sources} onChange={e=>setQuery(e.target.value)}/></label>
      <select aria-label="Extension host" value={host} disabled={paused||sources} onChange={e=>setHost(e.target.value)}>
        <option value="">All tools</option>{hosts.map(h=><option key={h} value={h}>{hostLabel(h)}</option>)}</select>
      <button type="button" className="toolbar-button" aria-pressed={sources} disabled={paused} onClick={()=>setSources(v=>!v)}>
        <FolderSearch size={14}/>{sources?'Back to list':'Sources'}{!sources && problems>0 && <b>{problems}</b>}</button>
      <button type="button" className="icon-button" aria-label="Refresh extensions" disabled={paused} onClick={()=>{say('');refresh(n=>n+1)}}><RefreshCw size={15} className={busy?'spin':''}/></button>
    </div>
    {notice && !busy && <div className="ex-notice" role="status">{notice}
      {undo && !change && !failure && <button type="button" className="ex-link" disabled={paused} onClick={()=>{jump(undo.item);setChange(undo)}}>Undo…</button>}</div>}
    {busy?<p className="ex-empty">Checking local files…</p>:failure?<p className="ex-empty" role="alert">Unable to read extensions. Check local access and refresh.</p>:
      sources?<div className="ex-sources">
        <h3>Local sources</h3><p>Partial means some entries were skipped. Unavailable files could not be read or parsed. Missing paths do not establish whether the app is installed.</p>
        {data.sources.map(s=><div key={s.id}><strong>{hostLabel(s.host)}</strong><code>{s.label}</code><span>{s.status==='ok'?s.count+' found':s.status}</span></div>)}
      </div>:<>
        <div className="ex-filter">
          {(['','plugin','mcp','skill'] as const).map(k=><button type="button" key={k} disabled={paused}
            aria-pressed={type===k} onClick={()=>{setType(k);select('')}}>{k?kindLabels[k]:'All'} <b>{filtered.filter(g=>!k||g.kind===k).length}</b></button>)}
          <label><input type="checkbox" checked={compare} disabled={paused} onChange={e=>setCompare(e.target.checked)}/>Compare only</label>
        </div>
        <div className="ex-body">
          <div className="ex-list" ref={list}>
            {rows.map(g=>{
              const Icon=icons[g.kind]
              return <button type="button" disabled={paused} className="ex-row" key={g.key} aria-pressed={g===group} onClick={()=>select(g.key)}>
                <span className="ex-icon" data-kind={g.kind} title={kindLabels[g.kind]}><Icon size={15}/></span>
                <span><strong>{g.name}</strong><small>{g.hosts.slice(0,2).map(hostLabel).join(' · ')}{g.hosts.length>2?' +'+(g.hosts.length-2):''}</small>
                  {g.flag && <em className={g.flag.startsWith('Different')?'ex-warn':''}>{g.flag}</em>}</span>
                <ChevronRight size={14}/>
              </button>
            })}
            {!group && <div className="ex-empty">{data.items.length?'No matching entries.':'No extensions found.'}
              <button type="button" className="ex-link" onClick={()=>data.items.length?clear():setSources(true)}>{data.items.length?'Reset filters':'Check sources'}</button></div>}
          </div>
          <div className="ex-detail" ref={details}>
            {change?<section className="ex-review">
              <div className="ex-label">{preview?'Sample change':'Review change'} · Codex</div>
              <h3>{change.enabled?'Enable':'Disable'} {change.item.name}?</h3>
              <p>This changes the user setting for all Codex projects that inherit it. {change.enabled?'Only enable tools you trust. They may run code or access data.':'Workflows that rely on this tool may stop working.'}</p>
              <code>{change.item.source}</code>
              <pre>[{change.item.kind==='plugin'?'plugins':'mcp_servers'}."{change.item.name}"]{'\n'}enabled = {String(!change.enabled)} → {String(change.enabled)}</pre>
              <p>{preview?'Sample only. No local settings will change.':'The file must still match the reviewed revision. Verify the effective state in Codex.'}</p>
              <div className="ex-actions"><button type="button" className="toolbar-button" disabled={publishing} onClick={()=>setChange(null)}>Cancel</button>
                <button type="button" className="handoff-button" disabled={publishing} onClick={()=>void apply()}>{change.undo?'Confirm undo':'Confirm change'}</button></div>
            </section>:group?<>
              <div className="ex-label">{kindLabels[group.kind]} · {group.rows.length} {group.rows.length===1?'record':'records'}</div>
              <h3>{group.name}</h3>
              <p>{explanations[group.flag]??hints[group.kind]}</p>
              {group.rows.map(card)}
              {group.kind==='skill' && <p>To adapt a supported skill for another workspace tool, select its agent and open Agent files. Review any required scripts separately.</p>}
            </>:<p>{data.items.length?'Try another search or change the filters.':'Look in Sources to check coverage.'}</p>}
          </div>
        </div>
      </>}
    <div className="ex-footer">{preview?'Sample data · Changes last until you leave this tab.':'Local files · Settings and cache entries cannot confirm live access.'}
      {problems>0&&!sources&&' '+problems+(problems===1?' source needs':' sources need')+' review.'}</div>
  </div>
}
