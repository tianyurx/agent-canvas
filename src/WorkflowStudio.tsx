import {useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react'
import {update} from 'idb-keyval'
import {Check,Copy,Download,History,LayoutTemplate,Library,MessageSquareText,Play,Plus,FolderOpen,Import,RotateCcw,Save,Trash2,Workflow as Icon,X} from 'lucide-react'
import {useLanguage} from './teamLanguage'
import {libraryKey,readTeams,replaceTeam,type Team} from './agentTeam'
import type {Material} from './attachmentData'
import type {Agent} from './types'
import {newIdentifier} from './identifier'
import {projectSource} from './projectNext'
import {projectRuns} from './projectRun'
import {providerNames,taskLabels} from './taskKinds'
import {RoleSetup,setupChoice,settingName,wanted} from './RoleSetup'
import {Graph,kindName} from './WorkflowGraph'
import {Changes,chatLine,chatRun,LiveRun,runText} from './WorkflowLive'
import {canvasWeb} from './canvasWeb'
import {WebBar} from './WebBar'
import {invoke} from '@tauri-apps/api/core'
import {ReplayButton} from './TeamReplayPanel'
import {DraftError,addRole,blankWorkflow,compare,editRole,inputProblem,issueText,issues,link,maxInstruction,materials,ordered,removeRole,
  roleId,runRoles,toTeam,validateWorkflow,type Field,type Role,type Workflow} from './workflowDraft'
import {addClient,canShare,createWorkflowStore,desktopBackend,newWorkflowId,readClients,runValues,workflowStore,type Activity,type Client,type Revision,type RunControl,type WorkflowRun,type Connection} from './workflowStore'
import {prepareChatRuns,prepareRuns,privateResult,workflowRuns} from './workflowRuns'
import {executors,useExecutors,WorkflowExecutors} from './WorkflowExecutors'
import {WorkflowImport} from './WorkflowImport'
import {notes,WorkflowCompare} from './WorkflowComparePanel'
import {bind,exportWorkflow,importWorkflow,maxFile} from './workflowPortable'
import {applyRules,gapText,keyFigures,money,quotes,savedFigures,type Report} from './dailyReport'
import dailyEn from '../templates/workflows/daily-report.en.json'
import dailyZh from '../templates/workflows/daily-report.zh-CN.json'
// The same code the template library and a chat use, so every route opens one copy.
const dailyCode='shop-daily'
import './workflowStudio.css'

export type StartedWorkflow={task:string;team:Team;files:Material[]}
type Props={
  members?:Agent[]
  initial?:string
  taskNames:string[]
  createTask:(name:string,goal:string)=>Promise<string>
  started:(value:StartedWorkflow)=>void
  openTask:(id:string)=>void
  close:()=>void
}
type Text=ReturnType<typeof useLanguage>
type Tab='flow'|'executors'|'runs'|'compare'|'versions'

export function useWorkflows(){
  useEffect(()=>{
    let live=true
    // The page in the browser cannot see work that the Mac app dispatched, so it never closes it.
    void workflowStore.refresh().then(()=>{if(live&&!canvasWeb)void workflowRuns.reconcile()})
    const stop=workflowStore.subscribe(()=>void prepareRuns())
    // Chats write to the same local library. Reading one small stamp is enough to notice.
    const timer=setInterval(()=>{void workflowRuns.retry();if(!document.hidden||canvasWeb)void workflowStore.refresh()},canvasWeb?1500:3000)
    const now=()=>void workflowStore.refresh()
    window.addEventListener('focus',now)
    return ()=>{live=false;stop();clearInterval(timer);window.removeEventListener('focus',now)}
  },[])
  return useSyncExternalStore(workflowStore.subscribe,workflowStore.read)
}

const asks=(id?:string)=>(r:WorkflowRun)=>r.workflow===id&&r.state==='requested'&&r.by==='chat'&&!chatRun(r)
const when=(at:number)=>new Date(at).toLocaleString([],{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
const message=(e:unknown,l:Text)=>e instanceof DraftError?l(e.en,e.zh):typeof e==='string'?e:e instanceof Error?e.message:
  l('Could not finish. Try again.','未能完成，请重试。')
const runLabel=(s:WorkflowRun['state'],l:Text)=>({
  requested:l('Waiting to start','等待开始'),running:l('Running','运行中'),waiting:l('Continue in its task','等你在任务中继续'),
  review:l('Ready for review','已完成，待验收'),done:l('Accepted','已通过验收'),stopped:l('Stopped','已停止'),
  interrupted:l('Interrupted','已中断'),declined:l('Declined','已拒绝')})[s]
const sourceName=(w:Workflow,l:Text)=>({chat:l('From a local chat','来自本机聊天'),'agent-companies':l('Agent Companies package','Agent Companies 模板包'),
  text:l('Pasted steps','粘贴的步骤'),template:l('From a template','来自模板'),agents:l('From existing agents','来自现有智能体'),
  manual:l('Created here','在这里创建')})[w.source.kind]

function Mark({role,field,chat}:{role:Role;field:Field;chat:boolean}){
  const l=useLanguage(),mark=role.marks[field]
  if(!mark)return null
  return <small className="wf-mark" data-mark={mark}>{({source:chat?l('From the chat','聊天提出'):l('From source','原文明确'),inferred:l('Inferred','系统推断'),
    user:l('Edited by you','用户修改'),missing:l('Missing','信息缺失')})[mark]}</small>
}

function RoleEditor({workflow,role,change,remove}:{workflow:Workflow;role:Role;change:(w:Workflow)=>void;remove:()=>void}){
  const l=useLanguage()
  const set=(patch:Partial<Pick<Role,Field>>)=>change(editRole(workflow,role.id,patch))
  const others=workflow.roles.filter(r=>r!==role)
  return <section className="wf-role" aria-label={l('Edit role','编辑角色')}>
    <label><span>{l('Role name','角色名称')} <Mark chat={workflow.source.kind==='chat'} role={role} field="title"/></span>
      <input type="text" maxLength={80} value={role.title} onChange={e=>set({title:e.target.value})}/></label>
    <label><span>{l('Instructions','角色职责')} <Mark chat={workflow.source.kind==='chat'} role={role} field="instruction"/></span>
      <textarea rows={6} maxLength={maxInstruction} value={role.instruction} onChange={e=>set({instruction:e.target.value})}/></label>
    <label><span>{l('Acceptance check','验收条件')} <Mark chat={workflow.source.kind==='chat'} role={role} field="acceptance"/></span>
      <textarea rows={2} maxLength={1200} value={role.acceptance} placeholder={l('What must be true of the result?','怎样才算完成？')}
        onChange={e=>set({acceptance:e.target.value})}/></label>
    <label><span>{l('Specialty','分工')} <Mark chat={workflow.source.kind==='chat'} role={role} field="kind"/></span>
      <select value={role.kind} onChange={e=>set({kind:e.target.value as Role['kind']})}>
        {Object.keys(taskLabels).map(k=><option key={k} value={k}>{kindName(k,l)}</option>)}</select></label>
    {!!others.length&&<fieldset><legend>{l('Waits for and receives replies from','等待并接收以下角色的回复')} <Mark chat={workflow.source.kind==='chat'} role={role} field="after"/></legend>
      {others.map(o=>{
        const on=role.after.includes(o.id)
        const next=on?editRole(workflow,role.id,{after:role.after.filter(id=>id!==o.id)}):link(workflow,o.id,role.id,'after')
        return <label key={o.id} className="wf-check" title={next?undefined:l('This would create a loop.','这样会形成循环。')}>
          <input type="checkbox" checked={on} disabled={!next} onChange={()=>next&&change(next)}/>{o.title}</label>
      })}
      {role.marks.after==='missing'&&<button type="button" onClick={()=>set({after:role.after})}><Check size={13}/>{l('Confirm this order','确认这个顺序')}</button>}
    </fieldset>}
    {!!others.length&&<label><span>{l('Reports to · organization only','汇报给 · 仅表示组织关系')} <Mark chat={workflow.source.kind==='chat'} role={role} field="reportsTo"/></span>
      <select value={role.reportsTo??''} onChange={e=>{
        const next=e.target.value?link(workflow,e.target.value,role.id,'reportsTo'):editRole(workflow,role.id,{reportsTo:null})
        if(next)change(next)
      }}><option value="">{l('No one','无')}</option>
        {others.map(o=><option key={o.id} value={o.id} disabled={!link(workflow,o.id,role.id,'reportsTo')}>{o.title}</option>)}</select></label>}
    {!!role.output&&<label><span>{l('Deliverable','交付物')} <Mark chat={workflow.source.kind==='chat'} role={role} field="output"/></span>
      <textarea rows={2} maxLength={400} value={role.output} onChange={e=>set({output:e.target.value})}/></label>}
    <RoleSetup key={role.id} role={role} set={set}/>
    {others.length>0&&<button type="button" onClick={remove}><Trash2 size={13}/>{l('Remove role','移除角色')}</button>}
  </section>
}

function Inputs({workflow,change}:{workflow:Workflow;change:(w:Workflow)=>void}){
  const l=useLanguage()
  const patch=(i:number,value:Partial<Workflow['inputs'][number]>)=>
    change({...workflow,inputs:workflow.inputs.map((x,j)=>i===j?{...x,...value}:x)})
  return <section className="wf-block"><div className="pp-line"><strong>{l('Material for each run','每次运行要更换的材料')}</strong>
    {workflow.inputs.length<12&&<button type="button" onClick={()=>{
      let n=1
      while(workflow.inputs.some(i=>i.id==='input-'+n))n++
      change({...workflow,inputs:[...workflow.inputs,{id:'input-'+n,label:l('Material ','材料 ')+n,hint:'',required:true,roles:[ordered(workflow.roles)[0].id]}]})
    }}><Plus size={13}/>{l('Add material','添加材料')}</button>}</div>
    {!workflow.inputs.length&&<p>{l('None. Every run uses only the goal and role instructions.','没有。每次运行只使用目标和角色职责。')}</p>}
    {workflow.inputs.map((x,i)=><div key={x.id} className="wf-input">
      <input type="text" aria-label={l('Material name','材料名称')} maxLength={80} value={x.label} onChange={e=>patch(i,{label:e.target.value})}/>
      <input type="text" aria-label={l('What to provide','填写提示')} maxLength={240} value={x.hint} placeholder={l('What to provide','提示该填什么')} onChange={e=>patch(i,{hint:e.target.value})}/>
      <div>{workflow.roles.map(r=><label key={r.id} className="wf-check"><input type="checkbox" checked={x.roles.includes(r.id)}
        disabled={x.roles.length===1&&x.roles[0]===r.id}
        onChange={e=>patch(i,{roles:e.target.checked?[...x.roles,r.id]:x.roles.filter(id=>id!==r.id)})}/>{r.title}</label>)}
        <label className="wf-check"><input type="checkbox" checked={x.required} onChange={e=>patch(i,{required:e.target.checked})}/>{l('Required','必填')}</label>
        <button type="button" aria-label={l('Remove ','移除 ')+x.label} onClick={()=>change({...workflow,inputs:workflow.inputs.filter((_,j)=>i!==j)})}><Trash2 size={13}/></button></div>
    </div>)}
  </section>
}

// A chat run shows the figures Canvas gave the chat, so the person can check the reply against them.
// It shows the saved table itself and calculates nothing, so the two cannot differ.
function RunFigures({run}:{run:WorkflowRun}){
  const l=useLanguage(),saved=useMemo(()=>savedFigures(run.derived?.figures??''),[run.derived?.figures])
  if(!saved)return null
  const amount=(v:string,currency:string)=>/\d/.test(v)?v+' '+currency:v
  return <div className="wf-figures"><strong>{l('Calculated by Canvas · ','Canvas 已计算 · ')+saved.shop}</strong>
    <table><thead><tr>{[l('Date','日期'),'SKU',l('Ads per order','每单广告费'),l('Cost','成本'),l('Contribution','贡献额'),''].map((h,i)=><th key={i}>{h}</th>)}</tr></thead>
      <tbody>{saved.lines.map(x=><tr key={x.date+x.sku}><td>{x.date}</td><td>{x.sku}</td><td>{x.adsPerOrder}</td><td>{x.cost}</td>
        <td>{amount(x.contribution,x.currency)}</td><td>{x.gap&&<em>{x.gap}</em>}</td></tr>)}</tbody></table>
    <small>{l('Contribution = sales − ads − cost. These are the figures the chat received. Agents explain them and cannot change them.',
      '贡献额 = 销售额 − 广告费 − 成本。这是聊天收到的数字，Agent 只解释，不能改动。')}</small></div>
}

// Only a click here creates the task. Models, accounts and costs are still reviewed there.
function Figures({report}:{report:Report}){
  const l=useLanguage(),unknown=l('unknown','未知')
  return <div className="wf-figures"><strong>{l('Calculated by Canvas · ','Canvas 已计算 · ')+report.shop}</strong>
    <table><thead><tr>{[l('Date','日期'),'SKU',l('Ads per order','每单广告费'),l('Cost','成本'),l('Contribution','贡献额'),''].map((h,i)=><th key={i}>{h}</th>)}</tr></thead>
      <tbody>{report.lines.map(x=><tr key={x.date+x.sku}><td>{x.date}</td><td>{x.sku}</td>
        <td>{x.adsPerOrder===null?l('no orders','无订单'):money(x.adsPerOrder)}</td><td>{x.cost===null?unknown:money(x.cost)}</td>
        <td>{x.contribution===null?unknown:money(x.contribution)+' '+x.currency}</td><td>{x.gap&&<em>{gapText(x.gap,l)}</em>}</td></tr>)}</tbody></table>
    <small>{l('Contribution = sales − ads − cost. Agents explain these figures and cannot change them.','贡献额 = 销售额 − 广告费 − 成本。Agent 只解释这些数字，不能改动。')
      +(report.ignored.length?l(' Columns not used: ',' 未使用的列：')+report.ignored.join(', '):'')}</small></div>
}
// Shows which calculated figures each reply quotes. The person still decides.
function Quoted({text,figures}:{text:string;figures:string}){
  const l=useLanguage(),key=keyFigures(figures).at(-1)
  if(!key||!text)return null
  const row=[[l('ads per order','每单广告费'),key.ads],[l('cost','成本'),key.cost],[l('contribution','贡献额'),key.contribution]].filter((x):x is string[]=>!!x[1]&&/\d/.test(x[1]))
  return <small className="wf-quoted">{l('Figures quoted: ','引用的数字：')+row.map(([n,v])=>`${n} ${v} ${quotes(text,v)?'✓':l('not mentioned','未提到')}`).join(' · ')}</small>
}

function StartRun({revision,request,begin,decline,ask,client}:{revision:Revision;client?:boolean;request?:WorkflowRun;decline?:()=>void
  ask:(run:WorkflowRun)=>Promise<void>
  begin:(run:WorkflowRun,reviewSharing:boolean)=>Promise<void>}){
  const l=useLanguage(),w=revision.workflow,chatOnly=!!canvasWeb||!!client
  const [values,fill]=useState<Record<string,string>>(request?.inputs??{})
  const [handoffs,review]=useState(true)
  const [busy,lock]=useState(false),[error,warn]=useState('')
  // A retry after a failed save must continue the same run, not add another.
  const mine=useRef('run-'+newIdentifier().slice(0,12))
  const ignored=w.roles.flatMap(r=>{const off=wanted(r).filter(([k])=>!(setupChoice(r)&&(k==='model'||k==='effort'))).map(([k])=>settingName(k,l));return off.length?[r.title+' · '+off.join(l(', ','、'))]:[]})
  const forChat=issues(w,true)[0],blocked=issues(w)[0]
  const missing=inputProblem(w,values,l)
  // Calculated here, before anything runs, so the person sees the figures first.
  const [ready,report,wrong]=useMemo(():[Record<string,string>,Report|null,string]=>{
    if(missing)return [values,null,'']
    try{const r=applyRules(w,values);return [r.values,r.report,'']}catch(e){return [values,null,message(e,l)]}
  },[w,values,missing,l('en','zh')])
  const material=missing||wrong||inputProblem(w,ready,l)
  const problem=(blocked?issueText(blocked,w,l):'')||material,chatProblem=(forChat?issueText(forChat,w,l,true):'')||material
  async function go(share:boolean,chat=false){
    if(busy||(chat?chatProblem:problem))return
    lock(true);warn('')
    const at=Date.now()
    const derived=report?{figures:ready.figures}:undefined
    const inputs=Object.fromEntries(Object.entries(values).filter(([id,v])=>v.trim()&&!(derived&&id==='figures')))
    if(chat){
      try{await ask({id:mine.current,workflow:revision.id,revision:revision.revision,requestedAt:at,updatedAt:at,by:'canvas',state:'requested',
        executor:'chat',inputs,derived,share:false,task:'',note:'',roles:[]})}catch(e){warn(message(e,l))}finally{lock(false)}
      return
    }
    try{await begin(request?{...request,derived,share}:{id:mine.current,workflow:revision.id,revision:revision.revision,
      requestedAt:at,updatedAt:at,by:'canvas',state:'requested',inputs,derived,share:false,task:'',note:'',roles:[]},handoffs)}
    catch(e){warn(message(e,l))}finally{lock(false)}
  }
  return <section className="wf-block wf-start" data-request={!!request}>
    <strong>{request?l('A chat asks to run revision '+revision.revision,'聊天请求运行第 '+revision.revision+' 版'):l('Run revision '+revision.revision,'运行第 '+revision.revision+' 版')}</strong>
    {w.inputs.filter(i=>!w.rules?.length||i.id!=='figures').map(i=><label key={i.id}><span>{i.label}{i.required?'':l(' · optional',' · 可选')} → {i.roles.map(id=>w.roles.find(r=>r.id===id)?.title).join(l(', ','、'))}</span>
      <textarea rows={4} readOnly={!!request} value={values[i.id]??''} placeholder={i.hint} onChange={e=>fill({...values,[i.id]:e.target.value})}/></label>)}
    {report&&<Figures report={report}/>}
    {!chatOnly&&w.roles.some(r=>r.after.length)&&(Object.values(values).some(v=>v.trim())?
      <p>{l('Because this run includes your material, each handoff between roles waits for your review.','本次运行包含你的材料，角色之间每次交接都会先让你确认。')}</p>:
      <label className="wf-check"><input type="checkbox" checked={handoffs} onChange={e=>review(e.target.checked)}/>
        {l('Let me review replies before they go to the next role','角色之间交接回复前，先让我确认')}</label>)}
    <p>{l('In a chat: Codex or Claude Code does every role there with its own model and limits, and each step appears here.','在聊天里运行：由 Codex 或 Claude Code 逐个完成角色，用它自己的模型和额度，每一步都会显示在这里。')}</p>
    {!chatOnly&&!!ignored.length&&<p>{l('Run in Canvas, these settings are kept but not applied: ','由 Canvas 运行时，这些设置会保留但不会生效：')+ignored.join(l('; ','；'))}</p>}
    {!chatOnly&&<p>{l('Next you review models and accounts. Nothing runs until you confirm there. Model calls may cost money.',
      '下一步核对模型和账号，在那里确认后才会运行。模型调用可能产生费用。')}</p>}
    {(chatOnly?chatProblem:problem)&&<p role="alert">{chatOnly?chatProblem:problem}</p>}{error&&<p role="alert">{error}</p>}
    <div className="wf-actions">
      {request&&<button type="button" disabled={busy} onClick={decline}>{l('Decline','拒绝')}</button>}
      {!request&&<button type="button" className={chatOnly?'pp-primary':''} disabled={busy||!!chatProblem} onClick={()=>void go(false,true)}>
        <MessageSquareText size={14}/>{l('Run in a chat','在聊天里运行')}</button>}
      {!chatOnly&&<button type="button" className={request?'':'pp-primary'} disabled={busy||!!problem} onClick={()=>void go(false)}>
        <Play size={14}/>{request?l('Run, keep results here','运行，结果只留在这里'):l('Review and run','核对并运行')}</button>}
      {request&&!chatOnly&&<button type="button" className="pp-primary" disabled={busy||!!problem} onClick={()=>void go(true)}>
        <Play size={14}/>{l('Run and return results to the chat','运行，结果交回聊天')}</button>}
    </div>
  </section>
}

function Runs({rows,workflow,versions,openTask,share,control,client,activity}:{client?:string;activity?:(r:WorkflowRun)=>Promise<Activity>;rows:WorkflowRun[];workflow:Workflow;versions:Revision[];control:(r:WorkflowRun,c:RunControl)=>Promise<void>;openTask:(id:string)=>void;share:(r:WorkflowRun)=>void}){
  const l=useLanguage(),[done,copied]=useState('')
  if(!rows.length)return <p>{l('No runs yet.','还没有运行记录。')}</p>
  return <>{rows.map((r,i)=><details key={r.id} className="wf-run" open={i===0}>
    <summary><strong>{runLabel(r.state,l)}</strong><span>{l('Revision ','第 ')+r.revision+l('',' 版')} · {when(r.requestedAt)} · {chatRun(r)?chatLine(r,l):r.by==='chat'?l('from chat','聊天发起'):r.by==='schedule'?l('from the locked version','锁定版本运行'):l('from Canvas','在 Canvas 发起')}</span></summary>
    {r.note&&<p>{r.note}</p>}
    {chatRun(r)&&<RunFigures run={r}/>}
    {chatRun(r)&&<LiveRun activity={activity} client={client} run={r} workflow={versions.find(v=>v.revision===r.revision)?.workflow??workflow} control={c=>control(r,c)}/>}
    {!chatRun(r)&&r.roles.map(x=><article key={x.id}><div className="pp-line"><strong>{x.title}</strong>
      <small>{[(providerNames as Record<string,string>)[x.provider]??x.provider,x.model,x.seconds===null?'':Math.round(x.seconds)+l(' s',' 秒'),
        x.costUsd===null?'':(x.estimate?l('est. ','估算 '):'')+'$'+x.costUsd.toFixed(3),
        x.rating==='accepted'?l('accepted','已通过'):x.rating==='rework'?l('needs work','需返工'):''].filter(Boolean).join(' · ')}</small></div>
      {workflow.inputs.find(i=>i.id==='figures')?.roles.includes(x.id)&&runValues(r).figures&&<Quoted text={x.text} figures={runValues(r).figures}/>}
      {x.text?<pre>{x.text}</pre>:<small>{l('No reply yet','暂无回复')}</small>}</article>)}
    <div className="wf-actions">
      {r.roles.some(x=>x.text)&&canShare(r)&&(privateResult(r)?<small>{l('These results may contain private text, so they stay here.','结果可能包含私密内容，只保留在这里。')}</small>:
        <button type="button" onClick={()=>share(r)}>{r.share?<><Check size={13}/>{l('The chat can read these results','聊天可读取本次结果')}</>:l('Let the chat read these results','允许聊天读取本次结果')}</button>)}
      {r.roles.some(x=>x.text)&&!canShare(r)&&<button type="button" onClick={()=>void navigator.clipboard.writeText(
        runText(r.roles)).then(()=>copied(r.id),()=>{})}>
        {done===r.id?<><Check size={13}/>{l('Copied','已复制')}</>:<><Copy size={13}/>{l('Copy results','复制结果')}</>}</button>}
      {r.task&&<button type="button" onClick={()=>openTask(r.task)}>{l('Open task','打开任务')}</button>}
    </div>
  </details>)}</>
}

// The Mac install guide connects a chat through the plugin. A second registration would double the tools.
const mac=/Macintosh|Mac OS/.test(navigator.userAgent)
const quoted=(s:string)=>"'"+s.replace(/'/g,"'\\''")+"'"
function CopyLine({label,text}:{label:string;text:string}){
  const l=useLanguage(),[done,mark]=useState(false)
  return <div className="wf-copy"><span>{label}</span><pre>{text}</pre>
    <button type="button" aria-label={l('Copy ','复制 ')+label} onClick={()=>void navigator.clipboard.writeText(text).then(()=>{mark(true);setTimeout(()=>mark(false),1500)},()=>{})}>
      {done?<Check size={14}/>:<Copy size={14}/>}{done?l('Copied','已复制'):l('Copy','复制')}</button></div>
}
function Connect(){
  const l=useLanguage(),[path,set]=useState<Connection>()
  useEffect(()=>{void workflowStore.connection().then(set,()=>{})},[])
  return <section className="wf-connect">
    <h3>{l('Build workflows from Codex or Claude Code','在 Codex 或 Claude Code 里说出想法')}</h3>
    {mac?<>
      <p>{l('Install the Agent Canvas plugin once in Terminal, then start a new chat. It already includes the connection. Workflows and runs stay on this computer.',
        '在终端里安装一次 Agent Canvas 插件，然后新开一个聊天即可。插件自带这个连接。工作流和运行记录都保存在这台电脑上。')}</p>
      <CopyLine label="Codex" text={'codex plugin marketplace add tianyurx/agent-canvas\ncodex plugin add agent-canvas@agent-canvas'}/>
      <CopyLine label="Claude Code" text={'claude plugin marketplace add tianyurx/agent-canvas\nclaude plugin install agent-canvas@agent-canvas'}/>
      <p className="wf-connect-note">{l('Fallback, only if the plugin cannot be used: add the MCP entry by hand with the command below. Use one connection, not both. If the plugin is installed, skip these commands.',
        '备用方式，仅在无法使用插件时：用下面的命令手动添加 MCP 条目。两种方式只用一种。已经装了插件的，下面的命令不用再运行。')}</p>
    </>:<p>{l('Run one command in Terminal once, then start a new chat. Workflows and runs stay on this computer.',
      '在终端里运行一次对应命令，然后新开一个聊天即可。工作流和运行记录都保存在这台电脑上。')}</p>}
    {path&&<><CopyLine label={mac?l('Codex, manual MCP entry','Codex，手动 MCP 条目'):'Codex'} text={(path.codex?quoted(path.codex):'codex')+' mcp add agent-canvas -- '+quoted(path.app)+' mcp'}/>
      <CopyLine label={mac?l('Claude Code, manual MCP entry','Claude Code，手动 MCP 条目'):'Claude Code'} text={'claude mcp add --scope user agent-canvas -- '+quoted(path.app)+' mcp'}/></>}
    <CopyLine label={l('Then say','然后这样说')} text={l(
      'Use Agent Canvas to build me a research workflow: read the papers I provide, challenge the evidence, then write a one page brief with open questions. Show me the plan first.',
      '用 Agent Canvas 帮我搭一个 research 工作流：先读我给的论文，再挑证据的毛病，最后写一页简报并列出待解决的问题。先给我看方案。')}/>
    <p>{l('You can also name a template code, such as “Run research-brief with Agent Canvas”. The chat then does the work with its own model and limits, and each step appears here. Runs with other models or accounts, and schedules, need your confirmation in the Mac app.',
      '也可以直接说模板代码，例如“用 Agent Canvas 跑 research-brief”。这时由聊天用自己的模型和额度执行，每一步都会显示在这里。使用其他模型或账号运行，以及定时，都需要你在 Mac 版里确认。')}</p>
  </section>
}

// The person's own library and every client's are separate. Switching starts this window afresh.
export function WorkflowStudio(props:Props){
  const [client,set]=useState<Client>(),[clients,list]=useState<Client[]>([])
  useEffect(()=>{void readClients().then(all=>{list(all);if(canvasWeb)set(all[0])},()=>{})},[])
  // Requests from a chat for the Mac app always belong to the own library.
  useEffect(()=>{if(!canvasWeb)set(undefined)},[props.initial])
  return <Studio key={client?.id??''} {...props} initial={client&&!canvasWeb?undefined:props.initial} client={client} clients={clients}
    enter={set} add={async name=>{const row=await addClient(name);list(all=>[...all,row]);set(row)}}/>
}
// Follows one client's library while it is on screen.
function useClientStore(client?:Client){
  const [store]=useState(()=>client&&!canvasWeb?createWorkflowStore(desktopBackend(client.id)):workflowStore)
  useEffect(()=>{
    if(store===workflowStore)return
    const prepare=prepareChatRuns(store),stop=store.subscribe(()=>void prepare())
    void store.refresh()
    const timer=setInterval(()=>{if(!document.hidden)void store.refresh()},1500)
    return ()=>{stop();clearInterval(timer)}
  },[store])
  return store
}
function Clients({client,clients,enter,add}:{client?:Client;clients:Client[];enter:(c?:Client)=>void;add:(name:string)=>Promise<void>}){
  const l=useLanguage(),[name,type]=useState<string>(),[error,warn]=useState(''),[busy,lock]=useState(false)
  if(canvasWeb)return client?<div className="wf-client"><small>{l('Client','客户')}</small><strong>{client.name}</strong></div>:null
  return <div className="wf-client"><label><small>{l('Library','工作流库')}</small>
    <select aria-label={l('Library','工作流库')} value={client?.id??''} onChange={e=>{const v=e.target.value;if(v==='+')type('');else enter(clients.find(c=>c.id===v))}}>
      <option value="">{l('My own','我自己的')}</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
      <option value="+">{l('Add a client…','添加客户…')}</option></select></label>
    {name!==undefined&&<form onSubmit={e=>{e.preventDefault();lock(true);warn('');void add(name).catch(x=>warn(typeof x==='string'?x:l('Could not add this client.','无法添加这个客户。'))).finally(()=>lock(false))}}>
      <input type="text" autoFocus maxLength={80} aria-label={l('Client name','客户名称')} value={name} onChange={e=>type(e.target.value)}/>
      <button disabled={busy||!name.trim()}>{l('Add','添加')}</button></form>}
    {error&&<p role="alert">{error}</p>}</div>
}
function Studio({initial,members,taskNames,createTask,started,openTask,close,client,clients,enter,add}:Props&{client?:Client;clients:Client[];enter:(c?:Client)=>void;add:(name:string)=>Promise<void>}){
  const store=useClientStore(client)
  // Mac runs, executor choices, comparison notes and schedules are shared by the whole app, so a client library has none of them.
  const chatOnly=!!canvasWeb||!!client
  const l=useLanguage(),zh=l('en','zh')==='zh'
  const state=useSyncExternalStore(store.subscribe,store.read)
  const batches=useSyncExternalStore(projectRuns.subscribe,projectRuns.read)
  const unsaved=useSyncExternalStore(workflowRuns.subscribe,workflowRuns.unsaved)
  const dialog=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{const d=dialog.current!;d.showModal();return ()=>d.close()},[])
  const [chosen,choose]=useState(initial??'')
  const [guide,showGuide]=useState(false),[importing,showImport]=useState<boolean|'library'>(!!members),[picked,drop]=useState(members)
  const latest=state.workflows.find(r=>r.id===chosen)??(chosen?undefined:state.workflows.find(r=>state.active.some(asks(r.id)))??state.workflows[0])
  const [base,rebase]=useState<Revision>()
  const [draft,edit]=useState<Workflow>()
  const [active,pick]=useState<string>()
  const [view,show]=useState<'after'|'reportsTo'>('after')
  const [tab,go]=useState<Tab>('flow')
  const [history,load]=useState<[Revision[],WorkflowRun[]]>([[],[]])
  const [note,say]=useState(''),[error,warn]=useState('')
  const [busy,lock]=useState(false),[confirming,confirm]=useState(''),[leaving,leave]=useState<()=>void>()
  const dirty=!!base&&!!draft&&JSON.stringify(base.workflow)!==JSON.stringify(draft)
  const newer=!!latest&&!!base&&latest.id===base.id&&latest.revision>base.revision
  function accept(row:Revision|undefined){
    rebase(row);edit(row&&structuredClone(row.workflow))
    pick(id=>row?.workflow.roles.some(r=>r.id===id)?id:row&&ordered(row.workflow.roles)[0].id)
  }
  // Follow chat edits live, but never replace unsaved edits in this window.
  useEffect(()=>{
    if(!latest){if(!dirty)accept(undefined);return}
    if(base?.id===latest.id&&(base.revision===latest.revision||dirty))return
    if(base?.id===latest.id&&latest.by==='chat')say(l('Updated from the chat','聊天已更新')+(latest.note?' · '+latest.note:''))
    accept(latest)
  },[latest?.id,latest?.revision,dirty])
  useEffect(()=>{
    let live=true
    if(latest)store.history(latest.id).then(h=>{
      if(!live)return
      load(h)
      // Show finished work first when the workflow is opened.
      if(visited.current!==latest.id&&(h[1][0]?.state==='review'||h[1][0]&&chatRun(h[1][0])&&['requested','running'].includes(h[1][0].state)))go('runs')
      visited.current=latest.id
    },()=>{if(live)load([[],[]])})
    else load([[],[]])
    return ()=>{live=false}
  },[latest?.id,state.stamp])
  const visited=useRef(''),mine=history[0][0]?.id===latest?.id?history:undefined
  // What the chat changed last. The person can look at it on the graph and take it back.
  const edited=mine&&latest?.by==='chat'&&latest.revision>1&&!dirty?mine[0].find(r=>r.revision===latest.revision-1):undefined
  const [compared,see]=useState<number>()
  const request=state.active.find(asks(latest?.id))
  const working=state.active.find(r=>r.workflow===latest?.id&&chatRun(r))
  useEffect(()=>{if(request||working)go('runs')},[request?.id,working?.id])
  const guard=(next:()=>void)=>{if(dirty)leave(()=>next);else next()}
  const open=(id:string)=>guard(()=>{choose(id);showGuide(false);showImport(false);go('flow');say('');warn('');confirm('')})
  const first=useRef(true)
  useEffect(()=>{
    if(first.current){first.current=false;return}
    if(initial&&initial!==chosen)open(initial)
  },[initial])
  async function act(work:()=>Promise<void>){
    if(busy)return
    lock(true);warn('')
    try{await work()}catch(e){warn(message(e,l))}finally{lock(false)}
  }
  const change=(w:Workflow)=>{edit(w);say('');warn('')}
  let problem=''
  if(draft)try{validateWorkflow(draft)}catch(e){problem=message(e,l)}
  const save=(from=base!.revision)=>act(async()=>{
    const row=await store.save(base!.id,from,'',draft!)
    accept(row);say(l('Saved as revision ','已保存为第 ')+row.revision+l('',' 版'))
  })
  const create=(w=blankWorkflow(zh),code='')=>guard(()=>void act(async()=>{
    showImport(false)
    const row=await store.save(code||newWorkflowId(w.title,state.workflows.map(r=>r.id),newIdentifier()),0,code&&l('From the template ','来自模板 ')+code,w)
    choose(row.id);showGuide(false);go('flow')
  }))
  const prepared=useRef<{run:string;task:string}>(undefined)
  async function begin(run:WorkflowRun,reviewSharing:boolean){
    const revision=history[0].find(r=>r.revision===run.revision)??latest!
    const {team:method,order}=toTeam(revision.workflow,reviewSharing)
    // A model named in the workflow is used unless the person picked another one for this computer.
    const named=Object.fromEntries(revision.workflow.roles.flatMap(r=>{const c=setupChoice(r);return c?[[r.id,c]]:[]}))
    const team=bind(method,order,{...named,...executors.read().get(latest!.id)})
    const used=new Set(taskNames.map(n=>n.toLowerCase()))
    const title=revision.workflow.title.slice(0,68).replace(/[\ud800-\udbff]$/,'').trim()
    let name=title
    for(let n=2;used.has(name.toLowerCase());n++)name=title+' ('+n+')'
    const key=run.workflow+'/'+run.id
    const task=prepared.current?.run===key?prepared.current.task:await createTask(name,revision.workflow.goal.trim())
    prepared.current={run:key,task}
    if(run.by==='canvas')run={...await store.request(run),derived:run.derived}
    await workflowRuns.begin(projectSource(task),{...run,task},order)
    started({task,team,files:materials(revision.workflow,runValues(run),order)})
  }
  const ask=async(run:WorkflowRun)=>{await store.request(run)}
  const saveTemplate=()=>act(async()=>{
    const {team}=toTeam(draft!)
    let name=team.name
    await update(libraryKey,old=>{
      const names=new Set(readTeams(old).map(t=>t.name.toLowerCase()))
      name=team.name
      for(let n=2;names.has(name.toLowerCase());n++)name=team.name.slice(0,58)+' ('+n+')'
      return replaceTeam(old,undefined,{...team,name})
    })
    say(l('Saved to Team templates as ','已存入团队模板：')+name)
  })
  function download(){
    const url=URL.createObjectURL(new Blob([exportWorkflow(draft!)],{type:'application/json'}))
    const a=document.createElement('a')
    a.href=url;a.download=base!.id+'.workflow.json';a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
    say(l('Exported roles, order, inputs and checks. Material, results, accounts, executors and times stay here.',
      '已导出角色、顺序、输入和验收条件。材料、结果、账号、执行方和时间都留在这里。'))
  }
  const picker=useRef<HTMLInputElement>(null)
  const bring=(file:File)=>guard(()=>void act(async()=>{
    if(file.size>maxFile)throw new DraftError('This file is larger than 2 MB.','文件超过 2 MB。')
    const w=importWorkflow(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))
    const titles=new Set(state.workflows.map(r=>r.workflow.title)),name=w.title
    for(let n=2;titles.has(w.title);n++)w.title=name.slice(0,72).replace(/[\ud800-\udbff]$/,'')+' ('+n+')'
    const row=await store.save(newWorkflowId(w.title,state.workflows.map(r=>r.id),newIdentifier()),0,l('Opened from a file','从文件打开'),w)
    choose(row.id);showGuide(false);go(chatOnly?'flow':'executors');confirm('')
    say(l('Opened as a separate copy. Choose who runs it, then add material.','已作为独立副本打开。请选择执行方，再添加材料。'))
  }))
  // A chat has no limit on instruction length, and the page only runs in a chat.
  const list=draft?issues(draft,chatOnly):[]
  const chosenExecutors=useExecutors(latest?.id??'')
  const pinned=draft?draft.roles.filter(r=>chosenExecutors?.[r.id]).length:0
  const role=draft?.roles.find(r=>r.id===active)
  const last=history[1].find(r=>r.state!=='requested')
  const source=last&&workflowRuns.source(last)
  const batch=source?batches.get(source):undefined
  const finishedRun=!request&&history[1][0]?.state==='review'
  const results=<>
    <strong>{l('Runs','运行记录')}</strong>
          <Runs client={client?.name} activity={store.activity} workflow={draft!} versions={history[0]} control={(r,c)=>act(async()=>{await store.control(r,c)})} rows={history[1].filter(r=>r.state!=='requested'||chatRun(r))} openTask={openTask} share={r=>void act(()=>workflowRuns.share(r,!r.share))}/>
  </>
  return <dialog ref={dialog} className="next-dialog wf-dialog" aria-label={l('Workflows','工作流')} onCancel={e=>{e.preventDefault();guard(close)}}>
    {canvasWeb&&<WebBar client={!!client}/>}
    <header className="nu-head"><Icon size={18}/><h2>{l('Workflows','工作流')}</h2><div/>
      <button onClick={()=>{showImport(false);showGuide(!guide)}} aria-pressed={guide}><MessageSquareText size={14}/>{l('Connect a chat','连接聊天')}</button>
      <button className="icon-button" aria-label={l('Close workflows','关闭工作流')} onClick={()=>guard(close)}><X size={17}/></button>
    </header>
    {leaving&&<div className="nu-alert" role="alert">{l('You have unsaved edits.','有未保存的修改。')}
      <button onClick={()=>leave(undefined)}>{l('Keep editing','继续编辑')}</button>
      <button onClick={()=>{const next=leaving;leave(undefined);accept(latest);next()}}>{l('Discard edits','放弃修改')}</button></div>}
    {unsaved&&<div className="nu-alert" role="alert">{l('Some run records are not saved yet. Keep Canvas open. It tries again by itself.','有运行记录还没保存成功。请先不要关闭 Canvas，它会自动重试。')}
      <button onClick={()=>void workflowRuns.retry()}>{l('Try now','立即重试')}</button></div>}
    {state.issue&&<div className="nu-alert" role="alert">{l('Could not read the workflow library on this computer.','无法读取本机的工作流库。')}</div>}
    <div className="wf-body pp-detail">
      <nav className="wf-list" aria-label={l('Saved workflows','已保存的工作流')}>
        <Clients client={client} clients={clients} enter={c=>guard(()=>enter(c))} add={add}/>
        <button onClick={()=>create()} disabled={busy}><Plus size={14}/>{l('New workflow','新建工作流')}</button>
        <button onClick={()=>guard(()=>{drop(undefined);showImport('library');showGuide(false);warn('')})} aria-pressed={importing==='library'} disabled={busy}><Library size={14}/>{l('Template library','模板库')}</button>
        <button onClick={()=>picker.current!.click()} disabled={busy}><FolderOpen size={14}/>{l('Open a file','打开工作流文件')}</button>
        <button onClick={()=>guard(()=>{drop(undefined);showImport(true);showGuide(false);warn('')})} aria-pressed={importing===true} disabled={busy}><Import size={14}/>{l('Import a template or steps','导入模板或教程')}</button>
        <input ref={picker} type="file" hidden accept=".json,application/json" aria-label={l('Workflow file','工作流文件')} onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';if(file)bring(file)}}/>
        {guide||importing||!base?error&&<p role="alert">{error}</p>:null}
        {state.workflows.map(r=><button key={r.id} className="wf-item" aria-pressed={!guide&&!importing&&r.id===latest?.id} onClick={()=>open(r.id)}>
          <strong>{r.workflow.title}</strong><small>{r.workflow.roles.length} {l('roles','个角色')} · {when(r.savedAt)}
          {(()=>{const now=state.active.filter(a=>a.workflow===r.id).map(a=>a.state)
            return state.active.some(asks(r.id))?<b> · {l('wants to run','请求运行')}</b>:now.includes('waiting')?<b> · {l('waits for you','等你确认')}</b>:now.includes('running')?<b> · {l('running','运行中')}</b>:null})()}</small></button>)}
        {!!state.damaged.length&&<p role="alert">{l('Left unchanged, could not be read: ','无法读取，已保持原样：')}{state.damaged.join(', ')}</p>}
      </nav>
      {importing?<div className="wf-main"><WorkflowImport key={picked?'agents':importing===true?'files':'library'} library={importing==='library'} members={picked} busy={busy} save={(w,code)=>{create(w,code);drop(undefined)}} taken={state.workflows.map(r=>r.id)} have={open} cancel={()=>{showImport(false);drop(undefined)}}/></div>:guide||!base||!draft||!latest?<div className="wf-main"><Connect/>
        <section className="wf-connect"><h3>{l('Or start from a ready workflow','或者从现成的工作流开始')}</h3>
          <p>{l('Daily shop report. Canvas calculates ads per order, cost and contribution. Four roles check and explain them.','跨境电商日报。Canvas 计算每单广告费、成本和贡献额，四个角色负责核对和解释。')}</p>
          <button onClick={()=>state.workflows.some(r=>r.id===dailyCode)?open(dailyCode):create(validateWorkflow(zh?dailyZh:dailyEn),dailyCode)} disabled={busy}>{state.workflows.some(r=>r.id===dailyCode)?<><FolderOpen size={14}/>{l('Open the daily report','打开电商日报')}</>:<><Plus size={14}/>{l('Add the daily report','添加电商日报')}</>}</button></section></div>:<div className="wf-main">
        <div className="wf-title">
          <input type="text" aria-label={l('Workflow name','工作流名称')} maxLength={80} value={draft.title} onChange={e=>change({...draft,title:e.target.value})}/>
          <small><code className="wf-code" title={l('Say this code in the chat','在聊天里说这个代码')}>{base.id}</code> {l('Revision ','第 ')+base.revision+l('',' 版')} · {base.by==='chat'?l('last edited in chat','最近由聊天修改'):l('last edited here','最近在这里修改')} · {sourceName(draft,l)}{draft.source.license&&' · '+draft.source.license}</small>
        </div>
        <div className="wf-tabs" role="group" aria-label={l('Workflow views','工作流视图')}>
          <button aria-pressed={tab==='flow'} onClick={()=>go('flow')}>{l('Roles','流程')}</button>
          {!chatOnly&&<button aria-pressed={tab==='executors'} onClick={()=>go('executors')}>{l('Executors','执行方')}{pinned?' · '+pinned:''}</button>}
          <button aria-pressed={tab==='runs'} onClick={()=>go('runs')}>{l('Run and results','运行与结果')}{history[1].length?' · '+history[1].length:''}</button>
          {history[1].length>0&&(canvasWeb||!client)&&<button aria-pressed={tab==='compare'} onClick={()=>go('compare')}>{l('Compare','对比')}</button>}
          <button aria-pressed={tab==='versions'} onClick={()=>go('versions')}><History size={13}/>{l('Versions','版本')} · {latest.revision}</button>
          <span role="status">{note}</span>
        </div>
        {newer&&dirty&&<div className="nu-alert" role="alert">{l('A chat saved revision '+latest.revision+' while you were editing. Both versions are kept.',
          '你编辑期间，聊天保存了第 '+latest.revision+' 版。两边的内容都会保留。')}
          <button onClick={()=>accept(latest)}>{l('Use the chat version','改用聊天版本')}</button>
          <button disabled={busy||!!problem} onClick={()=>void save(latest.revision)}>{l('Save mine as the next revision','把我的修改存为下一版')}</button></div>}
        {tab==='flow'&&edited&&compared!==-latest.revision&&<section className="wf-block" aria-label={l('Chat edit','聊天的修改')}>
          <div className="pp-line"><strong>{l('The chat changed this workflow','聊天修改了这个工作流')+(latest.note?' · '+latest.note:'')}</strong>
            <button disabled={busy} onClick={()=>void act(async()=>{const row=await store.save(latest.id,latest.revision,l('Took back revision ','撤销第 ')+latest.revision+l('',' 版'),edited.workflow);accept(row);say(l('Taken back. Revision '+latest.revision+' stays in Versions.','已撤销，第 '+latest.revision+' 版仍保留在“版本”里。'))})}><RotateCcw size={13}/>{l('Undo this change','撤销这次修改')}</button>
            <button onClick={()=>see(-latest.revision)}><Check size={13}/>{l('Looks good','看过了')}</button></div>
          <Changes before={edited.workflow} after={latest.workflow}/></section>}
        {tab==='flow'&&<>
          <label className="wf-goal"><span>{l('Goal shared with every role','所有角色共同的目标')}</span>
            <textarea rows={2} maxLength={500} value={draft.goal} onChange={e=>change({...draft,goal:e.target.value})}/></label>
          <div className="pp-line"><div className="wf-tabs" role="group" aria-label={l('Graph','关系图')}>
            <button aria-pressed={view==='after'} onClick={()=>show('after')}>{l('Run order','执行顺序')}</button>
            {draft.roles.some(r=>r.reportsTo!==null)&&<button aria-pressed={view==='reportsTo'} onClick={()=>show('reportsTo')}>{l('Reporting lines','汇报关系')}</button>}</div>
            <button onClick={()=>{const next=addRole(draft,zh);change(next.workflow);pick(next.id)}} disabled={draft.roles.length>=48}><Plus size={13}/>{l('Add role','添加角色')}</button></div>
          <Graph workflow={draft} view={view} active={active} select={pick} connect={(a,b)=>{
            const next=link(draft,a,b,view)
            if(next){change(next);pick(b)}else say(l('That link would create a loop.','这条连线会形成循环。'))
          }}/>
          <small>{view==='after'?l('Drag from the right edge of a role to the next role to connect them.','从角色右侧拖到下一个角色即可连线。'):
            l('Reporting lines never change the run order.','汇报关系不影响执行顺序。')}</small>
          {!!list.length&&<ul className="wf-issues" aria-label={l('Before running','运行前需处理')}>{list.map((i,n)=><li key={n}>
            {i.role&&roleId(i.role)?<button type="button" onClick={()=>pick(i.role)}>{issueText(i,draft,l,chatOnly)}</button>:issueText(i,draft,l,chatOnly)}</li>)}</ul>}
          {role&&<RoleEditor key={role.id} workflow={draft} role={role} change={change} remove={()=>{
            const next=removeRole(draft,role.id);change(next);pick(next.roles[0].id)}}/>}
          <Inputs workflow={draft} change={change}/>
          {!!draft.gaps.length&&<section className="wf-block"><strong>{l('Still unknown','还缺少的信息')}</strong>
            <ul>{draft.gaps.map((g,i)=><li key={g}>{g} <button type="button" aria-label={l('Resolved: ','已解决：')+g}
              onClick={()=>change({...draft,gaps:draft.gaps.filter((_,j)=>i!==j)})}><Check size={12}/></button></li>)}</ul></section>}
          {!!draft.skipped.length&&<details className="wf-block"><summary>{l('Not carried over · ','未导入的内容 · ')}{draft.skipped.length}</summary>
            <ul>{draft.skipped.map((g,i)=><li key={i}>{g}</li>)}</ul></details>}
        </>}
        {tab==='compare'&&<WorkflowCompare key={base.id} revision={base} history={history[0]} runs={history[1]}/>}
        {tab==='executors'&&<WorkflowExecutors key={base.id} id={base.id} workflow={draft} blocked={problem||(list.length?l('Resolve the open items under Roles first.','请先在“流程”里处理待确认项。'):'')}/>}
        {tab==='runs'&&<>
          {(!!finishedRun||!!working)&&results}
          {request?<StartRun key={request.id} request={request} ask={ask} revision={history[0].find(r=>r.revision===request.revision)??latest} begin={begin}
            decline={()=>void act(async()=>{await store.progress({...request,state:'declined'})})}/>:
            dirty?<p role="alert">{l('Save your edits before running.','请先保存修改再运行。')}</p>:
            !working&&<StartRun key={latest.id+latest.revision+(history[1][0]?.id??'')} revision={latest} begin={begin} ask={ask} client={!!client}/>}
          {client?<p>{l('In a client library, a chat does the work. Runs in the Mac app and schedules are not available yet, because they use records shared by the whole app.','客户的工作流由聊天执行。Mac 版运行和定时会用到整个应用共用的记录，所以这里暂不提供。')}</p>:canvasWeb?<section className="wf-block"><strong>{l('Run on a schedule or with other models','定时运行或指定其他模型')}</strong>
            <p>{l('The Mac app does this, because it keeps working when the chat is closed. It opens this same workflow.','由 Mac 版负责，因为聊天关闭后它仍能工作。打开的是同一个工作流。')}</p>
            <button onClick={()=>void act(async()=>{if(!await invoke('web_open_app',{id:latest.id}))throw new DraftError('Agent Canvas could not be opened.','没能打开 Mac 版。')})}>{l('Open in the Mac app','在 Mac 版中打开')}</button></section>:
          <section className="wf-block"><strong>{l('Run on a schedule','定时运行')}</strong>
            {draft.schedule&&<p>{l('Suggested by the chat: ','聊天建议：')}{draft.schedule.cadence==='weekly'?l('weekly, ','每周')+l(['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][draft.schedule.day],'日一二三四五六'[draft.schedule.day]):
              draft.schedule.cadence==='weekdays'?l('weekdays','工作日'):l('daily','每天')} {draft.schedule.time}</p>}
            {batch?.phase==='review'&&batch.steps.every(s=>s.roleNode)?<ReplayButton plan={batch} timing={draft.schedule??undefined}/>:
              <p>{l('Finish one run first. Then lock that version, its material and models, and choose a time.','先完成一次运行，再锁定该版本、材料和模型，选择时间。')}</p>}
          </section>}
          {!finishedRun&&!working&&results}
        </>}
        {tab==='versions'&&history[0].map((r,i)=>{
          const before=history[0][i+1]
          return <details key={r.revision} className="wf-run" open={i===0}>
            <summary><strong>{l('Revision ','第 ')+r.revision+l('',' 版')}</strong><span>{when(r.savedAt)} · {r.by==='chat'?l('chat','聊天'):'Canvas'}{r.note&&' · '+r.note}</span></summary>
            {before?<ul>{compare(before.workflow,r.workflow).map((c,n)=><li key={n}>{c.role??l('Workflow','工作流')} · {c.kind==='added'?l('added','新增'):c.kind==='removed'?l('removed','移除'):
              l('changed ','修改了')+c.fields.map(f=>({title:l('name','名称'),goal:l('goal','目标'),description:l('description','说明'),inputs:l('material','材料'),gaps:l('open questions','待补信息'),
                schedule:l('schedule','定时建议'),instruction:l('instructions','职责'),kind:l('specialty','分工'),after:l('order','顺序'),reportsTo:l('reporting line','汇报关系'),acceptance:l('acceptance','验收条件'),output:l('deliverable','交付物'),skills:l('skills','技能'),setup:l('agent settings','智能体设置')})[f]??f).join(l(', ','、'))}</li>)}</ul>:
              <p>{l('First version','最初版本')}</p>}
            {before&&(compared===r.revision?<Changes before={before.workflow} after={r.workflow}/>:
              <button onClick={()=>see(r.revision)}>{l('Show on the graph','在画布上查看改动')}</button>)}
            {i>0&&<button disabled={busy||dirty} onClick={()=>void act(async()=>{
              const row=await store.save(r.id,latest.revision,l('Restored revision ','恢复自第 ')+r.revision+l('',' 版'),r.workflow)
              accept(row);say(l('Restored as revision ','已恢复为第 ')+row.revision+l('',' 版'))
            })}><RotateCcw size={13}/>{l('Restore','恢复此版')}</button>}
          </details>})}
        <footer className="wf-footer">
          {(problem||error)&&<p role="alert">{problem||error}</p>}
          <button disabled={busy} onClick={()=>confirming===base.id?void act(async()=>{await store.remove(base.id);if(!client){executors.save(base.id,{});notes.remove(base.id)};confirm('');rebase(undefined);edit(undefined);choose('')}):confirm(base.id)}>
            <Trash2 size={13}/>{confirming===base.id?l('Confirm removal','确认移除'):l('Remove','移除')}</button>
          <button disabled={!!problem} onClick={download}><Download size={13}/>{l('Export file','导出文件')}</button>
          {!client&&<button disabled={busy||!!problem||!!list.length} title={list.length?l('Resolve the open items first.','请先处理待确认项。'):undefined} onClick={()=>void saveTemplate()}>
            <LayoutTemplate size={13}/>{l('Save as template','保存为模板')}</button>}
          {dirty&&<button disabled={busy} onClick={()=>accept(latest)}><RotateCcw size={13}/>{l('Undo edits','撤销修改')}</button>}
          {dirty?<button className="pp-primary" disabled={busy||!!problem||newer} onClick={()=>void save()}><Save size={14}/>{l('Save changes','保存修改')}</button>:
            tab!=='runs'&&<button className="pp-primary" onClick={()=>go('runs')}><Play size={14}/>{l('Run','运行')}</button>}
          {!chatOnly&&draft.roles.length>runRoles&&<small>{l(`All ${draft.roles.length} roles are kept. One run supports up to ${runRoles}.`,`已完整保留 ${draft.roles.length} 个角色，单次运行最多 ${runRoles} 个。`)}</small>}
        </footer>
      </div>}
    </div>
  </dialog>
}
