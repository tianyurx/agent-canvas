import {ReplayButton} from './TeamReplayPanel'
import { newIdentifier } from './identifier'
import { useEffect, useLayoutEffect, useRef, useMemo, useState, useSyncExternalStore } from 'react'
import { ArrowUpRight, Check, ChevronRight, CirclePause, ListChecks, Play, RefreshCw, Search, Square, X } from 'lucide-react'
import type { SetupChecks } from './useAutoSetup'
import type { NextTask } from './nextTasks'
import { parsePieces, splitProject } from './projectSplit'
import { type ProjectNext, projectReceipts } from './projectNext'
import type { ForwardRecord } from './forwardJournal'
import { ProjectReceipts } from './ProjectReceipts'
import { plannerTeam, accountVerified, unsafeTransfer } from './plannerReview'
import { routeProblem, refsFor } from './projectPolicy'
import { approvalKey, returning, canShare, canRunRemaining, sensitiveHandoff, finished, projectRuns, reportBlocked, sharingInput, summaryLimit, validSummary, type Batch, type Step } from './projectRun'
import { useLanguage } from './teamLanguage'
import { TeamMap, TeamTemplates } from './TeamTemplates'
import { choiceKey, choiceText, layout, type Team } from './agentTeam'
import { ReportPicker } from './ReportPicker'
import { checkModels, dispatchProject, localPlan, preview, propose, type ProjectGate, type Request } from './projectDispatch'
import { localModels } from './clientModels'
import { accountPool } from './accountPool'
import { PlanningAccount } from './PlanningAccount'
import { demoData } from './TaskPlanPanel'
import { getSnapshot, subscribeSnapshot } from './routing'
import { priorityLabels, providerNames, taskLabels, type PlanPriority } from './taskKinds'
import { profiles } from './profileData'
import { canvasMemory } from './canvasMemory'
import { insights } from './canvasInsights'
import { checkLifetime, type Availability } from './taskPlanner'
import runtime from './runtimeBridge'
import { chatLanguage } from './CanvasComposer'
import type { TeamAction } from './types'
import type { Runner } from './runtime'
import './projectPlanner.css'

type TeamTarget={group:string;source:string}
type NodeApproval=TeamTarget & {revision:string;expires:number;start:()=>void}
export type ProjectProps={
  approveNode?:(value:NodeApproval)=>void
  projects:ProjectNext[]; cleared:ProjectNext[]; initialProject?:string; gate:ProjectGate
  showTeam:(row:ProjectNext)=>void
  openProject:(row:ProjectNext)=>void
}
type Props=ProjectProps & {
  created?:{task:string;team:Team;files?:import('./attachmentData').Material[]}
  checks:SetupChecks; rows:NextTask[]; failed:boolean; scanned:number; visit:(key:string)=>void; history:()=>void
}
function Roster({steps,visit,open}:{steps:Step[];visit:Props['visit'];open:()=>void}){
  const l=useLanguage()
  const parts=steps.map(s=>s.piece)
  if(!steps.length||steps.some(s=>!s.roleNode))return null
  return <section className="pp-roster">
    <div className="pp-line">
      <span>{l('Choose a role to chat','点角色单聊')} · {steps.length}</span>
      <button onClick={open}>{l('View team','查看团队')} <ArrowUpRight size={13}/></button>
    </div>
    <TeamMap key={JSON.stringify(parts.map(p=>p.after))} team={{parts,positions:layout(parts)}}
      select={i=>visit('agent:'+steps[i].roleNode)}/>
  </section>
}
const states={queued:'Waiting',running:'Running',held:'Held',replied:'Reply received',
  notSent:'Not sent',stopped:'Stopped',unconfirmed:'Check delivery'}
const phases={checking:'Checking assignment',active:'In progress',pausing:'Pausing after this wave',paused:'Queue paused',
  stopping:'Stopping',interrupted:'Review interrupted work',review:'Ready for review',sharing:'Review before sharing'}
const stateZh:Record<keyof typeof states,string>={queued:'等待中',running:'执行中',held:'已暂缓',replied:'已收到回复',
  notSent:'未发送',stopped:'已停止',unconfirmed:'请核对送达状态'}
const phaseZh:Record<keyof typeof phases,string>={checking:'核对分派',active:'执行中',pausing:'本轮后暂停',paused:'队列已暂停',
  stopping:'正在停止',interrupted:'核对中断的工作',review:'等待验收',sharing:'确认交接内容'}
const title=(step:Step)=>{
  const d=step.decision
  return d?[providerNames[d.record.selected],d.route.model,d.route.effort,d.account?.label].filter(Boolean).join(' · '):'Check available models'
}
function PieceRow({step,index,steps}:{step:Step;index:number;steps:Step[]}){
  const l=useLanguage()
  const piece=step.piece
  return <details className="pp-piece">
    <summary><b>{index+1}</b>
      <div><strong>{piece.title}</strong><span>{title(step)}</span>
        <small>{piece.after.length?l('After ','等待步骤 ')+piece.after.map(id=>steps.findIndex(s=>s.piece.id===id)+1).join(' + '):l('Independent','可独立开始')}
        {' · '}{step.roleNode?l('Team node','团队节点'):step.reuse?l('Reuse '+step.reuse.title+' with fresh context','使用新上下文复用 '+step.reuse.title):l('New agent','新建智能体')}</small></div><ChevronRight size={15}/>
    </summary>
    {step.decision?.accountSummary&&<p>Account · {step.decision.accountSummary}</p>}
    <p>{taskLabels[piece.kind]} · {step.decision?.basis||'No eligible model'}</p>
    <pre>{step.prompt}</pre>
  </details>
}
function SharingReview({run,quick}:{run:Batch;quick?:boolean}){
  const l=useLanguage()
  const back=returning(run)
  const [consent,approve]=useState<Batch>()
  const eligible=canShare(run)
  const sensitive=sensitiveHandoff(run)
  const remaining=quick&&!run.plannerReview&&run.steps.filter(s=>s.state==='queued').length>run.transfers.length
  const ref=useRef<HTMLElement>(null)
  useLayoutEffect(()=>{if(run.plannerReview)ref.current?.scrollIntoView({block:'nearest'})},[back,run.plannerReview])
  const changed=run.steps.filter((s,i)=>sharingInput(run,i)&&run.summaries.has(s.piece.id)).length
  const invalid=[...run.summaries.values()].some(text=>text!==null&&!validSummary(text))
  return <section ref={ref} className="pp-transfer" aria-label={l('Review outgoing replies','核对待共享的回复')}>
    <strong>{back?l('Return three drafts to the planner','把三份草稿交回原规划者'):run.plannerReview?
      l('Review the plan and worker messages','核对计划和每位执行者的消息'):l('Where the replies will go','将回复交给谁')}</strong>
    {run.plannerReview&&<p>{back?l('Same Canvas node, fresh context. Only the preview below will be sent. No test results verified.',
      '复用原 Canvas 节点，使用全新上下文。只发送下方预览内容，测试结果尚未核实。'):
      l('Check the goal, constraints, deliverables and acceptance checklist. Up to two workers run at once. Stop cancels pending work.',
      '请核对目标、约束、交付物和验收清单。最多两人同时执行，停止后未发送的任务将取消。')}</p>}
    <p>{l('Preview the task and reply excerpts. Test reports stay here. Sharing won’t rate the work.','请核对任务和回复摘录。测试报告保留在本机，共享不会给任务评分。')}</p>
    <details className="pp-summaries">
      <summary>{l('Choose what to share','选择共享内容')}{changed?' · '+l(changed+' changed','已修改 '+changed+' 项'):''}</summary>
      <p>{l('Applies to all remaining recipients of each reply in this plan. The project brief stays in every message.','每条回复的选择对本计划后续所有接收方生效。每条消息始终包含项目目标。')}</p>
      {run.steps.map((s,i)=>{
        if(!sharingInput(run,i))return null
        const value=run.summaries.get(s.piece.id)
        const change=(text:string|null|undefined)=>projectRuns.control(run.source)?.summarize(run,i,text)
        return <div key={s.piece.id}>
          <label className="pp-line">{l('Step ','步骤 ')}{i+1}
            <select aria-label={l('Share from step '+(i+1),'步骤 '+(i+1)+' 的共享方式')} value={value===undefined?'original':value===null?'omit':'summary'}
              onChange={e=>change(e.target.value==='original'?undefined:e.target.value==='omit'?null:'')}>
              <option value="original">{l('Reply excerpt','回复摘录')}</option>
              <option value="summary">{l('My summary','我的摘要')}</option>
              {!run.plannerReview&&<option value="omit">{l('Withhold reply','不共享回复')}</option>}
            </select>
          </label>
          {typeof value==='string'&&<label>{l('Summary from step ','步骤摘要 ')}{i+1} · {value.length}/{summaryLimit}
            <textarea rows={3} aria-label={l('Summary from step ','步骤摘要 ')+(i+1)} value={value} onChange={e=>change(e.target.value)}
              spellCheck={false} autoComplete="off" aria-invalid={!validSummary(value)}/>
          </label>}
        </div>
      })}
    </details>
    {run.transfers.map(({index,prompt})=>{
      const step=run.steps[index]
      const from=back?[2,3,4]:step.piece.after.map(id=>run.steps.findIndex(s=>s.piece.id===id)+1)
      return <div key={index}>
        <small>{l(from.length===1?'From step ':'From steps ','来自步骤 ')}{from.join(' + ')} → {l('Step ','步骤 ')}{index+1}</small>
        <strong>{step.piece.title}</strong>
        <span>{title(step)} · {back?l('Original planner','原规划者')+' · '+run.steps[0].runner?.slice(-8):step.roleNode?l('Team node','团队节点'):step.reuse?l('Reuse ','复用 ')+step.reuse.title:l('New agent','新建智能体')}</span>
        <details open={back}><summary>{l('Preview message to step '+(index+1),'预览发给步骤 '+(index+1)+' 的消息')}</summary><pre>{prompt}</pre></details>
      </div>
    })}
    {run.plannerReview&&<label className="pp-review-option"><input type="checkbox" checked={consent===run}
      onChange={e=>approve(e.target.checked?run:undefined)}/>
      {l('I reviewed the messages, accounts and models. These calls may cost money.','我已核对消息、账号和模型，了解可能产生费用。')}</label>}
    {!eligible&&<p role="alert">{sensitive?l('Possible private text. Replace the affected reply with a safe summary before sharing.','内容可能包含私密信息，请先用安全摘要替换相关回复。'):invalid&&run.plannerReview?l('Enter a plain-text summary of up to 1,000 characters.','请填写不超过 1,000 字的纯文本摘要。'):invalid?l('Enter a plain-text summary of up to 1,000 characters or choose Withhold reply.','请输入不超过 1,000 字的纯文本摘要，或选择不共享回复。'):l('Check or clear the selected test reports before sharing.','共享前请检查或清除已选的测试报告。')}</p>}
    {remaining&&<section className="pp-rest">
      <p>{l('Run all remaining roles once. Later steps automatically receive reply excerpts across the listed accounts. Model calls may cost money.',
        '按依赖运行全部剩余角色一次。后续步骤会在所列账号间自动共享回复摘录，模型调用可能产生费用。')}</p>
      {run.steps.filter(s=>s.state==='queued').map(s=><small key={s.piece.id}>{s.piece.title} · {title(s)} · {l('After ','等待步骤 ')}{s.piece.after.map(id=>run.steps.findIndex(x=>x.piece.id===id)+1).join(' + ')}</small>)}
      <button className="pp-primary" disabled={!canRunRemaining(run)||!preview&&run.steps.some(s=>!accountVerified(s))}
        onClick={()=>projectRuns.control(run.source)?.share(run,true)}><Play size={13}/>{l('Run remaining team','一键运行剩余团队')}</button>
    </section>}
    <button className={remaining?'':'pp-primary'} disabled={!eligible||!!run.plannerReview&&consent!==run} onClick={()=>projectRuns.control(run.source)?.share(run)}>
      <Play size={13}/>{back?l('Send for planner review','交回规划者验收'):run.plannerReview?
        l('Dispatch '+run.transfers.length+' workers','分派给 '+run.transfers.length+' 位执行者'):l('Share replies and continue','确认共享并继续')}</button>
  </section>
}

function StepReport({run,index}:{run:Batch;index:number}){
  const l=useLanguage()
  const step=run.steps[index],reply=step.result,report=run.reports.get(index)
  if(!reply||step.started===undefined||step.rating==='accepted')return null

  return <details className="work-checks">
    <summary>{l('Check tests','核对测试')}{reportBlocked(run,index)?l(' · Check needed',' · 待核对'):report?l(' · Confirmed',' · 已核对'):''}</summary>
    <ReportPicker started={step.started} report={report} countsOnly
      change={(expected,next)=>projectRuns.report(run.source,index,reply,expected,next)}/>
    <small>{l('Optional. This window keeps counts, report time and review status. Clear the report to review manually.','可选。本窗口只保留计数、报告时间和核对状态。清除报告后可手动核对。')}</small>
  </details>
}

function Steps({run,visit,quick}:{run:Batch;quick?:boolean;visit:Props['visit']}){
  const [saving,save]=useState(false)
  const l=useLanguage()
  const controls=projectRuns.control(run.source)
  const review=useRef<HTMLElement>(null)
  useLayoutEffect(()=>{if(run.assessment?.result)review.current?.scrollIntoView({block:'nearest'})},[run.assessment?.result])
  const ready=run.steps.filter(s=>s.state==='replied')
  const reviewed=ready.filter(s=>s.rating==='accepted')
  const saved=useSyncExternalStore(insights.subscribe,insights.read)
  const feedback=(i:number,value:'accepted'|'rework')=>{
    const reply=run.steps[i].result
    if(reply)projectRuns.rate(run.source,i,reply,value,insights.rate)
  }
  return <section className="pp-run" aria-label="Project results">
    {run.role==='work'&&run.phase==='review'&&run.taskRevision&&run.steps.every(s=>s.roleNode)&&<ReplayButton plan={run}/>}
    {run.role==='work'&&finished(run)&&(saving?
      <TeamTemplates plan={run} close={()=>save(false)}/>:
      <button onClick={()=>save(true)}>{l('Save as team template','保存为团队模板')}</button>)}
    <div className="pp-line"><strong role="status">{l(phases[run.phase],phaseZh[run.phase])}</strong>
      <span>{ready.length}/{run.steps.length}{l(' replies',' 条回复')}</span></div>
    {quick?<><progress value={ready.length} max={run.steps.length} aria-label={l('Replies received','已收到回复')}/>
      <details><summary>{l('Project brief','项目目标')}</summary><pre>{run.objective}</pre></details></>:<p>{run.objective}</p>}
    {run.plannerReview&&<small className="pp-planner-note">{l('Plan → 3 drafts → review','规划 → 3 份草稿 → 复核')} · {l('Read-only. A reply is not test evidence.','只读。收到回复不代表测试通过。')}</small>}
    {controls && <div className="pp-line">
      {run.phase==='sharing'?<span>{l('Waiting for your approval','等待你确认交接')}</span>:run.phase==='paused'?<button onClick={controls.resume}><Play size={13}/>{l('Resume queue','继续队列')}</button>:
        <button onClick={controls.pause} disabled={run.phase!=='checking'&&run.phase!=='active'}><CirclePause size={14}/>{l('Pause queue','暂停队列')}</button>}
      <button onClick={controls.stop} disabled={run.phase==='stopping'}><Square size={12}/>{l('Stop plan','停止计划')}</button>
    </div>}
    {run.reason&&<p className="nu-alert" role="alert">{run.plannerReview?l(run.reason,
      run.reason.startsWith('Stopped')?'计划已停止。请核对每次投递的回执。':
      run.reason.startsWith('The task')?'任务、账号、模型、权限或回执发生变化。后续发送已暂停，请重新核对。':
      '未能确认结果。请核对原节点和回执，不会自动重试。'):run.reason}</p>}
    {quick&&run.phase==='sharing'&&<SharingReview run={run} quick/>}
    {run.steps.map((s,i)=><article key={s.piece.id} data-state={s.state}>
      <div className="pp-line"><strong>{i+1}. {s.piece.title}</strong>
        {(s.runner||s.roleNode)?<button onClick={()=>visit('agent:'+(s.runner||s.roleNode))}>{l(states[s.state],stateZh[s.state])} <ArrowUpRight size={13}/></button>:<span>{l(states[s.state],stateZh[s.state])}</span>}</div>
      <small>{title(s)}</small>
      {s.receipt&&<small className="pp-proof">{l('Attempt','回执')} {s.receipt.slice(0,8)} · {l('Node','节点')} {s.runner?.slice(-8)} · {s.reported||l('Version not reported','未报告实际版本')}</small>}
      <p>{s.piece.acceptance}</p>
      {s.result?.text && <details open={run.steps.length===1||!!run.plannerReview&&sharingInput(run,i)}><summary>{l('Read reply','查看回复')}</summary><pre>{s.result.text}</pre></details>}
      {s.state==='replied'&&run.role==='work'&&(finished(run)||sharingInput(run,i))&&<StepReport run={run} index={i}/>}
      {s.state==='replied'&&finished(run)&&run.role==='work'&&(!run.plannerReview||run.assessment?.state==='replied')&&<div className="pp-feedback">
        <button disabled={reportBlocked(run,i)} aria-pressed={s.rating==='accepted'} aria-label={l('Accept step ','通过步骤 ')+(i+1)} onClick={()=>feedback(i,'accepted')}>{run.plannerReview?l('Accept draft','认可草稿'):l('Accept','通过')}</button>
        <button aria-pressed={s.rating==='rework'} aria-label={l('Rework step ','返工步骤 ')+(i+1)} onClick={()=>feedback(i,'rework')}>{l('Needs work','需要返工')}</button>
        {s.rating&&<small>{s.result?.sample&&saved.rows.includes(s.result.sample)?l('Rated locally','已在本机评分'):l('This review only','仅本次验收')}</small>}
      </div>}
    </article>)}
    {!quick&&run.phase==='sharing'&&<SharingReview run={run}/>}
    {run.assessment&&<article ref={review} className="pp-verdict" data-state={run.assessment.state}>
      <div className="pp-line"><strong>{l('Planner review','规划者复核')}</strong>
        <span>{l(states[run.assessment.state],stateZh[run.assessment.state])}</span></div>
      <small>{title(run.assessment)}</small>
      <small className="pp-proof">{l('Attempt','回执')} {run.assessment.receipt?.slice(0,8)} · {l('Node','节点')} {run.assessment.runner?.slice(-8)} · {run.assessment.reported||l('Version not reported','未报告实际版本')}</small>
      {run.assessment.result?.text&&<pre>{run.assessment.result.text}</pre>}
      <p>{l('Advisory only. Verify actual output separately. Ratings review drafts and leave the task open.',
        '仅供参考，请另行核实实际输出。评分只针对草稿，任务保持打开。')}</p>
    </article>}
    {finished(run)&&run.role==='work'&&(!run.plannerReview||run.assessment?.state==='replied')&&!!ready.length&&<>
      <div className="pp-line"><strong>{reviewed.length}/{run.steps.length}{run.plannerReview?l(' drafts accepted',' 份草稿获认可'):l(' accepted',' 项通过')}</strong>
        {run.phase==='review'&&!run.plannerReview&&<button disabled={reviewed.length===run.steps.length||run.steps.some((s,i)=>s.rating==='rework'||reportBlocked(run,i))}
          onClick={()=>run.steps.forEach((s,i)=>{if(!s.rating)feedback(i,'accepted')})}><Check size={13}/>{l('Accept all replies','通过全部回复')}</button>}</div>
      <p>{l('Review against the checks above. Ratings can inform future planning when local history is on. The project stays open.','请对照上述条件逐项验收。开启本机历史记录后，评分可用于下次规划。项目仍保持打开。')}</p>
    </>}
  </section>
}

const goalOf=(row:ProjectNext)=>row.task.goal?.trim()||row.task.name
type Proposal=Pick<Request,'scope'|'parts'|'objective'|'priority'|'reviewSharing'|'localModel'>
// Retain the reviewed layout and editor values when switching to a role chat.
// No provider permission, consent, receipt or chat is restored on a new launch.
type EditorDraft={group:string;revision:string;team:Team;brief:string;scope:string;localModel:string;scan?:Availability}
const editors=new Map<string,EditorDraft>()
function Assignment({row,gate,checks,failed,scanned,proposed,checked,initial,files,openProject,showTeam,visit,quick,approveNode}:Pick<Props,'approveNode'|'gate'|'checks'|'failed'|'scanned'|'openProject'|'showTeam'|'visit'>&{
  quick?:string
  initial?:Team
  files?:import('./attachmentData').Material[]
  checked:ForwardRecord[]
  row:ProjectNext;proposed?:Proposal
}){
  const [previous]=useState(()=>{
    const saved=editors.get(row.source)
    return !proposed&&saved?.revision===row.version?saved:undefined
  })
  const [group]=useState(()=>previous?.group??newIdentifier())
  initial=previous?.team??initial
  const [brief,setBrief]=useState(previous?.brief??proposed?.objective??goalOf(row))
  const [team,apply]=useState<Team|undefined>(initial)
  const [editing,edit]=useState(false)
  const l=useLanguage()
  const [priority,choose]=useState<PlanPriority|null>(proposed?.priority??initial?.priority??null)
  const [localModel,setLocalModel]=useState(previous?.localModel??proposed?.localModel??'')
  const [oneTurn,setOneTurn]=useState(false)
  const [reuse,toggle]=useState(!initial)
  const [reviewSharing,setReviewSharing]=useState(!quick&&!!(proposed?.reviewSharing??initial?.reviewSharing))
  const {rows:accounts}=useSyncExternalStore(accountPool.subscribe,accountPool.read)
  const [scope,setScope]=useState(previous?.scope??proposed?.scope??'')
  const [scan,setScan]=useState<Availability|undefined>(previous?.scan)
  const [checking,check]=useState(false)
  const [warning,warn]=useState('')
  const [clock,tick]=useState(Date.now)
  useEffect(()=>{const id=setInterval(()=>tick(Date.now()),15000);return ()=>clearInterval(id)},[])
  useSyncExternalStore(profiles.subscribe,profiles.read)
  useSyncExternalStore(insights.subscribe,insights.read)
  useSyncExternalStore(canvasMemory.subscribe,canvasMemory.read)
  useSyncExternalStore(subscribeSnapshot,getSnapshot)
  const automatic=checks.result
  const connections=automatic?.connections
  const data=preview?{...demoData,checkedAt:Date.now()}:scan??(automatic&&connections?{
    identities:{claude:connections.auth.claude?.identity},
    methods:{codex:connections.auth.codex?.method,claude:connections.auth.claude?.method},
    installed:connections.installed,tags:automatic.tags??[],checkedAt:automatic.at,
    auth:{codex:connections.auth.codex?.state,claude:connections.auth.claude?.state},
  }:{installed:[],auth:{},checkedAt:0,tags:[]})
  const objective=brief.trim()
  const fromModel=proposed&&objective===proposed.objective
  const parts=useMemo(()=>{
    try{return team?.parts??(fromModel?proposed.parts:splitProject(objective))}catch{return []}
  },[objective,proposed,fromModel,team])
  const canCombine=!team&&!fromModel&&parts.length>1
  const single=canCombine&&oneTurn
  const guided=!!team&&plannerTeam(parts)
  const [confirmed,setConfirmed]=useState('')
  const dependent=!single&&parts.some(p=>p.after.length>0)
  const tags=localModels(data.tags,false)
  const missing=!!localModel&&!tags.includes(localModel)
  const request:Request={files,objective,parts,priority,reuse:!team&&reuse,scope,role:'work',single,localModel:localModel||undefined,reviewSharing:reviewSharing&&dependent,checked,targets:team?.targets}
  const planRequest:Request={...request,role:'planner'}
  function derive(req:Request){
    try{return req.parts.length?propose(row,req,data,gate):undefined}catch{return undefined}
  }
  const plan=derive(request),parent=derive(planRequest)
  if(plan&&team)plan.positions=team.positions
  const [roster,setRoster]=useState<{key:string;ids:string[];issue?:string}>()
  const nodes=plan?.steps.map((s,i)=>guided&&!team?.targets[i]?{...s,decision:null}:s)
  const signature=team&&nodes?JSON.stringify([group,row.version,nodes.map(s=>[s.piece,s.decision?.record.selected,
    s.decision?.route.model,s.decision?.route.effort,s.decision?.account])]):''
  useLayoutEffect(()=>{
    if(!team){editors.delete(row.source);return}
    if(!nodes||!signature)return
    if(quick&&(!scan||checking))return
    // An expired preview cannot clear the pins of a staged team underneath
    // the schedule dialog. Dispatch still requires a fresh account check.
    const age=Date.now()-data.checkedAt
    if(roster&&data.checkedAt&&(age<0||age>=checkLifetime))return
    try{
      if(quick){
        const existing=runtime.read().filter(r=>r.role?.group===quick)
        if(quick!==group||existing.length!==nodes.length||nodes.some(s=>!existing.some(r=>
          r.role?.slot===row.source+':'+s.piece.id)))throw Error('The team changed.')
      }
      const ids=runtime.prepareRoles({group,source:row.source,task:row.task.name,steps:nodes},gate.drafts())
      setRoster({key:signature,ids})
    }catch{
      setRoster({key:signature,ids:[],issue:l('Check agent capacity and existing chats or drafts before changing this team.',
        '请核对智能体容量和已有对话或草稿，再调整团队。')})
    }
  },[signature,scan,checking,quick])
  const ready=!!signature&&roster?.key===signature&&!roster.issue
  if(plan&&ready)plan.steps.forEach((s,i)=>{s.roleNode=roster.ids[i]})
  useLayoutEffect(()=>{
    if(ready&&team)editors.set(row.source,{group,revision:row.version,brief,team:{...team,priority,reviewSharing:quick?team.reviewSharing:reviewSharing},scope,localModel,scan})
  },[ready,team,group,row.source,row.version,brief,priority,reviewSharing,scope,localModel,scan])
  const key=guided&&plan?JSON.stringify(plan.steps.map(approvalKey)):''
  const automated=!!quick&&!guided&&!reviewSharing
  const sensitive=(guided||automated)&&plan?.steps.some(s=>unsafeTransfer(s.prompt))
  const missingAccount=(guided||automated)&&!preview&&plan?.steps.some(s=>s.decision&&!accountVerified(s))
  const policy=(guided||automated)&&plan?.steps.map(s=>s.decision&&routeProblem(refsFor(row.source),{
    harness:s.decision.record.selected,model:s.decision.route.model,account:s.decision.account})).find(Boolean)
  const incomplete=guided&&team.targets.some(t=>!t)
  const draft=roster?.ids.some(id=>gate.drafts()['agent:'+id]?.trim())
  const blocked=!!files?.length&&(!plan||!team||!!quick)||!!team&&!ready||!!quick&&(!scan||draft||!team||group!==quick)||
    (guided||automated)&&(sensitive||missingAccount||!!policy)||
    guided&&(incomplete||!key||confirmed!==key||checked.length>0)||
    editing||failed||!scanned||checking||!objective||clock-data.checkedAt>=checkLifetime||checked.length>0&&!scan
  const preference=(draft:Team)=>priority==='local'?'local':draft.priority??priority
  function useTeam(draft:Team){
    showTeam(row)
    apply(draft);choose(preference(draft));setReviewSharing(draft.reviewSharing)
    toggle(false);setOneTurn(false);warn('');edit(false)
  }
  async function refresh(){
    check(true);warn('');setConfirmed('')
    try{setScan(await checkModels(localPlan(request)||localPlan(planRequest),scope));tick(Date.now())}
    catch{warn('Could not confirm model availability. Check Accounts & usage.')}
    finally{check(false)}
  }
  const scannedOnce=useRef(false)
  useEffect(()=>{
    if(quick&&!scannedOnce.current&&(!scan||Date.now()-scan.checkedAt>=checkLifetime)){
      scannedOnce.current=true
      void refresh()
    }
  },[quick])
  function start(planning=false){
    const selected=planning?parent:plan
    if(blocked||!selected||quick&&(editors.get(row.source)?.group!==quick||!ready||selected.steps.some(s=>!s.roleNode)))return
    try{
      dispatchProject(row,selected,planning?planRequest:request,gate,setScan)
      editors.delete(row.source)
    }
    catch{warn('Review the project and check the existing receipts before assigning.')}
  }
  function approve(){
    if(!approveNode||!team||guided||!plan||blocked||!ready||checked.length||draft)return
    const editor=editors.get(row.source)
    if(!editor||editor.group!==group)return
    const expires=Date.now()+300000
    // Keep the exact reviewed plan, never a function that replans on click.
    approveNode({group,source:row.source,revision:row.version,expires,start(){
      if(editors.get(row.source)!==editor||Date.now()>=expires||
        roster.ids.some(id=>gate.drafts()['agent:'+id]?.trim()))throw Error('Review the team again.')
      dispatchProject(row,plan,request,gate,()=>{})
      editors.delete(row.source)
    }})
    openProject(row)
  }
  return <div className="pp-assignment">
    {!!checked.length&&<p role="status">New agents only. No previous messages or approvals will be restored. Check models and the intended account before assigning.</p>}
    {team&&roster?.issue&&<p role="alert">{roster.issue}</p>}
    {quick?<><details className="pp-more"><summary>{l('Project brief','项目目标')}</summary><pre>{objective}</pre></details>
      {draft&&<p role="alert">{l('Save or clear the draft in the role chat before running.','先处理角色聊天中的草稿，再运行团队。')}</p>}
      {automated&&sensitive&&<p role="alert">{l('Remove private fields before automatic sharing.','自动共享前请移除私密字段。')}</p>}
      {automated&&missingAccount&&<p role="alert">{l('Check the signed-in accounts before automatic sharing.','自动共享前请核实登录账号。')}</p>}
      {automated&&policy&&<p role="alert">{policy}</p>}
    </>:<>
    {team&&ready&&plan&&!editing&&<Roster steps={plan.steps} visit={visit} open={()=>openProject(row)}/>}
    <label>{l('Project brief','项目目标')}<textarea aria-label={l('Project brief','项目目标')} rows={2} value={brief} maxLength={1500}
      onChange={e=>{setBrief(e.target.value);setOneTurn(false);warn('')}}/></label>
    {!!files?.length&&<details><summary>{l('Reviewed workflow inputs','已核对的工作流材料')} · {files.length}</summary>
      {files.map(m=><div key={m.id}>{m.name} → {m.roles.join(', ')}<pre>{m.text}</pre></div>)}</details>}
    {editing?<TeamTemplates plan={plan} applied={team&&{...team,priority,reviewSharing}} close={()=>edit(false)} use={useTeam}
      preview={t=>derive({...request,parts:t.parts,targets:t.targets,priority:preference(t),single:false})}/>:
      <div className="pp-line">
        <button className="team-open" disabled={checking} onClick={()=>edit(true)}>{l('Team templates','团队模板')}</button>
        {team&&<button onClick={()=>{
          if(runtime.releaseRoles(group,gate.drafts())){apply(undefined);warn('')}
          else warn(l('This team already has chats or drafts. Keep it and start another task for a different plan.',
            '这支团队已有对话或草稿。请保留团队，另建任务来使用其他方案。'))
        }}>{l('Back to automatic plan','恢复自动拆分')}</button>}
      </div>}
    {team&&!guided&&<small>{l('Review each role and its model before assigning.','请逐项核对角色与模型后再分派。')}</small>}
    <div className="pp-line">
      <strong>{team?team.name:single?'One assignment':fromModel?'Proposed by planner':'Automatic breakdown'} · {single?1:parts.length}</strong>
      <select aria-label="Plan priority" value={priority??''} onChange={e=>{
        choose(e.target.value as PlanPriority||null)
        if(e.target.value!=='local')setLocalModel('')
      }}>
        <option value="">My preferences</option>
        {Object.entries(priorityLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select>
    </div>
    {plan?.preference==='local'&&(tags.length>0||missing)&&<label className="pp-line">Local project model
      <select aria-label="Local project model" disabled={checking} value={localModel} onChange={e=>setLocalModel(e.target.value)}>
        <option value="">Auto · installed models</option>
        {missing&&<option value={localModel} disabled>{localModel} (unavailable)</option>}
        {tags.map(tag=><option key={tag} value={tag}>{tag}</option>)}
      </select>
    </label>}
    {plan?.preference!=='local'&&<PlanningAccount rows={accounts} scope={scope} disabled={checking} change={setScope}/>}
    </>}
    {!plan&&<p role="alert">Check the brief and saved preferences. No tasks will be sent.</p>}
    {guided&&plan&&!editing&&<section className="pp-route-grid" aria-label={l('Team models','团队模型')}>
      <strong>{l('Plan → 3 drafts → review','规划 → 3 份草稿 → 复核')}</strong>
      <p>{l('Choose each model. Opus and Astra are suggestions. CLI aliases do not guarantee a version or access.',
        '请逐项选择模型。Opus 和 Astra 仅为建议，CLI 别名不保证具体版本或使用权限。')}</p>
      {plan.steps.map((s,i)=>{
        const t=team.targets[i],choices=s.choices??[]
        return <label key={s.piece.id}><span>{i+1} · {s.piece.title}</span>
          <select aria-label={l('Model for role ','角色模型 ')+(i+1)} value={choiceKey(t)} disabled={checking}
            onChange={e=>{setConfirmed('');apply({...team,targets:team.targets.map((old,j)=>j!==i?old:choices.find(v=>choiceKey(v)===e.target.value)??null)})}}>
            <option value="">{l('Choose model','选择模型')}</option>
            {t&&!choices.some(c=>choiceKey(c)===choiceKey(t))&&<option value={choiceKey(t)} disabled>{choiceText(t)} · {l('Unavailable','不可用')}</option>}
            {choices.map(c=><option key={choiceKey(c)} value={choiceKey(c)}>{choiceText(c)}</option>)}
          </select>
          {t&&s.decision?.account&&<small>{s.decision.accountSummary}</small>}
        </label>
      })}
      {sensitive&&<p role="alert">{l('Remove private fields from the brief or roles.','请从目标或角色中移除私密字段。')}</p>}
      {missingAccount&&<p role="alert">{l('The signed-in account could not be verified. Check models or choose a verified route.','无法核实登录账号。请检查模型或选择可核实的账号。')}</p>}
      {policy&&<p role="alert">{policy}</p>}
      {!!checked.length&&<p role="alert">{l('A previously uncertain attempt prevents returning to a planner. Start a separate task.','旧回执送达不确定，无法复用规划者，请另建任务。')}</p>}
    </section>}
    {(!guided||!incomplete)&&plan?.steps.map((step,i)=><PieceRow key={step.piece.id} step={step} steps={plan.steps} index={i}/>)}
    {team&&plan?.steps.map((s,i)=>!s.decision&&team.targets[i]&&<p role="alert" key={s.piece.id}>
      {s.piece.title} · {choiceText(team.targets[i])} · {l('Unavailable. Check models or edit the template.','不可用，请检查模型或编辑模板。')}</p>)}
    <div className={editing?'':'pp-consent'}>
    <p>{preview?l('Demo only.','仅供演示。'):l('Model calls may cost money.','模型调用可能产生费用。')} {guided?
      l('Read-only. Send the brief and role checks to the planner first. No files, tools or past chats. Review both handoffs separately.',
        '只读。先把目标和角色验收条件交给规划者，不附带文件、工具或历史聊天。分派与回传需分别确认。'):single?
      l('One agent gets the full brief. No files, past chat or agent handoffs.','一个智能体接收完整目标。无需交接，不包含文件或历史聊天。'):
      l('Up to two agents at once. Each gets the brief and its step, without files or past chat.','最多两个智能体同时执行。每个智能体收到项目目标和自己的任务，不包含文件或历史聊天。')}
      {dependent&&!guided&&(reviewSharing?l(' Canvas will wait for approval before sharing replies.','共享回复前会等待你确认。'):
        l(' Dependent steps automatically share reply excerpts across the accounts shown.','依赖步骤会在所列账号间自动共享回复摘录。'))}</p>
    {guided&&plan&&!editing&&<label className="pp-review-option"><input type="checkbox" checked={!!key&&confirmed===key} disabled={incomplete||plan.steps.some(s=>!s.decision)||checking}
      onChange={e=>setConfirmed(e.target.checked?key:'')}/>{l('I reviewed the brief and model destinations.','我已核对目标和各角色的接收账号与模型。')}</label>}
    {dependent&&!guided&&<label className="pp-review-option"><input type="checkbox" checked={reviewSharing}
      onChange={e=>setReviewSharing(e.target.checked)}/>{l('Review before sharing replies','共享回复前逐次确认交接')}</label>}
    {plan&&<div className="pp-line">
      <button className="pp-primary" disabled={!!blocked||plan.steps.some(s=>!s.decision)} onClick={()=>start()}>
        <Play size={14}/>{guided?l('Send only to planner','仅发送给规划者'):quick?l('Run team','一键运行团队'):l('Assign '+plan.steps.length+(plan.steps.length===1?' task':' tasks'),'分派 '+plan.steps.length+' 项任务')}</button>
      {team&&ready&&!editing&&<ReplayButton plan={plan} disabled={checking||plan.steps.some(s=>!s.decision)||!!incomplete}/>}
      <button onClick={()=>void refresh()} disabled={checking}><RefreshCw size={13}/>{checking?l('Checking…','检查中…'):l('Check models','检查模型')}</button>
    </div>}
    {approveNode&&!files?.length&&team&&!guided&&!editing&&!checked.length&&plan&&ready&&!blocked&&!draft&&
      plan.steps.every(s=>s.decision&&(reviewSharing||preview||accountVerified(s))&&!unsafeTransfer(s.prompt))&&
      <div className="pp-node-approval">
        <button onClick={approve}>{l('Approve one start on canvas','授权从节点启动一次')}</button>
        <small>{l('Click Start now on a node within 5 minutes. Uses the sharing option above.',
          '5 分钟内点节点上的「立即运行」，按上方共享设置执行。')}</small>
      </div>}
    </div>
    {(failed||!scanned)&&<p role="alert">Waiting for a successful session scan before assignment.</p>}
    {!checking&&plan&&clock-data.checkedAt>=checkLifetime&&<p>Use Check models to refresh availability.</p>}
    {missing?<p role="alert">The selected local model is unavailable. Check models or choose another installed model.</p>:
      plan?.steps.some(s=>!s.decision)&&<p>Check available models or connect a provider. A local-only preference always takes priority.</p>}
    {warning&&<p role="alert">{warning}</p>}
    {!quick&&!guided&&<details className="pp-more"><summary>Planning options</summary>
      {canCombine&&<label><input type="checkbox" checked={single} onChange={e=>setOneTurn(e.target.checked)}/> Keep this brief in one task</label>}
      {!team&&!checked.length&&<label><input type="checkbox" checked={reuse} onChange={e=>toggle(e.target.checked)}/> Reuse unused or same-project idle agents with fresh context</label>}
      {!team&&!single&&<p>The default breakdown runs locally without model tokens. Ask one model to propose a different plan for review. No workers start until you assign the steps.</p>}
      {!team&&!single&&parent&&<><PieceRow step={parent.steps[0]} steps={parent.steps} index={0}/>
        <button disabled={!!blocked||!parent.steps[0].decision} onClick={()=>start(true)}>Ask a model to plan</button></>}
    </details>}
  </div>
}

function ProjectDetail({p,row,run}:{p:Props;row:ProjectNext;run?:Batch}){
  const detail=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{if(detail.current)detail.current.scrollTop=0},[run?.role])
  const [ack,setAck]=useState<{key:string;checked:ForwardRecord[]}>()
  const [proposal,setProposal]=useState<Proposal>()
  const prior=projectReceipts(runtime.journal.read().records,row.source)
  const cleared=p.cleared.find(r=>r.source===row.source)
  const historyKey=JSON.stringify([cleared?.version,row.version])
  const pending=prior.filter(runtime.journal.canCheckProject)
  const reviewed=ack?.key===historyKey&&pending.every(r=>ack.checked.includes(r))
  const base=cleared?.assignable&&!projectRuns.uncertain(row.source)?cleared:undefined
  const active=run&&!finished(run)
  const needsReview=!!run||(!reviewed&&(!row.assignable||!!pending.length))
  const canReview=!!base&&!active&&needsReview
  const related=p.rows.filter(s=>row.related.includes(s.key))
  const raw=run?.role==='planner'?run.steps[0]?.result?.text:undefined
  const candidate=useMemo(()=>{try{return raw?parsePieces(raw):undefined}catch{return undefined}},[raw])
  function next(use=false,checked:ForwardRecord[]=[]){
    if(active||!pending.every(r=>checked.includes(r)))return
    setProposal(use&&candidate&&run?{scope:run.scope??'',parts:candidate,objective:run.objective,priority:run.preference,reviewSharing:run.reviewSharing,localModel:run.localModel}:undefined)
    setAck({key:historyKey,checked})
    projectRuns.dismiss(row.source)
  }
  return <div ref={detail} className="nu-detail pp-detail">
    <div className="pp-line pp-title"><h2>{row.task.name}</h2>
      <button onClick={()=>p.openProject(row)}>Open project <ArrowUpRight size={14}/></button></div>
    {run&&<Roster steps={run.steps} visit={p.visit} open={()=>p.openProject(row)}/>}
    {run?<Steps run={run} visit={p.visit}/>:<div className="nu-reason"><strong>{row.title}</strong><p>{row.reason}</p></div>}
    {run&&finished(run)&&!base&&<p>{projectRuns.uncertain(row.source)?
      'Check the original tool and account. New rounds are paused in this window, even if you clear history.':cleared?.reason||row.reason}</p>}
    {!!related.length&&!run&&<details className="pp-more" open={!row.assignable}>
      <summary>Related sessions · {related.length}</summary>
      {related.map(t=><button key={t.key} onClick={()=>p.visit(t.key)}>{t.agent.title} · {t.title}<ArrowUpRight size={12}/></button>)}
    </details>}
    {raw&&!candidate&&<p role="alert">The planner returned an invalid breakdown. No child tasks started.</p>}
    {!row.ambiguous&&prior.length>0&&<ProjectReceipts key={historyKey+String(reviewed)} taskId={row.task.id}
      records={prior} pending={pending} history={p.history}
      proposal={!!candidate} review={canReview?(checked,use)=>next(use,checked):undefined}/>}
    {canReview&&!pending.length&&<div className="pp-line">
      {candidate&&<button className="pp-primary" onClick={()=>next(true)}>Review proposed steps</button>}
      <button onClick={()=>next()}>{run?.role==='planner'?'Use local breakdown':run?.phase==='interrupted'?'Review again':'Plan another round'}</button>
    </div>}
    {base&&!needsReview&&<Assignment approveNode={p.approveNode} visit={p.visit} showTeam={p.showTeam} openProject={p.openProject} key={historyKey} row={base} checked={pending} gate={p.gate} failed={p.failed} scanned={p.scanned}
      checks={p.checks} proposed={proposal} files={!ack&&p.created?.task===row.task.id?p.created.files:undefined} initial={!ack&&p.created?.task===row.task.id?p.created.team:undefined}/>}
    {!!prior.length&&row.ambiguous&&<button onClick={p.history}>Check previous receipts</button>}
  </div>
}

export function useTeamActions(managed:readonly Runner[],projects:ProjectNext[],runs:ReadonlyMap<string,Batch>,board?:string){
  const [target,select]=useState<TeamTarget>()
  const [approval,approve]=useState<NodeApproval>()
  const live=useRef<NodeApproval|undefined>(undefined)
  const revoke=()=>{live.current=undefined;approve(undefined)}
  const armed=approval&&approval.source===board&&!runs.has(board)&&
    projects.some(p=>p.source===board&&p.assignable&&p.version===approval.revision)?approval:undefined
  useLayoutEffect(()=>{
    if(!approval)return
    if(!armed||armed.expires<=Date.now()){revoke();return}
    live.current=armed
    const timer=setTimeout(revoke,armed.expires-Date.now())
    return ()=>{clearTimeout(timer);live.current=undefined}
  },[approval,armed])
  const zh=useSyncExternalStore(profiles.subscribe,chatLanguage)
  const actions=useMemo(()=>{
    const l=(en:string,cn:string)=>zh?cn:en
    const actions=new Map<string,TeamAction>()
    for(const {id,role} of managed){
      if(!role||actions.has(role.group))continue
      const {group,source}=role
      const row=projects.find(p=>p.source===source)
      const run=runs.get(source)
      if(!row||(run?!run.steps.some(s=>s.roleNode===id):role.assigned||editors.get(source)?.group!==group))continue
      const approved=armed?.group===group&&armed.source===source?armed:undefined
      const label=approved?l('Start now','立即运行'):!run?l('Run team','运行团队'):
        run.phase==='interrupted'?l('Check','核对中断'):run.phase==='paused'?l('Paused','已暂停'):
        finished(run)?l('Results','查看结果'):
        run.phase==='sharing'?l('Continue','继续交接'):l('Progress','查看进度')
      const count=run?run.steps.filter(s=>s.state==='replied').length+'/'+run.steps.length:undefined
      const action={label,count,open:()=>{
        if(approved&&live.current===approved){
          revoke()
          try{approved.start();return}catch{ /* Return to review without retrying. */ }
        }
        select({group,source})
      }}
      actions.set(group,action)
      actions.set('task:'+row.task.id,action)
    }
    return actions
  },[managed,projects,runs,zh,armed])
  const notice=armed&&<div className="pp-armed" role="status">
    <Play size={13}/><span>{zh?'点任一团队节点上的「立即运行」即可启动本次任务。':'Click Start now on any team node to begin this run.'}</span>
    <button onClick={revoke}>{zh?'撤销授权':'Revoke approval'}</button>
  </div>
  return {target,actions,notice,approve,close:()=>select(undefined)}
}

export function TeamRunDialog({target,projects,cleared,checks,failed,scanned,gate,visit,close,edit}:Pick<Props,'projects'|'cleared'|'checks'|'failed'|'scanned'|'gate'|'visit'>&{
  target:TeamTarget;close:()=>void;edit:(id:string)=>void
}){
  const l=useLanguage()
  const dialog=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{const d=dialog.current!;d.showModal();return ()=>d.close()},[])
  const {source,group}=target
  const row=projects.find(p=>p.source===source)
  const base=cleared.find(p=>p.source===source)
  const draft=editors.get(source)
  const run=useSyncExternalStore(projectRuns.subscribe,projectRuns.read).get(source)
  const current=run&&run.steps.some(s=>runtime.read().some(r=>r.id===s.roleNode&&r.role?.group===group))
  const assignable=!run&&row?.assignable&&base?.assignable&&draft?.group===group&&draft.revision===base.version&&
    !projectRuns.uncertain(source)&&!projectReceipts(runtime.journal.read().records,source).some(runtime.journal.canCheckProject)
  const open=()=>{close();if(row)edit(row.task.id)}
  const active=run&&!finished(run)
  return <dialog className="next-dialog pp-team-dialog" aria-label={l('Team run','团队运行')} ref={dialog} onCancel={close}>
    <header className="nu-head">
      <Play size={16}/><h2>{l('Team run','团队运行')}</h2><div/>
      {row&&!active&&<button onClick={open}>{l('Team and models','查看分工和模型')}</button>}
      <button className="icon-button" aria-label={l('Close team run','关闭团队运行')} onClick={close}><X size={17}/></button>
    </header>
    <div className="nu-detail pp-detail" key={run?'progress':'review'}>
      <h2>{row?.task.name??l('Team unavailable','团队不可用')}</h2>
      {active&&<p>{l('Close to return to the canvas. The queue stays in this window.','关闭面板可返回画布，队列会留在当前窗口。')}</p>}
      {current&&run?<Steps quick run={run} visit={key=>{close();visit(key)}}/>:
        assignable&&base?<Assignment quick={group} row={base} checked={[]} gate={gate} checks={checks}
          failed={failed} scanned={scanned} openProject={open} showTeam={open} visit={visit}/>:
          <p role="alert">{l('The task or its receipts changed. Review the team before starting.','任务或回执已变化，请重新核对团队。')}</p>}
    </div>
  </dialog>
}

export function ProjectPlanner(p:Props){
  const l=useLanguage()
  const runs=useSyncExternalStore(projectRuns.subscribe,projectRuns.read)
  const [query,search]=useState('')
  const [selection,pick]=useState(p.initialProject||p.projects[0]?.task.id)
  const active=p.projects.find(r=>r.task.id===selection)
  const visible=p.projects.filter(r=>[r.task.name,r.task.goal,r.reason,r.title].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <div className="nu-body pp-body">
    <section className="nu-index">
      <div className="nu-tools"><label><Search size={14}/><input placeholder="Search projects" aria-label="Search projects" value={query}
        onChange={e=>search(e.target.value)}/></label></div>
      <div className="nu-list">
        {visible.map(row=>{
          const run=runs.get(row.source)
          return <button className="nu-row" key={row.source} aria-pressed={row===active} onClick={()=>pick(row.task.id)}
            data-category={row.category}><span><i/>{run?l(phases[run.phase],phaseZh[run.phase]):row.title}</span><strong>{row.task.name}</strong>
            <small>{run?run.steps.filter(s=>s.state==='replied').length+'/'+run.steps.length+l(' replies',' 条回复'):row.task.goal||row.reason}</small></button>
        })}
        {!visible.length&&<p>No matching projects</p>}
      </div>
      <footer><small>Saved projects · {p.projects.filter(t=>t.assignable&&!runs.has(t.source)).length} ready</small></footer>
    </section>
    {active&&visible.includes(active)?<ProjectDetail key={active.source} p={p} row={active} run={runs.get(active.source)}/>:
      <div className="nu-empty"><ListChecks size={24}/>Choose a project to review its next steps.</div>}
  </div>
}
