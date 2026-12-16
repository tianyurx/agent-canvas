import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ArrowUpRight, Cloud, Folder, Import, MessageSquare, Monitor, RefreshCw, Settings2, X } from 'lucide-react'
import type { Agent } from './types'
import { agentKey } from './nodes'
import { chatLanguage } from './CanvasComposer'
import { routeProblem } from './projectPolicy'
import { CloudSessionImport } from './CloudSessionImport'
import { childThreads, cloudKey, cloudTree, discoveryKey, importsKey, listing, localIndex, mergeImports, original,
  parentKey, queueableCodeId, restore, sourceName, type CloudRow, type Feed, type Listing } from './cloudDirectory'
import './cloudSessions.css'

const feeds:Feed[]=['codex','managed']
const native=isTauri()
type Props={agents:Agent[];visit:(key:string)=>void}
type Load=Listing & {error?:string;pending?:boolean}
const empty:Load={rows:[],more:false}
type Screen='view'|'sources'|'import'
function readSaved(){
  try{return restore(localStorage.getItem(importsKey))}catch{return null}
}
function readFeeds():Feed[]{
  if(!native)return []
  try{
    const value=JSON.parse(localStorage.getItem(discoveryKey)??'[]')
    return Array.isArray(value)?feeds.filter(id=>value.includes(id)):[]
  }catch{return []}
}

function errorLabel(code:unknown,zh:boolean){
  const t=(en:string,cn:string)=>zh?cn:en
  switch(code){
    case 'api-key-missing':return t('ANTHROPIC_API_KEY is unavailable to this app. Claude chat sign-in is separate.','应用未找到 ANTHROPIC_API_KEY。Claude 个人聊天登录无法代替此密钥。')
    case 'cli-missing':return t('Codex CLI not found. You can import a link.','未找到 Codex CLI，可以导入链接。')
    case 'cli-unsupported':return t('This CLI cannot list cloud tasks. Import a link or task list.','此 CLI 不支持列出云任务。请导入链接或任务列表。')
    case 'code-unsupported':return t('Claude Code cannot queue to an existing session here. Open the original to reply.','当前 Claude Code 不支持向已有会话排队发送，请打开原会话回复。')
    case 'denied':return t('Access denied. Check the account and its permissions.','访问被拒绝，请核对账号和权限。')
    case 'not-found':return t('Session not found for this account.','该账号下未找到此会话。')
    case 'duplicate':return t('Already submitted. Check the original session.','已提交过，请在原会话中核对。')
    case 'changed':return t('Session changed. Refresh before replying.','会话已变化，请刷新后再回复。')
    case 'unconfirmed':return t('Delivery unconfirmed. Check the original before sending anything else.','投递未确认。请先核对原会话，避免重复发送。')
    default:return t('Could not verify this source. Check access and refresh.','无法核实此来源，请检查访问权限并刷新。')
  }
}

function CloudReply({row,zh,busy,lock}:{row:CloudRow;zh:boolean;busy:boolean;lock:(value:boolean)=>void}){
  const t=(en:string,cn:string)=>zh?cn:en
  const code=row.source==='code'
  const [draft,write]=useState('')
  const [review,confirm]=useState(false)
  const [notice,setNotice]=useState('')
  const [receipt,accept]=useState('')
  const submitting=useRef(false)
  const hold=routeProblem([])
  async function submit(){
    if(submitting.current||!review||!draft.trim()||routeProblem([]))return
    if(code?!queueableCodeId(row.id):row.source!=='managed'||!!row.parent||row.status!=='idle')return
    submitting.current=true
    lock(true)
    try{
      const id=code?await invoke<string>('cloud_code_queue',{id:row.id,message:draft}):
        await invoke<string>('cloud_sessions_send',{id:row.id,title:row.title,updated:row.updated,message:draft})
      if(code?id!==row.id:!/^sevt_[\w-]{1,125}$/.test(id))throw 'unconfirmed'
      accept(id);write('')
    }catch(e){
      setNotice(errorLabel(['changed','denied','duplicate','api-key-missing','code-unsupported'].includes(String(e))?e:'unconfirmed',zh))
    }finally{lock(false)}
  }
  if(receipt)return <p role="status">{code?t('Queued in Claude Code. Open the original to check the reply.','已在 Claude Code 排队。请打开原会话查看回复。'):
    t('Accepted by Anthropic. Refresh to check status.','Anthropic 已接收。请刷新查看状态。')}<code>{receipt}</code></p>
  return <div className="cs-reply">
    <h4>{code?t('Queue via Claude Code','通过 Claude Code 排队发送'):t('Reply to primary thread','回复主线程')}</h4>
    <p>{code?t('Check the original first. The default Claude CLI account will send your message to this Anthropic session. Its tools and charges may apply.',
      '请先核对原会话。默认 Claude CLI 账号将把这条消息发送至该 Anthropic 会话，可能调用工具并产生费用。'):
      t('Only your message goes to this Anthropic API session. Its agent may use tools and incur charges.',
      '仅向此 Anthropic API 会话发送你输入的消息。该 Agent 可能使用工具并产生费用。')}</p>
    <textarea aria-label={t('Cloud reply','云端回复')} rows={3} maxLength={4000} value={draft} readOnly={review} onChange={e=>write(e.target.value)}/>
    {review&&<p>{t('Send to','发送至')} {row.title} · {row.id}</p>}
    {(notice||hold)&&<p role="alert">{notice||hold}</p>}
    <div className="cs-actions">
      {!review?<button className="cs-primary" disabled={!draft.trim()||!!hold} onClick={()=>confirm(true)}>{t('Review reply','检查回复')}</button>:
        <><button className="cs-primary" disabled={busy||!!notice||!!hold} onClick={()=>void submit()}>{busy?t('Sending…','正在发送…'):t('Confirm send','确认发送')}</button>
        <button disabled={busy||!!notice} onClick={()=>confirm(false)}>{t('Back','返回')}</button></>}
    </div>
  </div>
}

export function CloudSessions({agents,visit}:Props){
  const [open,show]=useState(false)
  const zh=chatLanguage()
  return <>
    <button className="cloud-branches-link cs-open" type="button" onClick={()=>show(true)}><Cloud size={15}/>{zh?'云端会话':'Cloud sessions'}</button>
    {open&&createPortal(<Directory agents={agents} visit={visit} zh={zh} close={()=>show(false)}/>,document.body)}
  </>
}

function Directory({agents,visit,zh,close}:Props&{zh:boolean;close:()=>void}){
  const t=(en:string,cn:string)=>zh?cn:en
  const dialog=useRef<HTMLDialogElement>(null)
  const [saved,save]=useState(readSaved)
  const [enabled,setEnabled]=useState(readFeeds)
  const [screen,change]=useState<Screen>(!enabled.length&&!saved?.length?'sources':'view')
  const [loads,update]=useState<Record<Feed,Load>>({codex:empty,managed:empty})
  const [children,setChildren]=useState<Record<string,Load>>({})
  const [selection,pick]=useState('')
  const [query,search]=useState('')
  const [notice,note]=useState('')
  const [busy,lock]=useState(false)
  const [lookup,setLookup]=useState('')
  const generation=useRef({managed:0,codex:0})
  const locals=useMemo(()=>localIndex(agents),[agents])
  const all=useMemo(()=>{
    const index=new Map((saved??[]).map(r=>[cloudKey(r),r]))
    for(const feed of enabled)for(const r of loads[feed].rows){
      const prior=index.get(cloudKey(r))
      index.set(cloudKey(r),prior?{...r,parent:prior.parent,project:prior.project||r.project,
        projectId:prior.project||prior.parent?prior.projectId:r.projectId,title:prior.title||r.title}:r)
      if(feed==='managed')for(const child of children[r.id]?.rows??[])index.set(cloudKey(child),child)
    }
    return [...index.values()]
  },[saved,enabled,loads,children])
  const {folders,children:branches,shown}=useMemo(()=>cloudTree(all,query),[all,query])
  const current=all.find(r=>cloudKey(r)===selection&&shown.has(selection))
  const local=current&&locals.get(selection)
  const pinned=saved?.some(r=>cloudKey(r)===selection)
  const top=current?.source==='managed'&&!current.parent?current:undefined
  function go(next:Screen){note('');change(next)}
  async function load(source:Feed,id?:string){
    const tick=++generation.current[source]
    if(!id){
      if(source==='managed')setChildren({})
      if(selection.startsWith(source+'/'))pick('')
    }
    update(old=>({...old,[source]:{...empty,pending:true}}))
    let result:Load
    try{
      result=listing(source,await invoke('cloud_sessions_list',{source:id?'lookup':source,parent:id??null}))
      if(id&&(result.rows.length!==1||result.rows[0].id!==id))throw Error()
    }catch(e){
      result={...empty,error:errorLabel(e,zh)}
      if(id&&e==='not-found'&&tick===generation.current[source]){
        note(result.error!)
        update(old=>({...old,[source]:{...loads[source],rows:loads[source].rows.filter(r=>r.id!==id)}}))
        return
      }
    }
    if(tick!==generation.current[source])return
    if(id&&!result.error){
      const previous=loads[source]
      const others=previous.rows.filter(row=>row.id!==id)
      result={rows:[...result.rows,...others.slice(0,99)],more:previous.more||others.length>99}
      setChildren(old=>Object.fromEntries(Object.entries(old).filter(([key])=>key!==id)))
    }
    update(old=>({...old,[source]:result}))
    if(id&&result.rows.length){search('');pick(cloudKey(result.rows[0]));go('view')}
  }
  async function expand(row:CloudRow){
    const tick=generation.current.managed
    setChildren(old=>({...old,[row.id]:{...empty,pending:true}}))
    let result:Load
    try{
      result=childThreads(row,await invoke('cloud_sessions_list',{source:'managed',parent:row.id}))
    }catch(e){result={...empty,error:errorLabel(e,zh)}}
    if(tick===generation.current.managed)setChildren(old=>({...old,[row.id]:result}))
  }
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    for(const source of enabled)void load(source)
    return ()=>{generation.current.codex++;generation.current.managed++;el.close()}
  },[])
  function toggle(source:Feed){
    const on=!enabled.includes(source)
    const next=on?[...enabled,source]:enabled.filter(v=>v!==source)
    try{localStorage.setItem(discoveryKey,JSON.stringify(next))}catch{note(t('Could not save the choice.','无法保存设置。'));return}
    setEnabled(next)
    if(on){go('view');void load(source)}
    else{
      generation.current[source]++
      if(source==='managed'){setChildren({});setLookup('')}
      update(old=>({...old,[source]:empty}));pick('')
    }
  }
  function commit(items:CloudRow[],remove=false){
    try{
      if(!saved||JSON.stringify(readSaved())!==JSON.stringify(saved))throw Error()
      const next=remove?saved.filter(r=>cloudKey(r)!==selection):mergeImports(saved,items)
      localStorage.setItem(importsKey,JSON.stringify(next))
      save(next);search('');pick(items.length?cloudKey(items[0]):'');go('view')
      if(!remove)note(t('Saved on this device','已保存到本机')+' · '+(next.length-saved.length)+
        (next.length-saved.length<items.length?t(' · Existing entries kept',' · 已保留重名记录'):''))
    }catch{note(t('Cannot save. Check storage or reopen to pick up changes.','无法保存，请检查存储或重新打开以获取最新修改。'))}
  }
  function draw(row:CloudRow):React.ReactNode{
    const key=cloudKey(row)
    const kids=branches.get(key)
    return <li key={key}><button type="button" disabled={busy} onClick={()=>{go('view');pick(key)}} aria-pressed={selection===key}>
      <MessageSquare size={14}/><span>{row.title||row.id}<small>{sourceName[row.source]} · {row.status||t('Imported','已导入')}{locals.get(key)&&t(' · Also local',' · 本机已有')}</small></span>
    </button>{kids&&<ul>{kids.map(draw)}</ul>}</li>
  }
  const problem=feeds.some(f=>loads[f].error)
  const loading=feeds.some(f=>loads[f].pending)
  return <dialog className="cs-window" ref={dialog} aria-label={t('Cloud sessions','云端会话')} onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <header><Cloud size={19}/><h2>{t('Cloud sessions','云端会话')}</h2>
      <button disabled={busy} aria-pressed={screen==='sources'} onClick={()=>go(screen==='sources'?'view':'sources')}><Settings2 size={14}/>{t('Sources','来源')}</button>
      <button disabled={busy||!saved} aria-pressed={screen==='import'} onClick={()=>go('import')}><Import size={14}/>{t('Import session','导入会话')}</button>
      <button aria-label={t('Refresh cloud sessions','刷新云端会话')} disabled={busy||loading||!enabled.length} onClick={()=>{go('view');for(const f of enabled)void load(f)}}><RefreshCw size={15}/></button>
      <button aria-label={t('Close cloud sessions','关闭云端会话')} disabled={busy} onClick={close}><X size={16}/></button></header>
    <div className="cs-grid">
      <section className="cs-index">
        <input type="search" disabled={busy} aria-label={t('Search cloud sessions','搜索云端会话')} placeholder={t('Search projects or threads','搜索项目或线程')} value={query} onChange={e=>search(e.target.value)}/>
        {enabled.map(f=><div className="cs-feed" key={f}>
          <strong>{sourceName[f]}</strong><span role="status">{loads[f].pending?t('Reading…','读取中…'):loads[f].error?t('Unavailable','不可用'):
            loads[f].rows.length+(loads[f].more?t(' · Recent only',' · 仅最近'):'')}</span>
          {loads[f].error&&<small role="alert">{loads[f].error}</small>}
        </div>)}
        {!saved&&<p role="alert">{t('Saved imports could not be verified. Existing data is unchanged.','无法核实已保存的目录，原数据保持不变。')}</p>}
        <div className="cs-tree">
          {[...folders].map(([key,group])=><section key={key}>
            <h4><Folder size={14}/>{group[0].project||group[0].projectId||sourceName[group[0].source]}</h4>
            <ul>{group.map(draw)}</ul></section>)}
          {!folders.size&&!loading&&<p>{all.length?t('No matching threads.','没有匹配的线程。'):problem?t('Check the source or import a link.','请检查来源或导入链接。'):
            !enabled.length?t('Connect a source or import a conversation to start.','连接来源或导入会话即可开始。'):t('No sessions returned.','此来源未返回会话。')}</p>}
        </div>
      </section>
      <section className="cs-panel">
        {notice&&<p role="status">{notice}</p>}
        {screen==='import'?<CloudSessionImport zh={zh} saved={saved??[]} commit={items=>commit(items)} cancel={()=>go('view')}/>:
          screen==='sources'?<>
            <h3>{t('Choose your sources','选择会话来源')}</h3>
            <p>{t('Enabled sources refresh when you open this panel. Live results stay in memory. Turning a source off clears its results.',
              '打开此面板时自动刷新已启用的来源。实时目录仅在内存中保留，关闭来源即清除。')}</p>
            <article><h4>Claude · {t('Personal projects','个人项目')}</h4>
              <p>{t('Import a conversation link or select conversations.json and projects.json from your Claude export. Claude Code sign-in does not list personal projects.',
                '粘贴会话链接，或选择 Claude 导出的 conversations.json 和 projects.json。登录 Claude Code 无法列出个人项目。')}</p>
              <button onClick={()=>go('import')} disabled={!saved}>{t('Import from Claude','从 Claude 导入')}</button>
            </article>
            {feeds.map(f=><article key={f}><h4>{sourceName[f]}</h4><p>{f==='codex'?t('Read recent cloud tasks with the default Codex CLI login. Requires cloud list support.',
              '通过默认 Codex CLI 登录读取近期云任务，需要 CLI 支持 cloud list。'):t('List API sessions with ANTHROPIC_API_KEY from the app environment. This contacts Anthropic. Replies require separate confirmation.',
              '使用应用环境中的 ANTHROPIC_API_KEY 连接 Anthropic 获取 API 会话。回复需另行确认。')}</p>
              <button disabled={!native} onClick={()=>toggle(f)}>{enabled.includes(f)?t('Disconnect','断开'):t('Connect','连接')} {sourceName[f]}</button>
              {f==='managed'&&enabled.includes(f)&&<form className="cs-actions" onSubmit={e=>{e.preventDefault();if(!loading&&lookup.trim())void load('managed',lookup.trim())}}>
                <input aria-label={t('Session ID','会话 ID')} placeholder="sesn_…" value={lookup} onChange={e=>setLookup(e.target.value)}/>
                <button disabled={loading||!/^sesn_[\w-]{1,120}$/.test(lookup.trim())}>{t('Look up','查找')}</button>
              </form>}
            </article>)}
            {!native&&<p>{t('Live connections require the desktop app.','实时连接需要桌面应用。')}</p>}
          </>:current?<div key={selection} className="cs-detail">
            <small><Cloud size={14}/> {sourceName[current.source]} · {current.parent?t('Child thread','子线程'):t('Main thread','主线程')}</small>
            <h3>{current.title||current.id}</h3>
            <code>{current.id}</code>
            {current.project&&<p>{current.project}</p>}
            {current.updated&&<p>{t('Updated','更新于')} {current.updated}</p>}
            {current.parent&&<button disabled={busy||!shown.has(parentKey(current))}
              onClick={()=>pick(parentKey(current))}>{shown.has(parentKey(current))?t('View parent','查看上级'):t('Parent not in this directory','目录中缺少上级会话')}</button>}
            {local&&<button disabled={busy} onClick={()=>{close();visit(agentKey(local.id))}}><Monitor size={14}/>{t('View local node','查看本机节点')}</button>}
            {original(current)&&<>
              <p>{t('Continue in the original service. Check the account and thread before sending there.',
                '在原平台继续对话，发送前请核对登录账号和线程。')}</p>
              <button className="cs-primary" disabled={!native} onClick={()=>void invoke('open_artifact',{address:original(current)}).catch(()=>note(t('Could not open the original.','无法打开原会话。')))}>
                {t('Open & reply in ','打开原会话并回复 · ')}{sourceName[current.source]} <ArrowUpRight size={14}/></button>
              <small>{original(current)}</small>
            </>}
            {native&&current.source==='code'&&queueableCodeId(current.id)&&<CloudReply row={current} zh={zh} busy={busy} lock={lock}/>}
            {pinned&&<button disabled={busy} onClick={()=>commit([],true)}>{t('Remove from this device','从本机目录移除')}</button>}
            {top&&<>
              <button disabled={busy||children[top.id]?.pending} onClick={()=>void expand(top)}>{t('Load child threads','载入子线程')}</button>
              {children[top.id]&&<small role="status">{children[top.id].error||(children[top.id].pending?t('Reading…','读取中…'):
                t('Child threads','子线程')+' · '+children[top.id].rows.length+(children[top.id].more?t(' · Partial',' · 部分'):''))}</small>}
              {top.status==='idle'&&top.updated?<CloudReply row={top} zh={zh} busy={busy} lock={lock}/>:
                <p>{t('Only idle primary sessions with a verified revision can receive a reply.','仅可回复已有更新时间且处于空闲状态的主会话。')}</p>}
            </>}
            {current.source==='managed'&&current.parent&&<p>{t('Read-only child. A reply to the parent would reach a different thread.','此子线程只读。发给主会话会到达另一个线程。')}</p>}
          </div>:<>
            <h3>{t('Select a thread','请选择会话')}</h3>
            <p>{t('Choose a thread to see its source and available reply options. Cloud-only entries stay out of local handoffs and automatic scans.',
              '选择线程即可查看来源和可用回复方式。仅云端存在的记录不会加入本机交接或自动扫描。')}</p>
          </>}
      </section>
    </div>
  </dialog>
}
