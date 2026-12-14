import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowRight, ChevronRight, ExternalLink, History, Square, Trash2, Undo2 } from 'lucide-react'
import { projectStep, unscopedSource, type ForwardJournal, type ForwardRecord } from './forwardJournal'
import type { ForwardControl } from './runtime'
import type { AgentNode } from './nodes'
import harnesses from './harnesses.json' with { type: 'json' }
import './forwardHistory.css'

type Props = {
  projects?:{id:string;name:string}[]
  journal: ForwardJournal
  nodes: Map<string, AgentNode>
  visit: (key: string) => void
  preview: boolean
  control: (record: ForwardRecord) => ForwardControl | undefined
  recoverable: (token: string) => boolean
  recover: (token: string) => void
}
type Step = ForwardRecord['steps'][number]
type Endpoint = { id: string; title: string; provider: string; available: boolean }

export const harnessNames = new Map(harnesses.map(harness => [harness.id, harness.name]))
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' })
export const meanings: Record<Step['state'], string> = {
  Queued: 'Waiting in the target agent’s queue.',
  Submitted: 'Canvas started a send attempt. Delivery is unconfirmed.',
  Replied: 'The provider returned a reply. Check the target to verify completion.',
  Unconfirmed: 'The outcome is unknown. The provider may have started work before a failure or restart.',
  Cleared: 'Removed from the queue before dispatch.',
  Canceled: 'The provider acknowledged cancellation.',
  Stopped: 'The local send stopped. Provider cancellation remains unconfirmed.',
  'Not sent': 'Canvas confirmed that the prompt was not sent.',
}

const last = (record: ForwardRecord) => record.steps.at(-1)
const unresolved = (state?: Step['state']) => state === undefined || state === 'Queued' || state === 'Submitted'
  || state === 'Unconfirmed' || state === 'Stopped'

function relativeTime(at: number, now: number) {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return relative.format(-minutes, 'minute')
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour')
  return relative.format(-Math.floor(minutes / 1440), 'day')
}

export function Time({ at, now }: { at: number; now?: number }) {
  const stamp = new Date(at)
  if (!Number.isFinite(stamp.getTime())) return <>Time unavailable</>
  return <time dateTime={stamp.toISOString()} title={date.format(stamp)}>{now === undefined ? date.format(stamp) : relativeTime(at, now)}</time>
}

function endpoint(nodes: Props['nodes'], id: string, label: string, provider = ''): Endpoint {
  if (unscopedSource(id) === id) return { id, title: 'Original platform unknown', provider: '', available: false }
  const agent = nodes.get(id)?.agent
  return { id, title: agent?.title || `${label} unavailable`, provider: agent?.provider || provider, available: Boolean(agent) }
}

function RouteEnd({ item }: { item: Endpoint }) {
  return <span className="forward-history-end" title={item.title}>
    <strong>{item.title}</strong>
    <small>{item.provider && <span title={item.provider}>{item.provider}</span>}<code>{item.id.slice(-8)}</code></small>
  </span>
}

function LiveControl({ control, run }: { control: ForwardControl; run: () => void }) {
  const description = useId()
  const body = useId()
  const [show, setShow] = useState(false)
  if (control.kind === 'withdraw') return <div className="forward-live">
    <div className="forward-history-actions">
      <span>Queue · #{control.position}</span>
      <button type="button" className="toolbar-button" aria-expanded={show} aria-controls={show ? body : undefined}
        onClick={() => setShow(!show)}>{show ? 'Hide message' : 'Show message'}</button>
    </div>
    {show && <pre id={body} tabIndex={0}>{control.prompt}</pre>}
    <button type="button" className="toolbar-button" aria-describedby={description} onClick={run}>
      <Undo2 size={13} aria-hidden="true" />Withdraw from queue</button>
    <p id={description}>{control.hasLater
      ? 'Keeps this draft here and pauses the remaining queue for review.'
      : 'Keeps this draft in this window. Other turns continue as before.'}</p>
  </div>

  return <div className="forward-live">
    <button type="button" className="toolbar-button forward-history-danger" disabled={control.stopping}
      aria-describedby={description} onClick={run}>
      <Square size={12} aria-hidden="true" />{control.stopping ? 'Stopping…' : control.retry ? 'Try stop again' : 'Stop this turn'}
    </button>
    <p id={description} role="status">{control.stopping ? 'Waiting for the client. The queue is paused.'
      : control.retry ? 'Stop unconfirmed. The queue is paused. Check the client before retrying.'
        : 'Stops this local turn and pauses its queue. Remote work may continue.'}</p>
  </div>
}

function Attempt({ record, nodes, now, visit, forget, review, projects, control, withdrawn }: {
  projects:Props['projects']
  control: Props['control']; withdrawn: (record: ForwardRecord) => void
  record: ForwardRecord; nodes: Props['nodes']; now: number; visit: Props['visit']; forget: () => void; review?: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const summary = useRef<HTMLElement>(null)
  const live = expanded ? control(record) : undefined
  const warningId = useId()
  const confirmationId = useId()
  const latest = last(record)
  const match=projectStep(record.source)
  const matches=match&&projects?.filter(p=>p.id===match.task)
  const project=matches?.length===1?matches[0]:undefined
  const label=record.project?.role==='planner'?'Planner':record.project?'Step '+match?.index:'Slot '+match?.index
  const source = project?{id:record.source,title:project.name,provider:'Project · '+label,available:false}:
    endpoint(nodes, record.source, 'Source')
  const target = endpoint(nodes, record.target, 'Target', harnessNames.get(record.harness) ?? record.harness)
  const mayRepeat = latest?.state !== 'Not sent' && latest?.state !== 'Cleared' && latest?.state !== 'Queued'

  return <details className="forward-history-attempt" onToggle={event => {
    setExpanded(event.currentTarget.open)
    if (!event.currentTarget.open) setConfirm(false)
  }}>
    <summary ref={summary}>
      <span className="forward-history-attempt-head">
        <ChevronRight className="forward-history-chevron" size={13} aria-hidden="true" />
        <strong className="forward-history-state" data-state={latest?.state}>{latest?.state ?? 'Status unavailable'}</strong>
        {latest && <Time at={latest.at} now={now} />}
      </span>
      <span className="forward-history-route">
        <RouteEnd item={source} /><ArrowRight size={12} aria-hidden="true" /><RouteEnd item={target} />
      </span>
    </summary>
    {expanded && <div className="forward-history-attempt-body">
      {live && <LiveControl key={live.kind} control={live} run={() => {
        summary.current?.focus({preventScroll:true})
        if (live.run() && live.kind === 'withdraw') withdrawn(record)
      }} />}
      {(source.available || target.available) && <div className="forward-history-actions">
        {source.available && <button type="button" className="toolbar-button" onClick={() => visit(source.id)}><ExternalLink size={12} aria-hidden="true" />Open source</button>}
        {target.available && <button type="button" className="toolbar-button" onClick={() => visit(target.id)}><ExternalLink size={12} aria-hidden="true" />Open target</button>}
      </div>}
      {record.steps.length > 0 && <ol className="forward-history-timeline" aria-label="Attempt timeline">
        {record.steps.map((step, i) => <li key={i}>
          <span className="forward-history-dot" aria-hidden="true" /><strong>{step.state}</strong>
          {record.recovered && i === record.steps.length - 1 ? <small>After restart</small> : <Time at={step.at} />}
        </li>)}
      </ol>}
      {latest && <p className="forward-history-note" aria-live="polite">{meanings[latest.state]}</p>}
      <p className="forward-history-id">Attempt {record.token.slice(0, 8)}{record.project&&' · Round '+record.project.round.slice(0,8)}</p>
      {review && <div className="forward-history-review">
        <p id={warningId}>{latest?.state === 'Cleared'
          ? 'This draft is available until you close Canvas. Open the target to check its remaining queue.'
          : mayRepeat
          ? 'This attempt may have started work. Check the target for prior work before sending again.'
          : 'Review the draft and choose a target before sending.'}</p>
        <button type="button" className="toolbar-button" aria-describedby={warningId} onClick={review}>Review draft</button>
      </div>}
      <div className="forward-history-actions forward-history-manage">
        <button type="button" className="toolbar-button" aria-expanded={confirm}
          aria-controls={confirm ? confirmationId : undefined} onClick={() => setConfirm(!confirm)}>
          <Trash2 size={12} aria-hidden="true" />Remove from history</button>
      </div>
      {confirm && <div id={confirmationId} className="forward-history-confirm" role="group" aria-label="Confirm record removal">
        <p>Remove this record and any retry draft? Queued and running turns will continue.</p>
        <div className="forward-history-actions">
          <button type="button" className="toolbar-button" onClick={() => setConfirm(false)}>Cancel</button>
          <button type="button" className="toolbar-button forward-history-danger" onClick={forget}>Remove record</button>
        </div>
      </div>}
    </div>}
  </details>
}

function HistoryBody({ journal, nodes, projects, visit, preview, control, recoverable, recover, records, enabled, issue, conflict }: Props & ReturnType<ForwardJournal['read']>) {
  const [onlyUnresolved, setOnlyUnresolved] = useState(false)
  const [hiddenDraft, setHiddenDraft] = useState('')
  const filter = useRef<HTMLInputElement>(null)
  const [confirm, setConfirm] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const confirmationId = useId()
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const visible = records.filter(record => !onlyUnresolved || unresolved(last(record)?.state))
    .sort((a, b) => (last(b)?.at ?? 0) - (last(a)?.at ?? 0))

  return <div className="forward-history-body">
    {preview ? <p className="forward-history-note">Demo history clears when you reload.</p> : <>
      <label className="forward-history-option">
        <input type="checkbox" checked={enabled} disabled={conflict === 'replaced'} onChange={event => journal.setEnabled(event.target.checked)} />
        Save future forwards on this device
      </label>
      {!conflict && <p className="forward-history-note">Saves IDs, harnesses, statuses, times and project step order and dependencies. No messages or accounts. Turning this off removes the disk copy.</p>}
    </>}
    {issue && <div className="forward-history-notice" role="status">{conflict === 'removed'
      ? 'Saved receipts were removed outside this window. Turn saving back on for future forwards or continue without saving.'
      : issue}
      {enabled && <button type="button" className="toolbar-button" onClick={journal.retrySave}>Retry saving receipts</button>}
      {conflict === 'removed' && <button type="button" className="toolbar-button" onClick={() => journal.setEnabled(false)}>Continue without saving</button>}
    </div>}
    {conflict && <p className="forward-history-note">{conflict === 'removed'
      ? 'Changing this setting will not send a message. Review held drafts in this window.'
      : 'Edits here affect only this window. Copy any drafts you need before closing it.'}</p>}
    {records.length > 0 && <div className="forward-history-controls">
      <label className="forward-history-option">
        <input ref={filter} type="checkbox" checked={onlyUnresolved} onChange={event => {
          setOnlyUnresolved(event.target.checked)
          setHiddenDraft('')
        }} />
        Unresolved only
      </label>
      <button type="button" className="toolbar-button" aria-expanded={confirm}
        aria-controls={confirm ? confirmationId : undefined} onClick={() => setConfirm(!confirm)}>Clear history</button>
    </div>}
    {confirm && records.length > 0 && <div id={confirmationId} className="forward-history-confirm" role="group" aria-label="Confirm clear history">
      <p>Clear all managed-forward records and retry drafts? Queued and running turns will continue.</p>
      <div className="forward-history-actions">
        <button type="button" className="toolbar-button" onClick={() => setConfirm(false)}>Cancel</button>
        <button type="button" className="toolbar-button forward-history-danger" onClick={() => { setConfirm(false); journal.clear() }}>Clear all records</button>
      </div>
    </div>}
    {onlyUnresolved && hiddenDraft && recoverable(hiddenDraft) && <p className="forward-history-note" role="status">
      Withdrawn. Turn off Unresolved only to review the draft.
    </p>}
    {visible.length ? <div className="forward-history-list">
      {visible.map(record => <Attempt projects={projects} key={record.token} record={record} nodes={nodes} now={now} visit={visit}
        control={control} withdrawn={row => {
          if (onlyUnresolved) {
            setHiddenDraft(row.token)
            filter.current?.focus()
          }
        }}
        forget={() => journal.forget(record.token)} review={recoverable(record.token) ? () => recover(record.token) : undefined} />)}
    </div> : <p className="forward-history-note" role="status">{records.length ? 'No unresolved forwards.' : 'No managed forwards yet.'}</p>}
  </div>
}

export function ForwardHistory(props: Props) {
  const { journal } = props
  const snapshot = useSyncExternalStore(journal.subscribe, journal.read)
  const [expanded, setExpanded] = useState(false)

  return <section className="forward-history" aria-label="Managed forwards">
    <details onToggle={event => { if (event.target === event.currentTarget) setExpanded(event.currentTarget.open) }}>
      <summary className="forward-history-summary">
        <History size={15} aria-hidden="true" /><strong>Managed forwards</strong>
        <span className="forward-history-count" aria-label={`${snapshot.records.length} records`}>{snapshot.records.length}</span>
        <ChevronRight className="forward-history-chevron" size={14} aria-hidden="true" />
      </summary>
      {expanded && <HistoryBody {...props} {...snapshot} />}
    </details>
  </section>
}
