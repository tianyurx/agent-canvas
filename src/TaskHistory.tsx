import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { GitCommitHorizontal, RotateCcw, X } from 'lucide-react'
import type { Revision } from './agentFilesApi'
import { newIdentifier } from './identifier'
import { parseTasks, refKey, taskKey, type Task } from './workbenches'
import type { Workbenches } from './WorkbenchViews'
import type { Artifact } from './artifacts'
import './taskHistory.css'

const native = isTauri()
const samples = new Map<string, (Revision & { task: Task })[]>()
const removedSamples = new Map<string, Task>()
const message = (e: unknown) => e instanceof Error ? e.message : String(e)
const snapshot = (task: Task) => parseTasks(JSON.stringify([task]))[0]
const fingerprint = (t: Task) => JSON.stringify([
  t.id, t.name, t.goal ?? '', !!t.done, t.refs.map(r=>[refKey(r),r.origin]), t.outputs ?? [],
])

function checkCurrent(task: Task) {
  if (!native) return
  const saved = parseTasks(localStorage.getItem(taskKey)).find(t => t.id === task.id)
  if (!saved || fingerprint(saved) !== fingerprint(task)) {
    throw Error('This task changed in another window. Reopen Canvas before editing.')
  }
}

// All task branches share one Git store. Capture each save before queuing it,
// including edits made while a previous write is still in progress.
let pending = Promise.resolve()
async function enqueue(input: Task, retry: boolean, archive = false): Promise<string> {
  const task = snapshot(input)
  const write = pending.then(async () => {
    if (retry) checkCurrent(task)
    if (native) {
      try {
        const id = await invoke<string>(archive ? 'task_archive' : 'task_record', { task })
        if (!/^[0-9a-f]{40}$/.test(id)) throw Error('No Git revision was returned.')
        return id
      } catch (cause) {
        throw Error('Could not save task history in Git. The task list was left unchanged. ' + message(cause))
      }
    }
    if (archive) {
      removedSamples.delete(task.id)
      removedSamples.set(task.id, task)
      if (removedSamples.size > 100) removedSamples.delete(removedSamples.keys().next().value!)
    }
    const rows = samples.get(task.id) ?? []
    if (rows[0] && fingerprint(rows[0].task) === fingerprint(task)) return rows[0].id
    const id = newIdentifier()
    rows.unshift({ id, at: Date.now(), kind: rows.length ? 'edit' : 'baseline', task })
    samples.set(task.id, rows.slice(0, 100))
    return id
  })
  // Let the caller report errors without preventing the next save or retry.
  pending = write.then(() => {}, () => {})
  return write
}

export function recordTask(task: Task) {
  return enqueue(task, false)
}
export function archiveTask(task: Task) {
  return enqueue(task, false, true)
}

async function removedTasks() {
  await pending
  const tasks = native ? await invoke<Task[]>('archived_tasks', {}) : [...removedSamples.values()].reverse()
  // The archive may span more than one full active library.
  if (!Array.isArray(tasks) || new Set(tasks.map(t => t.id)).size !== tasks.length)
    throw Error('Could not verify the removed task list.')
  return tasks.map(snapshot)
}

async function read(id: string, commit: string) {
  const value = native ? await invoke<Task>('task_revision', { id, commit })
    : samples.get(id)?.find(row => row.id === commit)?.task
  if (value?.id !== id) throw Error('This revision does not belong to the selected task.')
  return snapshot(value)
}

function comparison(task: Task) {
  return [
    task.name, task.goal || 'No goal set', task.done ? 'Completed' : 'Open',
    task.refs.map(r => r.branch + ' · ' + r.repository).join('\n') || 'No branches',
    String(task.outputs?.length ?? 0),
  ]
}

function Comparison({ current, revision }: { current: Task; revision: Task }) {
  const now = comparison(current)
  const then = comparison(revision)
  const linksChanged = JSON.stringify(current.outputs ?? []) !== JSON.stringify(revision.outputs ?? [])
  return <table aria-label="Compare task details">
    <thead><tr><th scope="col">Field</th><th scope="col">Current</th><th scope="col">Selected revision</th></tr></thead>
    <tbody>{['Name', 'Goal', 'Status', 'Branches', 'Deliverables'].map((field, i) => {
      const changed = i === 4 ? linksChanged : now[i] !== then[i]
      return <tr key={field} data-changed={changed}>
        <th scope="row">{field}{changed && <small>Changed</small>}</th>
        <td>{now[i]}</td><td>{then[i]}</td>
      </tr>
    })}</tbody>
  </table>
}

type Props = { task: Task; restore: (next: Task) => Promise<void>; close: () => void }

export function TaskHistory(props: Props) {
  // Remount on a task change so a late read or an old confirmation cannot
  // target a new task, even if its title happens to be identical.
  return <History key={fingerprint(props.task)} {...props}/>
}

function History({ task, restore, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [rows, setRows] = useState<Revision[]>([])
  const [tip, setTip] = useState<Task>()
  const [revision, setRevision] = useState<Task>()
  const [selected, select] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const request = useRef(0)

  async function fetchRevision(commit?: string, retry = false) {
    const ticket = ++request.current
    setLoading(true)
    setConfirm(false)
    setError('')
    setRevision(undefined)
    try {
      if (retry) {
        await enqueue(task, true)
        if (ticket !== request.current) return
      }
      await pending
      if (ticket !== request.current) return
      if (commit) {
        const value = await read(task.id, commit)
        if (ticket === request.current) setRevision(value)
      } else {
        const list = native ? await invoke<Revision[]>('task_history', { id: task.id }) : samples.get(task.id) ?? []
        if (ticket !== request.current) return
        const latest = list.length ? await read(task.id, list[0].id) : undefined
        if (ticket !== request.current) return
        setRows(list)
        select(list[0]?.id ?? '')
        setTip(latest)
        setRevision(latest)
      }
    } catch (e) {
      if (ticket === request.current) setError(message(e))
    } finally {
      if (ticket === request.current) setLoading(false)
    }
  }

  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => { request.current++; el.close() }
  }, [])
  useEffect(() => { void fetchRevision() }, [])

  const recordedNow = !!tip && fingerprint(tip) === fingerprint(task)
  const canRestore = recordedNow && revision && fingerprint(task) !== fingerprint(revision)
  async function apply() {
    if (!revision || !canRestore || !confirm || loading || saving || error) return
    try {
      setSaving(true)
      checkCurrent(task)
      await restore(snapshot(revision))
      close()
    } catch (e) { setConfirm(false); setError(message(e)) }
    finally { setSaving(false) }
  }

  return <dialog ref={dialog} className="artifact-dialog task-history" aria-label="Task history"
    onCancel={e => { e.preventDefault(); if (!saving) close() }}>
    <header><GitCommitHorizontal size={18}/>Task history
      <button type="button" aria-label="Close task history" className="icon-button" disabled={saving} onClick={close}><X size={16}/></button>
    </header>
    <section>
      <p>{native ? 'Private Git history on this device · Up to 100 recent revisions.' :
        'Offline demo · Simulated revisions last until reload. No Git writes.'} Only task details and links are versioned. Files and repositories stay unchanged.</p>
      {rows.length > 0 && <label>Revision
        <select aria-label="Revision" value={selected} disabled={saving} onChange={e => {
          select(e.target.value)
          void fetchRevision(e.target.value)
        }}>
          {rows.map((row, index) => <option key={row.id} value={row.id}>
            {index === 0 ? 'Latest · ' : ''}{row.kind === 'baseline' ? 'First save' : 'Edit'} · {new Date(row.at).toLocaleString()} · {row.id.slice(0, 8)}
          </option>)}
        </select>
      </label>}
      {loading ? <p role="status">Reading task history…</p> : error ? <>
        <p role="alert">{error}</p><button className="toolbar-button" onClick={() => void fetchRevision()}>Reload history</button>
      </> : <>
        {!recordedNow && <div className="task-history-note">
          <p role="status">{tip ? 'Save the current details in history before restoring an earlier revision.' : 'This task has no saved revisions yet.'}</p>
          <button className="toolbar-button" onClick={() => void fetchRevision(undefined, true)}>Save current revision</button>
        </div>}
        {revision && <Comparison current={task} revision={revision}/>}
        {confirm && <p role="status">Restore the selected details and links as a new revision? Some linked branches and deliverables may no longer be available.</p>}
      </>}
    </section>
    {!loading && !error && canRestore && <footer>
      {confirm ? <>
        <button className="toolbar-button" disabled={saving} onClick={() => setConfirm(false)}>Cancel</button>
        <button className="toolbar-button artifact-primary" disabled={saving} onClick={apply}>{saving ? 'Restoring…' : 'Confirm restore'}</button>
      </> : <button className="toolbar-button" onClick={() => setConfirm(true)}><RotateCcw size={14}/>Restore revision</button>}
    </footer>}
  </dialog>
}

export function RemovedTasks({ model, bookmarks, close, open }: {
  model: Workbenches; bookmarks: Artifact[]; close: () => void; open: (task: Task) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [rows, setRows] = useState<Task[]>([])
  const [selection, select] = useState('')
  const [error, fail] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [refresh, reload] = useState(0)
  const available = rows.filter(row => !model.tasks.some(task => task.id === row.id))
  const task = available.find(row => row.id === selection) ?? available[0]
  const conflict = task && model.tasks.some(t => t.name.toLowerCase() === task.name.toLowerCase())
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    let live = true
    setLoading(true)
    fail('')
    setConfirm(false)
    setRows([])
    void removedTasks().then(tasks => {
      if (live) setRows(tasks)
    }, cause => {
      if (live) fail(message(cause))
    }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [refresh])

  async function restore() {
    if (!task || !confirm || conflict || saving || error) return
    setSaving(true)
    try {
      const current = (await removedTasks()).find(row => row.id === task.id)
      if (!current || fingerprint(current) !== fingerprint(task)) throw Error('The archived task changed. Reload and review it again.')
      await model.save([...model.tasks, task])
      close()
      open(task)
    } catch (cause) { fail(message(cause)); setConfirm(false) }
    finally { setSaving(false) }
  }

  return <dialog className="artifact-dialog task-history removed-tasks" aria-label="Recently removed" ref={dialog}
    onCancel={e => { e.preventDefault(); if (!saving) close() }}>
    <header><RotateCcw size={16}/>Recently removed
      <button aria-label="Close removed tasks" className="icon-button" disabled={saving} onClick={close}><X size={16}/></button>
    </header>
    <section>
      <p>{native ? 'From private Git history on this Mac.' : 'Offline demo · Removed tasks reset on reload.'} Restoring a task brings back its details and links. Files and branches stay unchanged.</p>
      {loading ? <p role="status">Reading removed tasks…</p> : error ? <p role="alert">{error}</p> :
        !task ? <p>No removed tasks are available.</p> : <>
          <label>Removed task
            <select value={task.id} disabled={saving} onChange={event => { select(event.target.value); setConfirm(false) }}>
              {available.map(row => <option value={row.id} key={row.id}>{row.name} · {row.id.slice(-8)}</option>)}
            </select>
          </label>
          <dl>
            <dt>Status</dt><dd>{task.done ? 'Complete' : 'Open'}</dd>
            <dt>Goal</dt><dd>{task.goal || 'No goal set'}</dd>
            <dt>Branches</dt><dd>{task.refs.map(ref => ref.branch + ' · ' + (ref.origin || ref.repository)).join('\n') || 'None'}</dd>
            <dt>Deliverables</dt><dd>{task.outputs?.map(id => bookmarks.find(item => item.id === id)?.name || 'Unavailable · ' + id.slice(-6)).join('\n') || 'None'}</dd>
          </dl>
          {conflict && <p role="alert">An active task already uses this name. Rename it before restoring this task.</p>}
          {confirm && <p role="status">Restore “{task.name}” to Tasks? Some links may be unavailable.</p>}
        </>}
    </section>
    <footer>
      {error ? <button className="toolbar-button" onClick={() => reload(n => n + 1)}>Reload removed tasks</button> :
        task && !conflict && (confirm ? <>
          <button className="toolbar-button" disabled={saving} onClick={() => setConfirm(false)}>Cancel</button>
          <button className="toolbar-button artifact-primary" disabled={saving} onClick={restore}>{saving ? 'Restoring…' : 'Confirm restore'}</button>
        </> : <button className="toolbar-button" onClick={() => setConfirm(true)}><RotateCcw size={14}/>Restore task</button>)}
    </footer>
  </dialog>
}
