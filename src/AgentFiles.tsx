import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, Copy, FileText, GitCommitHorizontal, History, Plus, Search, ShieldAlert, X } from 'lucide-react'
import { fileApi, type FileEntry, type FileState, type Revision } from './agentFilesApi'
import { planningSkill, subagentProfile } from './delegation'
import './agentFiles.css'
import { LibraryButton } from './AgentLibraryView'

type Props = { owner: string; title: string; preview: boolean; close: () => void }
type Review = { diff: string; revision?: Revision }
type Provider = 'Claude' | 'Codex'
const efforts = ['inherit', 'low', 'medium', 'high'] as const
type ReasoningEffort = typeof efforts[number]
type DraftForm =
  | { kind: 'skill'; name: string; provider: Provider; template: 'blank' | 'planning' }
  | { kind: 'profile'; name: string; provider: Provider; model: string; effort: ReasoningEffort }
type Navigation = { kind: 'close' } | { kind: 'new'; type: DraftForm['kind'] } | { kind: 'file'; key: string }
type Operation = 'refresh' | 'preview' | 'save' | 'new-draft'
const kinds: Record<FileEntry['kind'], string> = { memory: 'Memory', instructions: 'Instructions', skill: 'Skill', profile: 'Subagent' }
const scopes: Record<FileEntry['scope'], string> = { workspace: 'Workspace', project: 'Project memory', personal: 'Personal' }
const affected: Record<FileEntry['scope'], { title: string; description: string }> = {
  workspace: { title: 'Workspace scope', description: 'Applies to agents using this workspace. File changes appear in its working tree.' },
  project: { title: 'Claude project memory', description: 'Claude shares this memory across sessions in the same project.' },
  personal: { title: 'Personal scope · across workspaces', description: 'Applies to your sessions for this provider across workspaces.' },
}
const revisionKinds: Record<string, string> = { baseline: 'Baseline', external: 'External change', edit: 'Edit', restore: 'Restore', missing: 'Before creation · No file' }
const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'medium' })
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)

function formatRevision(at: number) {
  return at && Number.isFinite(new Date(at).getTime()) ? date.format(at) : 'Time unavailable'
}

export function Diff({ text }: { text: string }) {
  const lines = text.split('\n')
  return <pre className="agent-file-diff" aria-label="Diff preview" tabIndex={0}>
    {lines.length > 3000 ? text : lines.map((line, index) => {
      const tone = /^(\+\+\+|---|@@|diff --git|index )/.test(line) ? 'meta' :
        line.startsWith('+') ? 'add' : line.startsWith('-') ? 'remove' : 'context'
      return <span key={index} data-tone={tone}>{line || ' '}</span>
    })}
  </pre>
}

function skillTemplate(name: string) {
  return `---\nname: ${name}\ndescription: Describe when to use this skill.\n---\n\n# ${name}\n\nAdd the instructions for this workspace skill.\n`
}

export function AgentFiles({ owner, title, preview, close }: Props) {
  const heading = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const actionLock = useRef(false)
  const draftTemplates = useRef(new Map<string, { text: string; source?: FileEntry }>())
  const [copySource, setCopySource] = useState<FileEntry | null>(null)
  const api = useMemo(() => fileApi(preview), [preview])
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [data, setData] = useState<FileState | null>(null)
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('')
  const [scope, setScope] = useState('')
  const [history, setHistory] = useState(false)
  const [review, setReview] = useState<Review | null>(null)
  const [confirm, setConfirm] = useState<Navigation | null>(null)
  const [draft, setDraft] = useState<DraftForm | null>(null)
  const [listPending, setListPending] = useState(true)
  const [readPending, setReadPending] = useState(false)
  const [readAttempt, setReadAttempt] = useState(0)
  const [listError, setListError] = useState('')
  const [listAttempt, setListAttempt] = useState(0)
  const [operation, setOperation] = useState<Operation | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const busy = listPending || readPending || Boolean(operation)
  const dirty = Boolean(data && data.text !== text)
  const file = entries.find(item => item.key === selected)
  const canCreateDraft = entries.some(item => item.scope === 'workspace')
  const skillName = file?.kind === 'skill' && file.name.match(/^([a-z0-9]+(?:-[a-z0-9]+)*)\/SKILL\.md$/)?.[1]
  const copyTo = file?.provider === 'Claude' ? 'Codex' : file?.provider === 'Codex' ? 'Claude' : null
  const alsoInWorkspace = entries.some(item => item.kind === 'skill' && item.scope === 'workspace'
    && item.provider === copyTo && item.name === file?.name && item.exists)
  const workspaceProfiles = draft?.kind==='profile' ? entries.filter(entry=>entry.exists && entry.kind==='profile'
    && entry.provider===draft.provider && entry.scope==='workspace') : []
  const duplicate = draft?.kind==='profile' && workspaceProfiles.find(entry=>
    entry.name.toLowerCase()===draft.name.toLowerCase()+(draft.provider==='Codex'?'.toml':'.md'))
  const validDraft = Boolean(draft && !duplicate && draft.name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.name)
    && (draft.kind === 'skill' || draft.model === '' || /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(draft.model)))
  const removing = review?.revision?.kind === 'missing'
  const applicable = Boolean(review && (review.diff.trim() || (removing && data?.exists)))
  // Git parent order is authoritative even if the local clock changes.
  const orderedHistory = data?.history ?? []
  const recover = !data?.exists && orderedHistory.find(r => r.kind !== 'missing')
  const missingCount = entries.filter(e => !e.exists && e.recoverable).length
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const filtered = entries.filter((item) => {
    if ((kind === 'deleted' ? !item.recoverable || item.exists : kind && item.kind !== kind) || (scope && item.scope !== scope)) return false
    const fields = [item.name, item.path, item.provider, kinds[item.kind], scopes[item.scope]].join(' ').toLowerCase()
    return terms.every(term => fields.includes(term))
  })

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    search.current?.focus()
    return () => { if (element.open) element.close() }
  }, [])

  useEffect(() => {
    let live = true
    setListPending(true)
    setListError('')
    api.list(owner).then((files) => {
      if (!live) return
      setEntries(files)
      setSelected(files.find(file => file.scope === 'workspace')?.key ?? null)
    }).catch((cause) => { if (live) setListError(errorText(cause)) })
      .finally(() => { if (live) setListPending(false) })
    return () => { live = false }
  }, [api, owner, listAttempt])

  useEffect(() => {
    if (!selected) return
    let live = true
    setReadPending(true)
    api.read(owner, selected).then((state) => {
      if (!live) return
      setData(state)
      const template = draftTemplates.current.get(selected)
      if (state.exists && template?.source) {
        draftTemplates.current.delete(selected)
        setError('A skill appeared at the destination. Showing the existing file. No copy was made.')
      }
      setCopySource(state.exists ? null : template?.source ?? null)
      setText(state.exists ? state.text : template?.text ?? state.text)
      setEntries(items => items.map(item => item.key === selected ? { ...item, exists: state.exists, recoverable: !state.exists && state.history.some(r=>r.kind !== 'missing') } : item))
    }).catch((cause) => { if (live) setError(errorText(cause)) })
      .finally(() => { if (live) setReadPending(false) })
    return () => { live = false }
  }, [api, owner, selected, readAttempt])

  function navigate(next: Navigation) {
    if (busy || actionLock.current) return
    if (next.kind === 'file' && next.key === selected) return
    if (dirty) {
      setConfirm(next)
      return
    }
    leave(next)
  }

  function leave(next: Navigation) {
    setConfirm(null)
    if (selected && copySource) draftTemplates.current.delete(selected)
    setCopySource(null)
    if (next.kind === 'new') {
      if (dirty && data) setText(data.text)
      setReview(null)
      setError('')
      setDraft(next.type === 'skill'
        ? { kind: 'skill', name: '', provider: 'Claude', template: 'blank' }
        : { kind: 'profile', name: 'quick-builder', provider: 'Claude', model: '', effort: 'inherit' })
      return
    }
    if (next.kind === 'close') {
      close()
      return
    }
    setDraft(null)
    setData(null)
    setText('')
    setHistory(false)
    setReview(null)
    setError('')
    setNotice('')
    setReadPending(true)
    if (next.key === selected) setReadAttempt((attempt) => attempt + 1)
    else setSelected(next.key)
  }

  async function perform(next: Operation, run: () => Promise<void>) {
    if (busy || actionLock.current || confirm) return
    actionLock.current = true
    setOperation(next)
    setError('')
    setNotice('')
    try {
      await run()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      actionLock.current = false
      setOperation(null)
    }
  }

  function reload() {
    if (!file) return
    void perform('refresh', async () => {
      const state = await api.read(owner, file.key)
      if (copySource && state.exists) {
        setReview(null)
        throw new Error('A skill now exists at the destination. Discard this draft and reopen the file to inspect it.')
      }
      setData(state)
      setEntries(items => items.map(item => item.key === file.key ? { ...item, exists: state.exists, recoverable: !state.exists && state.history.some(r=>r.kind !== 'missing') } : item))
      if (!dirty) setText(state.text)
      setReview(null)
      setHistory(false)
      setNotice(dirty ? 'Reloaded from disk. Your edits are still in the editor.' : 'Reloaded from disk.')
    })
  }

  function previewChange(revision?: Revision) {
    if (!file || !data) return
    void perform('preview', async () => {
      const diff = await api.preview(owner, file.key, data.revision, text, revision?.id)
      setReview({ diff, revision })
    })
  }

  function applyChange() {
    if (!file || !data || !review || !applicable || (review.revision && dirty)) return
    void perform('save', async () => {
      const state = await api.save(owner, file.key, data.revision, text, review.revision?.id)
      setData(state)
      setText(state.text)
      draftTemplates.current.delete(file.key)
      setCopySource(null)
      setEntries(items => items.map(item => item.key === file.key ? { ...item, exists: state.exists, recoverable: !state.exists && state.history.some(r=>r.kind !== 'missing') } : item))
      setHistory(Boolean(review.revision))
      setNotice(removing ? 'File removed and recorded as a new revision.' : review.revision
        ? 'Restored as a new revision.' : 'File saved and recorded in local history.')
      setReview(null)
    })
  }

  function cancelDraft() {
    setDraft(null)
    setError('')
  }

  function createDraft() {
    if (!draft || !validDraft || !canCreateDraft) return
    void perform('new-draft', async () => {
      const content = draft.kind === 'profile'
        ? subagentProfile(draft.name, draft.provider, draft.effort, draft.model)
        : draft.template === 'planning' ? planningSkill(draft.name) : skillTemplate(draft.name)
      const entry = draft.kind === 'skill'
        ? await api.newSkill(owner, draft.provider, draft.name)
        : await api.newProfile(owner, draft.provider, draft.name)
      openDraft(entry, content)
    })
  }

  function openDraft(entry: FileEntry, content: string, source?: FileEntry) {
    if (entry.exists) throw new Error('The destination already exists.')
    draftTemplates.current.set(entry.key, { text: content, source })
    setEntries(items => items.some(item => item.key === entry.key) ? items : [...items, entry])
    setQuery('')
    setKind('')
    setScope('')
    leave({ kind: 'file', key: entry.key })
  }

  function copySkill() {
    if (!file || !data?.exists || !text.trim() || dirty || draft || !canCreateDraft || alsoInWorkspace || !skillName || !copyTo) return
    void perform('new-draft', async () => {
      const current = await api.read(owner, file.key)
      if (!current.exists || current.revision !== data.revision || current.text !== text)
        throw new Error('The source changed. Reload from disk before copying.')
      const target = await api.newSkill(owner, copyTo, skillName)
      if (target.kind !== 'skill' || target.scope !== 'workspace' || target.provider !== copyTo || target.name !== file.name || target.key === file.key)
        throw new Error('Could not verify the workspace destination.')
      openDraft(target, current.text, file)
    })
  }

  return <dialog ref={dialog} className="agent-files" aria-labelledby={heading}
    onCancel={(event) => {
      event.preventDefault()
      if (confirm) setConfirm(null)
      else if (draft && !busy) cancelDraft()
      else navigate({ kind: 'close' })
    }}>
    <header className="agent-files-header">
      <div className="agent-files-mark"><FileText size={20} aria-hidden="true" /></div>
      <div><h2 id={heading}>Agent files</h2><p>{title}{preview && <span>Demo mode</span>}</p></div>
      <LibraryButton disabled={busy || Boolean(confirm)}/>
      <button type="button" className="icon-button" aria-label="Close agent files" disabled={busy} onClick={() => navigate({ kind: 'close' })}><X size={17} /></button>
    </header>
    <div className="agent-files-body">
      <aside className="agent-file-picker" aria-label="Files">
        <label className="agent-file-search"><Search size={14} aria-hidden="true" />
          <input ref={search} type="search" aria-label="Search agent files" placeholder="Search agent files"
            value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <div className="agent-file-filters">
          <select aria-label="File type" value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">All types</option>
            {(missingCount>0 || kind==='deleted') && <option value="deleted">Deleted ({missingCount})</option>}
            {Object.entries(kinds).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
          <select aria-label="File scope" value={scope} onChange={(event) => setScope(event.target.value)}>
            <option value="">All scopes</option>
            {Object.entries(scopes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </div>
        <div className="agent-file-new-actions">
          <button type="button" className="toolbar-button" disabled={busy || !canCreateDraft || Boolean(confirm) || Boolean(draft)}
            onClick={() => navigate({ kind: 'new', type: 'skill' })}><Plus size={14} />New skill</button>
          <button type="button" className="toolbar-button" disabled={busy || !canCreateDraft || Boolean(confirm) || Boolean(draft)}
            onClick={() => navigate({ kind: 'new', type: 'profile' })}><Plus size={14} />New subagent</button>
        </div>
        {draft && <form className="agent-draft-form" onSubmit={(event) => { event.preventDefault(); createDraft() }}>
          {draft.kind === 'skill' && <label>Starter template<select value={draft.template} disabled={busy} onChange={(event) => {
            const template = event.target.value === 'planning' ? 'planning' : 'blank'
            setDraft({ ...draft, template, name: template === 'planning' && !draft.name ? 'plan-and-delegate' : draft.name })
          }}>
            <option value="blank">Blank skill</option><option value="planning">Plan and delegate</option>
          </select></label>}
          <label>{draft.kind === 'skill' ? 'Skill name' : 'Subagent name'}<input autoFocus type="text" value={draft.name} maxLength={64}
            placeholder={draft.kind === 'skill' ? 'release-review' : 'quick-builder'} disabled={busy}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <p>Use lowercase letters, numbers and single hyphens.</p>
          <label>{draft.kind === 'skill' ? 'Skill provider' : 'Subagent provider'}<select value={draft.provider} disabled={busy}
            onChange={(event) => setDraft({ ...draft, provider: event.target.value === 'Codex' ? 'Codex' : 'Claude' })}>
            <option>Claude</option><option>Codex</option>
          </select></label>
          {draft.kind === 'profile' && <>
            {duplicate ? <button type="button" className="toolbar-button" disabled={busy}
              onClick={()=>leave({kind:'file',key:duplicate.key})}>Review existing {duplicate.name}</button> :
              workspaceProfiles.length>0 && <details><summary>{workspaceProfiles.length} existing workspace profiles</summary>
                {workspaceProfiles.map(entry=><button type="button" disabled={busy} className="toolbar-button" key={entry.key}
                  onClick={()=>leave({kind:'file',key:entry.key})}>{entry.name}</button>)}</details>}
            <label>Model (optional)<input type="text" value={draft.model} maxLength={100}
              placeholder="Leave blank to inherit" disabled={busy} onChange={(event) => setDraft({ ...draft, model: event.target.value })} /></label>
            <label>Reasoning effort<select value={draft.effort} disabled={busy} onChange={(event) =>
              setDraft({ ...draft, effort: efforts.find(value => value === event.target.value) ?? 'inherit' })}>
              {efforts.map(value => <option value={value} key={value}>{value.charAt(0).toUpperCase() + value.slice(1)}</option>)}
            </select></label>
            <p>Use letters, numbers, dots, hyphens and underscores in model IDs. Support varies by provider and model. Saving creates a profile for future tasks.</p>
          </>}
          <div><button type="button" className="toolbar-button" disabled={busy} onClick={cancelDraft}>
            {draft.kind === 'skill' ? 'Cancel skill' : 'Cancel subagent'}
          </button><button type="submit" className="toolbar-button" disabled={busy || !validDraft}>
            {draft.kind === 'skill' ? 'Create skill draft' : 'Create subagent draft'}
          </button></div>
          {error && <p className="agent-files-error" role="alert">{error}</p>}
        </form>}
        <nav className="agent-file-list" aria-label="Available agent files">
          {listPending ? <p className="agent-files-hint">Loading files…</p> : listError ? <>
            <p className="agent-files-error" role="alert">{listError}</p>
            <button type="button" className="toolbar-button" onClick={() => setListAttempt((attempt) => attempt + 1)}>Retry loading files</button>
          </> : filtered.length ? filtered.map((item) =>
            <button type="button" className="agent-file-item" key={item.key} aria-pressed={selected === item.key}
              disabled={busy || Boolean(confirm)} onClick={() => navigate({ kind: 'file', key: item.key })}>
              <FileText size={15} aria-hidden="true" /><span><strong>{item.name}</strong>
                <small>{kinds[item.kind]} · {scopes[item.scope]}{item.kind === 'skill' && ' · ' + item.provider}{!item.exists && (item.recoverable ? ' · Recoverable' : ' · New file')}</small>
              </span><ChevronRight size={13} aria-hidden="true" />
            </button>) : <p className="agent-files-hint">{entries.length ? 'No files match these filters.' : 'No supported agent files for this node.'}</p>}
        </nav>
        <p className="agent-files-memory">Manage Codex-generated memory in Codex with <code>/memories</code>.</p>
      </aside>
      <section className="agent-file-detail" aria-label="File details">
        {file ? <>
          <div className="agent-file-summary">
            <div className="agent-file-title"><h3>{file.name}</h3><span>{file.provider}</span></div>
            <code className="agent-file-path" aria-label="File path">{file.path}</code>
            {!file.exists && <p className="agent-file-missing">File does not exist. Saving creates it at this path.</p>}
            {recover && !review && <button type="button" className="toolbar-button" disabled={busy || dirty || Boolean(confirm) || Boolean(draft)}
              onClick={() => previewChange(recover)}><History size={13}/>Review last saved version</button>}
            <div className="agent-file-scope" data-scope={file.scope}>
              <ShieldAlert size={17} aria-hidden="true" />
              <div><strong>{affected[file.scope].title}</strong>
                <p>{affected[file.scope].description} Reload affected sessions to pick up changes.</p>
              </div>
            </div>
            {copySource && <p className="agent-file-copy-note" data-personal={copySource.scope === 'personal'}>
              <strong>{copySource.provider} → {file.provider} · SKILL.md snapshot only.</strong>{' '}
              {copySource.scope === 'personal' && <strong>Saving puts personal instructions in the repository working tree. Remove private details first. </strong>}
              Check platform support and any referenced scripts or resources. Other files stay at the source.
            </p>}
            {error && !draft && <p className="agent-files-error" role="alert">{error}</p>}
            {notice && <p className="agent-files-status" role="status">{notice}</p>}
          </div>
          <div className="agent-file-toolbar">
            {review ? <><button type="button" className="toolbar-button" disabled={busy} onClick={() => setReview(null)}>
              <ArrowLeft size={13} />{review.revision ? 'Back to history' : 'Back to editor'}
            </button><strong>{review.revision ? 'Restore preview' : 'Change preview'}</strong></> : <>
              <div className="agent-file-tabs" role="group" aria-label="File view">
                <button type="button" aria-pressed={!history} disabled={busy} onClick={() => setHistory(false)}><FileText size={13} /> Editor</button>
                <button type="button" aria-pressed={history} disabled={busy || !data} onClick={() => setHistory(true)}><History size={13} /> History</button>
              </div>
              {!history && canCreateDraft && data?.exists && skillName && skillName.length <= 64 && copyTo &&
                (alsoInWorkspace ? <span className="agent-file-existing">Already in the {copyTo} workspace</span> :
                  <button type="button" className="toolbar-button" disabled={busy || dirty || !text.trim() || Boolean(confirm) || Boolean(draft)}
                    onClick={copySkill}><Copy size={13} />Draft copy for {copyTo}</button>)}
              {dirty && <span className="agent-file-dirty">Unsaved edits</span>}
            </>}
            <button type="button" className="toolbar-button agent-file-reload" disabled={busy || Boolean(confirm) || Boolean(draft)} onClick={reload}>Reload from disk</button>
          </div>
          {readPending || operation === 'refresh' ? <p className="agent-files-hint agent-file-content">Reading file…</p> : data && (review ? <>
            <p className={`agent-file-review-note ${removing ? 'agent-files-error' : ''}`}>{removing
              ? dirty ? 'Save or discard your draft before removing this file.' :
                'This removes the file at the path shown and records a new revision.'
              : review.revision ? dirty ? 'Save or discard your draft before restoring this revision.' :
                'Restoring creates a new revision and keeps the existing history.'
              : 'Review the changes before writing to disk.'}</p>
            {review.diff.trim() ? <Diff text={review.diff} /> : !removing && <p className="agent-files-hint agent-file-content">This revision matches the current file.</p>}
          </> : history ? <div className="agent-file-history agent-file-content">
            {dirty && <p className="agent-files-hint">Save or discard your draft before restoring a revision.</p>}
            {orderedHistory.length ? orderedHistory.map((revision) => <button type="button" className="agent-file-revision"
              key={revision.id} disabled={busy || Boolean(confirm) || Boolean(draft)} onClick={() => previewChange(revision)}
              aria-label={`Inspect revision ${revisionKinds[revision.kind] ?? revision.kind} ${revision.id.slice(0, 8)}`}>
              <GitCommitHorizontal size={17} aria-hidden="true" /><span><strong>{revisionKinds[revision.kind] ?? revision.kind}</strong>
                <small>{formatRevision(revision.at)} · {revision.id.slice(0, 8)}</small>
              </span><ChevronRight size={14} aria-hidden="true" />
            </button>) : <p className="agent-files-hint">No recorded revisions yet. The first save starts the history.</p>}
          </div> : <textarea className="agent-file-editor agent-file-content" aria-label="File contents" value={text}
            spellCheck={false} readOnly={busy || Boolean(confirm) || Boolean(draft)} onChange={(event) => { setText(event.target.value); setNotice('') }} />)}
        </> : <div className="agent-files-empty"><FileText size={24} /><p>Select a file to inspect its scope and contents.</p></div>}
      </section>
    </div>
    <footer className="agent-files-footer">
      {confirm ? <div className="agent-file-confirm" role="alert">
        <div><strong>Discard unsaved edits?</strong><p>{confirm.kind === 'close' ? 'Closing this editor will discard your edits.' : 'Leaving this file will discard your edits.'}</p></div>
        <div className="agent-files-actions">
          <button type="button" className="toolbar-button" onClick={() => setConfirm(null)}>Keep editing</button>
          <button type="button" className="agent-file-danger" onClick={() => leave(confirm)}>Discard edits</button>
        </div>
      </div> : <>
        <p>{preview ? 'Demo history lasts until reload.' : 'Opening and saving supported files records local Git history on Mac. Project staging stays unchanged.'}</p>
        <div className="agent-files-actions">
          <button type="button" className="toolbar-button" disabled={busy} onClick={() => navigate({ kind: 'close' })}>Close</button>
          {review ? <button type="button" className="handoff-button" disabled={busy || Boolean(review.revision && dirty) || !applicable || Boolean(draft)} onClick={applyChange}>
            {operation === 'save' ? 'Writing…' : removing ? 'Remove file and record revision' : review.revision ? 'Restore as new revision' : 'Save file'}
          </button> : !history && <button type="button" className="handoff-button" disabled={busy || !dirty || Boolean(draft)} onClick={() => previewChange()}>
            {operation === 'preview' ? 'Preparing preview…' : 'Review changes'}
          </button>}
        </div>
      </>}
    </footer>
  </dialog>
}
