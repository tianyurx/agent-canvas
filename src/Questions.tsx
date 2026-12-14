import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, CheckCircle2, MessageCircleQuestion, ShieldCheck, X } from 'lucide-react'
import { agentKey } from './nodes'
import { complete, fresh, identity, provider, type Question, type Response, useQuestions } from './questionInbox'
import './questions.css'

export { useQuestions }
type Inbox = ReturnType<typeof useQuestions>
const shortId = (node: string) => node.length > 12 ? '…' + node.slice(-8) : node

export function QuestionsButton({ inbox }: { inbox: Inbox }) {
  if (!inbox.rows.length) return null
  return <button className="questions-trigger" aria-label="Questions" aria-expanded={inbox.open} aria-haspopup="dialog"
    title={'Questions and approvals · ' + inbox.rows.length} onClick={() => inbox.show()}>
    <MessageCircleQuestion size={15}/><span>Questions</span><b>{inbox.rows.length}</b>
  </button>
}

export function QuestionsDialog({ inbox, visit }: { inbox: Inbox; visit: (key: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [drafts, setDrafts] = useState(new Map<string, Response[]>())
  const { rows, selected, busy, offline } = inbox
  const row = rows.find(item => identity(item) === selected)
  const agent = row && inbox.agents.find(a => a.id === row.node)
  const fields = row && (drafts.get(selected) ?? row.prompt.fields.map(() => ({ picks: [], text: '' })))
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    const live = new Set(rows.map(identity))
    setDrafts(old => new Map([...old].filter(([key]) => live.has(key))))
  }, [rows])
  useLayoutEffect(() => {
    const reveal = () => dialog.current?.querySelector('.questions-index [aria-pressed=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    reveal()
    window.addEventListener('resize', reveal)
    return () => window.removeEventListener('resize', reveal)
  }, [selected])
  return <dialog ref={dialog} className="questions-dialog" aria-label="Questions"
    onCancel={event => { event.preventDefault(); inbox.close() }}>
    <header className="questions-head">
      <MessageCircleQuestion size={18}/><h2>Questions</h2>
      <small>{rows.length} waiting{inbox.demo && ' · Offline demo'}</small>
      <button className="icon-button" aria-label="Close questions" disabled={busy} onClick={inbox.close}><X size={16}/></button>
    </header>
    {offline ? <p role="alert" className="questions-notice">Connection unavailable. Replies are paused while Canvas reconnects.</p>
      : inbox.notice && <p role="status" className="questions-notice">{inbox.notice}</p>}
    <div className="questions-body">
      <nav className="questions-index" aria-label="Pending requests">
        {rows.map(item => {
          const permission = item.prompt.permission
          const key = identity(item)
          return <button key={key} data-permission={permission} aria-pressed={key === selected} disabled={busy}
            onClick={() => inbox.select(key)}>
            <span>{permission ? <ShieldCheck size={14}/> : <MessageCircleQuestion size={14}/>}
              {provider(item)} · {permission ? 'Approval' : 'Question'}</span>
            <strong>{item.prompt.title}</strong>
            <small>{inbox.agents.find(a => a.id === item.node)?.title || 'Session'} · {shortId(item.node)}</small>
          </button>
        })}
      </nav>
      {row && fields ? <section className="questions-detail">
        <div className="questions-identity">
          <div><h3>{agent?.title || 'Session ' + shortId(row.node)}</h3><small title={row.node}>{provider(row)} · {shortId(row.node)} · Expires {new Date(row.expiresAt).toLocaleTimeString()}</small></div>
          {agent && <button className="toolbar-button" disabled={busy} onClick={() => { inbox.close(); visit(agentKey(row.node)) }}>
            Open agent<ArrowUpRight size={13}/>
          </button>}
        </div>
        <Request key={selected + String(offline)} row={row} fields={fields} inbox={inbox}
          change={(index, answer) => setDrafts(old => new Map(old).set(selected, fields.map((f, i) => i === index ? answer : f)))}/>
      </section> : <div className="questions-empty">
        <CheckCircle2 size={25}/>
        <h3>{busy ? 'Waiting for a response' : selected ? 'Request closed or changed' : rows.length ? 'Choose another request' : 'No pending requests'}</h3>
        {selected && !busy && <p>The session may have ended or timed out. Review any new request separately.</p>}
      </div>}
    </div>
  </dialog>
}

function Request({ row, fields, change, inbox }: {
  row: Question; fields: Response[]; change: (index: number, value: Response) => void; inbox: Inbox
}) {
  const [review, setReview] = useState<'permission' | 'cancel'>()
  const { prompt } = row
  const decision = prompt.permission ? prompt.fields[0].options[fields[0].picks[0]] : undefined
  const ready = complete(row, fields)
  const disabled = inbox.busy || inbox.offline || !fresh(row)
  const submit = (cancel = false) => {
    setReview(undefined)
    void inbox.answer(row, { cancel, fields: cancel ? [] : fields.map(field => ({ ...field, text: field.text.trim() })) })
  }
  return <>
    <div className="questions-scroll" key={review || 'input'}>
      <h3>{prompt.title}</h3>
      {!!prompt.detail && (prompt.permission ? <pre>{prompt.detail}</pre> : <p className="questions-description">{prompt.detail}</p>)}
      {review === 'cancel' ? <p>Cancel this request without sending answers? The agent may stop waiting or end its turn.</p> :
        review === 'permission' && decision ? <>
          <h3>{decision.label}</h3><p>{decision.description}</p>
          <p className="questions-scope">{decision.grant ? 'Allow only this request. Future requests need a new decision.' : 'This decision grants no access.'}</p>
        </> : prompt.fields.map((field, i) => {
          const { picks, text } = fields[i]
          const multi = field.multi && !prompt.permission
          return <fieldset disabled={disabled} key={i}>
            <legend>{prompt.fields.length > 1 && <small>{i + 1} of {prompt.fields.length}</small>}{field.question}</legend>
            {multi && <p>Select one or more.</p>}
            <div className="questions-options" data-compact={!prompt.permission && field.options.length <= 3 &&
              field.options.every(o => o.label.length <= 24 && (!o.description || (field.options.length === 2 && o.description.length < 60)))}>
            {field.options.map((option, n) => <label key={n} className="question-choice">
              <input type={multi ? 'checkbox' : 'radio'} name={'field-' + i} checked={picks.includes(n)}
                onChange={event => change(i, { text: '', picks: !multi ? [n] :
                  event.target.checked ? [...picks, n].sort((a, b) => a - b) : picks.filter(pick => pick !== n) })}/>
              <span>{option.label}{option.description && <small>{option.description}</small>}</span>
            </label>)}
            </div>
            {field.free && !prompt.permission && <textarea rows={2} value={text} maxLength={1000} spellCheck={false} autoComplete="off"
              aria-label={'Your answer to question ' + (i + 1)} placeholder={field.options.length ? 'Or write your own answer' : 'Write your answer'}
              onChange={event => change(i, { picks: [], text: event.target.value })}/>}
          </fieldset>
        })}
    </div>
    <footer className="questions-actions">
      {review ? <>
        <button className="toolbar-button" disabled={disabled} onClick={() => setReview(undefined)}>Go back</button>
        {review === 'cancel' ? <button className="toolbar-button" disabled={disabled} onClick={e => { if (e.detail < 2) submit(true) }}>Confirm cancel</button> :
          <button className="toolbar-button artifact-primary" disabled={disabled || !ready} onClick={e => { if (e.detail < 2) submit() }}>
            {decision?.grant ? 'Confirm once' : 'Confirm decline'}
          </button>}
      </> : <>
        <button className="toolbar-button" disabled={disabled} onClick={() => setReview('cancel')}>Cancel request</button>
        {prompt.permission ? <button className="toolbar-button" disabled={!ready || disabled} onClick={() => setReview('permission')}>Review decision</button>
          : <button className="toolbar-button artifact-primary" disabled={!ready || disabled} onClick={() => submit()}>Reply</button>}
      </>}
    </footer>
  </>
}
