import { useId, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ChevronDown, CircleAlert, ListChecks, RefreshCw, X } from 'lucide-react'
import type { HandoffRoute } from './handoffPreferences'
import { checksFinalOrder, ruleSuggestion, differsOnOrder, orderExpression, type SkillPair } from './handoffRules'
import './handoffTools.css'

type Host = 'claude' | 'codex'
type Kind = 'mcp' | 'skill' | 'plugin'
type Evidence = { kind: Kind; name: string; observed: boolean; expected: boolean; status: keyof typeof states; sources: string[]; skill?: SkillPair }
type Report = {
  from: Host; to: Host; history: 'read' | 'partial' | 'unavailable'; lock: 'read' | 'absent' | 'partial' | 'unavailable'
  issues: string[]; truncated: boolean; rows: Evidence[]
}
type Route = { route: HandoffRoute; source: string; sourceRevision: string; target?: string; targetRevision?: string }
export type ReviewGate = 'checking' | 'review' | 'ready'
type Props = {
  request: Route; from: Host; to: Host; preview: boolean; pending: boolean
  action: string; brief: string; setGate: (gate: ReviewGate) => void; addRule: (rule: string) => void
}

const host = { claude: 'Claude Code', codex: 'Codex' }
const kind = { mcp: 'MCP', skill: 'Skill', plugin: 'Plugin' }
const states = {
  missing: ['Not found', 'Check the target’s project and user settings or use a manual alternative.'],
  project: ['Project entry missing', 'A user setting or other location cannot confirm the project entry in the lockfile.'],
  unknown: ['Unconfirmed', 'Check unreadable or partial sources in the target app and refresh.'],
  conflict: ['Conflicting evidence', 'Check which settings and file versions apply to this project.'],
  disabled: ['Disable rule found', 'Check project restrictions and account policy before enabling this tool.'],
  cached: ['Cache only', 'Check whether the parent plugin is enabled and loaded.'],
  installed: ['Install record only', 'Check whether the plugin is enabled for the target project.'],
  different: ['Different SKILL.md', 'Check both files before relying on the same instructions. File differences may be unrelated to the next step.'],
  match: ['Matching SKILL.md', 'The checked main files agree. Check reference files and scripts separately.'],
  found: ['Entry found', 'Verify the selected account, project trust and effective permissions in the target.'],
}
const keyFor = (r: Evidence) => r.kind + ':' + r.name
const needsAttention = (r: Evidence) => r.status !== 'match' && r.status !== 'found'

function sample(from: Host, to: Host, route: HandoffRoute): Report {
  const config = to === 'codex' ? './.codex/config.toml' : './.mcp.json'
  const skill = to === 'codex' ? './.agents/skills' : './.claude/skills'
  return { from, to, lock: 'read', history: 'read', issues: [], truncated: false, rows: [
    {kind:'mcp',name:'issues',observed:true,expected:true,status:'missing',sources:[]},
    {kind:'skill',name:'release-notes',observed:true,expected:false,status:route === 'another' ? 'different' : 'match',sources:[skill],
      skill: route === 'another' ? {
        source: { path: (from === 'claude' ? './.claude/skills' : './.agents/skills') + '/release-notes/SKILL.md', order: {line: 8, direction: 'max', field: 'sequence_no'} },
        target: { path: skill + '/release-notes/SKILL.md', order: {line: 12, direction: 'max', field: 'order_id'} },
      } : undefined },
    {kind:'mcp',name:'design',observed:false,expected:true,status:'found',sources:[config]},
    {kind:'plugin',name:'project-tools@studio',observed:false,expected:false,status:'disabled',sources:[to==='codex' ? '$CODEX_HOME/config.toml' : './.claude/settings.json']},
  ] }
}

function SkillFiles({ pair }: { pair: SkillPair }) {
  return <div className="hc-files">
    {(['source', 'target'] as const).map(side => {
      const { path, order } = pair[side]
      const expression = orderExpression(order)
      return <div key={side}>
        <span>{side === 'source' ? 'Source' : 'Destination'}</span>
        {expression && <strong>{expression}</strong>}
        <code>{path}{expression && ':' + order?.line}</code>
      </div>
    })}
  </div>
}

export function HandoffTools({ request, from, to, preview, pending, action, brief, setGate, addRule }: Props) {
  const region = useId()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState('')
  const [extras, setExtras] = useState<string[]>([])
  const inFlight = useRef(false)
  const [reviewed, setReviewed] = useState(false)
  const [retryConflict, setRetryConflict] = useState(false)
  async function inspect() {
    if (inFlight.current || pending) return
    inFlight.current = true
    setBusy(true)
    setReviewed(false)
    if (conflicts.length) setRetryConflict(true)
    setReport(null)
    setError('')
    try {
      const next = preview ? sample(from, to, request.route) : await invoke<Report>('check_handoff_tools', { request })
      if (next.from !== from || next.to !== to) throw Error('Changed route')
      setReport(next)
      setRetryConflict(false)
    } catch {
      setError('Could not verify this route. Refresh the sessions and check the workspace again.')
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }

  const rows = report?.rows ?? []
  const visible = rows.filter(r => r.observed || r.expected || extras.includes(keyFor(r)))
  const available = rows.filter(r => !r.observed && !r.expected && !extras.includes(keyFor(r)))
    .sort((a, b) => keyFor(a).localeCompare(keyFor(b)))
  const absent = extras.filter(key => !rows.some(r => keyFor(r) === key))
  const conflicts = visible.filter((r): r is Evidence & {skill: SkillPair} =>
    r.kind === 'skill' && r.status === 'different' && differsOnOrder(r.skill))
  const affected = checksFinalOrder(action) && (conflicts.length > 0 || retryConflict && !!error)
  const suggestion = conflicts.length === 1 ? ruleSuggestion(action, conflicts[0].skill) : null
  const gate = busy ? 'checking' : affected && !reviewed ? 'review' : 'ready'
  // The composer keys this component by both endpoint IDs and revisions.
  useLayoutEffect(() => setReviewed(false), [brief, extras, report])
  useLayoutEffect(() => {
    setGate(gate)
    return () => setGate('ready')
  }, [gate, setGate])
  const count = visible.filter(needsAttention).length + absent.length
  const warning = !!report && (report.history === 'unavailable' || report.truncated || report.issues.length > 0 ||
    report.lock === 'partial' || report.lock === 'unavailable')
  function remove(key: string) { setExtras(extras.filter(old => old !== key)) }
  return <section className="hc-tools" aria-label="Destination tools">
    <div className="hc-top">
      <button className="hc-trigger" type="button" aria-controls={region} aria-expanded={open} disabled={pending} onClick={() => {
        if (!open) void inspect()
        setOpen(!open)
      }}>
        <ListChecks size={15} aria-hidden="true" />
        <strong>Check tools</strong><span>{host[to]}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <span role="status" className={count || warning || error ? 'hc-warning' : ''}>
        {busy ? 'Checking…' : error ? 'Unavailable' : report ?
          count ? count + ' to review' : warning ? 'Partial check' : visible.length ? visible.length + ' compared' : 'No requirements found'
          : preview ? 'Sample check' : 'Optional · local only'}
      </span>
      {open && <button type="button" className="hc-refresh" aria-label="Check tools again" disabled={pending || busy} onClick={() => void inspect()}>
        <RefreshCw size={13} aria-hidden="true" />
      </button>}
    </div>
    {affected && <div className="hc-impact">
      <strong role="alert"><CircleAlert size={14} aria-hidden="true" />The final order check may give a different result</strong>
      <p>{error ? 'The last check found different rules. Refresh failed. Verify both files manually.' :
        'The source and destination may pick different orders as “last”. Check which rule the brief should use.'}</p>
      {conflicts.map(row => <details key={keyFor(row)}>
        <summary>Compare rules · {row.name}</summary>
        <SkillFiles pair={row.skill} />
        <p>Rule summaries only. Verify the lines and which files each app loads.</p>
        {suggestion && !brief.includes(suggestion) && <div className="hc-suggestion">
          <p>{suggestion}</p>
          <button type="button" className="toolbar-button" disabled={pending} onClick={() => addRule(suggestion)}>Add source rule to brief</button>
        </div>}
      </details>)}
      <label><input type="checkbox" checked={reviewed} disabled={pending} onChange={e => setReviewed(e.target.checked)}/>I checked the ordering rule in this brief</label>
    </div>}
    <div id={region} hidden={!open}>
      {error && <p className="hc-warning" role="alert">{error}</p>}
      {report && <div className="hc-result">
        <p>{preview ? 'Sample data. ' : ''}Recent {host[from]} calls and the target’s APM lockfile are checked against local settings. Confirm access in {host[to]}. The check installs nothing and keeps your draft unchanged.</p>
        {visible.length===0 && !absent.length && <p>No matching calls or lockfile requirements were identified. Check any other tools the task needs.</p>}
        {visible.map(row => <div key={keyFor(row)} className="hc-item">
          <details>
            <summary>
              <span className="hc-kind">{kind[row.kind]}</span>
              <strong>{row.name}</strong>
              <span className={needsAttention(row) ? 'hc-warning' : 'hc-info'}>{needsAttention(row) && <CircleAlert size={12} aria-hidden="true" />}{states[row.status][0]}</span>
              <ChevronDown size={13} aria-hidden="true" />
            </summary>
            <p>{[row.observed && 'Source call recorded', row.expected && 'Target lockfile', !row.observed && !row.expected && 'Added for review'].filter(Boolean).join(' · ')}</p>
            {row.skill ? <>
              <SkillFiles pair={row.skill} />
              {differsOnOrder(row.skill) && <p className="hc-warning">Check how each file defines the last order if that affects your next step.</p>}
            </> : row.sources.length > 0 && <code>{row.sources.join(' · ')}</code>}
            <p>{states[row.status][1]}</p>
          </details>
          {!row.observed && !row.expected && <button type="button" className="hc-refresh" aria-label={'Remove ' + row.name + ' from review'} onClick={() => remove(keyFor(row))}><X size={13} /></button>}
        </div>)}
        {absent.map(key => <div className="hc-item" key={key}>
          <p className="hc-warning">{key.slice(key.indexOf(':')+1)} is no longer in this result.</p>
          <button type="button" className="hc-refresh" aria-label="Dismiss missing selection" onClick={() => remove(key)}><X size={13}/></button>
        </div>)}
        {available.length > 0 && <select aria-label="Add a source tool to review" value="" disabled={pending} onChange={event => {
          if (event.currentTarget.value) setExtras([...extras, event.currentTarget.value])
        }}><option value="">+ Check another source tool</option>
          {available.map(r => <option value={keyFor(r)} key={keyFor(r)}>{kind[r.kind]} · {r.name}</option>)}
        </select>}
        <div className="hc-coverage">
          <span>{report.history === 'unavailable' ? 'Source history unavailable' : report.history === 'partial' ? 'Earlier activity excluded' : 'Recent activity checked'}</span>
          <span>{({read:'APM lock checked',absent:'No APM lock',partial:'Partial APM lock',unavailable:'APM lock unreadable or unsupported'})[report.lock]}</span>
          {report.truncated && <span className="hc-warning">Result limit reached</span>}
        </div>
        {report.issues.length > 0 && <details className="hc-issues"><summary>Incomplete sources ({report.issues.length})</summary><code>{report.issues.join(' · ')}</code></details>}
      </div>}
    </div>
  </section>
}
