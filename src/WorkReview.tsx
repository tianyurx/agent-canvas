import { useLayoutEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { Diff } from './AgentFiles'
import { codeAddress, type Artifact } from './artifacts'
import { reviewCode, supportsHistory, useCodeWatches, watchCode, type Snapshot } from './codeProtection'
import { readReport, type TestSummary } from './junitReport'
import type { ReviewResult } from './types'
import './workReview.css'

export type CheckScope = { artifacts: Artifact[]; targetKey: string; started: number }
type Report = { pending: true } | { error: string } | { result: TestSummary; confirmed: boolean }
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
  const picker = useRef<HTMLInputElement>(null)
  const serial = useRef(0)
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
  const result = report && 'result' in report ? report.result : undefined
  const nonePassed = result && result.tests === result.failures + result.skipped + result.errors
  const stale = !!result && (!Number.isFinite(result.modified) || result.modified < started || result.modified > Date.now() + 60000)
  const newerFile = !!result && !!file && file.history[0].at > result.modified
  const clean = !!result && !stale && !newerFile && !result.errors && !result.failures && !result.skipped
  const pendingReport = !!report && !(clean && 'confirmed' in report && report.confirmed)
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

  async function load(selected: File) {
    const request = ++serial.current
    setReport({pending:true})
    try {
      const parsed = await readReport(selected)
      if (request === serial.current) setReport({result:parsed, confirmed:false})
    } catch (error) {
      if (request === serial.current) setReport({error:error instanceof Error ? error.message : 'Could not read this report.'})
    }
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
      <section aria-label="Test results">
        <b>Local test report</b>
        <small>JUnit XML · Up to 1 MiB · Stays on this device.</small>
        <input ref={picker} type="file" hidden aria-label="JUnit XML report" accept=".xml,application/xml,text/xml"
          onChange={event => {
            const selected = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (selected) void load(selected)
          }}/>
        <button type="button" className="toolbar-button" disabled={checking} onClick={() => picker.current?.click()}>
          {report ? 'Replace report' : 'Choose report'}
        </button>
        {report && <button type="button" className="toolbar-button" disabled={checking} onClick={() => { serial.current++; setReport(undefined) }}>Clear report</button>}
        {report && 'pending' in report && <small role="status">Reading report…</small>}
        {report && 'error' in report && <small role="alert">{report.error}</small>}
        {result && <>
          <b role="status">{result.tests - result.failures - result.errors - result.skipped}/{result.tests} passed
            {' · '}{result.failures} failed · {result.errors} {result.errors === 1 ? 'error' : 'errors'} · {result.skipped} skipped</b>
          <small>Report · <bdi>{result.name}</bdi> · {stamp(result.modified)}</small>
          {stale && <small role="alert">The report predates this turn or has an invalid time. Check a fresh report.</small>}
          {!stale && newerFile && <small role="alert">A newer file snapshot exists. Check a fresh report.</small>}
          {result.issues.map((text, i) => <small key={i}><bdi>{text}</bdi></small>)}
          {result.issues.length < result.errors + result.failures + result.skipped && <small>Showing the first five issues.</small>}
          {!clean && !stale && !newerFile && <small role="alert">{nonePassed ? 'No passing cases.' : 'Some checks failed or were skipped.'} Review the original report.</small>}
          {clean && <label><input type="checkbox" disabled={pendingFile || busy || checking}
            checked={!!report && 'confirmed' in report && report.confirmed && !pendingFile}
            onChange={event => setReport({result, confirmed:event.target.checked})}/>
            I checked this report matches the task and current files.</label>}
        </>}
      </section>
      <small>Clear selections to review manually. Only your decision is kept.</small>
    </details>
    <button className="toolbar-button" disabled={blocked} onClick={() => void accept()}>{checking ? 'Checking file…' : 'Checks passed'}</button>
    <button className="toolbar-button" onClick={() => decide('rework')}>Needs rework</button>
  </>
}
