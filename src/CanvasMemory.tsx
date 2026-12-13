import { useRef, useState, useSyncExternalStore } from 'react'
import { newIdentifier } from './identifier.ts'
import { History, Plus, Trash2 } from 'lucide-react'
import { canvasMemory, limits, type CanvasNotes, type CanvasSkill } from './canvasMemory.ts'
import './canvasMemory.css'

export function CanvasMemory({ preview, lesson }: { preview: boolean; lesson?: string }) {
  const saved = useSyncExternalStore(canvasMemory.subscribe, canvasMemory.read)
  const [draft, setDraft] = useState<{ notes: CanvasNotes; base: typeof saved }>()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<'history' | 'all'>()
  const [suggestion, setSuggestion] = useState(lesson)
  const input = useRef<HTMLTextAreaElement>(null)
  const notes = draft?.notes ?? saved
  const conflict = draft && draft.base !== saved

  function edit(update: Partial<CanvasNotes>) {
    setDraft({ notes: { memory: notes.memory, skills: notes.skills, ...update }, base: draft?.base ?? saved })
    setConfirm(undefined)
    setMessage('')
    setError('')
  }

  function updateSkill(id: string, change: Partial<CanvasSkill>) {
    edit({ skills: notes.skills.map(skill => skill.id === id ? { ...skill, ...change } : skill) })
  }

  function action(operation: () => void, success: string) {
    setMessage('')
    setConfirm(undefined)
    try {
      operation()
      setSuggestion(undefined)
      setDraft(undefined)
      setError('')
      setMessage(success)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update memory.')
    }
  }

  function addLesson() {
    const memory = notes.memory.trimEnd() + (notes.memory.trim() ? '\n' : '') + '• '
    edit({ memory })
    input.current?.focus()
    requestAnimationFrame(() => input.current?.setSelectionRange(memory.length, memory.length))
  }

  return <div className="canvas-memory">
    <div className="runtime-hint">
      {preview ? 'Demo · Changes disappear on reload.' : 'Stored in plain text on this device, including history. Keep secrets out.'}
      {' '}Choose what to include in each assistant request. Saving here never runs a skill or changes agent files.
    </div>
    {saved.error && <div className="cm-row">
      <span className="runtime-error" role="alert">{saved.error}</span>
      <button className="toolbar-button" type="button" onClick={canvasMemory.refresh}>Retry</button>
    </div>}
    {!saved.error && <>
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
      <span role="status">{draft ? 'Unsaved changes · Save before leaving this tab.' : message}</span>
      {draft && <button type="button" className="toolbar-button" onClick={() => action(() => {}, 'Draft discarded')}>Discard</button>}
      {!saved.error && <button type="button" className="handoff-button" disabled={!draft || conflict}
        onClick={() => action(() => canvasMemory.save(notes), 'Memory and skills saved')}>Save changes</button>}
    </div>
    {!saved.error && <details className="runtime-advanced">
      <summary><History size={13}/> Revision history · {saved.history.length} / {limits.history}</summary>
      <p className="runtime-hint">Each save keeps the previous memory and custom skills. Restoring also saves the current version.</p>
      {saved.history.map((item, i) => <details key={item.savedAt + '-' + i} className="cm-revision">
        <summary>Before {new Date(item.savedAt).toLocaleString()} · {item.skills.length} skills</summary>
        <strong>Personal memory</strong>
        <p>{item.memory || 'Empty'}</p>
        {item.skills.map(skill => <div key={skill.id}><strong>{skill.name}</strong><p>{skill.instructions}</p></div>)}
        <button type="button" className="toolbar-button" disabled={!!draft}
          onClick={() => action(() => canvasMemory.restore(item), 'Revision restored')}>Restore this version</button>
      </details>)}
    </details>}
    <div className="cm-row cm-clear">
      {confirm ? <>
        <span>{confirm === 'all' ? 'Permanently delete memory, custom skills and history?' : 'Permanently delete all previous versions?'}</span>
        <button className="toolbar-button" type="button" onClick={() => setConfirm(undefined)}>Cancel</button>
        <button className="toolbar-button cm-danger" type="button" disabled={!!draft}
          onClick={() => confirm === 'all' ? action(canvasMemory.clear, 'Memory, skills and history cleared')
            : action(canvasMemory.clearHistory, 'History cleared')}>Confirm deletion</button>
      </> : <>
        {!!saved.history.length && <button className="toolbar-button" type="button" disabled={!!draft}
          onClick={() => setConfirm('history')}>Clear history</button>}
        <button className="toolbar-button cm-danger" type="button"
          disabled={!!draft || !(saved.error || saved.memory || saved.skills.length || saved.history.length)}
          onClick={() => setConfirm('all')}>Clear all memory &amp; skills</button>
      </>}
    </div>
  </div>
}
