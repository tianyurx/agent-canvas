import { routeProblem } from './projectPolicy'
import { QuestionShortcut } from './QuestionShortcut'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowRight, MessageSquare, Send, Square } from 'lucide-react'
import './codexContinue.css'
import { CheckoutDetails, sameCheckout, type Checkout } from './CheckoutDetails'

type Review = {
  draftScope?: string | null
  checkout?: Checkout | null
  afterTurn?: string | null
  ticket: string; account: string; model: string; provider: string; workspace: string; expiresAt: number
}
type Progress = { phase: 'sending' | 'started' | 'stopping' | 'unknown'; turn: string | null }
export type Checkpoint = {proof: string; expiresAt: number}
const day = 24 * 60 * 60 * 1000
export function demoCheckpoint(): Checkpoint {
  return {proof: 'demo', expiresAt: Date.now() + day}
}
export function validCheckpoint(value?: Checkpoint): value is Checkpoint {
  const now = Date.now()
  return !!value && typeof value.proof === 'string' && !!value.proof.trim() && Number.isFinite(value.expiresAt)
    && value.expiresAt > now && value.expiresAt <= now + day
}
export type TurnReceipt = {
  status: 'replied' | 'interrupted' | 'failed' | 'unconfirmed' | 'completed' | 'notSent'
  answer: string | null
  turn: string | null
  recoverable?: boolean
  historyMatched?: boolean
  accountChanged?: boolean
  afterTurn?: string
  reviewedModel?: string
}
type Props = {
  checkout?: Checkout | null
  source: {id: string; revision: string}; checkpoint?: Checkpoint; savedTurn?: string
  onCheckpoint: (turn: string, checkpoint?: Checkpoint) => void
  session: string; workspace: string; receipt?: TurnReceipt; preview: boolean; available: boolean; pending: boolean
  lock: (busy: boolean) => void; onReceipt: (session: string, receipt: TurnReceipt) => void
}

const outcomes = {
  replied: ['Reply received', 'Canvas could not match this exchange in local history. Check the Codex thread before relying on the answer or resending.'],
  completed: ['Turn ended without a reply', 'Check the session in Codex before continuing.'],
  interrupted: ['Codex confirmed the interruption', 'Check for partial results and any provider charges.'],
  failed: ['Turn failed', 'Check the session for partial work and any provider charges.'],
  unconfirmed: ['Outcome unconfirmed', 'Check Codex before trying again. The turn may still be running.'],
  notSent: ['Message not sent', 'Check the Git checkout, session and account in Codex. No retry was attempted.'],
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
  const [title, fallback] = outcomes[receipt.status]
  let note = fallback
  if (receipt.accountChanged) {
    note = receipt.status === 'notSent'
      ? 'The Codex account or workspace may have changed. Check the signed-in account and open the imported thread in Codex. Canvas did not retry.'
      : 'The Codex account or workspace may have changed. This turn may still be running. Check the original account and thread before sending anything else.'
  } else if (receipt.status === 'replied' && receipt.historyMatched === true) {
    note = 'Local history matches the message, model and reply. Check the result against your task.'
  }
  return <div className="continuation-result" data-result={receipt.status}>
    <strong role="status">{preview && 'Demo · '}{title}</strong>
    {receipt.afterTurn && <code>Previous interruption {receipt.afterTurn}</code>}
    {receipt.turn && <code>Turn {receipt.turn}</code>}
    {receipt.answer && <pre tabIndex={0} aria-label="Codex reply">{receipt.answer}</pre>}
    <p>{preview ? 'This was a simulation. No message left this device.' : note}</p>
  </div>
}

export function CodexContinue({session, workspace, checkout, source, checkpoint, savedTurn, onCheckpoint, preview, pending, available, lock, receipt, onReceipt}: Props) {
  const afterTurn = receipt?.status === 'interrupted' && receipt.recoverable === true
    ? receipt.turn || undefined : checkpoint ? savedTurn : undefined
  const terminal = !!receipt && !afterTurn
  const [model, setModel] = useState('')
  const modelId = model.trim()
  const validModel = !modelId || /^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,127}$/.test(modelId)
  const [review, setReview] = useState<Review | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [recheck, setRecheck] = useState(false)
  const [cleared, setCleared] = useState(false)
  const expiredScope = useRef<string | null>(null)
  const [issue, setIssue] = useState('')
  const [progress, setProgress] = useState<Progress | null>(null)
  const [stop, setStop] = useState<'requested' | 'unknown' | null>(null)
  const panel = useRef<HTMLElement>(null)
  const draft = useRef<HTMLTextAreaElement>(null)
  const reviewing = useRef(false)
  const changingCheckpoint = useRef(false)
  const ticket = useRef('')
  const sent = useRef(false)
  const stopping = useRef(false)
  const mounted = useRef(false)
  const began = useRef<string | null>(null)
  const demoTurn = useRef('')

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      // A review lease is disposable. Interrupting a submitted turn needs a separate click.
      if (!preview && ticket.current && !sent.current) release(ticket.current)
    }
  }, [preview])

  const view = terminal ? 'result' : progress ? 'running' : preparing ? 'checking' : review ? 'draft' : 'ready'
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
    expiredScope.current = reason === expired && !checkpoint ? review?.draftScope || null : null
    setReview(null)
    setIssue(reason === expired && message && !expiredScope.current ? reason + ' Previous draft cleared.' : reason)
    if (!expiredScope.current) setMessage('')
  }

  useEffect(() => {
    if (!review || sent.current) return
    const expire = () => { if (ticket.current === review.ticket) discard(expired) }
    if (!available) { discard('Source unavailable. Check the session before continuing.'); return }
    const timer = window.setTimeout(expire, Math.max(0, review.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [review, available])

  async function changeCheckpoint() {
    if (!afterTurn || pending || reviewing.current || sent.current || ticket.current || changingCheckpoint.current) return
    changingCheckpoint.current = true
    lock(true)
    setSaving(true)
    setIssue('')
    try {
      if (checkpoint) {
        const forgotten = preview || await invoke<boolean>('codex_checkpoint_forget', {id: source.id, session, proof: checkpoint.proof})
        if (forgotten !== true) throw new Error()
        onCheckpoint(afterTurn)
      } else {
        const saved = preview ? demoCheckpoint() : await invoke<Checkpoint>('codex_checkpoint_save', {session, turn: afterTurn})
        if (!validCheckpoint(saved)) throw new Error()
        onCheckpoint(afterTurn, saved)
        setMessage('')
      }
    } catch {
      setIssue(checkpoint ? 'Could not forget the checkpoint. Check the session in Codex.' :
        'Could not confirm that the checkpoint was saved. Check Codex history before resuming.')
    } finally {
      changingCheckpoint.current = false
      setSaving(false)
      lock(false)
    }
  }

  async function prepare() {
    if (terminal || !validModel || pending || !available || reviewing.current || sent.current || ticket.current || changingCheckpoint.current) return
    if (checkpoint && (!afterTurn || !validCheckpoint(checkpoint))) return
    reviewing.current = true
    lock(true)
    setIssue('')
    setPreparing(true)
    try {
      const next: Review = preview
        ? {ticket:'demo', account:'Sample account', model:modelId || 'Sample model', provider:'Demo', workspace, checkout, afterTurn, expiresAt: Date.now() + 120_000}
        : await invoke<Review>('codex_continue_review', {session, ...(modelId && {model:modelId}), ...(afterTurn && {afterTurn}),
            ...(checkpoint && {reopen: {...source, proof: checkpoint.proof}})})
      if (!mounted.current || !next?.ticket || !next.model || !next.account || !next.provider ||
        (next.afterTurn ?? undefined) !== afterTurn || (checkpoint && !validCheckpoint(checkpoint)) ||
        (modelId && next.model !== modelId) || next.workspace !== workspace || !sameCheckout(checkout, next.checkout)
        || !Number.isFinite(next.expiresAt) || next.expiresAt <= Date.now()) {
        if (!preview && next?.ticket) release(next.ticket)
        throw new Error()
      }
      ticket.current = next.ticket
      const clearDraft = !!message && (!expiredScope.current || expiredScope.current !== next.draftScope)
      if (clearDraft) setMessage('')
      expiredScope.current = null
      setCleared(clearDraft)
      setRecheck(false)
      setReview(next)
    } catch {
      setIssue('Could not verify the Git checkout, session or account. Check the existing import in Codex. No message was sent.')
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
        current = preview ? {phase:'started', turn:demoTurn.current}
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
    if (Date.now() >= review.expiresAt || (checkpoint && !validCheckpoint(checkpoint))) {
      discard(expired)
      return
    }
    const problem=!preview&&routeProblem([])
    if(problem)return setIssue(problem)
    sent.current = true
    lock(true)
    setProgress(initial)
    let result = unconfirmed
    let offerReview = false
    try {
      if (preview) {
        demoTurn.current = afterTurn ? 'demo-' + crypto.randomUUID() : 'demo-turn'
        await new Promise(resolve => window.setTimeout(resolve, 1800))
        result = stopping.current
          ? {status:'interrupted', answer:null, turn:demoTurn.current, recoverable:true}
          : {status:'replied', answer:'Sample reply · I found the last completed step in the imported history. The next step is to review the release checklist.', turn:demoTurn.current}
      } else {
        const response = await invoke<TurnReceipt & {reviewAvailable?: boolean}>('codex_continue_send', {ticket:review.ticket, message})
        if (response?.accountChanged === true) {
          // A conflicting start or reply must never be presented as a safe retry.
          const unsent = response.status === 'notSent' && response.turn === null && response.answer === null
            && !began.current && !response.recoverable && !response.historyMatched
          offerReview = unsent && response.reviewAvailable === true && !stopping.current
          const turn = response.turn && response.turn !== afterTurn && (!began.current || began.current === response.turn)
            ? response.turn : null
          result = {status:unsent ? 'notSent' : 'unconfirmed', turn, answer:null, accountChanged:true}
        } else if (response && Object.hasOwn(outcomes, response.status)
          && (response.status !== 'notSent' || (response.turn === null && !response.answer))
          && (response.turn || response.status === 'notSent' || response.status === 'unconfirmed')
          && (!afterTurn || response.turn !== afterTurn)
          && (!began.current || began.current === response.turn)
          && (response.status !== 'replied' || (response.turn && response.answer?.trim()))) {
          result = {status:response.status, turn:response.turn, answer:response.status === 'replied' ? response.answer : null,
            historyMatched:response.status === 'replied' && response.historyMatched === true,
            recoverable:response.status === 'interrupted' && response.recoverable === true}
        }
      }
    } catch {
      // An IPC error can occur after dispatch. Never retry or print raw provider errors.
    } finally {
      ticket.current = ''
      setReview(null)
      setProgress(null)
      setMessage('')
      if (offerReview && !began.current && !stopping.current && (!checkpoint || validCheckpoint(checkpoint))) {
        // No new turn exists. Leave any interruption and proof with the parent.
        sent.current = false
        setModel('')
        setRecheck(true)
      } else {
        onReceipt(session, {...result, afterTurn, reviewedModel: review.model,
          turn: result.turn ?? (began.current === afterTurn ? null : began.current)})
      }
      lock(false)
    }
  }

  return <section className="codex-continue" data-view={view} ref={panel} tabIndex={-1} aria-label="Continue in Codex">
    <div className="continuation-heading">
      <h4><MessageSquare size={14} aria-hidden="true" /> Continue in Codex</h4>
      <small>{preview ? 'Demo only' : 'One message'}</small>
    </div>
    {terminal ? <Result receipt={receipt} preview={preview} /> : preparing ?
      <p role="status">Checking the session, account and model…</p> : progress ?
      <div className="continuation-actions">
        <QuestionShortcut node={'l:codex:' + session}/>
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
          {afterTurn && <div className="continuation-prior"><dt>Interrupted turn</dt><dd><code>{afterTurn}</code></dd></div>}
          <CheckoutDetails checkout={review.checkout} />
        </dl>
        {cleared && <p role="status">Previous draft cleared. Canvas could not confirm the same account, settings and model.</p>}
        <label htmlFor="continuation-message">Next message</label>
        <textarea id="continuation-message" ref={draft} rows={3} maxLength={4000} value={message} autoComplete="off"
          placeholder={afterTurn ? 'Check partial work before continuing. What should happen next?' : 'What should Codex do with this history?'} aria-describedby="continuation-warning"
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
        {recheck && <div className="continuation-result" data-result="notSent">
          <strong role="status">Message not sent</strong>
          <p>The Codex account or workspace may have changed. Check your sign-in, then review this thread again. The new draft will be empty.</p>
        </div>}
        {afterTurn && <>
          {receipt && !recheck && <Result receipt={receipt} preview={preview} />}
          <div className="continuation-actions continuation-recovery">
            {checkpoint ? <p role="status">
              <strong>Checkpoint saved</strong> · Expires {new Date(checkpoint.expiresAt).toLocaleString()}.{' '}
              {preview ? 'This demo resets on reload.' : 'Return via Hand off → Codex CLI in this Claude chat.'} Sending clears the checkpoint.
            </p> : <p>Review now or save this confirmed stop {preview ? 'until you reload' : 'on this device for up to 24 hours'}. The checkpoint stores no paths, messages or approvals.</p>}
            <button type="button" className="toolbar-button" disabled={pending || (!checkpoint && !available)} onClick={() => void changeCheckpoint()}>
              {checkpoint ? saving ? 'Forgetting…' : 'Forget checkpoint' : saving ? 'Saving…' : 'Save for later'}
            </button>
          </div>
          {!recheck && <p>{!checkpoint && !receipt?.afterTurn && 'Continue within 15 minutes of import. '}
            {receipt?.reviewedModel && <>Keep <strong>{receipt.reviewedModel}</strong> or choose another model. </>}
            Review checks your account and opens an empty draft.</p>}
        </>}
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
            disabled={!validModel || !available || pending} onClick={() => void prepare()}>{recheck ? 'Review account again' : afterTurn ? 'Review follow-up' : 'Review next turn'} <ArrowRight size={14} aria-hidden="true" /></button>
        </div>
      </>}
  </section>
}
