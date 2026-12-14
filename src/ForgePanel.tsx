import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Bot, Check, Cloud, ExternalLink, FolderGit2, GitBranch, GitPullRequest, Link2, LockKeyhole, RefreshCw, X } from 'lucide-react'
import type { Workbenches } from './WorkbenchViews'
import { refKey, type Ref, type Task } from './workbenches'
import type { Agent, Space } from './types'
import type { RemoteDraft } from './dispatch'
import { MergeReview } from './MergeReview'
import { canMerge } from './mergeGuide'
import { BranchMap } from './BranchMap'
import type { Account, Branch, Host, Intent, Inventory, Local, Pull, Receipt, Repository, Target, Ticket } from './forgeTypes'
import { type Activity, exampleTarget, nativeForge, providers, reviewURL, sameIntent, simulatedForge, sourceFor, titles, warnings } from './forgeData'
import './forge.css'

type Props={model:Workbenches;preview:boolean;spaces:Space[];agents:Agent[];visit:(t:Task)=>void;plan:(text:string)=>void;remote:(d:RemoteDraft)=>void}
const message=(err:unknown)=>err instanceof Error?err.message:typeof err==='string'?err:'Could not verify this request.'
const gh:Host='github.com'
const demo=simulatedForge()
const locked=(action:string)=>action==='merge'||action==='agent'||action==='push'
function Review({ticket,cancel,commit,pending,preview}:{
  ticket:Ticket;cancel:()=>void;commit:()=>void;pending:boolean;preview:boolean
}){
  const {action,target,branch,base,localSha,pr,message}=ticket.intent
  const focus=useRef<HTMLButtonElement>(null)
  useLayoutEffect(()=>{
    if(!pending)focus.current?.focus()
  },[pending])
  return <section className="fg-review" aria-label="Review branch action">
    <small>{preview?'Offline simulation':'Review before continuing'}</small>
    <h3>{titles[action]}</h3>
    <p>{warnings[action]}</p>
    <dl>
      <dt>Repository</dt><dd>{target.host}/{target.repo}</dd>
      <dt>Account</dt><dd>{target.account||'Public access'}</dd>
      <dt>{action==='agent'?'Base branch':'Branch'}</dt><dd>{branch.name}<code>{branch.sha}</code></dd>
      {localSha&&<><dt>Local commit</dt><dd><code>{localSha}</code></dd></>}
      {base&&<><dt>Into</dt><dd>{base.name}<code>{base.sha}</code></dd></>}
      {pr&&<><dt>Request</dt><dd>#{pr.number} · {pr.title} · {pr.review}</dd></>}
      {message&&<><dt>{action==='agent'?'Task':'Title'}</dt><dd>{message}</dd></>}
      {ticket.path&&<><dt>Local folder</dt><dd>{ticket.path}</dd></>}
    </dl>
    <div className="fg-buttons">
      <button ref={focus} disabled={pending} onClick={cancel}>Cancel</button>
      <button className={locked(action)?'fg-warn':'fg-primary'} disabled={pending} onClick={commit}>{pending?'Verifying…':action==='checkout'?'Confirm checkout':'Confirm '+titles[action].toLowerCase()}</button>
    </div>
  </section>
}

export function ForgePanel(props:Props){
  const {model,preview,agents,spaces}=props
  const fromChat=typeof model.cloud==='string'
  const chinese=model.cloud==='merge-zh'
  const [guideOpen,setGuideOpen]=useState(fromChat)
  const inspectRef=useRef<number|null>(null)
  const cancelledMerge=useRef<number|null>(null)
  const api=preview?demo:nativeForge
  const el=useRef<HTMLDialogElement>(null)
  const lockedRef=useRef(false)
  const ticketRef=useRef<Ticket|undefined>(undefined)
  const [ticket,review]=useState<Ticket>()
  const [problem,warn]=useState('')
  const [activity,showActivity]=useState<Activity[]>()
  const [receipt,record]=useState<Receipt>()
  const [busy,wait]=useState('')
  const [accounts,found]=useState<Account[]>(preview?[{login:'alex',active:true},{login:'sam',active:false}]:[])
  const [repos,list]=useState<Repository[]>([])
  const [page,showPage]=useState(1)
  const sources=useMemo(()=>{
    const refs=[...(model.active?.refs??[]),...model.tasks.flatMap(t=>t.refs),...Array.from(model.branches.values())]
    const unique=new Map<string,{host:Host;repo:string;branch:string}>()
    for(const ref of refs){
      const entry=sourceFor(ref,model.branches.get(refKey(ref))?.label)
      if(entry&&!unique.has(entry.host+'/'+entry.repo))unique.set(entry.host+'/'+entry.repo,entry)
    }
    return unique
  },[model.active,model.tasks,model.branches])
  const first=fromChat?Array.from(sources.values()).find(source=>source.host===gh):sources.values().next().value
  const [target,setTarget]=useState<Target>(()=>({host:first?.host??gh,repo:first?.repo??(preview?exampleTarget.repo:''),account:preview?'alex':''}))
  const [data,show]=useState<Inventory>()
  const [selected,choose]=useState(first?.branch??'')
  const [revision,tick]=useState(0)
  const [taskId,setTask]=useState(model.active?.kind==='task'?model.active.id:'')
  const [local,setLocal]=useState<Local|null>()
  const [localIssue,hold]=useState('')
  const [baseName,setBase]=useState('')
  const [title,setTitle]=useState('')
  const [brief,write]=useState('')
  const [mode,setMode]=useState<'branches'|'agent'|'pr'>('branches')
  const activeTask=model.tasks.find(t=>t.id===taskId)
  const github=target.host===gh
  const repo=github?target.repo.trim().toLowerCase():target.repo.trim()
  const current={...target,repo}
  const snapshot=data?.snapshot
  const branch=snapshot?.branches.find(r=>r.name===selected)
  const base=snapshot?.branches.find(r=>r.name===baseName)
  const prs=snapshot?.pulls.filter(p=>p.head===selected)??[]
  const ref:Ref={repository:data?.key??'',branch:selected,origin:target.host+'/'+repo}
  const already=activeTask?.refs.some(r=>refKey(r)===refKey(ref))
  const attached=data?model.branches.get(refKey(ref))?.spaces??[]:[]
  const nearby=agents.filter(a=>attached.some(s=>s.id===a.space))
  const localNames=new Set(spaces.filter(s=>s.repository===data?.key).map(s=>s.branch))
  if(local)localNames.add(selected)
  const cancel=()=>{
    const t=ticketRef.current
    ticketRef.current=undefined
    review(undefined)
    if(t?.intent.action==='merge')cancelledMerge.current=t.intent.pr?.number??null
    if(t)void api.cancel(t.id).catch(()=>{})
  }
  const close=()=>{
    if(lockedRef.current)return
    if(ticketRef.current){cancel();return}
    model.showCloud(false)
  }
  useEffect(()=>showActivity(undefined),[data])
  function resetDetails(){
    setBase('');setTitle('');write('');setMode('branches');setLocal(undefined);hold('')
  }
  function update(patch:Partial<Target>){
    if(lockedRef.current||ticketRef.current)return
    setTarget({...target,...patch});resetDetails();choose('');show(undefined);warn('');record(undefined)
    if(patch.host||patch.account!==undefined){list([]);showPage(1)}
  }
  async function run(label:string,job:()=>Promise<void>){
    if(lockedRef.current)return
    lockedRef.current=true;wait(label);warn('')
    try{await job()}catch(err){warn(message(err))}
    finally{lockedRef.current=false;wait('')}
  }
  async function load(preferred=selected){
    show(undefined);resetDetails()
    const inventory=await api.read(current)
    const s=inventory.snapshot
    const name=s.branches.find(b=>b.name===preferred)?.name||s.defaultBranch||s.branches[0]?.name||''
    setTarget(current);show(inventory);choose(name);tick(i=>i+1)
    setBase(s.defaultBranch)
  }
  function refresh(){
    record(undefined)
    void run('Reading branches…',()=>load())
  }
  useLayoutEffect(()=>{
    const dialog=el.current!
    dialog.showModal()
    return ()=>{dialog.close();if(ticketRef.current)void api.cancel(ticketRef.current.id).catch(()=>{})}
  },[])
  useEffect(()=>{
    let active=true
    if(preview)void Promise.resolve().then(()=>{if(active)refresh()})
    return ()=>{active=false}
  },[])
  useEffect(()=>{
    if(!branch)return
    let active=true
    setLocal(undefined);hold('')
    api.local(current,selected).then(value=>{if(active)setLocal(value)},err=>{if(active)hold(message(err))})
    return ()=>{active=false}
  },[revision,branch])
  const taskText=branch?[activeTask?.goal||'Review this branch and suggest the next step.',
    'Repository '+target.host+'/'+repo,'Branch '+selected,'Reviewed commit '+branch.sha].join('\n'):''
  function link(){
    if(!branch||!data||model.issue)return
    void run('Saving task link…',async()=>{
      if(!activeTask){
        model.showCloud(false)
        model.edit({refs:[ref],draft:{name:'',goal:''}})
        return
      }
      if(!already)await model.update({...activeTask,refs:[...activeTask.refs,ref]})
      props.visit(activeTask)
    })
  }
  function prepare(b:Branch,details:Omit<Intent,'branch'|'target'>){
    record(undefined)
    void run('Verifying the selected revision…',async()=>{
      const intent={...details,branch:b,target:current}
      try{
        const result=await api.preview(intent)
        if(!result.id||!sameIntent(result.intent,intent)){
          if(result.id)await api.cancel(result.id)
          throw Error('The action changed. Review the branch again.')
        }
        ticketRef.current=result
        review(result)
      }catch(err){
        // A failed recheck invalidates the suggestion, including its shortcut.
        if(intent.action==='merge'){show(undefined);resetDetails()}
        throw err
      }
    })
  }
  function commit(){
    const t=ticketRef.current
    if(!t||lockedRef.current)return
    ticketRef.current=undefined
    void run('Verifying and submitting…',async()=>{
      try{
        const result=await api.apply(t.id)
        record(result)
        await load()
      }catch(err){
        show(undefined);resetDetails()
        throw err
      }finally{review(undefined)}
    })
  }
  function browse(n:number){
    void run('Listing repositories…',async()=>{
      const items=await api.repos(target.account,n)
      list(items);showPage(n)
      if(!items.length)warn('No repositories on this page.')
    })
  }
  function open(url:string){void run('Opening review…',()=>api.open(url))}
  function selectBranch(name:string){
    if(name===selected||busy)return
    resetDetails();record(undefined);warn('');choose(name);setBase(snapshot?.defaultBranch??'')
  }
  function inspect(pull:Pull){
    if(lockedRef.current||ticketRef.current)return
    inspectRef.current=pull.number
    selectBranch(pull.head)
    setGuideOpen(false)
  }
  useLayoutEffect(()=>{
    if(!guideOpen&&inspectRef.current!==null){
      const card=el.current?.querySelector<HTMLElement>('[data-pr="'+inspectRef.current+'"]')
      inspectRef.current=null
      card?.focus()
      card?.scrollIntoView({block:'nearest'})
    }
  },[guideOpen])
  useLayoutEffect(()=>{
    const number=cancelledMerge.current
    if(!ticket&&number!==null){
      cancelledMerge.current=null
      const selector=guideOpen?'.mg-review':'[data-pr="'+number+'"] .fg-merge'
      el.current?.querySelector<HTMLButtonElement>(selector)?.focus()
    }
  },[ticket,guideOpen])
  const guide=github&&snapshot&&(snapshot.pulls.length>0||fromChat||snapshot.truncated)
  const enabled=repo&&(!github||target.account)
  const hasCatalog=repos.length>0||page>1
  return <dialog className="forge" aria-label="Cloud branches" ref={el} onCancel={e=>{e.preventDefault();close()}}>
    <header className="fg-heading"><div className="fg-icon"><Cloud size={21}/></div>
      <div><h2>Cloud branches</h2><small>{preview?'Offline demo · All changes are simulated':'Load branches on demand · No background Git operations'}</small></div>
      <button onClick={close} disabled={!!busy} aria-label="Close cloud branches"><X size={17}/></button>
    </header>
    {ticket?<Review ticket={ticket} cancel={cancel} preview={preview} commit={commit} pending={!!busy}/>:<>
    <fieldset disabled={!!busy} className="fg-controls">
      <div className="fg-line">
        <label>Platform<select aria-label="Git platform" value={target.host} onChange={e=>{
          const host=e.target.value as Host
          update({host,account:host===gh?accounts[0]?.login??'':'',repo:''})
        }}>{Object.entries(providers).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        {github&&<label>Account<select aria-label="GitHub account" value={target.account} disabled={!accounts.length}
          onChange={e=>update({account:e.target.value,repo:''})}>
          {!accounts.length&&<option value="">Check logins</option>}
          {accounts.map(a=><option key={a.login} value={a.login}>{a.login}{a.active?' · Active':''}</option>)}
        </select></label>}
        <label className="fg-repo">Repository<input aria-label="Repository" value={target.repo} maxLength={320} onChange={e=>update({repo:e.target.value})}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&enabled)refresh()}} placeholder={github?'owner/repository':'group/project'} spellCheck={false}/></label>
        <button className="fg-primary" disabled={!enabled} onClick={refresh}><RefreshCw size={13}/>{data?'Refresh':'Load branches'}</button>
      </div>
      <div className="fg-links">
        {github?<><button onClick={()=>void run('Checking GitHub CLI…',async()=>{
          show(undefined);resetDetails();record(undefined);found([]);list([]);showPage(1)
          setTarget({...target,account:''})
          const items=await api.accounts();found(items)
          if(!items.length)throw Error('Run gh auth login in your terminal, then check accounts again.')
          setTarget({...target,account:items.find(a=>a.login===target.account)?.login??items[0].login})
        })}>{accounts.length?'Recheck logins':'Check GitHub accounts'}</button>
        {target.account&&<button onClick={()=>browse(1)}>Browse repositories</button>}</>:<span>Public HTTPS branches · Review and write access stay with {providers[target.host]}.</span>}
        {sources.size>0&&<select aria-label="Linked repository" value="" onChange={e=>{
          const next=sources.get(e.target.value)
          if(next){update({host:next.host,repo:next.repo,account:next.host===gh?target.account||accounts[0]?.login||'':''});choose(next.branch)}
        }}><option value="">From your workbench</option>{[...sources.keys()].map(k=><option key={k}>{k}</option>)}</select>}
        {snapshot&&<span className="fg-meta">{snapshot.private&&<LockKeyhole size={12}/>}{snapshot.ownerType}{snapshot.private?' · Private':''}</span>}
      </div>
      {hasCatalog&&<div className="fg-line fg-catalog">
        <select aria-label="Your repositories" value="" onChange={e=>{if(e.target.value)update({repo:e.target.value})}}>
          <option value="">Choose a repository · page {page}</option>
          {repos.map(r=><option key={r.repo} value={r.repo}>{r.repo} · {r.ownerType}{r.private?' · Private':''}</option>)}
        </select>
        <button disabled={page===1} onClick={()=>browse(page-1)}>Previous</button>
        <button disabled={repos.length<50||page>=100} onClick={()=>browse(page+1)}>Next</button>
        <button onClick={()=>{list([]);showPage(1)}}>Hide</button>
      </div>}
    </fieldset>
    {busy&&<div className="fg-status" role="status">{busy}</div>}
    {problem&&<div className="fg-status fg-error" role="alert">{problem}</div>}
    {receipt&&<div className="fg-status fg-success" role="status"><Check size={14}/>{receipt.outcome} · {receipt.reference}
      {!preview&&receipt.reference.toLowerCase().startsWith('https://github.com/'+repo+'/')&&<button disabled={!!busy} onClick={()=>open(receipt.reference)}>Open</button>}</div>}
    {snapshot?.truncated&&<div className="fg-status">Partial list · Some branches or requests are outside this view. Check the provider before acting.</div>}
    {guide&&snapshot&&
      <MergeReview snapshot={snapshot} zh={chinese} busy={!!busy} open={guideOpen}
        toggle={()=>setGuideOpen(v=>!v)} inspect={inspect}
        review={(pr,head,base)=>prepare(head,{action:'merge',pr,base})}/>}
    {snapshot&&data?<div className="fg-grid" hidden={!!guide&&guideOpen}>
      <BranchMap key={JSON.stringify(current)} branches={snapshot.branches} pulls={snapshot.pulls} defaultBranch={snapshot.defaultBranch}
        local={localNames} selected={selected} choose={selectBranch}/>
      <fieldset disabled={!!busy} className="fg-side" key={selected}>
      {branch?<div className="fg-scroll">
        <div className="fg-branch"><GitBranch size={17}/><strong>{selected}</strong><code title={branch.sha}>{branch.sha.slice(0,9)}</code></div>
        <p>{attached.length} local {attached.length===1?'workspace':'workspaces'} · {nearby.length} {nearby.length===1?'agent':'agents'} · {local?'Local copy available':'Remote reference'}</p>
        <div className="fg-block">
          <h4><GitPullRequest size={14}/>Review</h4>
          {prs.map(p=>{
            const into=snapshot.branches.find(r=>r.name===p.base)
            const merge=canMerge(p,branch,into)
            return <div className="fg-pull" data-pr={p.number} tabIndex={-1} key={p.number}>
              <b>#{p.number} · {p.title}</b>
              {activity?.filter(item=>item.number===p.number).map(item=><div className="fg-agent" key={item.id}>
                <Bot size={14}/> Copilot · {item.state.replaceAll('_',' ')}
                {!preview&&<button onClick={()=>open(reviewURL(current,p)+'/agent-sessions/'+item.id)}>View session</button>}
              </div>)}
              <p>Into {p.base} · {p.draft?'Draft · ':''}{p.state==='DIRTY'?'Conflict':p.state} · {p.review==='UNKNOWN'?'Review unknown':p.review.replaceAll('_',' ')}</p>
              <div className="fg-buttons"><button onClick={()=>open(reviewURL(current,p))} disabled={preview}><ExternalLink size={12}/>View PR</button>
              <button className="fg-merge" disabled={!merge} onClick={()=>prepare(branch,{action:'merge',pr:p,base:into})}>Review merge</button></div>
            </div>
          })}
          {!prs.length&&<p>{github?'No open same-repository PR in this view.':'Check pull requests and conflicts on '+providers[target.host]+'.'}</p>}
          <div className="fg-buttons">
            {!preview&&<button onClick={()=>open(reviewURL(current))}><ExternalLink size={12}/>All reviews</button>}
            {github&&<button disabled={snapshot.truncated||snapshot.branches.length<2} onClick={()=>setMode(mode==='pr'?'branches':'pr')}>New pull request</button>}
          </div>
          {mode==='pr'&&<div className="fg-edit">
            <label>Base branch<select value={baseName} onChange={e=>setBase(e.target.value)}>
              <option value="">Choose a branch</option>{snapshot.branches.map(r=><option key={r.name} disabled={r.name===selected} value={r.name}>{r.name}</option>)}
            </select></label>
            <label>Pull request title<input value={title} maxLength={180} onChange={e=>setTitle(e.target.value)}/></label>
            <button disabled={!base||base.sha===branch.sha||!title.trim()||prs.some(p=>p.base===base.name)}
              onClick={()=>prepare(branch,{action:'create',base,message:title.trim()})}>Review pull request</button>
          </div>}
        </div>
        <div className="fg-block">
          <h4><FolderGit2 size={15}/>Local copy</h4>
          {localIssue?<p className="fg-error">{localIssue}</p>:local?<><p>Local commit {local.sha.slice(0,10)} · {local.sha===branch.sha?'Matches remote':'Different from remote'}</p>
            <input readOnly aria-label="Local checkout path" value={local.path} onFocus={e=>e.target.select()}/>
            <div className="fg-buttons">
              {!preview&&<button onClick={()=>void run('Opening folder…',()=>api.reveal(current,selected))}>Show folder</button>}
              <button onClick={()=>tick(n=>n+1)}>Recheck local</button>
              {github&&<button disabled={!snapshot.defaultBranch||selected===snapshot.defaultBranch||local.sha===branch.sha}
                onClick={()=>prepare(branch,{action:'push',localSha:local.sha})}>Review push</button>}
            </div></>:local===null?<button onClick={()=>prepare(branch,{action:'checkout'})}>Check out locally</button>:<p>Checking this device…</p>}
        </div>
        <div className="fg-block">
          <h4><Link2 size={15}/>Project</h4>
          <div className="fg-line"><select aria-label="Link branch to task" value={taskId} onChange={e=>{setTask(e.target.value);write('')}}>
            <option value="">New task</option>{model.tasks.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
          </select><button disabled={!!model.issue} onClick={link}>{already?'Open task':activeTask?'Link branch':'Create task'}</button></div>
          <p>Link the branch by repository and name. The link follows future commits.</p>
        </div>
        <div className="fg-block">
          <h4><Bot size={15}/>Work on this branch</h4>
          <div className="fg-buttons">
            <button onClick={()=>props.plan(taskText)}>Plan in Canvas</button>
            <button onClick={()=>props.remote({title:activeTask?.name||'Branch review',prompt:taskText})}>Send to device</button>
            {github&&<button onClick={()=>{if(!brief)write(taskText);setMode(mode==='agent'?'branches':'agent')}}>GitHub agent</button>}
          </div>
          <p>Canvas and device drafts include a branch reference and optional goal. They do not grant file access.</p>
          {github&&prs.length>0&&<details className="fg-activity">
            <summary>GitHub agent activity</summary>
            <p>Check up to 100 recent sessions on this account. Only matches for this repository and PR are shown.</p>
            <button onClick={()=>void run('Checking GitHub tasks…',async()=>{showActivity(undefined);showActivity(await api.activity(current))})}>Check agent activity</button>
            {activity&&<p role="status">{activity.filter(a=>prs.some(p=>p.number===a.number)).length} matching sessions · See Review above</p>}
          </details>}
          {mode==='agent'&&<div className="fg-edit"><label>GitHub task<textarea value={brief} rows={5} maxLength={4000} onChange={e=>write(e.target.value)}/></label>
            <small>Requires Copilot access. Charges may apply.</small>
            <button disabled={!brief.trim()} onClick={()=>prepare(branch,{action:'agent',message:brief.trim()})}>Review cloud task</button></div>}
        </div>
      </div>:<p>No supported branch selected.</p>}
      </fieldset>
    </div>:!busy&&<div className="fg-empty"><FolderGit2 size={30}/><h3>{fromChat&&github?(chinese?'小枝 · 查看合并顺序':'Sprig · Review merge order'):'Bring a branch into your project'}</h3>
      <p>{github&&fromChat&&chinese?'点击 Check GitHub accounts 核对账号，选择仓库后点击 Load branches。小枝会列出建议顺序和需要解决的问题。不会自动合并。':github?'Check GitHub CLI logins, then choose a personal or organization repository. Use gh auth login in your terminal to add another account.':
        'Enter the public repository path, including the owner or group. Canvas reads branch names and commit IDs through Git.'}</p>
      <small>Loading branches does not change a local checkout.</small>
    </div>}
    </>}
  </dialog>
}
