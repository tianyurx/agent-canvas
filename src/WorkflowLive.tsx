import {useEffect,useMemo,useState} from 'react'
import {Check,Copy,RotateCcw,Square} from 'lucide-react'
import {useLanguage} from './teamLanguage'
import {ThinkingGroup} from './ThinkingGroup'
import {Graph} from './WorkflowGraph'
import {difference} from './workflowDifference'
import {Applied} from './RoleSetup'
import {ordered,type Workflow} from './workflowDraft'
import type {Activity,Facts,RunControl,RunRole,WorkflowRun} from './workflowStore'

type Text=ReturnType<typeof useLanguage>
const stateName=(s:string,l:Text)=>({queued:l('Waiting its turn','等待中'),running:l('Working','进行中'),held:l('Waiting for you','等你确认'),replied:l('Done','已完成'),
  failed:l('Could not finish','未能完成'),notSent:l('Not started','没有开始'),stopped:l('Stopped','已停止'),unconfirmed:l('Not confirmed','未确认')})[s]??s
const clock=(at:number)=>new Date(at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})

export function handover(run:WorkflowRun,title:string,l:Text,client=''){
  return (client?l(`First choose the client “${client}” with canvas_client_use. `,`先用 canvas_client_use 选择客户「${client}」。`):'')+
    l(`Use Agent Canvas to run the workflow “${title}” in this chat. Call canvas_workflow_run_here with id ${run.workflow} and runId ${run.id}, then do each role and report every step.`,
    `用 Agent Canvas 在这个对话里运行工作流「${title}」。调用 canvas_workflow_run_here，id 是 ${run.workflow}，runId 是 ${run.id}，然后逐个完成角色并汇报每一步。`)
}
const toolName=(s:string)=>s.replace(/^mcp__(.+)__/,(_,server:string)=>server.replace(/^plugin_/,'')+' · ')
// Counts recorded by the chat's own program, kept apart from what the chat says about itself.
function Measured({facts,host,full}:{facts?:Facts;host:string;full:boolean}){
  const l=useLanguage(),n=(v:number)=>v.toLocaleString(),program=host==='claude'?'Claude Code':'Codex'
  const tools=Object.entries(facts?.tools??{}).sort((a,b)=>b[1]-a[1]),calls=tools.reduce((s,t)=>s+t[1],0)
  return <div className="wf-measured"><strong>{l('Recorded by '+program,program+' 的实际记录')}</strong>
    <span>{l('Tool calls ','工具调用 ')+calls+(facts?.failed?l(`, ${facts.failed} failed`,`，失败 ${facts.failed} 次`):'')}</span>
    {!!tools.length&&<small>{tools.slice(0,12).map(([t,c])=>toolName(t)+' × '+c).join(l(', ','、'))+(tools.length>12?' …':'')}</small>}
    {!!facts?.models.length&&<span>{l('Model ','模型 ')+facts.models.join(', ')}</span>}
    <span>{facts?.input!=null&&facts.output!=null?l(`Tokens: ${n(facts.input)} in, ${n(facts.cached??0)} of them cached, ${n(facts.output)} out, ${facts.requests} requests`,
      `用量：输入 ${n(facts.input)}，其中缓存 ${n(facts.cached??0)}，输出 ${n(facts.output)}，共 ${facts.requests} 次请求`):
      host==='claude'?l('Tokens: Claude Code does not give them to hooks','用量：Claude Code 没有向 hooks 提供'):l('Tokens: not received yet','用量：还没有收到')}</span>
    {full&&<small>{l('The record reached its limit, so later counts are missing.','记录已达上限，之后的次数没有计入。')}</small>}</div>
}
// A run that a chat performs: the graph, each role's reasoning summaries and its result.
export function LiveRun({run,workflow,control,client,activity}:{client?:string;activity?:(r:WorkflowRun)=>Promise<Activity>;run:WorkflowRun;workflow:Workflow;control:(c:RunControl)=>Promise<void>}){
  const l=useLanguage(),[picked,pick]=useState<string>(),[copied,copy]=useState(''),[now,tick]=useState(Date.now())
  const open=run.state==='running'||run.state==='requested'
  useEffect(()=>{if(!open)return;const t=setInterval(()=>tick(Date.now()),15_000);return ()=>clearInterval(t)},[open])
  const [facts,learn]=useState<Activity>()
  useEffect(()=>{
    if(!activity)return
    let live=true
    const read=()=>void activity(run).then(a=>{if(live)learn(a)},()=>{})
    read()
    const t=open?setInterval(read,4000):undefined
    return ()=>{live=false;clearInterval(t)}
  },[run.id,run.updatedAt,open])
  const order=useMemo(()=>ordered(workflow.roles),[workflow])
  const by=(id:string)=>run.roles.find(r=>r.id===id)
  // Follow the work until the person picks a role. A finished run shows its last result.
  const current=order.find(r=>by(r.id)?.state==='running')??[...order].reverse().find(r=>['replied','failed'].includes(by(r.id)?.state??''))??order[0]
  const role=order.find(r=>r.id===picked)??current,row=by(role.id)
  const progress=useMemo(()=>Object.fromEntries(run.roles.map(r=>[r.id,{state:r.state,label:stateName(r.state,l)}])),[run.roles,l('en','zh')])
  const write=(text:string,key:string)=>void navigator.clipboard.writeText(text).then(()=>{copy(key);setTimeout(()=>copy(''),1500)},()=>{})
  const done=run.roles.filter(r=>r.state==='replied').length
  const ends=order.filter(r=>!order.some(x=>x.after.includes(r.id)))
  const seen=Math.max(run.updatedAt,facts?.at??0),ended=run.state==='running'&&!!facts?.ended
  const quiet=run.state==='running'&&!ended&&now-seen>600_000
  return <section className="wf-live" aria-label={l('Live run','实时运行')}>
    <div className="pp-line"><strong role="status">{run.state==='requested'?(run.by==='chat'?l('Calculating figures before the first role starts','正在计算金额，算完开始第一个角色'):l('Waiting for a chat to take it','等待聊天接手')):
      (run.host||l('A chat','聊天'))+(run.state==='running'?l(' is doing this · ',' 执行中 · '):l(' did this · ',' 已执行 · '))+done+' / '+run.roles.length}</strong>
      <small>{l('Last update ','最近更新 ')+clock(seen)}</small>
      {open&&<button type="button" onClick={()=>void control({action:'stop'})}><Square size={12}/>{l('Stop','停止')}</button>}</div>
    {run.state==='requested'&&run.by==='canvas'&&<div className="wf-copy"><span>{l('Paste this into your Codex or Claude Code chat','把这句话发给你的 Codex 或 Claude Code 对话')}</span><pre>{handover(run,workflow.title,l,client)}</pre>
      <button type="button" onClick={()=>write(handover(run,workflow.title,l,client),'ask')}>{copied==='ask'?<Check size={14}/>:<Copy size={14}/>}{copied==='ask'?l('Copied','已复制'):l('Copy','复制')}</button></div>}
    {ended&&<p role="alert">{facts!.ended==='interrupt'?l('The chat was interrupted before the work was finished. Ask that chat to continue, or stop this run.','聊天在完成前被中断了。可以在那个聊天里让它继续，或在这里停止。'):
      l('The chat ended its turn before the work was finished. Ask that chat to continue, or stop this run.','聊天没做完就结束了这一轮。可以在那个聊天里让它继续，或在这里停止。')}</p>}
    {quiet&&<p role="alert">{l('Nothing has arrived for over ten minutes. The chat may have stopped. Ask it to continue, or stop this run.','超过十分钟没有新进展，聊天可能已经停下。可以让它继续，或在这里停止。')}</p>}
    <Graph workflow={workflow} active={role.id} select={pick} progress={progress}/>
    {row&&<article className="wf-step" aria-label={role.title}>
      <div className="pp-line"><strong>{role.title}</strong><small data-state={row.state}>{[stateName(row.state,l),row.seconds===null?'':Math.round(row.seconds)+l(' s',' 秒'),
        row.rating==='accepted'?l('accepted','已通过'):row.rating==='rework'?l('needs work','需返工'):''].filter(Boolean).join(' · ')}</small></div>
      <small>{l('Task: ','职责：')+role.instruction.slice(0,240)+(role.instruction.length>240?'…':'')}</small>
      <Applied role={role} applied={row.applied} model={row.model} effort={row.effort} ended={['replied','failed'].includes(row.state)}/>
      {facts?.host&&<Measured facts={facts.roles[role.id]} host={facts.host} full={facts.full}/>}
      {row.steps?.length?<><ThinkingGroup key={role.id} initial turn={{key:role.id,recorded:true,tools:[],steps:row.steps.map(s=>({at:s.at,label:'',text:s.text,summary:true}))}}/>
        <small>{l('Summaries written by the chat that does the work. They are not its full internal reasoning.','由执行的聊天提供的思考摘要，不是完整的内部思考。')}</small></>:
        <small>{row.state==='queued'?l('Starts after ','要等待：')+(role.after.map(id=>order.find(r=>r.id===id)?.title).join(l(', ','、'))||l('the chat','聊天开始')):l('The chat sent no reasoning summary.','聊天没有提供思考摘要。')}</small>}
      {row.text&&<><div className="pp-line"><strong>{row.state==='failed'?l('Reason','原因'):l('Result','结果')}</strong>
        <button type="button" onClick={()=>write(row.text,row.id)}>{copied===row.id?<Check size={13}/>:<Copy size={13}/>}{copied===row.id?l('Copied','已复制'):l('Copy','复制')}</button></div>
        <pre>{row.text}</pre></>}
      {(run.state==='review'||run.state==='done')&&<div className="wf-actions">
        <button type="button" aria-pressed={row.rating==='rework'} onClick={()=>void control({action:'rate',role:row.id,rating:'rework'})}><RotateCcw size={13}/>{l('Needs work','需返工')}</button>
        <button type="button" aria-pressed={row.rating==='accepted'} onClick={()=>void control({action:'rate',role:row.id,rating:'accepted'})}><Check size={13}/>{l('Accept','通过')}</button></div>}
    </article>}
    {run.state==='review'&&ends.length===1&&role.id!==ends[0].id&&<button type="button" onClick={()=>pick(ends[0].id)}>{l('Show the final result','查看最终结果')}</button>}
  </section>
}
export const chatRun=(r:WorkflowRun)=>r.executor==='chat'
// Who has a chat run, in words that fit its state. Nothing is done before a chat has started.
export const chatLine=(r:WorkflowRun,l:(en:string,zh:string)=>string)=>{
  const who=r.host||l('a chat','聊天')
  if(r.state==='requested')return r.by==='chat'?l('started from ','发起：')+who:l('waiting for a chat','等待聊天接手')
  return (r.state==='running'?l('in progress in ','执行中：'):l('done by ','执行：'))+who
}
export const runText=(roles:RunRole[])=>roles.filter(x=>x.text).map(x=>x.title+'\n'+x.text).join('\n\n')

const fieldName=(f:string,l:Text)=>({title:l('name','名称'),goal:l('goal','目标'),description:l('description','说明'),inputs:l('material','材料'),gaps:l('open questions','待补信息'),
  schedule:l('schedule','定时建议'),instruction:l('instructions','职责'),kind:l('specialty','分工'),after:l('waits for','等待'),reportsTo:l('reporting line','汇报关系'),acceptance:l('acceptance','验收条件'),
  output:l('deliverable','交付物'),skills:l('skills','技能'),provider:l('client','客户端'),model:l('model','模型'),effort:l('reasoning effort','推理强度'),tools:l('tools','工具'),memory:l('memory','记忆'),added:l('new role','新增角色'),removed:l('removed role','删除的角色')})[f]??f
// What one version changed, on the graph and as before and after text.
export function Changes({before,after}:{before:Workflow;after:Workflow}){
  const l=useLanguage(),[active,pick]=useState<string>(),d=useMemo(()=>difference(before,after),[before,after])
  const lines=active&&d.lines.some(x=>x.role===active)?d.lines.filter(x=>x.role===active):d.lines
  return <section className="wf-changes" aria-label={l('What changed','改动对比')}>
    <p className="wf-legend"><b data-mark="added">{l('Added','新增')}</b><b data-mark="changed">{l('Changed','修改')}</b><b data-mark="removed">{l('Removed','删除')}</b>
      {active&&lines!==d.lines&&<button type="button" onClick={()=>pick(undefined)}>{l('Show all changes','显示全部改动')}</button>}</p>
    <Graph workflow={after} before={before} active={active} select={pick}/>
    <ul>{lines.map(x=><li key={x.role+x.field}><strong>{[x.title,fieldName(x.field,l)].filter(Boolean).join(' · ')}</strong>
      {x.before&&<del>{x.before}</del>}{x.after&&<ins>{x.after}</ins>}</li>)}</ul>
  </section>
}
