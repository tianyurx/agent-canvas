import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { get, update } from 'idb-keyval'
import { isTauri } from '@tauri-apps/api/core'
import { Play, X, Pause, Square, Workflow, ListChecks, History, SlidersHorizontal, BookPlus, Columns2 } from 'lucide-react'
import { useMainAgent, type AgentDefaults } from './MainAgent'
import { type Detail } from './types'
import { asTeam, adkPlan, readSkill, relevant, skillMarkdown, toolSources } from './executionAdapters'
import { digest, defaults as initialRules, next, prepare, evaluate, safe, checkRules, matchedTrial, type RunTool, type Run, type Limits, type Context } from './execution'
import { openBook, openLessons, runLoop, saveLesson, type RunStore, type Lesson } from './executionStore'
import { checkClient, eligible, explicit, pin, verifySource, type Owner } from './executionClient'
import { checkModels } from './projectDispatch'
import { scopeOf } from './accountRoutes'
import type { Setup } from './runtime'
const checkModelsFor=(s:Setup)=>checkModels(s.harness==='ollama',s.account?scopeOf(s.account):'')
import { type Team, libraryKey, replaceTeam, readTeams } from './agentTeam'
import type { Piece } from './projectSplit'
import { deliverable } from './dualReview'
import runtime,{analyzeScope} from './runtimeBridge'
import { matchSkills, suggested } from './skillMatch'
import { reason, RunHistory, Summary, type Localize } from './RunHistory'
import './runPanel.css'

type Props={owner:Owner;current?:Owner;initial:RunTool;defaults:AgentDefaults;zh:boolean;
  detail:(id:string,before:null)=>Promise<Detail>;close:()=>void
  docked:boolean;dock:()=>void;reopen:()=>void;settled:()=>void}
type Stores={book:RunStore;lessons:Awaited<ReturnType<typeof openLessons>>}
type View=RunTool|'skills'
const tabs=[
  ['run','Auto Run','自动执行',Play],['rules','Set Rules','设置规则',SlidersHorizontal],
  ['evaluate','Evaluate','评估',ListChecks],['replay','Replay','回放',History],
  ['compare','Compare Models','对比模型',Columns2],['skills','Memory & skills','记忆与技能',Workflow],
  ['template','Save as Template','保存为模板',BookPlus]
] as const
const message=(e:unknown)=>e instanceof Error?e.message:'unknown'
function automatic(goal:string,rules:Limits,parts:Piece[]|undefined,contexts:Context[]){
  try{return prepare(goal.trim(),rules,parts,contexts)}catch{return undefined}
}
export function RunPanel({owner,current,initial,zh,defaults,detail,close,docked,dock,reopen,settled}:Props){
  const l:Localize=(en,cn)=>zh?cn:en
  const [tab,show]=useState<View>(initial)
  const [goal,edit]=useState(owner.goal||owner.title)
  const [parts,custom]=useState<Piece[]>()
  const [contexts,include]=useState<Context[]>([])
  const [teams,library]=useState<Team[]>([])
  const [title,name]=useState(owner.title.slice(0,64))
  const [rules,setRules]=useState<Limits>(initialRules)
  const [stores,attach]=useState<Stores>()
  const [picked,pick]=useState(''),[notice,warn]=useState('')
  const [sample,write]=useState(''),[result,grade]=useState('')
  const [lessonTitle,rename]=useState(''),[body,notes]=useState(''),[description,hint]=useState('')
  const [kind,category]=useState<'note'|'skill'>('note')
  const [separate,review]=useState(false)
  const [trial,challenge]=useState<Run>()
  const [comparing,setComparison]=useState(false)
  const [advanced,settings]=useState<boolean>()
  const [busy,lock]=useState(false),[waiting,wait]=useState(false)
  const [,refresh]=useState(0)
  const bump=()=>refresh(n=>n+1)
  const [ack,approve]=useState('')
  const ref=useRef<HTMLDialogElement>(null),controller=useRef<AbortController|null>(null),paused=useRef(false)
  const alive=useRef(false),working=useRef(false)
  const editor=useMainAgent(true,zh,defaults,undefined,'planning')
  const checker=useMainAgent(separate,zh,defaults,undefined,'planning')
  const worker=explicit(editor.setup('Canvas · Work'))
  const reviewer=separate?explicit(checker.setup('Canvas · Review')):{...worker,title:'Canvas · Review'}
  const routes={worker,reviewer}
  const plan=automatic(goal,rules,parts,contexts)
  const signature=JSON.stringify([owner.version,owner.projects,plan,routes,trial?.id])
  const latest=useRef({signature,current})
  useLayoutEffect(()=>{latest.current={signature,current}})
  const book=stores?.book.read(),rows=book?.runs??[]
  const history=rows.find(r=>r.id===picked)??rows[0]
  const lessons=stores?.lessons.read()??[]
  useLayoutEffect(()=>{
    const panel=ref.current
    if(panel){panel.scrollTop=0;panel.querySelector('.exec-run-scroll')?.scrollTo(0,0)}
  },[tab])
  const runnable=!!plan&&!!book&&isTauri()&&editor.ready&&(!separate||checker.ready)&&
    eligible(worker,owner.projects)&&eligible(reviewer,owner.projects)&&verifySource(owner,current)
  const resume=trial&&!comparing&&trial===rows[0]&&next(trial).state==='ready'?trial.id:undefined
  const routeLabel=(label:string,s:Setup)=>[label,!label.split(' · ').includes(s.model)&&s.model,s.effort].filter(Boolean).join(' · ')
  useEffect(()=>grade(''),[goal,rules,parts])
  useLayoutEffect(()=>{
    const d=ref.current!
    alive.current=true
    return ()=>{alive.current=false;controller.current?.abort();d.close()}
  },[])
  // Keep the approved job and its cancellation token alive while the native
  // dialog is closed. Only unmounting the owner cancels a pending request.
  useLayoutEffect(()=>{
    const dialog=ref.current!
    if(docked)dialog.close()
    else if(!dialog.open)dialog.showModal()
  },[docked])
  useEffect(()=>{
    let active=true
    void (async()=>{
      const [book,lessons]=await Promise.all([openBook(await digest(owner.id)),openLessons(await digest(owner.workspace))])
      if(active){attach({book,lessons});setRules(book.read().rules)}
    })().catch(()=>{if(active)warn(reason('storage',l))})
    get(libraryKey).then(readTeams).then(items=>{if(active)library(items)}).catch(()=>{if(active)warn(reason('storage',l))})
    return ()=>{active=false}
  },[])
  const go=(t:View)=>{warn('');approve('');show(t)}
  async function action(work:()=>Promise<void>){
    if(working.current)return
    working.current=true;lock(true);warn('');approve('')
    try{await work();bump()}catch(e){warn(reason(message(e),l))}
    finally{working.current=false;lock(false);wait(false)}
  }
  function copy(data:()=>unknown){
    void action(async()=>{
      const value=data()
      await navigator.clipboard.writeText(typeof value==='string'?value:JSON.stringify(value,null,2))
      warn(l('Copied locally.','已复制。'))
    })
  }
  function restore(r:Run,compare:boolean){
    edit(r.config.goal);custom(r.config.parts);include(r.config.contexts);setRules(r.config.limits)
    settings(true);setComparison(compare)
    challenge(r);review(compare||JSON.stringify(r.config.worker)!==JSON.stringify(r.config.reviewer))
    go('run')
  }
  function submit(){
    if(!runnable||!plan||!stores||signature!==ack||controller.current)return
    void action(async()=>{
      const abort=new AbortController()
      controller.current=abort;paused.current=false
      const valid=()=>alive.current&&latest.current.signature===signature&&verifySource(owner,latest.current.current)&&
        Object.values(routes).every(s=>eligible(s,owner.projects))
      try{
        const config={...plan,sourceHash:await digest([owner.version,owner.projects]),worker:await pin(worker),reviewer:await pin(reviewer)}
        if(comparing&&trial&&!matchedTrial(trial.config,config))throw Error('trial')
        const r=await runLoop(stores.book,config,{
          signal:abort.signal,pause:()=>paused.current,current:valid,
          guard:async job=>{
            if(!valid())throw Error('changed')
            await checkClient(routes[job.role],owner.projects)
            if(!valid())throw Error('changed')
          },
          turn:job=>analyzeScope({...routes[job.role],projects:owner.projects,restricted:true},job.prompt),
          render:r=>{pick(r.id);bump()}
        },resume)
        if(!r.steps.length&&!r.pending&&!r.error)return
        challenge(undefined);pick(r.id);go('replay')
      }finally{controller.current=null;if(alive.current)settled()}
    })
  }
  function saveRules(){
    if(!stores||!book)return
    void action(async()=>{
      await stores.book.save({...book,rules:checkRules(rules)})
      warn(l('Saved for this item. Existing trials keep their original rules.','已保存到当前节点，历史运行保留原规则。'))
    })
  }
  function useLesson(x:Lesson,all=false){
    if(!plan||!parts&&goal.trim()==='')return
    const roles=all?plan.parts.map(p=>p.id):relevant(plan.parts,x)
    if(!roles.length)return
    include([...contexts.filter(c=>c.name!==x.name),{name:x.name,text:x.body,roles}]);challenge(undefined);go('run')
  }
  const matching=plan?lessons.filter((x,i)=>lessons.findIndex(y=>y.name===x.name&&y.kind===x.kind)===i&&relevant(plan.parts,x).length):[]
  const latestText=history?.steps.filter(s=>s.role==='worker'&&s.response).at(-1)
  const feedback=history?.steps.filter(s=>s.decision==='return'&&s.proof).at(-1)
  const pickPlan=(value:string)=>{
    custom(teams.find(t=>t.name===value)?.parts);include([]);challenge(undefined);approve('')
  }
  const editable=parts??plan?.parts
  const revise=(id:string,key:'instruction'|'acceptance',value:string)=>{
    custom(editable?.map(p=>p.id===id?{...p,[key]:value}:p))
    approve('')
  }
  const closePanel=()=>controller.current?dock():close()
  const pending=waiting?l('Pausing after this reply…','收到回复后暂停…'):l('Checking and running…','正在检查并执行…')
  const resultState=docked&&!busy&&tab==='replay'&&history?next(history):undefined
  const status=busy?(waiting?pending:l('Running','运行中')):notice||(
    resultState?.state==='ready'?l('Checkpoint','断点'):resultState?reason(resultState.reason,l):l('Review run','请查看执行记录'))
  const closeHint=controller.current?l('Hide panel and keep running','收起面板，继续执行'):l('Close','关闭')
  const stop=()=>controller.current?.abort()
  return <>
    {docked&&<div className="exec-run-bar">
      <Workflow size={16}/>
      <strong>{l('Auto Run','自动执行')}</strong>
      <span title={owner.title}>{owner.title}</span>
      <span role="status" data-active={busy&&!waiting} title={status}>{status}</span>
      <button type="button" className="toolbar-button" onClick={reopen}>{l('View run','查看执行')}</button>
      {busy?<button type="button" className="toolbar-button" onClick={stop}><Square size={12}/>{l('Stop','停止')}</button>:
        <button type="button" className="icon-button" aria-label={l('Dismiss','收起')} onClick={close}><X size={15}/></button>}
    </div>}
    <dialog className="execution" aria-label={l('Task execution','任务执行')} ref={ref} onCancel={e=>{e.preventDefault();closePanel()}}>
    <header><Workflow size={19}/><strong>{owner.title}</strong><button className="icon-button" type="button" aria-label={l('Close','关闭')} title={closeHint} onClick={closePanel}><X size={16}/></button></header>
    <nav>{tabs.map(([id,en,cn,Icon])=><button key={id} disabled={busy} aria-pressed={tab===id} onClick={()=>go(id)}><Icon size={14}/>{l(en,cn)}</button>)}</nav>
    {notice&&<div role="status" className="exec-run-notice">{notice}</div>}
    {busy&&controller.current&&<div className="exec-run-live" aria-live="polite">
      {history?.pending&&<Summary r={history} l={l}/>}
      <span>{pending} {l('Closing keeps the run active.','收起面板后继续执行。')}</span>
      <button disabled={waiting} onClick={()=>{paused.current=true;wait(true)}}><Pause size={13}/>{l('Pause after step','本步后暂停')}</button>
      <button onClick={stop}><Square size={13}/>{l('Stop','停止')}</button>
    </div>}
    <div className="exec-run-scroll"><fieldset disabled={busy||!stores} className="exec-run-body">
      {tab==='run'&&<>
        <label>{l('What do you want to accomplish?','你想完成什么？')}
          <textarea rows={2} maxLength={1600} value={goal} onChange={e=>{edit(e.target.value);include([]);challenge(undefined)}}/>
        </label>
        {!plan&&<p>{l('Enter a goal and check the rules. Remove sensitive values.','请填写目标、检查规则并移除敏感内容。')}</p>}
        {plan&&<><div className="exec-run-heading"><strong>{l('Plan & acceptance','步骤与验收')}</strong>
          <small>{plan.parts.length*2} {l('calls without corrections','次基础调用')} · {rules.calls} {l('maximum','次上限')} · {rules.minutes} min</small></div>
          <ol className="exec-run-plan">{plan.parts.map((p,i)=><li key={p.id}><span>{i+1}</span><details>
            <summary>{p.title}</summary><p>{p.instruction}</p><small>{p.after.length?'← '+p.after.join(', ')+' · ':''}{p.acceptance}</small>
          </details></li>)}</ol>
          {(rules.must||rules.avoid)&&<pre>{l('Require','必须包含')} · {rules.must}{'\n'}{l('Exclude','不得包含')} · {rules.avoid}</pre>}
          {contexts.map(x=><details key={x.name}><summary>{x.name} · {x.roles.join(', ')}</summary><pre>{x.text}</pre>
            <button onClick={()=>include(contexts.filter(c=>c!==x))}>{l('Remove','移除')}</button></details>)}
          {matching.length>0&&<button onClick={()=>go('skills')}>{l('Relevant saved instructions','匹配的本地指引')} · {matching.length}</button>}
          {matchSkills(goal,zh).map(id=><small key={id}>{id} · {suggested(id,'',goal,zh).hint} · {l('Suggested only','仅推荐')}</small>)}
        </>}
        {trial&&<aside>{comparing?l('Change only the worker model. Keep the same reviewer.','仅更换执行模型，评审设置保持一致。'):
            resume?l('Resume requires the original routes and rules.','断点续跑需要原有模型、账户与规则。'):l('Reusing this plan starts a new run.','复用计划将启动新一轮。')}
          <br/>{trial.config.worker.model} → {trial.config.reviewer.model}
          <button onClick={()=>{challenge(undefined);approve('')}}>{l('Use as new plan','改为新计划')}</button></aside>}
        <details className="exec-run-settings" open={advanced??!runnable} onChange={()=>settings(true)}>
          <summary>{l('Models & advanced settings','模型与高级设置')}</summary>
          <label>{l('Use steps from a team template','使用团队模板中的步骤')}<select value={teams.find(t=>t.parts===parts)?.name??''} onChange={e=>pickPlan(e.target.value)}>
            <option value="">{l('Automatic plan','自动规划')}</option>{teams.map(t=><option key={t.name}>{t.name}</option>)}</select></label>
          {editable&&!trial&&<details>
            <summary>{l('Refine instructions and acceptance','调整分工和验收条件')}</summary>
            {editable.map(p=><div key={p.id}>
              <strong>{p.id} · {p.title}</strong>
              <label>{l('Instructions','执行指引')}<textarea rows={3} maxLength={1200} value={p.instruction}
                onChange={e=>revise(p.id,'instruction',e.target.value)}/></label>
              <label>{l('Acceptance','验收条件')}<textarea maxLength={240} value={p.acceptance}
                onChange={e=>revise(p.id,'acceptance',e.target.value)}/></label>
            </div>)}
            <small>{l('Edits apply to a new run only. Use Save as Template to keep a new variant.','仅调整新运行。另存为模板可保留变体。')}</small>
          </details>}
          {parts&&<button onClick={()=>pickPlan('')}>{l('Rebuild from goal','按目标重新规划')}</button>}
          <h4>{l('Worker','执行者')}</h4>{editor.fields}
          <label className="exec-run-check"><input type="checkbox" checked={separate} onChange={e=>review(e.target.checked)}/>{l('Choose a separate reviewer model','单独选择评审模型')}</label>
          {separate&&checker.fields}
          <button onClick={()=>void action(async()=>{await checkModelsFor(worker);if(separate)await checkModelsFor(reviewer)})}>{l('Refresh model access','刷新模型权限')}</button>
          <button onClick={()=>go('rules')}>{l('Set Rules','设置规则')}</button>
        </details>
        <small>{l('Work','执行')} · {routeLabel(editor.route,worker)}<br/>{l('Fresh review session','独立评审会话')} · {routeLabel(separate?checker.route:editor.route,reviewer)}</small>
        {history&&<button onClick={()=>go('replay')}>{l('Previous runs & checkpoints','历史与断点')} · {rows.length}</button>}
        {!runnable&&<aside>{!isTauri()?l('Desktop required to run. Planning and local checks are available here.','请在桌面端执行。这里可规划和本地检查。'):
          !verifySource(owner,current)?reason('changed',l):reason('route',l)}</aside>}
        <label className="exec-run-check"><input type="checkbox" checked={ack===signature} disabled={!runnable} onChange={e=>approve(e.target.checked?signature:'')}/>
          {l('Send this goal, selected context and dependent drafts to the routes above for drafting, review and up to '+rules.repairs+' fixes per step. Save inputs and results locally. Model charges may apply.',
          '同意向以上模型发送目标、所选上下文和依赖草稿，用于起草、复核及每步最多 '+rules.repairs+' 次返工。本地保留输入与结果，可能产生模型费用。')}</label>
        <small>{l('Text deliverables only. No project edits, publishing or certification of test results.','仅验收文本。不会修改项目、发布或认定真实测试通过。')}</small>
        <button className="exec-run-primary" disabled={!runnable||ack!==signature} onClick={submit}><Play size={14}/>{resume?l('Resume checkpoint','从断点继续'):l('Start Auto Run','开始自动执行')}</button>
      </>}
      {tab==='rules'&&<>
        <strong>{l('Execution limits','执行限制')}</strong>
        <p>{l('New isolated sessions. Codex is read-only. Claude and Ollama use chat without tools. Fixed criteria cannot be edited during a trial.','每次使用独立会话。Codex 只读，Claude 和 Ollama 不启用工具。运行期间验收条件锁定。')}</p>
        <div className="exec-run-grid">{([['calls','Max calls','最多调用',1,24],['minutes','Time limit (minutes)','时间上限（分钟）',1,120],
          ['repairs','Corrections per step','每步返工上限',0,2],['tokens','Token stop','Token 停止阈值',0,10000000],
          ['cents','Cost stop (US cents)','费用阈值（美分）',0,100000]] as const).map(([k,en,cn,min,max])=>
          <label key={k}>{l(en,cn)}<input type="number" value={rules[k]} min={min} max={max} onChange={e=>setRules({...rules,[k]:Number(e.target.value)})}/></label>)}</div>
        <small>{l('Zero disables token or cost checks. A threshold stops the next call if usage is missing or at the limit. The active call can exceed it.','用量或费用填 0 表示关闭。达到阈值或缺少数据时阻止下一次调用，当前调用可能超出阈值。')}</small>
        {(['must','avoid'] as const).map(k=><label key={k}>{k==='must'?l('Final text must contain','最终文本必须包含'):l('Never include','所有文本不得包含')}
          <textarea maxLength={1200} placeholder={l('One exact phrase per line','每行一个精确短语')} value={rules[k]} onChange={e=>setRules({...rules,[k]:e.target.value})}/></label>)}
        <button className="exec-run-primary" disabled={!stores} onClick={saveRules}>{l('Save rules','保存规则')}</button>
      </>}
      {tab==='evaluate'&&<>
        <strong>{l('Offline text checks','本地文本检查')}</strong>
        <p>{l('Score the final text against your required and prohibited phrases. No model call.','按必须包含与禁止出现的文字对最终文本评分，不调用模型。')}</p>
        {owner.agentId&&<button onClick={()=>void action(async()=>{
          const id=owner.agentId!,row=runtime.read().find(r=>r.id===id)
          const d=row?.detail??(id.startsWith('managed:')?undefined:await detail(id,null))
          const a=d&&deliverable(d)
          if(!a||!safe(a.text,5000)||latest.current.current?.version!==owner.version)throw Error('proof')
          write(a.text);grade('')
        })}>{l('Load latest reply','读取最新回复')}</button>}
        {latestText&&<button onClick={()=>{write(latestText.response);grade('')}}>{l('Use last draft','使用上次草稿')}</button>}
        <textarea aria-label={l('Text to check','待检查文本')} rows={5} value={sample} maxLength={5000} onChange={e=>{write(e.target.value);grade('')}}/>
        <button onClick={()=>go('rules')}>{l('Edit checks','编辑条件')}</button>
        <button className="exec-run-primary" disabled={!sample.trim()} onClick={()=>void action(async()=>{
          if(!plan||!rules.must&&!rules.avoid)throw Error('rules')
          const a=evaluate(plan,plan.parts.at(-1)!.id,sample);grade(a.score+'% · '+reason(a.reason,l)+'\n'+a.proof)
        })}>{l('Check text','检查文本')}</button>
        {result&&<pre>{result}</pre>}
      </>}
      {(tab==='replay'||tab==='compare')&&(history&&stores&&book?<RunHistory r={history} rows={rows} select={pick} compare={tab==='compare'} l={l} copy={copy} load={restore}
        remove={()=>void action(async()=>{await stores.book.save({...book,runs:rows.filter(r=>r!==history)});pick('');challenge(undefined)})}/>:
        <aside>{l('No recorded runs here. Run one goal to collect evidence.','当前没有执行记录，先执行目标以收集证据。')} <button onClick={()=>go('run')}>{l('Plan a run','规划任务')}</button></aside>)}
      {tab==='template'&&<>
        <label>{l('Template name','模板名称')}<input value={title} maxLength={64} onChange={e=>name(e.target.value)}/></label>
        <p>{l('Review included role text and criteria. No accounts, model pins, memory, chat history or permission grants.','请复核下列角色文本与条件。不包含账户、模型指定、记忆、聊天历史或授权。')}</p>
        {plan?.parts.map(p=><article key={p.id}><strong>{p.title}</strong><p>{p.instruction}</p><small>{p.acceptance}</small></article>)}
        <button className="exec-run-primary" disabled={!plan} onClick={()=>void action(async()=>{
          const saved=asTeam(title.trim(),plan!.parts)
          await update(libraryKey,old=>{
            if(readTeams(old).some(t=>t.name.toLowerCase()===saved.name.toLowerCase()))throw Error('name')
            return replaceTeam(old,undefined,saved)
          })
          library(readTeams(await get(libraryKey)));warn(l('Saved in Team templates.','已存入团队模板库。'))
        })}>{l('Save to team library','保存至团队模板库')}</button>
        <button disabled={!plan} onClick={()=>copy(()=>adkPlan(plan!.parts))}>{l('Copy Google ADK plan','复制 Google ADK 计划')}</button>
      </>}
      {tab==='skills'&&<>
        <p>{l('Choose what to attach. Notes stay in this workspace or task group. Unlinked tasks share one library. Scripts and tool grants are excluded.','请手动选择要附带的内容。版本仅存于当前工作区或同组任务，未关联分支的任务共用一个库。不导入脚本或工具授权。')}</p>
        {feedback&&<button onClick={()=>{
          rename('review-'+feedback.part.toLowerCase());category('note')
          hint(history!.config.parts.find(p=>p.id===feedback.part)!.title)
          notes(feedback.proof.slice(0,1500));warn(l('Edit this feedback before saving as reusable instructions.','请先将反馈改写为通用指引，再保存复用。'))
        }}>{l('Draft a lesson from the last correction','根据上次返工起草指引')}</button>}
        {lessons.map((x,i)=><details key={i}><summary>{x.name} · v{x.version} {matching.includes(x)?l('· matches','· 匹配'):''}</summary>
          <p>{x.description}</p><pre>{x.body}</pre>
          {matching.includes(x)&&<button onClick={()=>useLesson(x)}>{l('Use on matching steps','仅用于匹配步骤')}</button>}
          <button disabled={!plan} onClick={()=>useLesson(x,true)}>{l('Attach to all steps','应用到所有步骤')}</button>
          <button onClick={()=>{rename(x.name);notes(x.body);hint(x.description);category(x.kind)}}>{l('Revise','修订')}</button>
          {x.kind==='skill'&&<button onClick={()=>copy(()=>skillMarkdown(x))}>SKILL.md</button>}
          <button onClick={()=>void action(async()=>{await stores!.lessons.save(lessons.filter(t=>t!==x));include(contexts.filter(c=>c.name!==x.name))})}>{l('Remove revision','移除此版本')}</button>
        </details>)}
        <label>{l('Preview a SKILL.md file','预览 SKILL.md 文件')}<input type="file" accept=".md" onChange={e=>{
          const file=e.target.files?.[0];if(!file)return
          void action(async()=>{
            if(file.size>48000)throw Error('skill')
            const value=readSkill(await file.text());rename(value.name);notes(value.body);hint(value.description);category('skill')
          })
        }}/></label>
        {latestText&&<button onClick={()=>{notes(latestText.response.slice(0,1500));hint(history.config.parts.find(p=>p.id===latestText.part)?.title??'');rename('');category('note')}}>{l('Draft a note from last output','用上次输出起草笔记')}</button>}
        <select aria-label={l('Instruction type','指引类型')} value={kind} onChange={e=>category(e.target.value==='note'?'note':'skill')}><option value="note">{l('Note','笔记')}</option><option value="skill">{l('Skill','技能')}</option></select>
        <label>{l('Name','名称')}<input maxLength={64} value={lessonTitle} onChange={e=>rename(e.target.value)}/></label>
        <label>{l('Use when','适用场景')}<input maxLength={512} value={description} onChange={e=>hint(e.target.value)}/></label>
        <label>{l('Instructions','指引')}<textarea rows={4} maxLength={1500} value={body} onChange={e=>notes(e.target.value)}/></label>
        <button disabled={!stores} className="exec-run-primary" onClick={()=>void action(async()=>{
          const x={kind,name:lessonTitle.trim(),description:description.trim(),body:body.trim(),from:'manual'}
          if(kind==='skill')readSkill(skillMarkdown({...x,version:1}))
          await stores!.lessons.save(saveLesson(lessons,x));warn(l('Saved locally. Attach explicitly to use.','已保存在本机，请明确选择使用。'))
        })}>{l('Save revision','保存版本')}</button>
        <details><summary>{l('Optional tools & references','可选工具与参考')}</summary>
          <p>{l('Install separately in the host. No browser or network permission is inherited.','请在宿主内单独安装。不继承浏览器或网络权限。')}</p>
          <button onClick={()=>copy(()=>({mcpServers:{playwright:{command:'npx',args:['@playwright/mcp@0.0.87','--isolated']}}}))}>
            {l('Copy isolated Playwright MCP config','复制独立的 Playwright MCP 配置')}</button>
          <p>{l('Copy repository URL','复制仓库链接')}</p>
          {Object.entries(toolSources).map(([k,v])=><button key={k} onClick={()=>copy(()=>'https://github.com/'+v)}>{k}</button>)}
        </details>
      </>}
    </fieldset></div>
    </dialog>
  </>
}
