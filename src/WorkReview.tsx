import { useLayoutEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { Diff } from './AgentFiles'
import { codeAddress, type Artifact } from './artifacts'
import { reviewCode, supportsHistory, useCodeWatches, watchCode, type Snapshot } from './codeProtection'
import { reportStatus, type Report } from './junitReport'
import { ReportPicker } from './ReportPicker'
import type { ReviewResult } from './types'
import './workReview.css'

export type CheckScope = { artifacts: Artifact[]; targetKey: string; started: number }
type Comparison = { address: string; file: Snapshot; text: string }

const native = isTauri()
const stamp = (at: number) => new Date(at).toLocaleString()
const supported = (address: string) => codeAddress(address) || (address.startsWith('/') && /\.html?$/i.test(address))

// Mounted for one reply only. Report contents and comparisons never enter
// the handoff record, model context or performance history.
export function WorkReview({ artifacts, targetKey, started, decide }: CheckScope & {
  decide: (value: ReviewResult) => void
}) {
  const watches = useCodeWatches()
  const [address, select] = useState('')
  const [comparison, show] = useState<Comparison>()
  const [busy, setBusy] = useState(false)
  const [checking, verify] = useState(false)
  const [issue, warn] = useState('')
  const [report, setReport] = useState<Report>()
  const linked = supportsHistory ? artifacts.filter(item => supported(item.address) &&
    item.links.some(link => link.key === targetKey)) : []
  const enrolled = linked.some(item => item.address === address)
  const watch = enrolled ? watches.get(address) : undefined
  const file = watch?.file
  // A deletion before the handoff is a boundary, never skip past it.
  const prior = file?.history.find(row => row.at > 0 && row.at < started)
  const baseline = prior?.kind === 'missing' ? undefined : prior
  const current = !!comparison && comparison.address === address && comparison.file === file &&
    !watch?.loading && !watch?.issue && !issue
  const newerAt = file?.history[0]?.at
  const { result, blocked: pendingReport } = reportStatus(report, started, newerAt)
  const pendingFile = !!address && !current
  const blocked = pendingReport || pendingFile || busy || checking
  const generation = useRef(0)

  // An in-flight disk check must not record a decision after navigating
  // away, replacing a report or changing the selected file.
  useLayoutEffect(() => () => { generation.current++ }, [address, watch, report, enrolled])

  async function accept() {
    if (blocked) return
    if (!address) return decide('accepted')
    if (!comparison || !file || !baseline) return
    const request = generation.current
    verify(true)
    try {
      const latest = await reviewCode(address, file, baseline.id)
      if (request !== generation.current) return
      if (latest === comparison.text) decide('accepted')
      else warn('The comparison changed. Refresh history and compare again.')
    } catch {
      if (request === generation.current) warn('File changed. Refresh history and compare again.')
    } finally { verify(false) }
  }

  function clearFile() {
    select('')
    warn('')
    show(undefined)
    if (result) setReport({result, confirmed:false})
  }

  async function compare() {
    if (!address || !file || !baseline || busy) return
    warn('')
    show(undefined)
    setBusy(true)
    if (result) setReport({result, confirmed:false})
    try {
      const text = await reviewCode(address, file, baseline.id)
      show({address, file, text})
    } catch { warn('File or history changed. Refresh history and compare again.') }
    finally { setBusy(false) }
  }

  return <>
    <details className="work-checks">
      <summary>Review files &amp; tests{blocked ? ' · Check needed' : ''}</summary>
      {supportsHistory && <section aria-label="Linked file changes">
        <b>Recipient’s files</b>
        {linked.length > 0 ? <>
          <select aria-label="Linked source file" title={address} value={address} disabled={busy || checking}
            onChange={event => { clearFile(); select(event.target.value) }}>
            <option value="">Choose a file…</option>
            {!!address && !enrolled && <option value={address}>Link unavailable</option>}
            {linked.map(item => <option key={item.id} value={item.address}>{item.address}</option>)}
          </select>
          <small>Changes may include other edits.</small>
        </> : <small>No linked source files in view. Link a file in Artifacts to review its history here.</small>}
        {address && <>
          {!enrolled && <code>{address}</code>}
          {!enrolled ? <small role="alert">The file link changed. Choose another file.</small> : <>
            {!native && <small>Sample Git history only. No disk access.</small>}
            {watch?.loading ? <small role="status">Checking history…</small> : watch?.issue ?
              <small role="alert">{watch.issue}</small> : file && (!baseline ?
                <small>No saved contents before the turn. Check the original project.</small> : <>
                  <small>Saved {stamp(baseline.at)} · {baseline.id.slice(0,8)} → {file.exists ? 'current file' : 'missing file'}</small>
                  <button type="button" className="toolbar-button" disabled={busy || checking} onClick={() => void compare()}>
                    {busy ? 'Comparing…' : 'Compare changes'}
                  </button>
                </>)}
            {current && comparison && (comparison.text ? <Diff text={comparison.text}/> :
              <small role="status">{file?.exists ? 'The saved and current contents match.' : 'An empty file was removed.'}</small>)}
            {(issue || (comparison && !current)) && <small role="alert">{issue || 'File changed. Compare again.'}</small>}
            {native && <small>Loading saves a private Git revision and starts a local watch.</small>}
            <button type="button" className="toolbar-button" disabled={busy || checking || watch?.loading}
              onClick={() => { warn(''); show(undefined); watchCode(address) }}>{watch ? 'Refresh history' : 'Load Git history'}</button>
          </>}
          <button type="button" className="toolbar-button" disabled={busy || checking} onClick={clearFile}>Clear file</button>
        </>}
      </section>}
      <ReportPicker report={report} started={started} newerAt={newerAt} pendingFile={pendingFile} checking={busy || checking}
        change={(expected,next) => setReport(current => current === expected ? next : current)}/>
      <small>Clear selections to review manually. Only your decision is kept.</small>
    </details>
    <button className="toolbar-button" disabled={blocked} onClick={() => void accept()}>{checking ? 'Checking file…' : 'Checks passed'}</button>
    <button className="toolbar-button" onClick={() => decide('rework')}>Needs rework</button>
  </>
}
