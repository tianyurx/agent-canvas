import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowRight, MessageSquare, Send, Square } from 'lucide-react'
import './codexContinue.css'

type Review = {
  ticket: string; account: string; model: string; provider: string; workspace: string; expiresAt: number
}
type Progress = { phase: 'sending' | 'started' | 'stopping' | 'unknown'; turn: string | null }
export type TurnReceipt = {
  status: 'replied' | 'interrupted' | 'failed' | 'unconfirmed' | 'completed' | 'notSent'
  answer: string | null
  turn: string | null
}
type Props = {
  session: string; workspace: string; receipt?: TurnReceipt; preview: boolean; available: boolean; pending: boolean
  lock: (busy: boolean) => void; onReceipt: (session: string, receipt: TurnReceipt) => void
}

const outcomes = {
  replied: ['Reply received', 'Check the answer against the task before continuing.'],
  completed: ['Turn ended without a reply', 'Check the session in Codex before continuing.'],
  interrupted: ['Codex confirmed the interruption', 'Check for partial results and any provider charges.'],
  failed: ['Turn failed', 'Check the session for partial work and any provider charges.'],
  unconfirmed: ['Outcome unconfirmed', 'Check Codex before trying again. The turn may still be running.'],
  notSent: ['Message not sent', 'Check the session and account in Codex. No retry was attempted.'],
}
const unconfirmed: TurnReceipt = {status: 'unconfirmed', answer: null, turn: null}
const expired = 'Review expired. Review the destination again before sending.'
const initial: Progress = {phase: 'sending', turn: null}
const waiting = {
  sending: 'Waiting for Codex to start…',
  started: 'Codex started this turn',
  stopping: 'Stop requested. Waiting for confirmation…',
  unknown: 'Waiting for a final receipt…',
}

function release(ticket: string) {
  void invoke('codex_continue_cancel', {ticket}).catch(() => {})
}

function Result({receipt, preview}: {receipt: TurnReceipt; preview: boolean}) {
  const [title, note] = outcomes[receipt.status]
  return <div className="continuation-result" data-result={receipt.status}>
    <strong role="status">{preview && 'Demo · '}{title}</strong>
    {receipt.turn && <code>Turn {receipt.turn}</code>}
    {receipt.answer && <pre tabIndex={0} aria-label="Codex reply">{receipt.answer}</pre>}
    <p>{preview ? 'This was a simulation. No message left this device.' : note}</p>
  </div>
}

export function CodexContinue({session, workspace, preview, pending, available, lock, receipt, onReceipt}: Props) {
  const [model, setModel] = useState('')
  const modelId = model.trim()
  const validModel = !modelId || /^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,127}$/.test(modelId)
  const [review, setReview] = useState<Review | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [message, setMessage] = useState('')
  const [issue, setIssue] = useState('')
  const [progress, setProgress] = useState<Progress | null>(null)
  const [stop, setStop] = useState<'requested' | 'unknown' | null>(null)
  const panel = useRef<HTMLElement>(null)
  const draft = useRef<HTMLTextAreaElement>(null)
  const reviewing = useRef(false)
  const ticket = useRef('')
  const sent = useRef(false)
  const stopping = useRef(false)
  const mounted = useRef(false)
  const began = useRef<string | null>(null)

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      // A review lease is disposable. Interrupting a submitted turn needs a separate click.
      if (!preview && ticket.current && !sent.current) release(ticket.current)
    }
  }, [preview])

  const view = receipt ? 'result' : progress ? 'running' : preparing ? 'checking' : review ? 'draft' : 'ready'
  useLayoutEffect(() => {
    const focus = view === 'draft' ? draft.current : panel.current
    focus?.focus({preventScroll: true})
    panel.current?.scrollIntoView({block:'nearest'})
    if (view === 'draft') draft.current?.scrollIntoView({block:'nearest'})
  }, [view])

  function discard(reason: string) {
    const active = ticket.current
    if (!active || sent.current) return
    ticket.current = ''
    if (!preview) release(active)
    setReview(null)
    setIssue(reason)
    if (!reason) setMessage('')
  }

  useEffect(() => {
    if (!review || sent.current) return
    const expire = () => { if (ticket.current === review.ticket) discard(expired) }
    if (!available) { discard('Source unavailable. Check the session before continuing.'); return }
    const timer = window.setTimeout(expire, Math.max(0, review.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [review, available])

  async function prepare() {
    if (!validModel || pending || !available || reviewing.current || sent.current || ticket.current) return
    reviewing.current = true
    lock(true)
    setIssue('')
    setPreparing(true)
    try {
      const next = preview
        ? {ticket:'demo', account:'Sample account', model:modelId || 'Sample model', provider:'Demo', workspace, expiresAt: Date.now() + 120_000}
        : await invoke<Review>('codex_continue_review', modelId ? {session, model:modelId} : {session})
      if (!mounted.current || !next?.ticket || !next.model || !next.account || !next.provider ||
        (modelId && next.model !== modelId) || next.workspace !== workspace || !Number.isFinite(next.expiresAt) || next.expiresAt <= Date.now()) {
        if (!preview && next?.ticket) release(next.ticket)
        throw new Error()
      }
      ticket.current = next.ticket
      setReview(next)
    } catch {
      setIssue('Could not verify this session and account. Check the import in Codex. No message was sent.')
    } finally {
      reviewing.current = false
      setPreparing(false)
      lock(false)
    }
  }

  useEffect(() => {
    if (view !== 'running' || !review) return
    let active = true
    let timer: number
    async function poll(id: string) {
      let current: Progress
      try {
        current = preview ? {phase:'started', turn:'demo-turn'}
          : await invoke<Progress>('codex_continue_status', {ticket: id})
      } catch {
        current = {phase:'unknown', turn:null}
      }
      if (!active || ticket.current !== id) return
      if ((current?.phase === 'started' || current?.phase === 'stopping') && current.turn) began.current ??= current.turn
      setProgress(current && Object.hasOwn(waiting, current.phase) ? current : {phase:'unknown', turn:null})
      timer = window.setTimeout(() => void poll(id), 500)
    }
    timer = window.setTimeout(() => void poll(review.ticket), 500)
    return () => { active = false; window.clearTimeout(timer) }
  }, [view, review, preview])

  async function requestStop() {
    if (stopping.current || !ticket.current || !sent.current) return
    stopping.current = true
    setStop('requested')
    if (preview) return
    const acknowledged = await invoke<boolean>('codex_continue_cancel', {ticket:ticket.current}).catch(() => false)
    if (ticket.current && !acknowledged) setStop('unknown')
  }

  async function send() {
    if (!review || !available || pending || sent.current || review.ticket !== ticket.current || !message.trim() || message.length > 4000) return
    if (Date.now() >= review.expiresAt) {
      discard(expired)
      return
    }
    sent.current = true
    lock(true)
    setProgress(initial)
    let result = unconfirmed
    try {
      if (preview) {
        await new Promise(resolve => window.setTimeout(resolve, 1800))
        result = stopping.current
          ? {status:'interrupted', answer:null, turn:'demo-turn'}
          : {status:'replied', answer:'Sample reply · I found the last completed step in the imported history. The next step is to review the release checklist.', turn:'demo-turn'}
      } else {
        const response = await invoke<TurnReceipt>('codex_continue_send', {ticket:review.ticket, message})
        if (response && Object.hasOwn(outcomes, response.status)
          && (response.turn || response.status === 'notSent' || response.status === 'unconfirmed')
          && (!began.current || began.current === response.turn)
          && (response.status !== 'replied' || (response.turn && response.answer?.trim()))) {
          result = {status:response.status, turn:response.turn, answer:response.status === 'replied' ? response.answer : null}
        }
      }
    } catch {
      // An IPC error can occur after dispatch. Never retry or print raw provider errors.
    } finally {
      ticket.current = ''
      setReview(null)
      setProgress(null)
      setMessage('')
      onReceipt(session, {...result, turn: result.turn ?? began.current})
      lock(false)
    }
  }

  return <section className="codex-continue" data-view={view} ref={panel} tabIndex={-1} aria-label="Continue in Codex">
    <div className="continuation-heading">
      <h4><MessageSquare size={14} aria-hidden="true" /> Continue in Codex</h4>
      <small>{preview ? 'Demo only' : 'One message'}</small>
    </div>
    {receipt ? <Result receipt={receipt} preview={preview} /> : preparing ?
      <p role="status">Checking the session, account and model…</p> : progress ?
      <div className="continuation-actions">
        <div role="status">
          <strong>{stop === 'unknown' ? 'Could not confirm the stop request. Waiting for a receipt…' :
            waiting[stop ? 'stopping' : progress.phase]}</strong>
          {review && <span>{review.account} · {review.model}</span>}
          <code>{progress.turn ? 'Turn ' + progress.turn : 'Session ' + session}</code>
        </div>
        <button type="button" className="toolbar-button continuation-stop" onClick={() => void requestStop()} disabled={!!stop}>
          <Square size={12} aria-hidden="true" />{stop ? 'Stop requested' : 'Stop'}
        </button>
      </div> : review && available ? <>
        <dl className="continuation-review">
          <div><dt>Account</dt><dd>{review.account}</dd></div>
          <div><dt>Provider / model</dt><dd>{review.provider} · {review.model}</dd></div>
          <div><dt>Working directory</dt><dd><code>{review.workspace}</code></dd></div>
          <div><dt>Codex session</dt><dd><code>{session}</code></dd></div>
        </dl>
        <label htmlFor="continuation-message">Next message</label>
        <textarea id="continuation-message" ref={draft} rows={3} maxLength={4000} value={message}
          placeholder="What should Codex do with this history?" aria-describedby="continuation-warning"
          onChange={event => setMessage(event.target.value)} />
        <p id="continuation-warning">{preview ? 'This simulation never contacts a model.' :
          'Sending may share imported history with this provider and may cost credits. Canvas requests read-only access and asks Codex to stop after five minutes. Configured tools and services may still run.'}</p>
        <div className="continuation-actions">
          <span>Review expires at {new Date(review.expiresAt).toLocaleTimeString()} · {message.length.toLocaleString()} / 4,000</span>
          <div>
            <button type="button" className="toolbar-button" disabled={pending} onClick={() => discard('')}>Discard</button>
            <button type="button" className="handoff-button" disabled={pending || !message.trim()} onClick={() => void send()}>
              <Send size={13} aria-hidden="true" />{preview ? 'Simulate send' : 'Send'}
            </button>
          </div>
        </div>
      </> : <>
        {issue && <p role="alert" className="handoff-problem">{issue}</p>}
        <details className="continuation-model" open={!!modelId || undefined}>
          <summary>Choose a model <span>Optional</span></summary>
          <label>Codex model ID
            <input value={model} maxLength={128} autoComplete="off" placeholder="Use the thread’s model"
              spellCheck={false} aria-invalid={!validModel} disabled={pending}
              onKeyDown={e => {if (e.key === 'Enter') e.preventDefault()}}
              onChange={e => setModel(e.target.value)} />
          </label>
          <small>{validModel ? 'Use an ID from this provider. A thread can keep its earlier model after a default changes. Review checks the model name. Verify access and pricing separately.' : 'Check the model ID. Spaces are not supported.'}</small>
        </details>
        <div className="continuation-actions">
          <p>{preview ? 'Try the next step with a simulated account and response.' :
            'Review loads Codex and may update thread settings. Plugins and hooks may run. No message is sent.'}</p>
          <button type="button" className="toolbar-button continuation-review-button"
            disabled={!validModel || !available || pending} onClick={() => void prepare()}>Review next turn <ArrowRight size={14} aria-hidden="true" /></button>
        </div>
      </>}
  </section>
}
