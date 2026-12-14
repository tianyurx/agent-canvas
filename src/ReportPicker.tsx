import { useRef } from 'react'
import { readReport, reportStatus, type Report } from './junitReport'
import './workReview.css'

const stamp = (at: number) => new Date(at).toLocaleString()

// Each read owns its pending object. The caller compares it by reference so
// a late result cannot win over Clear, a replacement or another turn.
export function ReportPicker({report, started, newerAt, change, checking=false, pendingFile=false, countsOnly=false}: {
  report?: Report; started: number; newerAt?: number; checking?: boolean; pendingFile?: boolean; countsOnly?: boolean
  change: (expected: Report | undefined, next: Report | undefined) => void
}) {
  const picker = useRef<HTMLInputElement>(null)
  const { result, stale, newerFile, clean } = reportStatus(report, started, newerAt)
  const nonePassed = result && result.tests === result.failures + result.skipped + result.errors

  async function load(selected: File) {
    const pending: Report = {pending:true}
    change(report, pending)
    try {
      const parsed = await readReport(selected)
      const result = countsOnly ? {...parsed, name:'', issues:[]} : parsed
      change(pending, {result, confirmed:false})
    } catch (error) {
      change(pending, {error:!countsOnly && error instanceof Error ? error.message : 'Check the report format, test totals and 1 MiB limit.'})
    }
  }

  return (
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
      {report && <button type="button" className="toolbar-button" disabled={checking} onClick={() => { change(report, undefined) }}>Clear report</button>}
      {report && 'pending' in report && <small role="status">Reading report…</small>}
      {report && 'error' in report && <small role="alert">{report.error}</small>}
      {result && <>
        <b role="status">{result.tests - result.failures - result.errors - result.skipped}/{result.tests} passed
          {' · '}{result.failures} failed · {result.errors} {result.errors === 1 ? 'error' : 'errors'} · {result.skipped} skipped</b>
        <small>Report · {result.name && <><bdi>{result.name}</bdi> · </>}{stamp(result.modified)}</small>
        {stale && <small role="alert">The report predates this turn or has an invalid time. Check a fresh report.</small>}
        {!stale && newerFile && <small role="alert">A newer file snapshot exists. Check a fresh report.</small>}
        {result.issues.map((text, i) => <small key={i}><bdi>{text}</bdi></small>)}
        {result.issues.length > 0 && result.issues.length < result.errors + result.failures + result.skipped && <small>Showing the first five issues.</small>}
        {!clean && !stale && !newerFile && <small role="alert">{nonePassed ? 'No passing cases.' : 'Some checks failed or were skipped.'} Review the original report.</small>}
        {clean && <label><input type="checkbox" disabled={pendingFile || checking}
          checked={!!report && 'confirmed' in report && report.confirmed && !pendingFile}
          onChange={event => change(report, {result, confirmed:event.target.checked})}/>
          I checked this report matches the task and current files.</label>}
      </>}
    </section>
  )
}
