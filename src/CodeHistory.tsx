import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isTauri } from '@tauri-apps/api/core'
import { History, RotateCcw, ShieldAlert, X } from 'lucide-react'
import { Diff } from './AgentFiles'
import { compareCode, restoreCode, stopWatching, supportsHistory, useCodeWatches, watchCode, watchLimit, type Snapshot } from './codeProtection'
import './codeHistory.css'

const native = isTauri()
const kinds: Record<string, string> = { baseline: 'First save', external: 'Change on disk', restore: 'Restored', missing: 'Missing file' }
const message = (e: unknown) => e instanceof Error ? e.message : String(e)

export function CodeProtection({ address, pinned }: { address: string; pinned: boolean }) {
  const watch = useCodeWatches().get(address)
  const [open, setOpen] = useState(false)
  if (!supportsHistory) return null
  const file = watch?.file
  return <section className="code-protection" aria-label="File protection">
    <div>
      <button className="toolbar-button" onClick={() => { watchCode(address); setOpen(true) }}>
        <History size={14}/>Git history
      </button>
      {watch && native && <button className="code-stop" onClick={() => stopWatching(address)}>Stop watching</button>}
    </div>
    {watch?.issue ? <p role="alert">History paused. {watch.issue}</p> : watch?.loading ? <p>Checking history…</p> :
      file ? <p data-missing={!file.exists}>{!native && 'Demo · '}{file.exists
        ? 'Saved in local Git · ' + file.history[0].id.slice(0, 8) : 'File missing. Compare a saved revision to recover it.'}</p> : null}
    <p>{native ? 'Opening the editor or Git history saves this file in private Git on this Mac. Canvas checks the last ' + watchLimit + ' opened files every 5 seconds while running.'
      : 'Offline demo · Try a comparison or restore. No file or Git writes.'}</p>
    {native && !pinned && <p>Use Keep in library to find this path after restart.</p>}
    {open && <CodeHistory address={address} close={() => setOpen(false)}/>}
  </section>
}

// A deleted file can disappear from discovery while an external editor is open.
// Keep a recovery route for this session even when the original card is gone.
export function CodeAlerts() {
  const watches = useCodeWatches()
  const [address, select] = useState('')
  const alerts = [...watches].filter(([, row]) => row.issue || row.file?.exists === false)
  return <>
    {!!alerts.length && <div className="code-alerts" aria-label="Files needing attention">
      {alerts.map(([path, row]) => <button key={path} title={path} onClick={() => { watchCode(path); select(path) }}>
        <ShieldAlert size={13}/>{row.issue ? 'Paused' : 'Missing'} · <span>{path.split('/').pop()}</span>
      </button>)}
    </div>}
    {address && <CodeHistory address={address} close={() => select('')}/>}
  </>
}

function CodeHistory({ address, close }: { address: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const watch = useCodeWatches().get(address)
  const file = watch?.file
  const [busy, setBusy] = useState<'comparing' | 'restoring'>()
  const [selected, select] = useState('')
  const [preview, setPreview] = useState<{ file: Snapshot; commit: string; text: string }>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirm, setConfirm] = useState(false)
  const restoring = busy === 'restoring'
  const choices = file?.history.filter((row, index) => index > 0 && row.kind !== 'missing') ?? []
  const commit = choices.find(row => row.id === selected)?.id ?? choices[0]?.id
  const stale = !!preview && (preview.file !== file || preview.commit !== commit)
  const reviewed = !stale && preview && !watch?.loading && !watch?.issue && !error
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])

  function clear() {
    setPreview(undefined)
    setError('')
    setConfirm(false)
    setNotice('')
  }
  async function compare() {
    if (busy || !file || !commit) return
    clear()
    setBusy('comparing')
    try {
      const text = await compareCode(address, file, commit)
      setPreview({ file, commit, text })
    } catch (e) { setError(message(e)) }
    finally { setBusy(undefined) }
  }
  async function restore() {
    if (busy || !reviewed || !preview?.text.trim() || !confirm) return
    setBusy('restoring')
    clear()
    try {
      await restoreCode(address, preview.file, preview.commit)
      select('')
      setNotice(native ? 'File restored. A new revision was saved.' : 'Demo restore complete. No file was written.')
    } catch (e) { setError(message(e)) }
    finally { setBusy(undefined) }
  }
  return createPortal(<dialog className="artifact-dialog code-history" aria-label="Git history" ref={dialog}
    onCancel={event => { event.preventDefault(); if (!restoring) close() }}>
    <header><History size={17}/>Git history
      <button aria-label="Close Git history" className="icon-button" disabled={restoring} onClick={close}><X size={16}/></button>
    </header>
    <section>
      <code>{address}</code>
      <p>{native ? 'Private to this Mac. Canvas saves changes it observes on disk. Edits between checks or in unsaved tabs can be missed.'
        : 'Offline demo · Sample changes only. Reload to reset.'}</p>
      {watch?.loading ? <p role="status">Checking history…</p> : watch?.issue || !file ?
        <p role="alert">{watch?.issue || 'Watching stopped.'} Refresh to check this path again.</p> : <>
        <p className="code-current" data-missing={!file.exists}>{file.exists ? 'On disk' : 'File missing'} · {new Date(file.history[0].at).toLocaleString()} · {file.history[0].id.slice(0, 8)}</p>
        {choices.length ? <div className="code-choices">
          <label>Saved revision
            <select disabled={!!busy} value={commit} onChange={e => { clear(); select(e.target.value) }}>
              {file.history.map((row, index) => <option key={row.id} value={row.id} disabled={!index || row.kind === 'missing'}>
                {!index && 'Latest · '}{kinds[row.kind] ?? row.kind} · {new Date(row.at).toLocaleString()} · {row.id.slice(0, 8)}
              </option>)}
            </select>
          </label>
          <button className="toolbar-button" disabled={!!busy} onClick={() => void compare()}>{busy === 'comparing' ? 'Comparing…' : 'Compare'}</button>
        </div> : <p>No earlier version is available to restore.</p>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {stale && <p role="alert">The file changed. Compare again before restoring.</p>}
        {reviewed && preview && (preview.text.trim() ? <>
          <p>{file.exists ? 'Changes to the file on disk' : 'Contents of the file to recreate'}</p>
          <Diff text={preview.text}/>
          {confirm && <p className="code-confirm" role="status">{file.exists
            ? 'Replace the current contents at this path? Check for unsaved edits in your editor first.'
            : 'Recreate the missing file at this path?'} A new revision will be saved.</p>}
        </> : <p role="status">This revision matches the current file.</p>)}
      </>}
    </section>
    <footer>
      <button className="toolbar-button" disabled={!!busy || watch?.loading} onClick={() => { clear(); watchCode(address) }}>Refresh history</button>
      {native && watch && <button className="code-stop" disabled={!!busy} onClick={() => { stopWatching(address); close() }}>Stop watching</button>}
      {restoring ? <span role="status">Restoring…</span> : reviewed && preview?.text.trim() && (confirm ? <>
        <button className="toolbar-button" onClick={() => setConfirm(false)}>Cancel</button>
        <button className="toolbar-button artifact-primary" onClick={() => void restore()}>Confirm restore</button>
      </> : <button className="toolbar-button" onClick={() => setConfirm(true)}><RotateCcw size={14}/>{file?.exists ? 'Restore revision' : 'Recreate file'}</button>)}
    </footer>
  </dialog>, document.body)
}
