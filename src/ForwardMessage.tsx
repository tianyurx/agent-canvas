import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Eye, Forward, Pencil, Quote, X } from 'lucide-react'
import './forwardMessage.css'

type Props = {
  title: string
  excerpt: string
  request?: string
  retry?: { target: string; prompt: string; state: string }
  targets: { id: string; title: string; name: string }[]
  onDraft: (target: string | null, text: string, fresh: boolean) => void
  preview: boolean
}

const maxLength = 8000
// A lost selection must never fall through to the empty "new agent" option.
const unavailable = 'unavailable'
const targetTitle = (target: Props['targets'][number]) => target.title.trim() || target.name.trim() || 'Managed agent'

export function ForwardDialog({ title, excerpt, request, retry, targets, onDraft, preview, close }: Props & { close: () => void }) {
  const heading = useId()
  const targetIssue = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const targetPicker = useRef<HTMLSelectElement>(null)
  const textArea = useRef<HTMLTextAreaElement>(null)
  const previewPane = useRef<HTMLPreElement>(null)
  const editorScroll = useRef(0)
  const opened = useRef(false)
  const [targetId, setTargetId] = useState(retry?.target ?? '')
  const [message, setMessage] = useState(retry?.prompt ?? '')
  const [keepContext, setKeepContext] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [included, setIncluded] = useState({ reply: '', request: '' })
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const nameCounts = new Map<string, number>()
  for (const target of targets) {
    const name = targetTitle(target).toLowerCase()
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
  }
  const reply = excerpt.trim()
  const separator = message.trim() ? '\n\n' : ''
  const available = maxLength - message.length - separator.length
  const canInclude = (key: keyof typeof included) => available > 0 && (!included[key] || !message.includes(included[key]))
  const staleTarget = targetId === unavailable || Boolean(targetId && !targets.some(target => target.id === targetId))
  const issue = staleTarget ? 'The selected agent is unavailable. Choose a target again.' : error
  const ready = !staleTarget && Boolean(message.trim()) && message.length <= maxLength

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [])

  useLayoutEffect(() => {
    if (showPreview) previewPane.current?.focus()
    else if (textArea.current) {
      textArea.current.focus()
      textArea.current.scrollTop = editorScroll.current
    }
  }, [showPreview])

  useLayoutEffect(() => {
    if (staleTarget) {
      // Even if the same ID reappears, require a new selection and context opt-in.
      setTargetId(unavailable)
      setKeepContext(false)
      setError('')
    }
    if (staleTarget || error) targetPicker.current?.focus()
  }, [staleTarget, error])

  function include(key: keyof typeof included) {
    const text = key === 'reply' ? reply : request?.trim()
    if (!text || !canInclude(key)) return
    const snippet = text.slice(0, available).replace(/[\uD800-\uDBFF]$/, '')
    if (!snippet) return
    setIncluded(previous => ({ ...previous, [key]: snippet }))
    setMessage(message + separator + snippet)
    setNotice(snippet.length < text.length ? 'Only the portion that fits was added. Review the ending before forwarding.' : '')
    textArea.current?.focus()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || opened.current) return
    opened.current = true
    setError('')
    try {
      onDraft(targetId || null, message, !keepContext)
      close()
    } catch (cause) {
      opened.current = false
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  return <dialog className="forward-dialog" ref={dialog} aria-labelledby={heading}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <form className="forward-shell" onSubmit={submit}>
      <header className="forward-header">
        <span className="forward-mark"><Forward size={18} aria-hidden="true" /></span>
        <div><h2 id={heading}>Forward draft</h2><p>From {title || 'the selected agent'}</p></div>
        <button type="button" className="icon-button" aria-label="Close forward draft" onClick={close}><X size={17} /></button>
      </header>
      <div className="forward-content">
        {retry && <p className="forward-warning" role="status">{retry.state} · {retry.state === 'Not sent'
          ? 'The previous prompt did not leave Canvas. Review this copy or choose a different agent.'
          : 'Check the previous target for work already done. A new attempt may repeat work or incur charges.'}</p>}
        <label className="forward-field">Target agent
          <select ref={targetPicker} aria-label="Target agent" value={staleTarget ? unavailable : targetId}
            aria-invalid={issue ? true : undefined} aria-describedby={issue ? targetIssue : undefined}
            onChange={(event) => { setTargetId(event.target.value); setKeepContext(false); setError('') }}>
            <option value="">New managed agent</option>
            {staleTarget && <option value={unavailable} disabled>Choose a target again</option>}
            {targets.map(target => {
              const name = targetTitle(target)
              const provider = target.name && target.name !== name ? ' · ' + target.name : ''
              const suffix = (nameCounts.get(name.toLowerCase()) ?? 0) > 1 ? ' · ' + target.id.slice(-6) : ''
              return <option value={target.id} key={target.id}>{name}{provider}{suffix}</option>
            })}
          </select>
        </label>
        {issue && <p className="forward-error" id={targetIssue} role="alert">{issue}</p>}
        {targetId && !staleTarget && <div className="forward-context">
          <label><input type="checkbox" checked={keepContext} onChange={event => setKeepContext(event.target.checked)} />
            Include the target’s recent turns</label>
          <p className="forward-hint">{keepContext ? 'Also send up to six earlier exchanges from this target, including turns that finish before dispatch.'
            : 'Send only this draft. After a reply, follow-ups start from this exchange. Earlier messages stay visible.'}</p>
        </div>}
        <div className="forward-message">
          <label className="forward-field" hidden={showPreview}>Message draft
            <textarea ref={textArea} rows={5} maxLength={maxLength} value={message}
              placeholder="Write or paste what the target should receive."
              onChange={(event) => { setMessage(event.target.value); setNotice('') }} />
          </label>
          {showPreview && <pre ref={previewPane} className="forward-preview" tabIndex={0} aria-label="Draft preview">{message}</pre>}
          <div className="forward-draft-tools">
            {!showPreview && request?.trim() && <button type="button" className="toolbar-button" disabled={!canInclude('request')} onClick={() => include('request')}>
              <Quote size={13} aria-hidden="true" />Include latest request
            </button>}
            {!showPreview && reply && <button type="button" className="toolbar-button" disabled={!canInclude('reply')} onClick={() => include('reply')}>
              <Quote size={13} aria-hidden="true" />Include latest reply
            </button>}
            <span className="forward-count">{message.length.toLocaleString('en-US')} / 8,000</span>
            <button type="button" className="toolbar-button" disabled={!message.trim()} onClick={() => {
              if (!showPreview) editorScroll.current = textArea.current?.scrollTop ?? 0
              setShowPreview(!showPreview)
            }}>
              {showPreview ? <Pencil size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
              {showPreview ? 'Back to edit' : 'Preview'}
            </button>
          </div>
        </div>
        {notice && <p className="forward-hint" role="status">{notice}</p>}
      </div>
      <footer className="forward-footer">
        <p className="forward-hint">Edit in the target, then choose Start or Send. {preview
          ? 'Demo turns are simulated.' : 'The target may use a remote provider.'}</p>
        <div className="forward-actions">
          <button type="button" className="toolbar-button" onClick={close}>Cancel</button>
          <button type="submit" className="handoff-button" disabled={!ready}>
            <ArrowRight size={14} aria-hidden="true" />Open draft
          </button>
        </div>
      </footer>
    </form>
  </dialog>
}

export function ForwardMessage(props: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="files-trigger forward-trigger" aria-haspopup="dialog" onClick={() => setOpen(true)}
      title="Prepare a draft for a Canvas-managed agent"><Forward size={14} aria-hidden="true" />Forward</button>
    {open && <ForwardDialog {...props} close={() => setOpen(false)} />}
  </>
}
