import {useEffect,useRef,useState} from 'react'
import {FileArchive,FolderOpen,ListChecks} from 'lucide-react'
import {useLanguage} from './teamLanguage'
import {canvasWeb} from './canvasWeb'
import {OnlineTemplates} from './OnlineTemplates'
import {chatRoles,DraftError,runRoles,type Workflow} from './workflowDraft'
import {openFolder,openZip} from './workflowFiles'
import {readMembers,readSteps} from './workflowPackage'
import {cardName} from './nodeNames'
import {Graph} from './WorkflowGraph'
import {openTemplate,sayTemplate,templates,type Template} from './workflowTemplates'
import type {Agent} from './types'

// Shows what was read before anything is saved. Cancelling leaves the library as it was.
export function WorkflowImport({busy,members,library,taken,have,save,cancel}:{busy:boolean;library?:boolean;taken:string[];have:(id:string)=>void;members?:Agent[];save:(w:Workflow,code?:string)=>void;cancel:()=>void}){
  const l=useLanguage(),[found,show]=useState<Workflow>(),[error,warn]=useState(''),[reading,wait]=useState(false)
  const [steps,write]=useState(''),[title,name]=useState(''),[from,cite]=useState('')
  const folder=useRef<HTMLInputElement>(null),zip=useRef<HTMLInputElement>(null)
  async function read(work:()=>Workflow|Promise<Workflow>){
    wait(true);warn('')
    try{show(await work())}catch(e){warn(e instanceof DraftError?l(e.en,e.zh):l('This could not be read.','无法读取。'))}finally{wait(false)}
  }
  const [roles,describe]=useState(()=>members?.map((a,i)=>({name:l('Role '+(i+1),'角色 '+(i+1)),duty:'',
    boss:((at:number)=>at<0||at===i?null:at)(members.findIndex(m=>m.id===a.parent&&m.space===a.space))}))??[])
  const [live,go]=useState(false)
  const [ready,list]=useState<Template[]>(),[view,look]=useState<string>(),[template,use]=useState<Template>(),[query,search]=useState('')
  const zh=l('en','zh')==='zh',words=query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown=ready?.filter(t=>words.every(w=>[t.code,...t.title,...t.about,t.publisher].join(' ').toLowerCase().includes(w)))
  useEffect(()=>{let live=true;if(library)void templates().then(t=>{if(live)list(t)},()=>{if(live)warn(l('The templates could not be read.','无法读取模板。'))});return ()=>{live=false}},[library])
  const title_=(id:string)=>found!.roles.find(r=>r.id===id)?.title??id
  const preview=found&&<section className="wf-import">
    <h3>{found.title}</h3><p>{found.goal}</p>
    <small>{[template?template.publisher:found.source.kind==='text'?l('Pasted steps','粘贴的步骤'):found.source.kind==='agents'?l('Your agents','你的 Agent'):found.source.kind==='template'?found.source.label:'Agent Companies',found.source.version&&l('version ','版本 ')+found.source.version,
      found.source.license&&l('licence ','许可 ')+found.source.license,found.source.kind!=='agents'&&l('author not verified','作者未经核实')].filter(Boolean).join(' · ')}</small>
    {found.source.location&&<small>{found.source.location}</small>}
    <strong>{found.roles.length+l(' roles',' 个角色')}</strong>
    <Graph workflow={found} active={view} select={look}/>
    {found.roles.filter(r=>r.id===view).map(r=><section key={r.id} className="wf-block"><strong>{r.title}</strong><pre>{r.instruction}</pre></section>)}
    {template&&<dl className="wf-facts"><dt>{l('Code','代码')}</dt><dd><code className="wf-code">{template.code}</code> {l('In the chat: ','在聊天里说：')+sayTemplate(template.code,zh)}</dd>
      <dt>{l('Needs','需要')}</dt><dd>{l(...template.needs)}</dd>
      <dt>{l('Cost','费用')}</dt><dd>{l(`At least ${found.roles.length} model replies per run, from the quota of the chat or account that runs it. Not measured with a real model yet.`,`每次运行至少 ${found.roles.length} 次模型回复，计入执行它的聊天或账号的额度。尚未用真实模型实测。`)}</dd></dl>}
    {template?.license&&<><p>{l('The run order, acceptance checks and material field are Canvas readings of the package text. You can change them after saving.','执行顺序、验收条件和材料栏是 Canvas 根据模板原文整理的，保存后可以修改。')}</p>
      <details><summary>{template.license+l(' licence text',' 许可全文')}</summary><pre>{template.licenseText}</pre></details></>}
    {found.roles.length>(canvasWeb?chatRoles:runRoles)&&<p>{l(`All of them will be saved. Canvas runs up to ${runRoles} and a chat up to ${chatRoles}, so beyond that you will combine roles or make a smaller copy before running.`,
      `会全部保存。由 Canvas 运行最多 ${runRoles} 个，由聊天运行最多 ${chatRoles} 个，超出时运行前需要合并角色，或另做一份精简版。`)}</p>}
    <ul>{found.roles.map(r=><li key={r.id}><b>{r.title}</b>
      {r.reportsTo!==null&&<span>{l('reports to ','汇报给 ')+title_(r.reportsTo)}</span>}
      <span>{r.marks.after==='missing'?l('order not stated','没有写明顺序'):r.after.length?l('after ','在此之后：')+r.after.map(title_).join(l(', ','、')):l('starts first','最先开始')}</span>
      {!!r.skills.length&&<span>{l('needs ','需要技能 ')+r.skills.join(l(', ','、'))+l(' (not installed)','（未安装）')}</span>}</li>)}</ul>
    {!!found.gaps.length&&<><strong>{l('To check','需要核对')}</strong><ul>{found.gaps.map(g=><li key={g}>{g}</li>)}</ul></>}
    {!!found.skipped.length&&<details><summary>{l('Not imported','没有导入')} · {found.skipped.length}</summary><ul>{found.skipped.map(s=><li key={s}>{s}</li>)}</ul></details>}
    <div className="wf-actions"><button type="button" onClick={()=>{show(undefined);use(undefined);look(undefined)}}>{l('Back','返回')}</button>
      {template&&taken.includes(template.code)?<button type="button" className="pp-primary" onClick={()=>have(template.code)}>{l('Open my copy','打开我的副本')}</button>:
        <button type="button" className="pp-primary" disabled={busy} onClick={()=>save(found,template?.code)}>{l('Save as my copy','保存为我的副本')}</button>}</div>
  </section>
  if(preview&&!library)return preview
  if(members)return <section className="wf-import">
    <h3>{l('Save these agents as a workflow','把这些 Agent 保存为工作流')}</h3>
    <p>{l('Say what each one should do next time. Their chats, files, accounts and names stay here and are not saved. The agents themselves do not change.',
      '写下每个 Agent 下次要负责什么。它们的聊天、文件、账号和名字都留在原处，不会保存。原来的 Agent 不受影响。')}</p>
    <label>{l('Name','名称')}<input type="text" maxLength={80} value={title} onChange={e=>name(e.target.value)}/></label>
    {members.map((a,i)=><fieldset key={a.id+a.space}><legend>{cardName(a)} <small>{l('shown only here','仅在这里显示')}</small></legend>
      <label>{l('Role name','角色名称')}<input type="text" maxLength={80} value={roles[i].name} onChange={e=>describe(roles.map((r,n)=>n===i?{...r,name:e.target.value}:r))}/></label>
      <label>{l('What it does','负责什么')}<textarea rows={2} maxLength={4000} value={roles[i].duty} onChange={e=>describe(roles.map((r,n)=>n===i?{...r,duty:e.target.value}:r))}/></label>
      {roles[i].boss!==null&&<small>{l('Reports to ','汇报给 ')+roles[roles[i].boss!].name}</small>}</fieldset>)}
    {error&&<p role="alert">{error}</p>}
    <div className="wf-actions"><button type="button" onClick={cancel}>{l('Cancel','取消')}</button>
      <button type="button" className="pp-primary" disabled={busy||roles.some(r=>!r.name.trim()||!r.duty.trim())} onClick={()=>void read(()=>readMembers(roles,title,l('en','zh')==='zh'))}><ListChecks size={14}/>{l('Check the roles','核对角色')}</button></div>
  </section>
  // The list stays in place behind a preview, so going back keeps the chosen project.
  if(library)return <>{preview}<section className="wf-import" style={found&&{display:'none'}}>
    <h3>{l('Template library','模板库')}</h3>
    <div className="wf-tabs" role="group" aria-label={l('Template source','模板来源')}>
      <button type="button" aria-pressed={!live} onClick={()=>go(false)}>{l('Ready with a code','自带短代码')}</button>
      <button type="button" aria-pressed={live} onClick={()=>go(true)}>{l('Live from GitHub','GitHub 实时')}</button></div>
    {live?<OnlineTemplates open={w=>{use(undefined);look(undefined);show(w)}}/>:<>
    <p>{l('Each template has a short code. Say it in Codex or Claude Code and it runs there, for example: ','每个模板都有一个短代码。在 Codex 或 Claude Code 里说出来就能运行，例如：')}<code className="wf-code">{sayTemplate('research-brief',zh)}</code></p>
    <label>{l('Search','搜索')}<input type="text" value={query} onChange={e=>search(e.target.value)} placeholder={l('Name or code','名称或代码')}/></label>
    {error&&<p role="alert">{error}</p>}
    <div className="wf-library">{shown?.map(t=><button type="button" key={t.code} onClick={()=>{use(t);void read(()=>openTemplate(t,zh))}}>
      <strong>{l(...t.title)}</strong><code>{t.code}</code><small>{l(...t.about)}</small>
      <small>{[t.workflow.roles.length+l(' roles',' 个角色'),t.license,t.publisher].filter(Boolean).join(' · ')}</small></button>)}</div>
    {shown?.length===0&&<p>{l('Nothing matches.','没有匹配的模板。')}</p>}
    <small>{l('Teams from paperclipai/companies use the Agent Companies format. Their text is in English, and the skills they name are not installed.','来自 paperclipai/companies 的团队采用 Agent Companies 格式，原文是英文，提到的技能不会安装。')}</small>
    </>}
  </section></>
  return <section className="wf-import">
    <h3>{l('Import a template or steps','导入模板或教程')}</h3>
    <p>{l('You see every role before anything is saved. Canvas does not open links, install skills, run scripts or start work from an import.',
      '保存前会先列出全部角色。导入时不打开链接，不安装技能，不运行脚本，也不会开始工作。')}</p>
    <strong>{l('Agent Companies or Paperclip package','Agent Companies 或 Paperclip 模板包')}</strong>
    <div className="wf-actions" data-start>
      <button type="button" disabled={reading} onClick={()=>folder.current!.click()}><FolderOpen size={14}/>{l('Choose a folder','选择文件夹')}</button>
      <button type="button" disabled={reading} onClick={()=>zip.current!.click()}><FileArchive size={14}/>{l('Choose a zip','选择 ZIP')}</button></div>
    <input ref={folder} type="file" hidden multiple {...{webkitdirectory:''}} aria-label={l('Package folder','模板文件夹')} onChange={e=>{
      const files=[...e.target.files??[]];e.target.value='';if(files.length)void read(()=>openFolder(files))}}/>
    <input ref={zip} type="file" hidden accept=".zip,application/zip" aria-label={l('Package zip','模板压缩包')} onChange={e=>{
      const f=e.target.files?.[0];e.target.value='';if(f)void read(async()=>openZip(await f.arrayBuffer()))}}/>
    <strong>{l('Steps from a tutorial','教程里的步骤')}</strong>
    <label>{l('Name','名称')}<input type="text" maxLength={80} value={title} onChange={e=>name(e.target.value)}/></label>
    <label>{l('Steps, one per line','步骤，每行一步')}<textarea rows={8} value={steps} placeholder={l('1. Collect: gather the sales and ad tables\n2. Check: find missing dates','1. 收集：整理销售表和广告表\n2. 核对：找出缺失的日期')} onChange={e=>write(e.target.value)}/></label>
    <label>{l('Where it came from · optional','出处 · 可选')}<input type="text" maxLength={400} value={from} onChange={e=>cite(e.target.value)}/></label>
    {error&&<p role="alert">{error}</p>}
    <div className="wf-actions"><button type="button" onClick={cancel}>{l('Cancel','取消')}</button>
      <button type="button" className="pp-primary" disabled={reading||!steps.trim()} onClick={()=>void read(()=>readSteps(steps,title,from))}><ListChecks size={14}/>{l('Read the steps','识别步骤')}</button></div>
  </section>
}
