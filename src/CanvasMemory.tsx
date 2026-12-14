import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { newIdentifier } from './identifier.ts'
import { GitCommitHorizontal, History, Plus, Trash2 } from 'lucide-react'
import { canvasMemory, limits, type CanvasNotes, type CanvasSkill, type MemoryVersion } from './canvasMemory.ts'
import './canvasMemory.css'
import { StyleFields, StyleHistory } from './WorkStylePanel'
import { blankStyle } from './workStyle'
import { priorityLabels } from './taskKinds'

const git = canvasMemory.archive === 'git'
const historyName = git ? 'Git history' : 'Demo history'
const kindNames: Record<string, string> = {
  baseline: 'First version', external: 'Imported', edit: 'Saved', missing: 'Cleared', restore: 'Restored',
}
type Saved = ReturnType<typeof canvasMemory.read>
type Review = Awaited<ReturnType<typeof canvasMemory.preview>>
type Action = (operation: () => void | Promise<void>, success: string) => void

function VersionContents({ notes }: { notes: CanvasNotes }) {
  return <>
    <strong>Personal memory</strong><p>{notes.memory || 'Empty'}</p>
    <strong>Work preferences</strong>
    <p>{notes.workStyle ? [notes.workStyle.purpose, notes.workStyle.priority &&
      priorityLabels[notes.workStyle.priority]].filter(Boolean).join(' · ') : 'None'}</p>
    {notes.skills.length ? notes.skills.map(skill =>
      <div key={skill.id}><strong>{skill.name}</strong><p>{skill.instructions}</p></div>
    ) : <p>No custom skills</p>}
  </>
}

function Versions({ saved, draft, action, refresh }: {
  saved: Saved; draft: boolean; action: Action; refresh: number
}) {
  const [open, show] = useState(false)
  const [entries, list] = useState<MemoryVersion[]>()
  const [selected, choose] = useState('')
  const [review, preview] = useState<Review>()
  const [error, warn] = useState('')
  const [confirm, ask] = useState<Saved>()
  const [retry, reload] = useState(0)
  const tip = entries?.[0]?.id
  useEffect(() => {
    let active = true
    list(undefined)
    choose('')
    preview(undefined)
    ask(undefined)
    warn('')
    if (open) canvasMemory.versions().then(data => { if (active) list(data) })
      .catch(() => { if (active) warn('Cannot load local history. Check Git and storage permissions.') })
    return () => { active = false }
  }, [open, saved, refresh, retry])

  useEffect(() => {
    if (!selected || !tip) return
    let active = true
    canvasMemory.preview(selected, tip).then(data => { if (active) preview(data) })
      .catch(() => { if (active) warn('Cannot read this version. Refresh and try again.') })
    return () => { active = false }
  }, [selected, tip])

  const same = review && review.notes.memory === saved.memory &&
    JSON.stringify(review.notes.skills) === JSON.stringify(saved.skills) &&
    JSON.stringify(review.notes.workStyle) === JSON.stringify(saved.workStyle)
  return <details className="runtime-advanced cm-archive" onToggle={e => show(e.currentTarget.open)}>
    <summary><GitCommitHorizontal size={14}/> {historyName}</summary>
    <div className="cm-row">
      <span className="runtime-hint">{git ? 'Up to 100 recent commits. Clearing memory keeps these versions.' :
        'Up to 100 versions until reload. No Git writes.'}</span>
      <button className="toolbar-button" type="button" onClick={() => reload(n => n + 1)}>Refresh</button>
    </div>
    {error && <p className="runtime-error" role="alert">{error}</p>}
    {!entries ? !error && <p role="status">Loading versions…</p> : !entries.length ?
      <p className="runtime-hint">No versions yet. Save a change to start history.</p> :
      <label className="runtime-label">Compare with saved memory
        <select value={selected} aria-label="Memory version" onChange={e => {
          ask(undefined)
          warn('')
          preview(undefined)
          choose(e.target.value)
        }}>
          <option value="">Choose a version…</option>
          {entries.map(entry => <option value={entry.id} key={entry.id}>
            {kindNames[entry.kind]} · {new Date(entry.at).toLocaleString()} · {entry.id.slice(0, 8)}
          </option>)}
        </select>
      </label>}
    {selected && !review && !error && <p role="status">Loading version…</p>}
    {review && review.base === saved && <div className="cm-revision">
      <div className="cm-compare">
        <section><h4>Saved now</h4><VersionContents notes={saved}/></section>
        <section><h4>Selected version</h4><VersionContents notes={review.notes}/></section>
      </div>
      <div className="cm-row">
        <span className="runtime-hint">{same ? 'Matches saved memory.' : draft ?
          'Save or discard your draft first.' : 'Restore memory, preferences and skills as one version.'}</span>
        <button className="toolbar-button" type="button" disabled={!!same || draft || !!saved.error}
          onClick={() => action(() => canvasMemory.restoreVersion(review), 'Version restored')}>Restore version</button>
      </div>
    </div>}
    {entries && (git || tip || saved.error || saved.history.length || saved.memory || saved.skills.length || saved.workStyle) &&
      <div className="cm-row cm-clear">
        {confirm === saved ? <>
          <span>Permanently erase memory, preferences, skills and all {git ? 'local Git' : 'demo'} versions? This cannot be undone.</span>
          <button className="toolbar-button" type="button" onClick={() => ask(undefined)}>Cancel</button>
          <button className="toolbar-button cm-danger" type="button" disabled={draft}
            onClick={() => action(() => canvasMemory.erase(tip ?? null), 'Memory and versions erased')}>Erase permanently</button>
        </> : <button className="toolbar-button cm-danger" type="button" disabled={draft}
          onClick={() => ask(saved)}>Erase all versions and memory…</button>}
      </div>}
  </details>
}

export function CanvasMemory({ preview, lesson }: { preview: boolean; lesson?: string }) {
  const saved = useSyncExternalStore(canvasMemory.subscribe, canvasMemory.read)
  const [draft, setDraft] = useState<{ notes: CanvasNotes; base: typeof saved }>()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<{kind: 'history' | 'all'; base: Saved}>()
  const [busy, setBusy] = useState(false)
  const [refresh, renew] = useState(0)
  const [suggestion, setSuggestion] = useState(lesson)
  const input = useRef<HTMLTextAreaElement>(null)
  const notes = draft?.notes ?? saved
  const conflict = draft && draft.base !== saved
  const canClear = saved.error ? !canvasMemory.archive :
    !!(saved.memory || saved.workStyle || saved.skills.length || saved.history.length)

  function edit(update: Partial<CanvasNotes>) {
    setDraft({ notes: { memory: notes.memory, skills: notes.skills, workStyle:notes.workStyle, ...update }, base: draft?.base ?? saved })
    setConfirm(undefined)
    setMessage('')
    setError('')
  }

  function updateSkill(id: string, change: Partial<CanvasSkill>) {
    edit({ skills: notes.skills.map(skill => skill.id === id ? { ...skill, ...change } : skill) })
  }

  async function action(operation: () => void | Promise<void>, success: string) {
    if (busy) return
    setBusy(true)
    setMessage('')
    setConfirm(undefined)
    try {
      await operation()
      setSuggestion(undefined)
      setDraft(undefined)
      setError('')
      setMessage(success)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update memory.')
      renew(n => n + 1)
    } finally {
      setBusy(false)
    }
  }

  function addLesson() {
    const memory = notes.memory.trimEnd() + (notes.memory.trim() ? '\n' : '') + '• '
    edit({ memory })
    input.current?.focus()
    requestAnimationFrame(() => input.current?.setSelectionRange(memory.length, memory.length))
  }

  return <fieldset className="canvas-memory" disabled={busy} aria-busy={busy}>
    <div className="runtime-hint">
      {preview ? 'Demo · Changes disappear on reload.' : git ?
        'Saving adds your notes and quick revisions to private Git history on this Mac. Plain text only. Keep secrets out.' :
        'Plain text on this device. Git history is available on Mac only. Keep secrets out.'}
      {' '}Choose what to include in each request. Saving never runs skills or changes agent files.
    </div>
    {saved.error && <div className="cm-row">
      <span className="runtime-error" role="alert">{saved.error}
        {canvasMemory.archive && ' Open ' + historyName + ' for permanent erasure.'}</span>
      <button className="toolbar-button" type="button" onClick={canvasMemory.refresh}>Retry</button>
    </div>}
    {!saved.error && <>
      <details className="ws-notes">
        <summary>Work preferences · {notes.workStyle?.priority ? priorityLabels[notes.workStyle.priority] :
          notes.workStyle?.purpose ? 'Personalized' : 'Optional'}</summary>
        <p>Used locally for planning. Your description stays out of prompts, sync and reports. Account and task priorities take precedence.</p>
        <StyleFields value={notes.workStyle??blankStyle} change={workStyle=>edit({workStyle})}/>
        {notes.workStyle && <button type="button" className="toolbar-button ws-remove" onClick={()=>edit({workStyle:undefined})}>
          Remove from draft</button>}
        <StyleHistory value={notes.workStyle??blankStyle} change={workStyle=>edit({workStyle})}/>
      </details>
      <div>
        <div className="cm-row">
          <strong>Personal memory</strong>
          <button type="button" className="toolbar-button" onClick={addLesson}
            disabled={notes.memory.length + 3 > limits.memory}><Plus size={13}/> Add lesson</button>
        </div>
        {suggestion && <div className="cm-skill"><strong>What should Canvas remember?</strong>
          <p className="runtime-hint">Review this suggestion before adding it. Only keep instructions you trust. Long replies are shortened.</p>
          <textarea aria-label="Proposed lesson" rows={3} maxLength={2000} value={suggestion}
            onChange={e=>setSuggestion(e.target.value)}/>
          <button type="button" className="toolbar-button"
            disabled={!suggestion.trim() || notes.memory.length + suggestion.length + 3 > limits.memory}
            onClick={()=>{edit({memory:(notes.memory.trim() ? notes.memory.trim()+'\n' : '')+'• '+suggestion.trim()});setSuggestion(undefined)}}>Add to draft</button>
        </div>}
        <label className="runtime-label">
          <textarea aria-label="Personal memory" rows={4} ref={input} maxLength={limits.memory}
            value={notes.memory} onChange={event => edit({ memory: event.target.value })}
            placeholder="Add habits, optimization rules or lessons from a fix. For example, prefer local models for short summaries."/>
        </label>
        <small>{notes.memory.length} / {limits.memory}</small>
      </div>
      <div>
        <div className="cm-row">
          <strong>Custom skills <span>{notes.skills.length} / {limits.skills}</span></strong>
          <button className="toolbar-button" type="button" disabled={notes.skills.length >= limits.skills}
            onClick={() => edit({ skills: [...notes.skills, { id: 'custom-' + newIdentifier(), name: '', instructions: '' }] })}>
            <Plus size={13}/> Add skill
          </button>
        </div>
        {!notes.skills.length && <div className="runtime-hint">Save reusable instructions for tasks you repeat.</div>}
        {notes.skills.map((skill, index) => <div className="cm-skill" key={skill.id}>
          <div className="cm-row">
            <label className="runtime-label">
              <input aria-label={`Skill ${index + 1} name`} placeholder="Skill name" value={skill.name}
                maxLength={limits.name} autoFocus={!skill.name}
                onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
                onChange={event => updateSkill(skill.id, { name: event.target.value })}/>
            </label>
            <button className="icon-button" type="button" aria-label={`Remove skill ${skill.name || index + 1}`}
              title="Remove skill from draft" onClick={() => edit({ skills: notes.skills.filter(item => item.id !== skill.id) })}>
              <Trash2 size={14}/>
            </button>
          </div>
          <label className="runtime-label">
            <textarea aria-label={`Skill ${index + 1} instructions`} placeholder="Instructions for the assistant" rows={3}
              value={skill.instructions} maxLength={limits.instructions}
              onChange={event => updateSkill(skill.id, { instructions: event.target.value })}/>
          </label>
          <small>{skill.instructions.length} / {limits.instructions}</small>
        </div>)}
      </div>
    </>}
    {conflict && <div role="alert" className="runtime-error">Memory changed elsewhere. Copy any edits you want to keep, then discard this draft to review the latest version.</div>}
    {error && <div role="alert" className="runtime-error">{error}</div>}
    <div className="cm-row cm-save">
      <span role="status">{busy ? 'Updating memory…' : draft ? 'Unsaved changes · Save before leaving this tab.' : message}</span>
      {draft && <button type="button" className="toolbar-button" onClick={() => action(() => {}, 'Draft discarded')}>Discard</button>}
      {!saved.error && <button type="button" className="handoff-button" disabled={!draft || conflict}
        onClick={() => action(() => canvasMemory.save(notes), 'Memory and skills saved')}>Save changes</button>}
    </div>
    {canvasMemory.archive && <Versions saved={saved} draft={!!draft} action={action} refresh={refresh}/>}
    {!saved.error && <details className="runtime-advanced">
      <summary><History size={13}/> Revision history · {saved.history.length} / {limits.history}</summary>
      <p className="runtime-hint">Quick access to the last 10 revisions. Restoring also saves the current version.</p>
      {saved.history.map((item, i) => <details key={item.savedAt + '-' + i} className="cm-revision">
        <summary>Before {new Date(item.savedAt).toLocaleString()} · {item.skills.length} skills</summary>
        <VersionContents notes={item}/>
        <button type="button" className="toolbar-button" disabled={!!draft}
          onClick={() => action(() => canvasMemory.restore(item), 'Revision restored')}>Restore this version</button>
      </details>)}
    </details>}
    <div className="cm-row cm-clear">
      {confirm?.base === saved ? <>
        <span>{confirm.kind === 'all' ? 'Clear memory, preferences, skills and quick revisions?' :
          'Clear quick revisions? Current memory stays.'} {canvasMemory.archive ?
            historyName + ' stays available.' : 'This cannot be undone.'}</span>
        <button className="toolbar-button" type="button" onClick={() => setConfirm(undefined)}>Cancel</button>
        <button className="toolbar-button cm-danger" type="button" disabled={!!draft}
          onClick={() => confirm.kind === 'all' ? action(canvasMemory.clear,
            canvasMemory.archive ? 'Memory cleared. Restore from ' + historyName + '.' : 'Memory and revisions cleared')
            : action(canvasMemory.clearHistory, 'Quick revisions cleared')}>Confirm deletion</button>
      </> : <>
        {!!saved.history.length && <button className="toolbar-button" type="button" disabled={!!draft}
          onClick={() => setConfirm({kind:'history', base:saved})}>Clear history</button>}
        <button className="toolbar-button cm-danger" type="button"
          disabled={!!draft || !canClear}
          onClick={() => setConfirm({kind:'all', base:saved})}>Clear all memory &amp; skills</button>
      </>}
    </div>
  </fieldset>
}
