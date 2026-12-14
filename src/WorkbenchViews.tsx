import { useEffect, useMemo, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { Cloud, GitBranch, Layers3, Pencil, Plus, Target, Trash2, X } from 'lucide-react'
import { newIdentifier } from './identifier'
import { parseTasks, refKey, taskKey, workbenches, type Ref, type Task, type Workbench } from './workbenches'
import type { Space } from './types'
import { exampleTasks } from './demoTasks'
import { archiveTask, recordTask } from './TaskHistory'
import type { Artifact } from './artifacts'
import './workbenches.css'

const native = isTauri()
type Editing = { task?: Task; refs: Ref[]; draft?: { name: string; goal: string } }
const macHistory = native && /Macintosh|Mac OS/.test(navigator.userAgent)
function readTasks() {
  try {
    const raw = native ? localStorage.getItem(taskKey) : null
    return { tasks: !native && location.hash==='#tasks' ? exampleTasks() : parseTasks(raw), raw, issue: '' }
  } catch {
    return { tasks: [], raw: null, issue: 'Cannot read saved main tasks. Editing is disabled to protect existing links.' }
  }
}

export function useWorkbenches(spaces: Space[]) {
  const [library, setLibrary] = useState(readTasks)
  const [cloud, showCloud]=useState<boolean|'merge'|'merge-zh'>(()=> {
    if(native)return false
    if(location.hash==='#merge-zh')return 'merge-zh'
    return location.hash==='#merge'?'merge':location.hash==='#branches'
  })
  const [home, showHome] = useState(library.tasks.length > 0)
  const [historyId, history] = useState<string>()
  const latest = useRef(library)
  const writing = useRef(false)
  const [editing, edit] = useState<Editing | null>(null)
  const [selection, select] = useState<Pick<Workbench, 'id' | 'kind' | 'name'> | null>(null)
  const { boards, branches } = useMemo(() => workbenches(spaces, library.tasks), [spaces, library.tasks])
  // If an entire project disappears during refresh, keep the view empty until it returns.
  const active = useMemo(() => selection ? boards.get(selection.id) ??
    { ...selection, members: new Set<string>(), refs: [], missing: 0 } : undefined, [boards, selection])

  async function save(tasks: Task[], live?: () => boolean) {
    if (library.issue) throw Error(library.issue)
    if (writing.current) throw Error('A task save is already in progress. Try again when it finishes.')
    try { tasks = parseTasks(JSON.stringify(tasks)) }
    catch { throw Error('Keep up to 100 tasks and 200 branches per task. Shorten the name or remove some links.') }
    const raw = JSON.stringify(tasks)
    function checkCurrent() {
      if (latest.current !== library || (live && !live())) throw Error('The task list or review changed. Check it again before saving.')
      if (!native) return
      let previous
      try { previous = localStorage.getItem(taskKey) }
      catch { throw Error('Could not read main tasks. No changes saved.') }
      if (previous !== library.raw) throw Error('Saved tasks changed. Reopen Canvas before editing.')
    }
    // Git may finish after another window changes the active task list.
    // Check the original bytes before every checkpoint and at publication.
    writing.current = true
    try {
      checkCurrent()
      if (macHistory || !native) {
        const previous = new Map(library.tasks.map(t => [t.id, t]))
        for (const task of tasks) {
          const prior = previous.get(task.id)
          previous.delete(task.id)
          if (prior && JSON.stringify(prior) === JSON.stringify(task)) continue
          if (prior) { await recordTask(prior); checkCurrent() }
          await recordTask(task)
          checkCurrent()
        }
        for (const removed of previous.values()) {
          await archiveTask(removed)
          checkCurrent()
        }
      }
      if (native) {
        try {
          if (tasks.length) localStorage.setItem(taskKey, raw)
          else localStorage.removeItem(taskKey)
          if (localStorage.getItem(taskKey) !== (tasks.length ? raw : null)) throw Error()
        } catch { throw Error('Could not save main tasks on this device. Check available storage.') }
      }
      latest.current = { tasks, raw: tasks.length ? raw : null, issue: '' }
      setLibrary(latest.current)
      edit(null)
    } finally { writing.current = false }
  }

  async function update(next: Task) {
    if (!library.tasks.some(t => t.id === next.id)) throw Error('This task is no longer available.')
    if (library.tasks.some(t => t.id !== next.id && t.name.toLowerCase() === next.name.toLowerCase()))
      throw Error('Another task already uses this name.')
    await save(library.tasks.map(t => t.id === next.id ? next : t))
  }

  function configure(board?: Workbench) {
    if (library.issue || (board?.kind === 'repository' && !board.refs.length)) return
    const task = library.tasks.find(row => row.id === board?.id)
    edit({ task, refs: board?.refs ?? [] })
  }
  return { ...library, cloud, showCloud, boards, branches, active, select, editing, edit, configure, save, update, home, showHome,
    historyId, history, supportsHistory: macHistory || !native }

}
export type Workbenches = ReturnType<typeof useWorkbenches>
type Props = { model: Workbenches; open: (board: Workbench | Task | null) => void }

export function TaskList({ model, open, home }: Props & { home: () => void }) {
  return <section className="task-list" aria-label="Main tasks">
    <div className="shelf-title">
      <button className="tasks-home" onClick={home} aria-label="All tasks" aria-pressed={model.home}>
        <Target size={15}/> Tasks <span>{model.tasks.length}</span>
      </button>
      <button className="icon-button" title="New main task" aria-label="New main task"
        disabled={!!model.issue}
        onClick={() => model.configure(model.active?.kind === 'repository' ? model.active : undefined)}>
        <Plus size={15} />
      </button>
    </div>
    <button className="cloud-branches-link" type="button" onClick={()=>model.showCloud(true)}><Cloud size={14}/>Cloud branches</button>
    {model.issue && <p role="alert">{model.issue}</p>}
    {!model.tasks.length && !model.issue && <button className="shelf-empty" onClick={() => model.configure()}>
      <Plus size={14} />New task
    </button>}
    {model.tasks.slice().sort((a,b)=>Number(!!a.done)-Number(!!b.done)).map(task => <div key={task.id} className="shelf-row" data-active={model.active?.id === task.id}>
      <button className="shelf-link" title={task.name} aria-pressed={model.active?.id === task.id} onClick={() => open(task)}>
        <i aria-hidden="true" className="task-dot" data-done={!!task.done} title={task.done ? 'Complete' : 'Open'} /><span>{task.name}</span>
      </button>
      <button className="icon-button" aria-label={'Edit ' + task.name} title="Edit main task"
        onClick={() => model.configure(model.boards.get(task.id))}><Pencil size={13} /></button>
    </div>)}
  </section>
}

export function BoardBar({ model, open }: Props) {
  const board = model.active!
  const task = board.kind === 'task'
  const done = model.tasks.find(t=>t.id===board.id)?.done
  return <div className="board-bar">
    {task ? <Target size={14} /> : <Layers3 size={14} />}
    <span>{task ? (done ? 'Complete' : 'Main task') : board.id.startsWith('github:') ? 'GitHub workbench' : board.id.startsWith('project:')?'Conductor project':'Repository'}</span>
    <span>{board.refs.length} {board.refs.length === 1 ? 'branch' : 'branches'}</span>
    {board.missing > 0 && <strong role="status">{board.missing} unavailable locally</strong>}
    <button type="button" className="toolbar-button" title="Cloud branches" aria-label="View repository branches" onClick={()=>model.showCloud(true)}><Cloud size={14}/>Branches</button>
    <button className="toolbar-button" disabled={!!model.issue || (!task && !board.refs.length)} onClick={() => model.configure(board)}>
      {task ? <Pencil size={12} /> : <Plus size={13} />}{task ? 'Edit task' : 'Create task'}
    </button>
    <button className="icon-button" title="All workspaces" aria-label="Close workbench" onClick={() => open(null)}><X size={14} /></button>
  </div>
}

export function TaskDialog({ model, open, editing, bookmarks }: Props & { editing: Editing; bookmarks: Artifact[] }) {
  const { task } = editing
  const dialog = useRef<HTMLDialogElement>(null)
  const [id] = useState(() => task?.id ?? newIdentifier())
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState(task?.name ?? editing.draft?.name ?? '')
  const [goal, setGoal] = useState(task?.goal ?? editing.draft?.goal ?? '')
  const [done, setDone] = useState(!!task?.done)
  const [outputs, setOutputs] = useState(task?.outputs ?? [])
  const [query, search] = useState('')
  const [selected, setSelected] = useState(() => new Map(editing.refs.map(ref => [refKey(ref), ref])))
  const [error, fail] = useState('')
  const [removing, confirm] = useState(false)
  const close = () => { if (!busy) model.edit(null) }
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const options = new Map(model.branches)
  for (const [key, ref] of selected) {
    if (!options.has(key)) options.set(key, { ...ref, label: ref.origin ? ref.origin+' · Cloud link' : 'Unavailable · ' + ref.repository.slice(-6), spaces: [] })
  }
  const visible = [...options].filter(([, item]) => [item.label, item.branch, ...item.spaces.map(s => s.name)]
    .some(field => field.toLowerCase().includes(query.trim().toLowerCase())))
  async function submit() {
    if (busy) return
    if (!name.trim()) return fail('Enter a task name.')
    if (name.trim().length > 80 || goal.trim().length > 500) return fail('Shorten the task name to 80 characters and the goal to 500.')
    if (model.tasks.some(t => t.id !== task?.id && t.name.toLowerCase() === name.trim().toLowerCase())) {
      return fail('A task already uses this name. Choose a different name.')
    }
    const refs = [...selected.values()].map(({ repository, branch, origin }) => ({ repository, branch, ...(origin?{origin}:{}) }))
    if (refs.some(ref => !ref.origin && !model.branches.has(refKey(ref)) && !task?.refs.some(old => refKey(old) === refKey(ref)))) {
      return fail('A selected branch is no longer available. Deselect it before saving.')
    }
    try {
      setBusy(true)
      fail('')
      const next = { id, name: name.trim(), refs, goal: goal.trim(),
        ...(done ? { done } : {}), ...(outputs.length ? { outputs } : {}) }
      if (task) await model.update(next)
      else await model.save([...model.tasks, next])
      open(next)
    } catch (e) { fail((e as Error).message) }
    finally { setBusy(false) }
  }
  async function remove() {
    if (busy || !task) return
    try {
      setBusy(true)
      fail('')
      await model.save(model.tasks.filter(t => t.id !== task.id))
      if (model.active?.id === task?.id) open(null)
    } catch (e) { fail((e as Error).message) }
    finally { setBusy(false) }
  }
  const title = removing ? 'Remove main task' : task ? 'Edit main task' : 'New main task'
  return <dialog className="artifact-dialog task-dialog" aria-label={title} ref={dialog} onCancel={e => { e.preventDefault(); close() }}>
    <form inert={busy} aria-busy={busy} onSubmit={e => { e.preventDefault(); if (!removing) void submit() }}>
      <header><Target size={18} />{title}
        <button type="button" className="icon-button" aria-label="Close" onClick={close}><X size={16} /></button>
      </header>
      {removing ? <p>Remove “{task?.name}” and its links from Canvas? Files, branches and bookmarks stay intact. {model.supportsHistory
        ? native ? 'Restore this task from Tasks → Recently removed on this Mac.' : 'Demo · Restore from Tasks → Recently removed until reload.'
        : 'You cannot undo this removal.'}</p> : <>
        <label>Task name<input value={name} maxLength={80} autoFocus placeholder="e.g. Ship the release"
          onChange={e => setName(e.target.value)} /></label>
        <label>Goal &amp; expected deliverables
          <textarea rows={2} maxLength={500} value={goal} placeholder="What should be ready when this is done?" onChange={e=>setGoal(e.target.value)}/>
        </label>
        {task && <label>Task status<select value={done?'done':'open'} onChange={e=>setDone(e.target.value==='done')}>
          <option value="open">Open</option><option value="done">Complete</option>
        </select></label>}
        {!!outputs.length && <div className="edit-outputs">Deliverables
          {outputs.map(id => <button type="button" key={id} onClick={()=>setOutputs(outputs.filter(o=>o!==id))}>
            <X size={12}/> Unlink {bookmarks.find(b=>b.id===id)?.name || 'unavailable item · '+id.slice(-6)}
          </button>)}
        </div>}
        {!!options.size && <><label>Branches (optional) · {selected.size} selected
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
                if (e.target.checked) next.set(key, { repository: item.repository, branch: item.branch, origin:item.origin??editing.refs.find(r=>refKey(r)===key)?.origin })
                else next.delete(key)
                setSelected(next)
              }} />
              <GitBranch size={14} /><span>{item.branch}<small>{context}</small></span>
            </label>
          })}
        </div>
        </>}
        <p>{selected.size > 0 && 'Includes all workspaces on selected branches. '}{!native ? 'Demo · Tasks and simulated history reset on reload.' :
          macHistory ? 'Task details and links are versioned in private local Git history, even after removal. Project repositories are untouched.' :
          'Saved locally. Task Git history is currently available on Mac.'}</p>
      </>}
      {(model.issue || error) && <p role="alert">{model.issue || error}</p>}
      <footer>
        {task && !removing && <button type="button" className="icon-button" aria-label="Remove main task" title="Remove main task" onClick={() => { fail(''); confirm(true) }}><Trash2 size={14} /></button>}
        <span />
        <button type="button" className="toolbar-button" onClick={() => removing ? confirm(false) : close()}>Cancel</button>
        {removing ? <button type="button" className="toolbar-button" disabled={busy} onClick={remove}>{busy ? 'Removing…' : 'Remove task'}</button>
          : <button type="submit" className="toolbar-button artifact-primary" disabled={busy || !!model.issue}>{busy ? 'Saving…' : 'Save task'}</button>}
      </footer>
    </form>
  </dialog>
}
