import {useEffect,useRef,useState,type ReactNode} from 'react'
import {get,update} from 'idb-keyval'
import {ArrowLeft,BookOpen,ChevronRight,Clipboard,Download,FileJson,FolderOpen,Library,Trash2} from 'lucide-react'
import {useLanguage} from './teamLanguage'
import {teamLimit,type Team} from './agentTeam'
import {builtIns,categories,documentText,exportDocument,family,importedKey,maxBytes,pathOf,readDocument,
  readImports,readTeamFile,updateImports,type Edition,type Publication,type TeamDocument} from './teamDocument'
import {GoogleCase} from './GoogleCase'
import './teamExchange.css'

const files=import.meta.glob<string>('../templates/teams/canvas/*/v1.*.json',{query:'?raw',import:'default',eager:true})
const categoryNames:Record<Publication['category'],[string,string]>={
  engineering:['Engineering','工程'],research:['Research','调研'],content:['Content','内容'],
  commerce:['Commerce','电商'],operations:['Operations','运营'],other:['Other','其他']
} as const
export type ExchangeView='official'|'import'|'local'|'export'
type Props={navigation?:ReactNode;view:ExchangeView;draft?:Team;close:()=>void;open:(item:Edition)=>void;goal?:string;source?:Edition}

export function SourceLabel({item}:{item:Edition}){
  const l=useLanguage()
  const {doc,builtIn}=item
  return <span className="exchange-origin">
    <b className={builtIn?'official':'unverified'}>{builtIn?l('Built-in example','内置示例'):l('Self-reported · unverified','自报来源 · 未核实')}</b>
    <bdi>{family(doc)}</bdi> · v{doc.version} · {doc.language}
  </span>
}

function Review({doc,builtIn}:Edition){
  const l=useLanguage()
  return <div className="exchange-review">
    <strong><bdi>{doc.title}</bdi></strong>
    <small>{doc.format} · {l(...categoryNames[doc.category])} · {l('Permissions','权限')} []</small>
    <p dir="auto">{doc.description}</p>
    <b>{l('Goal','目标')}</b>
    <p dir="auto">{doc.goal}</p>
    {builtIn&&doc.name==='google-equity'&&<GoogleCase zh={doc.language==='zh-CN'}/>}
    {doc.parts.map(p=><article key={p.id}>
      <small>{p.id} · {p.kind} · {p.after.length?l('After ','依赖 ')+p.after.join(' + '):l('Independent','独立执行')}</small>
      <strong><bdi>{p.title}</bdi></strong>
      <p dir="auto">{p.instruction}</p>
      <b>{l('Acceptance','验收')}</b> <bdi>{p.acceptance}</bdi>
    </article>)}
  </div>
}

function Output({doc}:{doc:TeamDocument}){
  const l=useLanguage()
  const [status,note]=useState('')
  const raw=documentText(doc)
  async function copy(){
    try{await navigator.clipboard.writeText(raw);note(l('Copied','已复制'))}
    catch{note(l('Select and copy the JSON below.','请选择下方 JSON 手动复制。'))}
  }
  function download(){
    const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}))
    const a=document.createElement('a')
    a.href=url
    a.download=[doc.publisher,doc.name,'v'+doc.version,doc.language,'json'].join('.')
    document.body.appendChild(a)
    try{a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
    note(l('If no file appears, copy the JSON instead.','若未出现文件，请复制 JSON。'))
  }
  return <div className="exchange-output">
    <small>{l('Contribution path','投稿路径')} · templates/{pathOf(doc)}</small>
    <textarea aria-label={l('JSON to export','待导出的 JSON')} rows={6} value={raw} readOnly spellCheck={false} onFocus={e=>e.target.select()}/>
    <div className="exchange-tools">
      <button type="button" onClick={download}><Download size={14}/>{l('Download JSON','下载 JSON')}</button>
      <button type="button" onClick={()=>void copy()}><Clipboard size={14}/>{l('Copy JSON','复制 JSON')}</button>
      <small role="status">{status}</small>
    </div>
  </div>
}

function PublishDraft({draft,source,goal}:Pick<Props,'draft'|'source'|'goal'>){
  const l=useLanguage()
  const [fields,set]=useState<Publication>(()=>({
    publisher:'',name:'',version:1,category:source?.doc.category??'other',
    language:source?.doc.language??(l('en','zh')==='zh'?'zh-CN':'en'),
    goal:goal?.replace(/[\r\n\t]+/g,' ').trim()??'',description:source?.doc.description??''
  }))
  const [out,show]=useState<TeamDocument>()
  const [error,warn]=useState('')
  const patch=(values:Partial<Publication>)=>{set({...fields,...values});show(undefined);warn('')}
  if(!draft)return <p role="alert">{l('Name your team and check the roles before exporting.','导出前请先填写模板名称并检查角色。')}</p>
  function preview(){
    if(!draft)return
    try{show(exportDocument(draft,fields))}
    catch(e){warn(l('Check the field or size limit','请核对字段或文件大小')+' · '+(e instanceof Error?e.message:'JSON'))}
  }
  return <>
    <strong>{l('Export a copy','导出副本')} · <bdi>{draft.name}</bdi></strong>
    <small>{l('Check every field for private text. Role line breaks become spaces. No layout, models, accounts, approvals or history. Nothing is published.',
      '逐项移除私密文字。角色换行会转为空格，不包含布局、模型、账号、授权或会话历史。导出不会自动发布。')}</small>
    <div className="team-fields">
      <label>{l('Publisher ID','作者标识')}<input value={fields.publisher} maxLength={32} placeholder="studio" onChange={e=>patch({publisher:e.target.value})}/></label>
      <label>{l('Template ID','模板标识')}<input value={fields.name} maxLength={32} placeholder="review-team" onChange={e=>patch({name:e.target.value})}/></label>
      <label>{l('Version','版本')}<input type="number" min={1} max={999999} value={fields.version||''} onChange={e=>patch({version:Number(e.target.value)})}/></label>
      <label>{l('Category','分类')}<select value={fields.category} onChange={e=>patch({category:e.target.value as Publication['category']})}>
        {categories.map(c=><option key={c} value={c}>{l(...categoryNames[c])}</option>)}
      </select></label>
      <label>{l('Language','语言')}<select value={fields.language} onChange={e=>patch({language:e.target.value as Publication['language']})}>
        <option value="en">English</option><option value="zh-CN">简体中文</option>
      </select></label>
    </div>
    <small>{l('For contributions use your lowercase GitHub login. IDs start with a letter or digit and can include _ or -. The publisher canvas is reserved.',
      '投稿时作者标识使用小写 GitHub 用户名。标识以字母或数字开头，可含下划线或短横线。canvas 为内置示例保留。')}</small>
    <label>{l('Description','简介')}<textarea rows={2} maxLength={180} value={fields.description} onChange={e=>patch({description:e.target.value})}/></label>
    <label>{l('Example goal','示例目标')}<textarea rows={2} maxLength={500} value={fields.goal} onChange={e=>patch({goal:e.target.value})}/></label>
    <button type="button" onClick={preview}>{l('Preview export','预览导出内容')}</button>
    {error&&<p role="alert">{error}</p>}
    {out&&<><Review doc={out} builtIn={false}/><Output doc={out}/></>}
  </>
}

function FileInput({preview}:{preview:(doc:TeamDocument)=>void}){
  const l=useLanguage()
  const [raw,edit]=useState('')
  const [error,warn]=useState(false)
  const [pending,wait]=useState(false)
  const request=useRef(0)
  useEffect(()=>()=>{request.current++},[])
  async function file(selected:File){
    const token=++request.current
    edit('');warn(false);wait(true)
    try{
      const doc=await readTeamFile(selected)
      if(request.current===token)preview(doc)
    }catch{if(request.current===token)warn(true)}
    finally{if(request.current===token)wait(false)}
  }
  return <>
    <strong><FileJson size={16}/>{l('Import a team','导入团队模板')}</strong>
    <small>{l('Choose a local UTF-8 JSON file or paste text. Preview first. No file is uploaded.',
      '选择本机 UTF-8 JSON 文件或粘贴内容。只在本机预览，不上传文件。')} · canvas.team.v1 · 32 KiB</small>
    <input type="file" accept=".json,application/json" aria-label={l('JSON file','JSON 文件')} onChange={e=>{
      const f=e.target.files?.[0];e.target.value='';if(f)void file(f)
    }}/>
    <textarea rows={7} value={raw} aria-label={l('Paste JSON','粘贴 JSON')} placeholder={l('Paste JSON','粘贴 JSON')}
      spellCheck={false} autoComplete="off" onChange={e=>{
        request.current++;wait(false)
        const v=e.target.value
        warn(v.length>maxBytes);edit(v.length>maxBytes?'':v)
      }}/>
    <button type="button" disabled={!raw.trim()||pending} onClick={()=>{
      try{preview(readDocument(raw))}catch{warn(true)}
    }}>{pending?l('Reading…','读取中…'):l('Preview JSON','预览 JSON')}</button>
    {error&&<p role="alert">{l('Invalid team. Check UTF-8, 32 KiB, fields, empty permissions and role dependencies.',
      '模板无效。请检查 UTF-8 编码、32 KiB 限制、字段、空权限和角色依赖。')}</p>}
  </>
}


export function ExchangeActions({choose,copy=false}:{choose:(view:ExchangeView)=>void;copy?:boolean}){
  const l=useLanguage()
  return <div className="exchange-tools">
    {!copy&&<>
      <button onClick={()=>choose('official')}><BookOpen size={14}/>{l('Examples','官方示例')}</button>
      <button onClick={()=>choose('local')}><Library size={14}/>{l('Imported','已导入')}</button>
      <button onClick={()=>choose('import')}><FolderOpen size={14}/>{l('Import JSON','导入 JSON')}</button>
    </>}
    <button onClick={()=>choose('export')}><Download size={14}/>{l('Export JSON','导出 JSON')}</button>
  </div>
}

export function TeamExchange({navigation,view,draft,goal,source,close,open}:Props){
  const l=useLanguage()
  const [cn,chinese]=useState(l('en','zh')==='zh')
  const [items,store]=useState<TeamDocument[]>()
  const [current,select]=useState<Edition>()
  const [checked,check]=useState(false)
  const [deleting,confirm]=useState(false)
  const [error,warn]=useState(false)
  const [writing,lock]=useState(false)
  const [added,note]=useState(false)
  const held=useRef(false)
  const top=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(view!=='import'&&view!=='local')return
    let live=true
    get(importedKey).then(readImports).then(rows=>{if(live)store(rows)}).catch(()=>{if(live)warn(true)})
    return ()=>{live=false}
  },[view])
  useEffect(()=>{top.current?.scrollIntoView({block:'nearest'})},[view,current])
  const official=view==='official'
  const importing=view==='import'
  function inspect(doc?:TeamDocument){
    select(doc?{doc,builtIn:official}:undefined)
    // Only bundled examples get the shortcut. Imported files can claim any publisher.
    check(official&&!!doc);confirm(false);note(false)
  }
  async function write(remove:boolean){
    if(!items||!current||held.current||official||(!remove&&!checked))return
    held.current=true;lock(true);warn(false)
    try{
      let next:TeamDocument[]=[]
      await update(importedKey,previous=>{
        const raw=updateImports(previous,current.doc,remove)
        next=readImports(raw)
        return raw
      })
      store(next)
      if(remove)inspect()
      else note(true)
    }catch{warn(true)}finally{held.current=false;lock(false)}
  }
  const doc=current?.doc
  const exists=doc&&items?.some(item=>pathOf(item)===pathOf(doc))
  const mismatch=doc&&items?.some(item=>family(item)===family(doc)&&item.version===doc.version&&item.category!==doc.category)
  const full=items&&items.length>=teamLimit
  let rows=items
  if(official){
    // The older backtest stays available in the editor and saved chat teams.
    try{rows=builtIns(files,cn?'zh-CN':'en').filter(d=>d.name!=='equity-lab')}
    catch{return <section className="team-builder exchange">
      <button onClick={close}>{l('Back to editor','返回编辑器')}</button>
      <p role="alert">{l('Unable to verify the bundled examples.','无法核对内置示例。')}</p>
    </section>}
  }
  const toolbar=<div className="pp-line" ref={top}>
    <button disabled={writing} onClick={current?()=>inspect():close}><ArrowLeft size={14}/>
      {current?l('Back','返回'):l('Back to editor','返回编辑器')}</button>
    {current&&!navigation&&<button disabled={writing} onClick={close}>{l('Cancel','取消')}</button>}
  </div>
  return <section className={navigation&&!current?'team-builder exchange template-gallery':'team-builder exchange'}>
    {navigation&&!current?<div ref={top}>{navigation}</div>:toolbar}
    <fieldset disabled={writing}>
      {view==='export'?<PublishDraft draft={draft} source={source} goal={goal}/>:
      current&&doc?<><SourceLabel item={current}/>
        {!official&&<p className="exchange-caution">{l('Anyone can claim this publisher. Check every instruction, even if the name looks familiar. A model may follow unsafe text.',
          '任何人都能填写此作者标识。请逐项检查指令，即使名称看起来熟悉。模型可能执行不安全的文字指令。')}</p>}
        <Review {...current}/>
        <small>{l('No model, account, schedule or approval will be imported. Handoffs require review by default. Opening a copy keeps your draft.',
          '不导入模型、账号、排期和授权。默认逐次确认交接，打开副本会保留当前草稿。')}</small>
        {importing&&!added&&exists&&<p role="alert">{l('This publisher, ID, version and language already exist. Nothing was replaced.','该作者、标识、版本和语言的组合已存在，未覆盖任何内容。')}</p>}
        {importing&&!added&&!exists&&mismatch&&<p role="alert">{l('Translations of this version must share a category.','同一版本的不同语言必须使用同一分类。')}</p>}
        {importing&&!added&&full&&<p role="alert">{l('Remove an import to make room. Limit 40.','导入上限为 40 份，请先移除一份。')}</p>}
        {added&&<strong role="status">{l('Added to Imported on this device.','已保存到本机的“已导入”。')}</strong>}
        <label className="pp-review-option"><input type="checkbox" checked={checked} onChange={e=>check(e.target.checked)}/>
          {l('I reviewed the source, goal and all roles','我已核对来源、目标和全部角色')}</label>
        <div className="exchange-tools">
          {importing&&!added?<button className="pp-primary" disabled={!items||!checked||exists||mismatch||full}
            onClick={()=>void write(false)}>{l('Add to library','添加到模板库')}</button>:
            <button className="pp-primary" disabled={!checked} onClick={()=>open(current)}>{l('Open editable copy','打开可编辑副本')}</button>}
          {view==='local'&&<button onClick={()=>deleting?void write(true):confirm(true)}><Trash2 size={13}/>
            {deleting?l('Confirm removal','确认移除'):l('Remove import','移除导入')}</button>}
        </div>
        <details><summary>{l('View and export original JSON','查看并导出原始 JSON')}</summary><Output doc={doc}/></details>
      </>:importing?<FileInput preview={inspect}/>:<>
        <div className="pp-line"><strong>{official?l('Built-in examples','内置示例'):l('Imported on this device','本机导入')} · {rows?.length??0}</strong>
          {official&&<select aria-label={l('Example language','示例语言')} value={cn?'zh-CN':'en'} onChange={e=>chinese(e.target.value==='zh-CN')}>
            <option value="en">English</option><option value="zh-CN">简体中文</option>
          </select>}</div>
        <small>{official?l('Preview a team before opening a copy. No model runs here.','先预览团队，再打开副本。此处不会调用模型。'):
          l('Publisher names are self-reported. Check the source and text each time.','作者信息未经核实，每次打开前请检查来源与内容。')}</small>
        {rows?.length===0&&<p>{l('No imports yet. Choose Import JSON to add one.','尚无导入，请选择“导入 JSON”。')}</p>}
        <div className="exchange-grid">{rows?.map(item=><button key={pathOf(item)} onClick={()=>inspect(item)}>
          <small>{l(...categoryNames[item.category])} · {item.parts.length} {l('roles','个角色')}</small>
          <strong><bdi>{item.title}</bdi><ChevronRight size={15}/></strong>
          <span dir="auto">{item.description}</span>
          <SourceLabel item={{doc:item,builtIn:official}}/>
        </button>)}</div>
      </>}
      {error&&<p role="alert">{l('Check local storage and reopen Imported. The list may have changed.','请检查本机存储并重新打开“已导入”。列表可能已变更。')}</p>}
    </fieldset>
  </section>
}
