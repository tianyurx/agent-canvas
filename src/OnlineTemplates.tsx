import {useEffect,useRef,useState} from 'react'
import {invoke,isTauri} from '@tauri-apps/api/core'
import {Check,Copy,RefreshCw} from 'lucide-react'
import {useLanguage} from './teamLanguage'
import {DraftError,chatRoles,maxRoles,type Workflow} from './workflowDraft'
import {readPackage,type PackageFile} from './workflowPackage'
import {askChat,fileName,folderOf,projectUrl,readRoles} from './workflowRoles'

type Text=ReturnType<typeof useLanguage>
type Project={repo:string;about:string;stars:number;license:string;updated:string;created:string}
type Listed={at:number;projects:Project[];problem:string}
type Contents={project:Project;commit:string;packages:{root:string;agents:string[];others:number}[];roles:string[];partial:boolean}
type Kind='roles'|'systems'|'new'|'search'
const online=<T,>(request:object)=>invoke<T>('workflow_online',{request})
const why=(e:unknown,l:Text)=>{
  if(e instanceof DraftError)return l(e.en,e.zh)
  const s=typeof e==='string'?e:''
  return s.startsWith('GitHub limits')?l(s,'GitHub 限制了未登录时的查询次数，请过几分钟再试。'):s.startsWith('This project was not found')?l(s,'在 GitHub 上没有找到这个项目。'):
    s.startsWith('GitHub could not')?l(s,'连不上 GitHub，请检查网络后重试。'):s==='This file is not text.'?l(s,'这个文件不是文字。'):l(s||'Could not read this from GitHub.','读取 GitHub 时出错，请重试。')
}
const terms=(license:string)=>!license?'none':license==='NOASSERTION'?'unclear':'stated'

// Reads GitHub when the person opens it, so the lists are as current as GitHub's own.
export function OnlineTemplates({open}:{open:(w:Workflow)=>void}){
  const l=useLanguage(),zh=l('en','zh')==='zh'
  const [kind,choose]=useState<Kind>('roles'),[query,type]=useState(''),[found,list]=useState<Listed>()
  const [error,warn]=useState(''),[busy,lock]=useState(false),[project,show]=useState<Contents>(),[picked,pick]=useState<string[]>([]),[copied,copy]=useState(false),[filter,narrow]=useState('')
  // An answer that arrives after the person moved on is dropped.
  const turn=useRef(0)
  async function ask<T>(request:object,then:(v:T)=>void|Promise<void>){
    const mine=++turn.current
    lock(true);warn('')
    try{const value=await online<T>(request);if(mine===turn.current)await then(value)}
    catch(e){if(mine===turn.current)warn(why(e,l))}
    finally{if(mine===turn.current)lock(false)}
  }
  const look=(next:Kind,again=false)=>{choose(next);if(!again)list(undefined);void ask<Listed>({ask:'search',kind:next,query:next==='search'?query:'',again},list)}
  useEffect(()=>{if(isTauri())look('roles');return ()=>{turn.current++}},[])
  const enter=(repo:string)=>{pick([]);narrow('');copy(false);void ask<Contents>({ask:'contents',repo},show)}
  const load=(paths:string[],then:(files:PackageFile[])=>Promise<Workflow>)=>ask<PackageFile[]>({ask:'files',repo:project!.project.repo,commit:project!.commit,paths},async files=>open(await then(files)))
  if(!isTauri())return <p>{l('Open this in the Mac app or from a chat to see live projects.','请在 Mac 版或聊天打开的网页里查看实时项目。')}</p>
  if(project){
    const p=project.project,source={repo:p.repo,commit:project.commit,license:p.license,about:p.about},allowed=terms(p.license)!=='none'
    const rows=project.roles.filter(r=>r.toLowerCase().includes(filter.toLowerCase())),groups=[...new Set(rows.map(folderOf))]
    const say=askChat(p.repo,allowed,zh)
    return <div className="wf-online"><div className="wf-actions"><button type="button" onClick={()=>{turn.current++;lock(false);show(undefined);warn('')}}>{l('Back','返回')}</button><strong>{p.repo}</strong></div>
      <p>{p.about}</p>
      <small>{[l('Stars ','星标 ')+p.stars.toLocaleString(),terms(p.license)==='stated'?p.license:terms(p.license)==='unclear'?l('Licence not recognised. Check it at the source before sharing.','许可无法识别，分享前请到来源核对。'):l('No licence stated','没有写明许可'),l('updated ','更新于 ')+p.updated].join(' · ')}</small>
      <code className="wf-link">{projectUrl(source)}</code>
      {error&&<p role="alert">{error}</p>}
      {allowed&&project.packages.map(x=><div key={x.root} className="pp-line"><span>{x.root.replace(/\/$/,'')||p.repo} · {x.agents.length+l(' roles',' 个角色')}</span>
        {x.agents.length>maxRoles?<small>{l(`Over the limit of ${maxRoles}`,`超过上限 ${maxRoles} 个`)}</small>:
          <button type="button" disabled={busy} onClick={()=>void load([x.root+'COMPANY.md',...x.agents],async files=>{
            const w=await readPackage(files.map(f=>({...f,path:f.path.slice(x.root.length)})))
            return {...w,source:{...w.source,location:projectUrl(source,x.root.replace(/\/$/,'')),license:w.source.license||p.license}}})}>{l('Preview','预览')}</button>}</div>)}
      {allowed&&project.roles.length>0&&<>
        <p>{l(`This project has ${project.roles.length} role files. Choose up to ${chatRoles} in the order they should work. You can change the order later.`,`这个项目有 ${project.roles.length} 个角色文件。按工作顺序最多选 ${chatRoles} 个，之后还能调整顺序。`)}</p>
        <div className="wf-actions"><input type="text" aria-label={l('Filter roles','筛选角色')} placeholder={l('Filter roles','筛选角色')} value={filter} onChange={e=>narrow(e.target.value)}/>
          <button type="button" className="pp-primary" disabled={busy||!picked.length} onClick={()=>void load(picked,files=>readRoles(files,source))}>{l('Preview ','预览 ')+(picked.length||'')+l(' roles',' 个角色')}</button></div>
        {!!picked.length&&<small>{picked.map((x,i)=>`${i+1}. ${fileName(x)}`).join('  ')}</small>}
        <div className="wf-picks">{groups.map(g=><fieldset key={g}><legend>{g}</legend>{rows.filter(r=>folderOf(r)===g).map(r=>
          <label key={r}><input type="checkbox" checked={picked.includes(r)} disabled={!picked.includes(r)&&picked.length>=chatRoles} onChange={()=>pick(old=>old.includes(r)?old.filter(x=>x!==r):[...old,r])}/> {fileName(r)}</label>)}</fieldset>)}</div></>}
      {project.partial&&<small>{l('GitHub listed only part of this very large project.','项目太大，GitHub 只列出了一部分文件。')}</small>}
      <section className="wf-copy"><span>{!allowed?l('Without a licence its text is not copied. A chat can describe the method instead.','没有许可就不复制原文，可以让聊天概括它的方法：'):project.roles.length||project.packages.length?
        l('Or let Codex or Claude Code read the whole project and design the workflow','也可以让 Codex 或 Claude Code 读完整个项目再整理'):l('This project has no role files. Let Codex or Claude Code read it and design the workflow','这个项目没有角色文件，可以让 Codex 或 Claude Code 读完后整理成工作流')}</span>
        <pre>{say}</pre><button type="button" onClick={()=>void navigator.clipboard.writeText(say).then(()=>copy(true),()=>{})}>{copied?<Check size={14}/>:<Copy size={14}/>}{copied?l('Copied','已复制'):l('Copy','复制')}</button></section>
    </div>
  }
  const tabs:[Kind,string][]=[['roles',l('Role collections','角色合集')],['systems',l('Popular systems','热门架构')],['new',l('New in 90 days','近 90 天新出')]]
  return <div className="wf-online"><form className="wf-actions" onSubmit={e=>{e.preventDefault();const named=/^(?:https?:\/\/github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\.git|\/.*)?$/i.exec(query.trim());if(named)enter(named[1]);else if(query.trim())look('search')}}>
      {tabs.map(([k,name])=><button type="button" key={k} aria-pressed={kind===k} onClick={()=>look(k)}>{name}</button>)}
      <input type="text" aria-label={l('Search GitHub','搜索 GitHub')} placeholder={l('Words, or a GitHub address','关键词，或 GitHub 地址')} maxLength={200} value={query} onChange={e=>type(e.target.value)}/>
      <button disabled={!query.trim()||busy}>{l('Search','搜索')}</button>
      <button type="button" disabled={busy||kind==='search'&&!query.trim()} onClick={()=>look(kind,true)}><RefreshCw size={13}/>{l('Refresh','刷新')}</button></form>
    <small>{busy?l('Reading GitHub…','正在读取 GitHub…'):found?l('Read from GitHub at ','读取自 GitHub，')+new Date(found.at).toLocaleTimeString(zh?'zh-CN':'en',{hour:'2-digit',minute:'2-digit'})+l(', most stars first. Stars show attention, not quality.','，按星标排序。星标代表关注度，不代表质量。'):''}</small>
    {(error||found?.problem)&&<p role="alert">{error||why(found!.problem,l)+(found!.projects.length?l(' This is the last list that could be read.',' 下面是最近一次读到的列表。'):'')}</p>}
    {found?.projects.length===0&&<p>{l('Nothing was found.','没有找到。')}</p>}
    <div className="wf-library">{found?.projects.map(p=><button type="button" key={p.repo} disabled={busy} onClick={()=>enter(p.repo)}>
      <strong>{p.repo}</strong><small>{p.about}</small>
      <small>★ {p.stars.toLocaleString()} · {terms(p.license)==='stated'?p.license:terms(p.license)==='unclear'?l('licence unclear','许可不明确'):l('no licence','没有许可')} · {kind==='new'?l('created ','创建于 ')+p.created:l('updated ','更新于 ')+p.updated}</small></button>)}</div>
    <small>{l('Only your search words and the project you open are sent to GitHub, without an account. Nothing is installed.','只会把搜索词和你打开的项目名发给 GitHub，不使用账号，也不会安装任何东西。')}</small></div>
}
