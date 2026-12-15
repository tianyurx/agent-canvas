import { useMemo, useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronRight, History, ListChecks } from 'lucide-react'
import { currentWork, collaborationEvents, recordedTime, type CollaborationEvent, type Scope } from './collaboration'
import { displayName } from './nodeNames'
import { agentKey } from './nodes'
import { useLanguage, WorkspaceDialog } from './WorkspaceNotes'
import type { Agent, Handoff, Relation } from './types'
import './collaboration.css'

type Props = Parameters<typeof collaborationEvents>[2] & {
  scope:Scope; questions:ReadonlySet<string>; title:string
  visit:(key:string)=>void; openLink:(link:Relation)=>void; openHandoff:(record:Handoff)=>void
}
type Localize = ReturnType<typeof useLanguage>
const labels:Record<string,[string,string]> = {
  working:['Working','工作中'], waiting:['Waiting','等待中'], error:['Error','出错'],
  idle:['Idle','空闲'], quiet:['Quiet','暂无动静'], recent:['Recent activity','近期有活动'], done:['Marked done','标记完成'],
  create:['Created','创建'], fork:['Branched','创建分支'], link:['Workspace linked','关联工作区'],
  child:['Subagent created','创建子 Agent'], import:['Chat imported','导入会话'],
  message:['Message received','已收到消息'], request:['Send requested · delivery unknown','请求发送 · 送达未知'],
  wait:['Past wait request','曾请求等待'], cancel:['Cancellation requested','请求取消'], read:['Read requested','请求读取'],
  draft:['Handoff draft','交接草稿'], Posted:['Handoff posted in target','交接已出现在目标会话'],
  Replied:['Reply recorded','已记录回复'], accepted:['Review accepted','验收通过'], rework:['Rework requested','要求返工'],
  older:['Older handoffs · details unavailable','更早的交接 · 明细不可用'],
  Queued:['Queued','已排队'], Submitted:['Send attempted · delivery unknown','尝试发送 · 送达未知'],
  Unconfirmed:['Outcome unknown','结果未知'], Cleared:['Removed from queue','已移出队列'],
  Canceled:['Cancellation confirmed','已确认取消'], Stopped:['Stopped locally','本地停止'], 'Not sent':['Not sent','未发送'],
}
const label = (key:string,l:Localize) => Object.hasOwn(labels,key) ? l(...labels[key]) : l('Unknown status','状态未知')

function sessionLabel(a:Agent,questions:Props['questions'],l:Localize) {
  if (questions.has(a.id)) return l('Needs your answer','需要你回答')
  if (a.status==='waiting' && a.id.startsWith('managed:')) return l('Paused','已暂停')
  return label(a.status,l)
}

export function ScopeSummary(props:Props) {
  const {scope,title,nodes,questions,visit} = props
  const l = useLanguage()
  const [panel,setPanel] = useState<'now'|'history'|null>(null)
  const work = useMemo(()=>currentWork(scope,nodes,questions),[scope,nodes,questions])
  const {attention,working,sessions} = work
  const first = sessions[0]
  const next = first && (questions.has(first.id) ? l('Check question','查看问题')
    : first.status==='error' ? l('Inspect error','查看错误')
    : first.status==='waiting' ? l('Inspect waiting session','查看等待状态')
    : l('View session','查看会话'))
  const summary = l('At a glance','当前概况')
  const history = l('Collaboration timeline','协作时间线')
  const empty = scope.kind==='task' && scope.project.task.refs.length
    ? l('No verified sessions. Check branch links.','无可核实会话，请检查分支关联。')
    : l('No current sessions in this scope.','此范围暂无当前会话。')
  const lastReceipt = useMemo(()=>{
    if (first || scope.kind!=='task' || scope.workspace) return
    return collaborationEvents(scope,work,props).find(event=>event.evidence.kind==='receipt' &&
      event.evidence.record.steps.at(-1)?.state===event.action)
  },[first,scope,work,props.journal])
  const fallback = lastReceipt ? l('Assignment record · ','分工记录 · ')+label(lastReceipt.action,l) : empty
  const close = () => setPanel(null)
  function jump(key:string) { close(); visit(key) }
  const info = (a:Agent,more=0) => <span className="collab-status" title={displayName(a)}>
    <i className={'status-dot status-'+a.status}/><b>{sessionLabel(a,questions,l)}</b>
    <span>{displayName(a)}</span>{more>0 && <small>+{more}</small>}
  </span>
  return <section className="collab-strip" aria-label={summary}>
    <button className="collab-overview" onClick={()=>setPanel('now')} aria-haspopup="dialog">
      <ListChecks size={15}/><strong>{summary}</strong>
      {first ? <>
        {info(first,attention.length ? 0 : working.length-1)}
        {attention.length>1 && <small>{l('More to check','另需关注')} +{attention.length-1}</small>}
        {attention.length>0 && working.length>0 && info(working[0],working.length-1)}
      </> : <span>{fallback}</span>}
      <ChevronRight size={13}/>
    </button>
    {first && <button className="collab-next" title={displayName(first)} onClick={()=>jump(agentKey(first.id))}>
      {next}<ArrowUpRight size={12}/>
    </button>}
    <button className="toolbar-button collab-history" onClick={()=>setPanel('history')} aria-haspopup="dialog">
      <History size={14}/>{history}
    </button>
    {panel && <WorkspaceDialog key={panel} title={panel==='now'?summary:history} subtitle={title} close={close}
      footer={<button className="toolbar-button" onClick={()=>setPanel(panel==='now'?'history':'now')}>
        {panel==='now'?history:summary}<ArrowRight size={13}/>
      </button>}>
      {panel==='now' ? <>
        <p className="collab-note">{first
          ? l(attention.length+' to check · '+working.length+' working · '+sessions.length+' sessions including subagents',
            attention.length+' 个需关注 · '+working.length+' 个工作中 · 共 '+sessions.length+' 个会话，含子 Agent')
          : fallback}</p>
        <ol className="collab-sessions">{sessions.map(a=><li key={a.id}>
          <button onClick={()=>jump(agentKey(a.id))}>
            {info(a)}<small>{a.provider} · {(a.sid || a.id).slice(-6)}</small><ArrowUpRight size={13}/>
          </button>
        </li>)}</ol>
      </> : <Timeline {...props} work={work} close={close}/>}
    </WorkspaceDialog>}
  </section>
}

function Timeline(props:Props & {work:ReturnType<typeof currentWork>; close:()=>void}) {
  const {scope,nodes,work,relations,sent,handoffs,journal,close} = props
  const l = useLanguage()
  const [limit,setLimit] = useState(40)
  const events = useMemo(()=>collaborationEvents(scope,work,{nodes,relations,sent,handoffs,journal}),
    [scope,work,nodes,relations,sent,handoffs,journal])
  const format = new Intl.DateTimeFormat(l('en-US','zh-CN'),{dateStyle:'medium',timeStyle:'medium'})
  const time = (at:number) => recordedTime(at) ? format.format(at) : l('Time unknown','时间未知')
  const name = (key:string) => {
    const node = work.keys.has(key) && nodes.get(key)
    return node ? displayName(node.agent ?? node.space) : undefined
  }
  function row(event:CollaborationEvent) {
    const {source,target,action,at,count,evidence:e} = event
    const receipt = e.kind==='receipt' ? e : null
    const from = name(source) ?? (receipt?.step ? l('Step ','步骤 ')+receipt.step : l('Task','任务'))
    const to = name(target) ?? (receipt ? receipt.record.harness+' · '+target.slice(-6) : l('Unavailable','不可用'))
    const summary = <>
      <span className="collab-when">
        <strong>{receipt && (receipt.record.project?.role==='planner' ? l('Plan · ','规划 · ')
          : receipt.step ? l('Assignment · ','分工 · ') : l('Forward · ','转发 · '))}{label(action,l)}</strong>
        <span>{receipt?.recovered ? l('After restart · time unknown','重启后 · 时间未知') : time(at)}</span>
      </span>
      <span className="collab-pair">{from} → {to}</span>
      {count>1 && <small>{l('Grouped records','合并记录')} × {count}{!!at && l(' · latest time shown',' · 显示最后记录时间')}</small>}
    </>
    if (e.kind==='receipt') return <details>
      <summary>{summary}<span className="collab-open">{l('Receipt','回执')}</span></summary>
      <div className="collab-receipt">
        <b>{l('Attempt','尝试')} · {e.record.token.slice(0,8)} · {e.record.harness}</b>
        {e.record.steps.map((s,i)=><div key={i}>{label(s.state,l)} · {e.record.recovered && i===e.record.steps.length-1
          ? l('After restart','重启后') : time(s.at)}</div>)}
        {name(target) && <button className="toolbar-button" onClick={()=>{close();props.visit(target)}}>
          {l('Open target','打开目标')}<ArrowUpRight size={12}/>
        </button>}
      </div>
    </details>
    return <button onClick={()=>{
      close()
      if (e.kind==='link') props.openLink(e.link)
      else if (e.kind==='handoff') props.openHandoff(e.record)
      else props.visit(e.key)
    }}>{summary}<span className="collab-open">{l('Evidence','查看依据')} ↗</span></button>
  }
  return events.length ? <>
    <p className="collab-note">{l('Newest first. Arrows show the original route. Past requests do not confirm a current wait or delivery.',
      '最新记录在前。箭头表示原始方向，历史请求不能证明当前仍在等待或已送达。')}</p>
    <ol className="collab-events">{events.slice(0,limit).map((event,i)=>
      <li key={JSON.stringify([event.source,event.target,event.at,event.action,event.evidence.kind==='receipt'?event.evidence.record.token:i])}>
        {row(event)}
      </li>)}</ol>
    {limit<events.length && <button className="toolbar-button" onClick={()=>setLimit(limit+40)}>
      {l('Show more records','显示更多记录')}</button>}
  </> : <p className="collab-note">{l('No collaboration records in this scope.','此范围暂无协作记录。')}</p>
}
