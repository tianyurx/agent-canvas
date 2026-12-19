import { WorkReview, type CheckScope } from './WorkReview'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ClipboardCheck, Route, PanelRightClose, Trash2, MessageSquare, Check, CircleDashed } from 'lucide-react'
import type { AgentNode } from './nodes'
import { agentKey } from './nodes'
import type { Handoff, ReviewResult } from './types'
import { canHandoff, maxRecords } from './handoffs'
import { profiles } from './profileData'
import { chatLanguage } from './CanvasComposer'

type Props = {
  artifacts: CheckScope['artifacts']
  forwards?: ReactNode
  desk?: ReactNode
  review: (token: string, result: ReviewResult | null) => void
  records: Handoff[]; record: Handoff | null; nodes: Map<string, AgentNode>
  open: (record: Handoff) => void; visit: (key: string) => void
  back: () => void; close: () => void; forget: (token: string) => void
  preview: boolean; simulate: (record: Handoff) => void; issue: string
}

function useLanguage() {
  const zh = useSyncExternalStore(profiles.subscribe, chatLanguage)
  return Object.assign((en: string, cn: string) => zh ? cn : en, { zh })
}

const momentOptions = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false } as const
const momentEn = new Intl.DateTimeFormat('en-US', momentOptions)
const momentZh = new Intl.DateTimeFormat('zh-CN', momentOptions)

function Endpoint({ id, nodes, visit, label }: Pick<Props,'nodes'|'visit'> & { id: string; label: string }) {
  const l = useLanguage()
  const item = nodes.get(agentKey(id))
  return <button className="relay-end" disabled={!item} onClick={() => item && visit(item.key)}>
    <span>{label} · {item ? item.agent?.provider : l('Unavailable', '不可用')}</span>
    <strong>{item?.agent?.title || l('Session not in view', '画布上看不到这个聊天')}</strong>
    <small>{item && [item.space.project, item.space.name].filter(Boolean).join(' / ')} · {id.slice(-8)}</small>
  </button>
}

export function ReviewControls({value, onChange, temporary, scope}: {
  scope: CheckScope
  value: Handoff['review']; onChange: (result: ReviewResult | null) => void; temporary?: boolean
}) {
  const l = useLanguage()
  const moment = l.zh ? momentZh : momentEn
  return <section className="relay-review" aria-label={l('Your review', '你的检查')}>
      <strong>{l('Your review', '你的检查')}{temporary && l(' · This window only', ' · 仅限此窗口')}</strong>
      {value ? <>
        <span role="status">{value.result === 'accepted' ? l('Checks passed', '检查通过') : l('Needs rework', '需要返工')} · {moment.format(value.at)}</span>
        <button className="toolbar-button" onClick={() => onChange(null)}>{l('Undo review', '撤销检查结果')}</button>
      </> : <>
        <span>{l('Check the work in the target workspace, then record your decision here.', '先在目标工作区检查工作成果，再在这里记下你的决定。')}</span>
        <WorkReview {...scope} decide={onChange}/>
      </>}
    </section>
}

function Evidence({ record, artifacts, nodes, visit, forget, simulate, preview, review }: Omit<Props,'record'|'open'|'close'|'records'|'issue'|'back'> & { record: Handoff }) {
  const l = useLanguage()
  const moment = l.zh ? momentZh : momentEn
  const [confirming, setConfirming] = useState(false)
  const target = nodes.get(agentKey(record.target))?.agent
  const steps = [
    { text: preview ? l('Draft simulated', '草稿已模拟') : l('Draft copied', '草稿已复制'), at: record.at },
    { text: l('Posted in target', '已发到目标聊天'), at: record.posted },
    { text: l('Reply observed', '已看到回复'), at: record.replied },
  ]
  return <div className="relay-body">
    <div className="relay-pair">
      <Endpoint label={l('From', '来自')} id={record.source} nodes={nodes} visit={visit} />
      <ArrowDown size={15} />
      <Endpoint label={l('To', '发往')} id={record.target} nodes={nodes} visit={visit} />
    </div>
    <p className="relay-note" role="status">{preview && <b>{l('Simulation only. ', '仅为模拟。')}</b>}
      {record.replied ? l('Conductor recorded an answer in the same turn. Check the target session to review the work.', 'Conductor 在同一轮里记录了一条回答。请到目标聊天检查工作成果。')
        : record.posted ? l('The tracking line was found in a target user message. No matching reply observed yet.', '在目标聊天的一条用户消息里找到了追踪行。还没有看到对应的回复。')
        : preview ? l('No clipboard or app access. Try the steps below to see the evidence change.', '没有使用剪贴板，也没有访问其他应用。试试下面的步骤，看记录怎么变化。')
        : record.openFailed ? l('Draft copied. Conductor did not open. Open the target manually and check the clipboard and tracking ID before pasting. You can use the same draft.', '草稿已复制，但 Conductor 没有打开。请手动打开目标聊天，粘贴前先检查剪贴板和追踪编号。可以继续用这份草稿。')
        : l('Verify the target in Conductor, then paste and send there. Keep the tracking line so the canvas can recognize your post.', '请在 Conductor 里确认目标聊天，再粘贴并发送。保留追踪行，画布才能认出你发的这条消息。')}
    </p>
    <ol className="relay-steps">{steps.map(step => <li key={step.text} className={step.at ? 'recorded' : ''}>
      {step.at ? <Check size={14} /> : <CircleDashed size={14} />}
      <div><strong>{step.text}</strong>{step.at && <time>{moment.format(step.at)}</time>}</div>
    </li>)}</ol>
    {record.replied && <ReviewControls scope={{artifacts, targetKey:agentKey(record.target), started:record.posted ?? record.at}} value={record.review} onChange={result => review(record.token, result)} />}
    {preview && !record.replied && <button className="toolbar-button relay-sim" onClick={() => simulate(record)}>{record.posted ? l('Simulate reply', '模拟回复') : l('Simulate post', '模拟发送')} <ArrowRight size={13} /></button>}
    {!canHandoff(target ?? undefined) && !record.replied && <p className="relay-notice">{l('Tracking paused. This target is not an available Conductor chat.', '已暂停追踪。这个目标不是可用的 Conductor 聊天。')}</p>}
    <p className="relay-fine">{l('Tracking ID', '追踪编号')} · {record.token.slice(0, 8)}<br/>{l('A reply does not prove completion. Recorded observations stay in this history even if a message is later removed.', '有回复不代表已经完成。记录下来的观察结果会留在交接记录里，即使之后消息被删除。')}</p>
    {confirming ? <div className="relay-confirm">
      <p>{l('Remove this local record and its arrow? Conductor chats are unchanged.', '移除这条本地记录和它的箭头？Conductor 里的聊天不会变。')}</p>
      <button className="toolbar-button" onClick={() => setConfirming(false)}>{l('Cancel', '取消')}</button>
      <button className="toolbar-button" onClick={() => forget(record.token)}>{l('Remove record', '移除记录')}</button>
    </div> : <button className="relay-forget" onClick={() => setConfirming(true)}><Trash2 size={13} /> {l('Remove from history', '从交接记录中移除')}</button>}
  </div>
}

export function HandoffPanel(props: Props) {
  const { records, record, nodes, open, back, close, issue, preview } = props
  const l = useLanguage()
  const moment = l.zh ? momentZh : momentEn
  const title = (key: string) => nodes.get(agentKey(key))?.agent?.title || l('Unavailable', '不可用') + ' · ' + key.slice(-8)
  return <aside className="inspector" aria-label={l('Handoff history', '交接记录')}>
    <header className="inspector-bar">
      {record ? <button className="relay-back" onClick={back}><ArrowLeft size={15}/> {l('All handoffs', '全部交接记录')}</button>
              : <span><Route size={15}/> {l('Handoffs', '交接记录')}</span>}
      <button className="icon-button" aria-label={l('Hide handoffs', '隐藏交接记录')} onClick={close}><PanelRightClose size={16} /></button>
    </header>
    {issue && <p className="inline-notice is-error">{issue}</p>}
    {record ? <Evidence key={JSON.stringify([record.token,record.target,record.posted,record.replied])} {...props} record={record} /> :
    <div className="relay-body">
      {props.forwards}
      {props.desk}
      {!records.length && <div className="relay-start">
        <Route size={22}/><h2>{l('Conductor handoffs', 'Conductor 交接')}</h2>
        <p>{l.zh ? <>在画布上选一个已打开的 Conductor 聊天，再点 <b>交接</b>。打开目标聊天之前，请先看一下交接说明。</> : <>Select an open Conductor session on the canvas, then choose <b>Hand off</b>. Review the brief before opening a destination.</>}</p>
      </div>}
      {!!records.length && <p className="relay-fine">Conductor · {records.length}</p>}
      {records.map(row => <button className="relay-row" key={row.token} onClick={() => open(row)}>
        <span className="relay-row-title">{row.replied ? <MessageSquare size={13}/> : <ClipboardCheck size={13}/>}
          {row.replied ? l('Reply observed', '已看到回复') : row.posted ? l('Posted', '已发出') : l('Draft', '草稿')} <time>{moment.format(row.at)}</time>
        </span>
        {row.review && <small>{l('Your review', '你的检查')} · {row.review.result === 'accepted' ? l('Checks passed', '检查通过') : l('Needs rework', '需要返工')} · {moment.format(row.review.at)}</small>}
        {row.openFailed && !row.posted && <small className="relay-notice">{l('Open target manually', '请手动打开目标聊天')}</small>}
        <span>{title(row.source)}</span><strong><ArrowRight size={12}/>{title(row.target)}</strong>
      </button>)}
      <p className="relay-fine">{preview ? l('Simulated Conductor history clears when you reload.', '模拟的 Conductor 交接记录会在重新加载后清除。') : l('The last ' + maxRecords + ' Conductor records stay on this device. Saved data includes IDs, times, launch failures and your review.', '这台设备上保留最近 ' + maxRecords + ' 条 Conductor 记录。保存的数据包括编号、时间、打开失败的情况和你的检查结果。')} {l('Handoffs are separate from observed workspace traffic.', '交接记录与观察到的工作区消息往来是分开的。')}</p>
    </div>}
  </aside>
}
