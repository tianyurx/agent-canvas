import { WorkReview, type CheckScope } from './WorkReview'
import { useState, type ReactNode } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ClipboardCheck, Route, PanelRightClose, Trash2, MessageSquare, Check, CircleDashed } from 'lucide-react'
import type { AgentNode } from './nodes'
import { agentKey } from './nodes'
import type { Handoff, ReviewResult } from './types'
import { canHandoff, maxRecords } from './handoffs'

type Props = {
  artifacts: CheckScope['artifacts']
  forwards?: ReactNode
  review: (token: string, result: ReviewResult | null) => void
  records: Handoff[]; record: Handoff | null; nodes: Map<string, AgentNode>
  open: (record: Handoff) => void; visit: (key: string) => void
  back: () => void; close: () => void; forget: (token: string) => void
  preview: boolean; simulate: (record: Handoff) => void; issue: string
}

const moment = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })

function Endpoint({ id, nodes, visit, label }: Pick<Props,'nodes'|'visit'> & { id: string; label: string }) {
  const item = nodes.get(agentKey(id))
  return <button className="relay-end" disabled={!item} onClick={() => item && visit(item.key)}>
    <span>{label} · {item ? item.agent?.provider : 'Unavailable'}</span>
    <strong>{item?.agent?.title || 'Session not in view'}</strong>
    <small>{item && [item.space.project, item.space.name].filter(Boolean).join(' / ')} · {id.slice(-8)}</small>
  </button>
}

export function ReviewControls({value, onChange, temporary, scope}: {
  scope: CheckScope
  value: Handoff['review']; onChange: (result: ReviewResult | null) => void; temporary?: boolean
}) {
  return <section className="relay-review" aria-label="Your review">
      <strong>Your review{temporary && ' · This window only'}</strong>
      {value ? <>
        <span role="status">{value.result === 'accepted' ? 'Checks passed' : 'Needs rework'} · {moment.format(value.at)}</span>
        <button className="toolbar-button" onClick={() => onChange(null)}>Undo review</button>
      </> : <>
        <span>Check the work in the target workspace, then record your decision here.</span>
        <WorkReview {...scope} decide={onChange}/>
      </>}
    </section>
}

function Evidence({ record, artifacts, nodes, visit, forget, simulate, preview, review }: Omit<Props,'record'|'open'|'close'|'records'|'issue'|'back'> & { record: Handoff }) {
  const [confirming, setConfirming] = useState(false)
  const target = nodes.get(agentKey(record.target))?.agent
  const steps = [
    { text: preview ? 'Draft simulated' : 'Draft copied', at: record.at },
    { text: 'Posted in target', at: record.posted },
    { text: 'Reply observed', at: record.replied },
  ]
  return <div className="relay-body">
    <div className="relay-pair">
      <Endpoint label="From" id={record.source} nodes={nodes} visit={visit} />
      <ArrowDown size={15} />
      <Endpoint label="To" id={record.target} nodes={nodes} visit={visit} />
    </div>
    <p className="relay-note" role="status">{preview && <b>Simulation only. </b>}
      {record.replied ? 'Conductor recorded an answer in the same turn. Check the target session to review the work.'
        : record.posted ? 'The tracking line was found in a target user message. No matching reply observed yet.'
        : preview ? 'No clipboard or app access. Try the steps below to see the evidence change.'
        : record.openFailed ? 'Draft copied. Conductor did not open. Open the target manually and check the clipboard and tracking ID before pasting. You can use the same draft.'
        : 'Verify the target in Conductor, then paste and send there. Keep the tracking line so the canvas can recognize your post.'}
    </p>
    <ol className="relay-steps">{steps.map(step => <li key={step.text} className={step.at ? 'recorded' : ''}>
      {step.at ? <Check size={14} /> : <CircleDashed size={14} />}
      <div><strong>{step.text}</strong>{step.at && <time>{moment.format(step.at)}</time>}</div>
    </li>)}</ol>
    {record.replied && <ReviewControls scope={{artifacts, targetKey:agentKey(record.target), started:record.posted ?? record.at}} value={record.review} onChange={result => review(record.token, result)} />}
    {preview && !record.replied && <button className="toolbar-button relay-sim" onClick={() => simulate(record)}>{record.posted ? 'Simulate reply' : 'Simulate post'} <ArrowRight size={13} /></button>}
    {!canHandoff(target ?? undefined) && !record.replied && <p className="relay-notice">Tracking paused. This target is not an available Conductor chat.</p>}
    <p className="relay-fine">Tracking ID · {record.token.slice(0, 8)}<br/>A reply does not prove completion. Recorded observations stay in this history even if a message is later removed.</p>
    {confirming ? <div className="relay-confirm">
      <p>Remove this local record and its arrow? Conductor chats are unchanged.</p>
      <button className="toolbar-button" onClick={() => setConfirming(false)}>Cancel</button>
      <button className="toolbar-button" onClick={() => forget(record.token)}>Remove record</button>
    </div> : <button className="relay-forget" onClick={() => setConfirming(true)}><Trash2 size={13} /> Remove from history</button>}
  </div>
}

export function HandoffPanel(props: Props) {
  const { records, record, nodes, open, back, close, issue, preview } = props
  const title = (key: string) => nodes.get(agentKey(key))?.agent?.title || 'Unavailable · ' + key.slice(-8)
  return <aside className="inspector" aria-label="Handoff history">
    <header className="inspector-bar">
      {record ? <button className="relay-back" onClick={back}><ArrowLeft size={15}/> All handoffs</button>
              : <span><Route size={15}/> Handoffs</span>}
      <button className="icon-button" aria-label="Hide handoffs" onClick={close}><PanelRightClose size={16} /></button>
    </header>
    {issue && <p className="inline-notice is-error">{issue}</p>}
    {record ? <Evidence key={JSON.stringify([record.token,record.target,record.posted,record.replied])} {...props} record={record} /> :
    <div className="relay-body">
      {props.forwards}
      {!records.length && <div className="relay-start">
        <Route size={22}/><h2>Conductor handoffs</h2>
        <p>Select an open Conductor session on the canvas, then choose <b>Hand off</b>. Review the brief before opening a destination.</p>
      </div>}
      {!!records.length && <p className="relay-fine">Conductor · {records.length}</p>}
      {records.map(row => <button className="relay-row" key={row.token} onClick={() => open(row)}>
        <span className="relay-row-title">{row.replied ? <MessageSquare size={13}/> : <ClipboardCheck size={13}/>}
          {row.replied ? 'Reply observed' : row.posted ? 'Posted' : 'Draft'} <time>{moment.format(row.at)}</time>
        </span>
        {row.review && <small>Your review · {row.review.result === 'accepted' ? 'Checks passed' : 'Needs rework'} · {moment.format(row.review.at)}</small>}
        {row.openFailed && !row.posted && <small className="relay-notice">Open target manually</small>}
        <span>{title(row.source)}</span><strong><ArrowRight size={12}/>{title(row.target)}</strong>
      </button>)}
      <p className="relay-fine">{preview ? 'Simulated Conductor history clears when you reload.' : 'The last ' + maxRecords + ' Conductor records stay on this device. Saved data includes IDs, times, launch failures and your review.'} Handoffs are separate from observed workspace traffic.</p>
    </div>}
  </aside>
}
