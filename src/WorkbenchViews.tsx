import { useEffect, useMemo, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { GitBranch, Layers3, Pencil, Plus, Target, Trash2, X } from 'lucide-react'
import { newIdentifier } from './identifier'
import { parseTasks, refKey, taskKey, workbenches, type Ref, type Task, type Workbench } from './workbenches'
import type { Space } from './types'
import './workbenches.css'

const native = isTauri()
type Editing = { task?: Task; refs: Ref[] }
function readTasks() {
  try {
    const raw = native ? localStorage.getItem(taskKey) : null
    return { tasks: parseTasks(raw), raw, issue: '' }
  } catch {
    return { tasks: [], raw: null, issue: 'Cannot read saved main tasks. Editing is disabled to protect existing links.' }
  }
}

export function useWorkbenches(spaces: Space[]) {
  const [library, setLibrary] = useState(readTasks)
  const [editing, edit] = useState<Editing | null>(null)
  const [selection, select] = useState<Pick<Workbench, 'id' | 'kind' | 'name'> | null>(null)
  const { boards, branches } = useMemo(() => workbenches(spaces, library.tasks), [spaces, library.tasks])
  // If an entire project disappears during refresh, keep the view empty until it returns.
  const active = useMemo(() => selection ? boards.get(selection.id) ??
    { ...selection, members: new Set<string>(), refs: [], missing: 0 } : undefined, [boards, selection])

  function save(tasks: Task[]) {
    if (library.issue) throw Error(library.issue)
    const raw = JSON.stringify(tasks)
    try { parseTasks(raw) }
    catch { throw Error('Keep up to 100 tasks and 200 branches per task. Shorten the name or remove some links.') }
    if (native) {
      let previous
      try { previous = localStorage.getItem(taskKey) }
      catch { throw Error('Could not read main tasks. No changes saved.') }
      if (previous !== library.raw) throw Error('Saved tasks changed. Reopen Canvas before editing.')
      try {
        if (tasks.length) localStorage.setItem(taskKey, raw)
        else localStorage.removeItem(taskKey)
      } catch { throw Error('Could not save main tasks on this device. Check available storage.') }
    }
    setLibrary({ tasks, raw: tasks.length ? raw : null, issue: '' })
    edit(null)
  }

  function configure(board?: Workbench) {
    if (library.issue || (board?.kind === 'repository' && !board.refs.length)) return
    const task = library.tasks.find(row => row.id === board?.id)
    edit({ task, refs: board?.refs ?? [] })
  }
  return { ...library, boards, branches, active, select, editing, edit, configure, save }
}
export type Workbenches = ReturnType<typeof useWorkbenches>
type Props = { model: Workbenches; open: (board: Workbench | Task | null) => void }

export function TaskList({ model, open }: Props) {
  if (!model.branches.size && !model.tasks.length && !model.issue) return null
  return <section className="task-list" aria-label="Main tasks">
    <div className="shelf-title">Main tasks
      <button className="icon-button" title="New main task" aria-label="New main task"
        disabled={!model.branches.size || !!model.issue}
        onClick={() => model.configure(model.active?.kind === 'repository' ? model.active : undefined)}>
        <Plus size={15} />
      </button>
    </div>
    {model.issue && <p role="alert">{model.issue}</p>}
    {!model.tasks.length && !model.issue && <button className="shelf-empty" onClick={() => model.configure()}>
      <Target size={14} />Link branches
    </button>}
    {model.tasks.map(task => <div key={task.id} className="shelf-row" data-active={model.active?.id === task.id}>
      <button className="shelf-link" title={task.name} aria-pressed={model.active?.id === task.id} onClick={() => open(task)}>
        <Target size={14} /><span>{task.name}</span>
      </button>
      <button className="icon-button" aria-label={'Edit ' + task.name} title="Edit main task"
        onClick={() => model.configure(model.boards.get(task.id))}><Pencil size={13} /></button>
    </div>)}
  </section>
}

export function BoardBar({ model, open }: Props) {
  const board = model.active!
  const task = board.kind === 'task'
  return <div className="board-bar">
    {task ? <Target size={14} /> : <Layers3 size={14} />}
    <span>{task ? 'Main task' : board.id.startsWith('github:') ? 'GitHub workbench' : 'Conductor project'}</span>
    <span>{board.refs.length} {board.refs.length === 1 ? 'branch' : 'branches'}</span>
    {board.missing > 0 && <strong role="status">{board.missing} unavailable</strong>}
    <button className="toolbar-button" disabled={!!model.issue || (!task && !board.refs.length)} onClick={() => model.configure(board)}>
      {task ? <Pencil size={12} /> : <Plus size={13} />}{task ? 'Edit task' : 'Create task'}
    </button>
    <button className="icon-button" title="All workspaces" aria-label="Close workbench" onClick={() => open(null)}><X size={14} /></button>
  </div>
}

export function TaskDialog({ model, open, editing }: Props & { editing: Editing }) {
  const { task } = editing
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(task?.name ?? '')
  const [query, search] = useState('')
  const [selected, setSelected] = useState(() => new Map(editing.refs.map(ref => [refKey(ref), ref])))
  const [error, fail] = useState('')
  const [removing, confirm] = useState(false)
  const close = () => model.edit(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const options = new Map(model.branches)
  for (const [key, ref] of selected) {
    if (!options.has(key)) options.set(key, { ...ref, label: 'Unavailable · ' + ref.repository.slice(-6), spaces: [] })
  }
  const visible = [...options].filter(([, item]) => [item.label, item.branch, ...item.spaces.map(s => s.name)]
    .some(field => field.toLowerCase().includes(query.trim().toLowerCase())))
  function submit() {
    if (!name.trim() || !selected.size) return fail('Enter a task name and select at least one branch.')
    if (model.tasks.some(t => t.id !== task?.id && t.name.toLowerCase() === name.trim().toLowerCase())) {
      return fail('A task already uses this name. Choose a different name.')
    }
    const refs = [...selected.values()].map(({ repository, branch }) => ({ repository, branch }))
    if (refs.some(ref => !model.branches.has(refKey(ref)) && !task?.refs.some(old => refKey(old) === refKey(ref)))) {
      return fail('A selected branch is no longer available. Deselect it before saving.')
    }
    try {
      const next = { id: task?.id ?? newIdentifier(), name: name.trim(), refs }
      model.save(task ? model.tasks.map(t => t.id === task.id ? next : t) : [...model.tasks, next])
      open(next)
    } catch (e) { fail((e as Error).message) }
  }
  function remove() {
    try {
      model.save(model.tasks.filter(t => t.id !== task?.id))
      if (model.active?.id === task?.id) open(null)
    } catch (e) { fail((e as Error).message) }
  }
  const title = removing ? 'Remove main task' : task ? 'Edit main task' : 'New main task'
  return <dialog className="artifact-dialog task-dialog" aria-label={title} ref={dialog} onCancel={close}>
    <form onSubmit={e => { e.preventDefault(); if (!removing) submit() }}>
      <header><Target size={18} />{title}
        <button type="button" className="icon-button" aria-label="Close" onClick={close}><X size={16} /></button>
      </header>
      {removing ? <p>Remove “{task?.name}” and its links from Canvas? All branches, workspaces and sessions stay intact.</p> : <>
        <label>Task name<input value={name} maxLength={80} autoFocus placeholder="e.g. Ship the release"
          onChange={e => setName(e.target.value)} /></label>
        <label>Branches · {selected.size} selected
          <input type="search" aria-label="Find branches" value={query} onChange={e => search(e.target.value)}
            placeholder="Find a project, workspace or branch" />
        </label>
        <div className="artifact-options">
          {!visible.length && <p>No matching branches</p>}
          {visible.map(([key, item]) => {
            const context = [item.label, ...item.spaces.map(s => s.name)].join(' · ')
            return <label key={key} title={item.branch + ' · ' + context} data-missing={!item.spaces.length}>
              <input type="checkbox" checked={selected.has(key)} onChange={e => {
                const next = new Map(selected)
                if (e.target.checked) next.set(key, { repository: item.repository, branch: item.branch })
                else next.delete(key)
                setSelected(next)
              }} />
              <GitBranch size={14} /><span>{item.branch}<small>{context}</small></span>
            </label>
          })}
        </div>
        <p>Includes all workspaces on each selected branch, across projects. {native ? 'Links stay on this device.' : 'Demo links last until reload.'} Git stays unchanged.</p>
      </>}
      {(model.issue || error) && <p role="alert">{model.issue || error}</p>}
      <footer>
        {task && !removing && <button type="button" className="icon-button" aria-label="Remove main task" title="Remove main task" onClick={() => { fail(''); confirm(true) }}><Trash2 size={14} /></button>}
        <span />
        <button type="button" className="toolbar-button" onClick={() => removing ? confirm(false) : close()}>Cancel</button>
        {removing ? <button type="button" className="toolbar-button" onClick={remove}>Remove task</button>
          : <button type="submit" className="toolbar-button artifact-primary" disabled={!!model.issue}>Save task</button>}
      </footer>
    </form>
  </dialog>
}
