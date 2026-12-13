import { useState, useSyncExternalStore } from 'react'
import { comparisons, insights, modelLabel, report, taskLabel, type Sample } from './canvasInsights.ts'
import { planNote, priorityLabels, type PlanRecord } from './taskKinds.ts'
import './canvasInsights.css'

function FeedbackReport({ text }: { text: string }) {
  const [consent, setConsent] = useState(false)
  const [status, setStatus] = useState('')
  async function copy(share = false) {
    if (!consent) return
    setConsent(false)
    try {
      if (share) {
        try {
          await navigator.share({ text })
          setStatus('Handed off to your share sheet. Receipt is unconfirmed.')
        } catch { setStatus('Sharing canceled or unavailable.') }
        return
      }
      await navigator.clipboard.writeText(text)
      setStatus('Copied to your clipboard. Nothing sent. Paste it into feedback if you choose.')
    } catch {
      setStatus('Clipboard unavailable. You can select the preview and copy it manually.')
    }
  }
  return <details className="ci-share" onToggle={event => {
    if (!event.currentTarget.open) { setConsent(false); setStatus('') }
  }}>
    <summary>Would you share a report to help improve Canvas?</summary>
    <p>Optional. This report covers all tracked task types. It contains only the grouped ranges below. No messages, file names, accounts, IDs or individual turns. Canvas sends nothing automatically.</p>
    <pre>{text}</pre>
    <label><input type="checkbox" checked={consent} onChange={e => { setConsent(e.target.checked); setStatus('') }} />
      I agree to use this report for voluntary feedback.</label>
    <button type="button" onClick={()=>void copy()} disabled={!consent}>Copy report</button>
    {typeof navigator.share === 'function' && <button type="button" onClick={()=>void copy(true)} disabled={!consent}>Choose where to share…</button>}
    <span role="status">{status}</span>
  </details>
}

function measurement(metric: { value: number; count: number } | null, usd = false) {
  if (!metric) return '—'
  const amount = usd ? metric.value > 0 && metric.value < 0.0001 ? '<$0.0001' : '$' + metric.value.toFixed(4) : Math.round(metric.value)
  return amount + ' (' + metric.count + ')'
}

type Planned = Sample & { plan: PlanRecord }
const reworkTips: Record<PlanRecord['task'], string> = {
  code: 'Give the next agent a failing test and a concrete example of the expected result.',
  debug: 'Include a minimal reproduction and the first failing check.',
  review: 'Ask the reviewer to cite the changed lines and show how to reproduce each finding.',
  design: 'List the constraints and ask for alternatives with explicit tradeoffs.',
  writing: 'Give the intended audience and one example of the desired style.',
  analysis: 'Ask for the assumptions and an independent check of the result.',
  general: 'State the deliverable and one test it must pass.',
}

function followUp(row: Planned) {
  if (row.outcome === 'unconfirmed') return 'Check the original client for progress before trying again.'
  if (row.outcome === 'stopped') return 'Check for partial work before restarting.'
  if (row.outcome === 'notSent') return 'Review the connection and access before the next attempt.'
  if (row.check === 'rework') return reworkTips[row.plan.task]
  if (row.check === 'accepted') return 'Compare time and cost on another task with the same acceptance criteria.'
  return 'Check the result against the task requirements.'
}

function RunNotes({ rows }: { rows: Sample[] }) {
  const planned = rows.filter((row): row is Planned => !!row.plan).slice(0, 5)
  if (!planned.length) return null
  const labels = { replied:'Unrated', stopped:'Stopped', unconfirmed:'Unconfirmed', notSent:'Not sent' }
  return <details className="ci-share">
    <summary>Run notes</summary>
    <p>Latest planned attempts on this device, newest first. Notes stay out of assistant prompts and feedback reports.</p>
    {planned.map((row, i) => <div key={i}>
      <strong>{taskLabel(row)} · {modelLabel(row)} · {row.check === 'accepted' ? 'Accepted'
        : row.check === 'rework' ? 'Rework' : labels[row.outcome]}</strong>
      <p>{priorityLabels[row.plan.priority]} · {row.seconds ? row.seconds + 's' : '<1s'} · {planNote(row.plan)}</p>
      <p>{followUp(row)}</p>
    </div>)}
  </details>
}

export function CanvasInsights({ preview }: { preview: boolean }) {
  const { enabled, rows, error } = useSyncExternalStore(insights.subscribe, insights.read)
  const [category, setCategory] = useState('all')
  const selected = rows.filter(row => category === 'all' || row.category === category)
  const recent = selected.filter(row => row.outcome === 'replied').slice(0, 5)
  const groups = comparisons(selected)
  const text = report(rows, preview)
  return <div className="canvas-insights">
    {preview && <strong className="ci-demo">Demo · Simulated data only. Resets on reload.</strong>}
    <div className="ci-line">
      <label><input type="checkbox" checked={enabled} disabled={!!error}
        onChange={e => { insights.enable(e.target.checked); setCategory('all') }} />
        Track model performance on this device</label>
      {(enabled || error) && <button type="button" onClick={() => { insights.purge(); setCategory('all') }}>Clear saved data</button>}
    </div>
    <p>Local tracking is on by default. Canvas keeps up to 120 attempts with model, effort, task type, routing decisions, time, tokens, reported and estimated cost, outcome and ratings. No conversation text or automatic sharing.</p>
    <p>{preview ? 'Turn tracking off to clear these samples until you reload.' : 'Turning tracking off clears the history and remembers only your off setting. Clear saved data keeps your current setting.'}</p>
    {error && <p role="alert">{error}</p>}
    {enabled && !rows.length && <p role="status">Your next Canvas turns will appear here.</p>}
    {enabled && rows.length > 0 && <>
      <div className="ci-line">
        <strong>Performance · {selected.length} attempts</strong>
        <select aria-label="Filter performance by task" value={category} onChange={e => setCategory(e.target.value)}>
          <option value="all">All tasks</option><option value="chat">Chat</option>
          <option value="assistant">Assistant</option><option value="forward">Forward</option>
        </select>
      </div>
      {selected.length ? <div className="ci-table"><table>
        <thead><tr><th>Model · effort · task</th><th>Replies / tries</th><th>Median</th><th>Accepted / rated</th></tr></thead>
        <tbody>{groups.map(s => <tr key={s.name}>
          <td>{s.name}</td><td>{s.replies} / {s.attempts}</td>
          <td>{s.median === null ? '—' : s.median === 0 ? '<1s' : s.median + 's'}</td>
          <td>{s.accepted + s.rework ? s.accepted + ' / ' + (s.accepted + s.rework) : '—'}</td>
        </tr>)}</tbody>
      </table></div> : <p>No attempts in this category.</p>}
      <p>Median time covers replies only. Compare similar tasks. * Requested or default model, unconfirmed. “other” groups unrecognized names. Effort falls back to the request.</p>
      {groups.length > 0 && <details className="ci-share">
        <summary>Tokens &amp; cost per reply · local only</summary>
        <p>Averages with observed reply counts in parentheses. Missing values are excluded. Clients count cached input differently. Client costs and API estimates are separate and may differ from your bill.</p>
        <div className="ci-table"><table>
          <thead><tr><th>Model · effort · task</th><th>Input</th><th>Output</th><th>Client USD</th><th>Est. USD</th></tr></thead>
          <tbody>{groups.map(({ name, usage }) => <tr key={name}>
            <td>{name}</td><td>{measurement(usage.input)}</td><td>{measurement(usage.output)}</td>
            <td>{measurement(usage.costUsd, true)}</td><td>{measurement(usage.estimate, true)}</td>
          </tr>)}</tbody>
        </table></div>
      </details>}
      {recent.length > 0 && <div className="ci-ratings">
        <strong>Rate recent replies · newest first</strong>
        {recent.map((row, i) => <div className="ci-line" key={i} role="group" aria-label={'Reply ' + (i + 1)}>
          <span>{modelLabel(row)} · {taskLabel(row)} · {row.seconds ? row.seconds + 's' : '<1s'}</span>
          <div>
            <button type="button" aria-pressed={row.check === 'accepted'} onClick={() => insights.rate(row, 'accepted')}>Accepted</button>
            <button type="button" aria-pressed={row.check === 'rework'} onClick={() => insights.rate(row, 'rework')}>Rework</button>
            <button type="button" disabled={!row.check} onClick={() => insights.rate(row, null)}>Clear</button>
          </div>
        </div>)}
      </div>}
      <RunNotes rows={selected} />
    </>}
    {enabled && rows.length > 0 ? <FeedbackReport key={text} text={text} /> :
      <p>Would you share grouped results to help improve Canvas? Once you have data, you can preview and copy a report. Sharing is optional.</p>}
  </div>
}
