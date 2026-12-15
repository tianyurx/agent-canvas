import { scopeRef } from './projectPolicy'
import { useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { ArrowUpRight, Bot, ChevronDown, LoaderCircle, MessageCircle, Plus } from 'lucide-react'
import { CanvasComposer, chatLanguage } from './CanvasComposer'
import { useMainAgent, type AgentDefaults } from './MainAgent'
import { displayName } from './nodeNames'
import { profiles } from './profileData'
import { analyzeScope } from './runtimeBridge'
import type { Setup } from './runtime'
import type { Activity, Agent } from './types'
import { canReopen, parseScopePlan, scopeRequest, stillCurrent, type Assignment, type Plan, type Scope } from './scopePlan'
import './scopeChat.css'

type Review = {plan:Plan; setup:Setup; prepared:Map<number,string>; request:string}
type Conversation = {draft:string; review?:Review; pending?:ReturnType<typeof analyzeScope>; stopping?:boolean
  usage?:Activity['usage']; error?:string; route?:string}
type Props = {scope:Scope; agents:Agent[]; defaults:AgentDefaults; visit:(id:string)=>void
  prepare:(item:Assignment,setup:Setup)=>string}
const native=isTauri()

// Scope conversations are independent of the global dock. An in-flight reply
// returns to its original inspector even if the user navigated to another one.
const chats=new Map<string,Conversation>()
const listeners=new Set<()=>void>()
const empty:Conversation={draft:''}
function subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}}
function preview(request:ReturnType<typeof scopeRequest>,message:string,zh:boolean){
  const assignments=Array.from(request.spaces.entries()).slice(0,2).map(([workspace,s])=>{
    const agent=Array.from(request.targets).find(([,a])=>a.space===s.id)?.[0]??null
    return {workspace,agent,create:!agent,title:zh?'示例任务':'Example task',message}
  })
  return {text:JSON.stringify({answer:zh?'演示分配，未调用模型。':'Example assignment. No model was called.',assignments})}
}

export function ScopeChat({scope,agents,defaults,visit,prepare}:Props){
  const zh=useSyncExternalStore(profiles.subscribe,chatLanguage)
  const l=(en:string,cn:string)=>zh?cn:en
  const read=()=>chats.get(scope.key)??empty
  const state=useSyncExternalStore(subscribe,read)
  const write=(next:Conversation)=>{
    if(next===empty)chats.delete(scope.key)
    else chats.set(scope.key,next)
    listeners.forEach(fn=>fn())
  }
  const {draft,pending,review,usage,route,error}=state
  const planner=useMainAgent(true,zh,defaults,undefined,'planning')
  const setup={...planner.setup('Canvas chat'),projects:scope.spaces.map(scopeRef)}
  const local=setup.harness==='ollama'
  const [config,configure]=useState(false)
  const input=useRef<HTMLTextAreaElement>(null)
  const label=planner.route
  const request=useMemo(()=>scopeRequest(scope,agents,draft.trim()||'…'),[scope,agents,draft])
  const busy=!!pending
  const [approved,approve]=useState(false)
  const needsApproval=review?.setup.account?.apiConsent&&review.plan.assignments.some((item,i)=>item.create&&!review.prepared.has(i))

  async function analyze(raw:string){
    if(!planner.ready||read()!==state||busy||review||!request.spaces.size)return
    const message=raw.trim()
    configure(false)
    approve(false)
    const starting={draft,route:label}
    let result:Activity['usage']
    try{
      const job=native?analyzeScope(setup,request.prompt):undefined
      write({...starting,pending:job})
      const reply:Pick<Activity,'text'|'usage'>=job?await job.done:preview(request,message,zh)
      result=reply.usage
      if(job&&read().pending!==job)return
      if(read().stopping)throw Error(l('Stopped reviewing. Check the client for usage.','已停止分析，请在客户端核对用量。'))
      const plan=parseScopePlan(reply.text,request)
      if(!plan)throw Error(l('Could not verify this plan. No drafts created.','无法核实分配方案，未生成草稿。'))
      write({draft:'',usage:result,route:label,review:{plan,setup,prepared:new Map(),request:message}})
    }catch(e){
      write({...starting,usage:result,error:e instanceof Error?e.message:l('Check the client. No automatic retry.','请检查客户端，不会自动重试。')})
    }
  }

  function stage(index?:number){
    if(!review||read()!==state)return
    const prepared=new Map(review.prepared)
    try{
      for(const [i,item] of review.plan.assignments.entries()){
        if(prepared.has(i)||(index!==undefined&&index!==i))continue
        if(!stillCurrent(item,scope,agents))throw Error(l('Destination changed. Review again.','目标已变化，请重新分析。'))
        if(item.create&&needsApproval&&!approved)throw Error(l('Review API billing first.','请先核对 API 费用。'))
        prepared.set(i,prepare(item,review.setup))
      }
      write({...state,review:{...review,prepared},error:undefined})
      if(index!==undefined)visit(prepared.get(index)!)
    }catch(e){
      // Earlier drafts are real even if a later destination becomes unavailable.
      write({...state,review:{...review,prepared},error:e instanceof Error?e.message:l('Check the destination.','请检查目标。')})
    }
  }
  const revise=(text:string)=>{
    write(text?{draft:text}:empty)
    requestAnimationFrame(()=>input.current?.focus())
  }
  return <section className="scope-chat" aria-label="Canvas chat">
    <header><MessageCircle size={14}/>Message <span>·</span> Canvas chat
      {!native&&<b>Demo</b>}
      {review&&<button type="button" onClick={()=>revise('')}>{l('New message','新消息')}</button>}
    </header>
    {review&&<div className="scope-review">
      <p className="scope-question">{review.request}</p>
      <p role="status">{review.plan.answer}</p>
      {needsApproval&&<label><input type="checkbox" checked={approved} onChange={e=>approve(e.target.checked)}/>
        {l('Allow the listed new agents to use this API account on Send. Estimated stop per turn ',
          '允许本方案的新 Agent 在发送时使用此 API 账户。每次请求的预计费用上限 ')}
        ${((review.setup.account?.budgetCents??0)/100).toFixed(2)}</label>}
      {review.plan.assignments.length>1&&<div className="scope-progress">
        <small>{review.prepared.size} / {review.plan.assignments.length} {l('drafts prepared','条草稿已准备')}</small>
        {review.prepared.size<review.plan.assignments.length&&<button disabled={needsApproval&&!approved}
          onClick={()=>stage()}>{l('Prepare all drafts','准备全部草稿')}</button>}
      </div>}
      {review.plan.assignments.map((item,i)=>{
        const id=review.prepared.get(i)
        const ready=id?canReopen(item,id,scope,agents):stillCurrent(item,scope,agents)
        const target=item.agent?displayName(item.agent):''
        const kind=item.create?(item.agent?l('New subagent','新建子 Agent'):l('New agent','新建 Agent')):target
        return <article key={i}>
          <strong>{item.title}</strong>
          <small>{displayName(item.space)}{item.space.branch?' · '+item.space.branch:''} → {kind}
            {item.create&&target?' · '+l('under ','上级 ')+target:''}</small>
          <p>{item.message}</p>
          {item.create&&!id&&<small>{l('Canvas agent in an empty folder. Uses the planner account on Send.','Canvas Agent 在空目录中运行，发送时使用分析账户。')}</small>}
          {!ready?<small role="alert">{l('Destination changed. Review again.','目标已变化，请重新分析。')}</small>:
            <button className="toolbar-button" disabled={!id&&item.create&&needsApproval&&!approved} onClick={()=>id?visit(id):stage(i)}>
              {item.create&&!id?<Plus size={14}/>:<ArrowUpRight size={14}/>}
              {id?l('Open chat','打开对话'):item.create?l('Create and review draft','创建并查看草稿'):l('Open draft','打开草稿')}
            </button>}
        </article>
      })}
      <button className="scope-edit" onClick={()=>revise(review.request)}>{l('Edit request','修改要求')}</button>
      {!!review.plan.assignments.length&&<small>{l('Check each draft for assumptions and missing constraints before sending. Runs use additional quota.','发送前请核对草稿里的假设和限制条件。执行时另计模型用量。')}</small>}
    </div>}
    {(pending||route)&&<small className="scope-usage">{route}
      {native&&!pending&&(usage?(usage.model?' · '+usage.model:'')+' · '+l('input ','输入 ')+(usage.input??'—')+l(' / output ',' / 输出 ')+(usage.output??'—')+' tokens':
        ' · '+l('Usage unavailable','用量未知'))}</small>}
    {error&&<small role="alert">{error}</small>}
    {busy&&<div className="scope-progress" role="status"><LoaderCircle size={15}/>{l('Planning…','正在分析…')}
      <button disabled={state.stopping} onClick={()=>{write({...state,stopping:true});pending.stop()}}>{l('Stop','停止')}</button>
    </div>}
    {!review&&!busy&&<>
      <button className="scope-route" onClick={()=>configure(!config)} aria-expanded={config} title={label}>
        <Bot size={15}/><span>{label}</span><ChevronDown size={14}/>
      </button>
      {(config||!planner.ready)&&<div className="scope-settings">{planner.fields}
        <details><summary>{l('Preview model input','预览模型输入')}</summary><pre>{request.prompt}</pre></details>
      </div>}
      <CanvasComposer zh={zh} hint="" box={input} disabled={!request.spaces.size}
        placeholder={l('What should these agents work on?','想让这些 Agent 做什么？')}
        scoped={{value:draft,edit:value=>write({draft:value}),action:!planner.ready?l('Set up','设置'):l('Plan','分析')}}
        send={raw=>planner.ready?void analyze(raw):configure(true)}/>
      <small>{native?(local?l('Local inference','本机推理'):l('Uses your model quota','消耗你的模型额度')):l('Demo · no token use','演示 · 不消耗额度')}
        {' · '}{request.spaces.size}{l(request.spaces.size===1?' workspace':' workspaces',' 个工作区')} · {request.targets.size}{l(request.targets.size===1?' agent':' agents',' 个 Agent')}
        {request.limited&&l(' (partial list)','（部分候选）')}
        {' · '}{l('Shares request, names, branches, providers and status.','发送要求、名称、分支、服务商和状态。')}</small>
    </>}
  </section>
}
