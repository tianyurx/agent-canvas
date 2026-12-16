import { useRef, useState } from 'react'
import { FileJson, Link2 } from 'lucide-react'
import { bookmark, cloudKey, groupUnassigned, readExport, sourceName, type CloudRow } from './cloudDirectory'

export function CloudSessionImport({saved,zh,commit,cancel}:{
  saved:CloudRow[];zh:boolean;commit:(rows:CloudRow[])=>void;cancel:()=>void
}){
  const t=(en:string,cn:string)=>zh?cn:en
  const [file,mode]=useState(false)
  const [link,setLink]=useState('')
  const [name,setName]=useState('')
  const [project,setProject]=useState('')
  const [folder,setFolder]=useState('')
  const [parent,setParent]=useState('')
  const [problem,error]=useState('')
  const [rows,setRows]=useState<CloudRow[]>([])
  const [query,search]=useState('')
  const [picks,choose]=useState(new Set<string>())
  const token=useRef(0)
  function reset(){
    token.current++
    setRows([]);error('');choose(new Set());search('');setFolder('')
  }
  async function read(files:File[]){
    reset()
    if(!files.length)return
    const seq=token.current
    if(files.length>3||files.reduce((n,f)=>n+f.size,0)>32*1024*1024){
      error(t('Choose up to three JSON files, 32 MB total.','请选择最多三个 JSON 文件，总计不超过 32 MB。'));return
    }
    try{
      const items=readExport(await Promise.all(files.map(async f=>({name:f.name,data:JSON.parse(await f.text())}))))
      if(seq!==token.current)return
      if(!items.length)throw Error()
      setRows(items)
    }catch{if(seq===token.current)error(t('Check the JSON format, thread IDs and parent relationships.','请核对 JSON 格式、会话 ID 和父子关系。'))}
  }
  const visible=rows.filter(r=>[r.title,r.project,r.id].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const parents=new Map(saved.map(r=>[cloudKey(r),r]))
  return <form className="cs-import" onSubmit={event=>{
    event.preventDefault()
    try{
      if(file)commit(groupUnassigned(rows.filter(r=>picks.has(cloudKey(r))),folder))
      else commit([bookmark(link,name,project,parents.get(parent))])
    }catch{error(t('Use a direct conversation URL without parameters and a parent from the same service.',
      '请使用无参数的原会话链接，并选择同一来源的上级。'))}
  }}>
    <h3>{t('Import sessions','导入会话')}</h3>
    <div className="cs-actions">
      <button type="button" aria-pressed={!file} onClick={()=>{reset();mode(false)}}><Link2 size={14}/>{t('Link','链接')}</button>
      <button type="button" aria-pressed={file} onClick={()=>{reset();mode(true)}}><FileJson size={14}/>{t('Export file','导出文件')}</button>
    </div>
    {file?<><p>{t('Select Claude conversations.json, optionally with projects.json, or a Codex cloud task list. Files are read locally. Select the entries you want to keep.',
      '选择 Claude 的 conversations.json，可同时选择 projects.json，或导入 Codex 云任务列表。文件在本机解析，勾选要保留的会话。')}</p>
      <input aria-label={t('Export files','导出文件选择')} type="file" accept=".json,application/json" multiple onChange={e=>void read(Array.from(e.target.files??[]))}/>
      {!!rows.length&&<>
        {rows.some(r=>!r.project&&!r.projectId)&&<label>{t('Project for ungrouped chats (optional)','没有归属的会话放入项目（选填）')}
          <input maxLength={100} value={folder} onChange={e=>setFolder(e.target.value)}/></label>}
        <input type="search" aria-label={t('Search export','搜索导出记录')} placeholder={t('Search export','搜索导出记录')} value={query} onChange={e=>search(e.target.value)}/>
        <label className="cs-choice"><input type="checkbox" checked={!!visible.length&&visible.every(r=>picks.has(cloudKey(r)))}
          onChange={e=>{const next=new Set(picks);for(const r of visible)e.target.checked?next.add(cloudKey(r)):next.delete(cloudKey(r));choose(next)}}/>
          {t('Select visible','选中当前结果')} · {visible.length}</label>
        <div className="cs-picks">{visible.map(r=><label key={cloudKey(r)} className="cs-choice">
          <input type="checkbox" checked={picks.has(cloudKey(r))} onChange={e=>{const next=new Set(picks)
            if(e.target.checked)next.add(cloudKey(r));else next.delete(cloudKey(r));choose(next)}}/>
          <span>{r.title||r.id}<small>{r.project||r.projectId||sourceName[r.source]} · {r.id.slice(-8)}</small></span></label>)}</div>
      </>}
    </>:<>
      <p>{t('Paste a Claude chat, Claude Code or Codex cloud task URL. For Claude Code, you can also use Copy → Session ID. The original service checks access when opened.',
        '粘贴 Claude 聊天、Claude Code 或 Codex 云任务链接。Claude Code 也可以用「复制 → 会话 ID」。打开时由原平台核验访问权限。')}</p>
      <label>{t('Session link or Claude Code ID','会话链接或 Claude Code ID')}<input type="text" placeholder="https://claude.ai/chat/…" autoComplete="off" spellCheck={false} value={link} onChange={e=>setLink(e.target.value)} required/></label>
      <label>{t('Title (optional)','标题（选填）')}<input maxLength={140} value={name} onChange={e=>setName(e.target.value)}/></label>
      {!parent&&<label>{t('Project (optional)','项目（选填）')}<input maxLength={100} value={project} onChange={e=>setProject(e.target.value)}/></label>}
      {!!saved.length&&<label>{t('Parent thread','上级线程')}<select value={parent} onChange={e=>setParent(e.target.value)}>
        <option value="">{t('Main thread','主线程')}</option>{saved.map(r=><option key={cloudKey(r)} value={cloudKey(r)}>{sourceName[r.source]} · {r.title||r.id} · {r.id.slice(-6)}</option>)}</select></label>}
    </>}
    <small>{t('Only directory details are saved on this device. No messages, sign-ins or send permissions are imported.',
      '只在本机保存目录信息，不导入聊天正文、登录信息或发送权限。')}</small>
    {problem&&<p role="alert">{problem}</p>}
    <div className="cs-actions"><button type="submit" className="cs-primary" disabled={file?!picks.size:!link.trim()}>{t('Import','导入')}{file?' · '+picks.size:''}</button>
      <button type="button" onClick={cancel}>{t('Cancel','取消')}</button></div>
  </form>
}
