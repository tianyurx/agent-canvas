import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ChevronDown, CircleAlert, ListChecks, RefreshCw, X } from 'lucide-react'
import type { HandoffRoute } from './handoffPreferences'
import { useLanguage } from './teamLanguage'
import { chatLanguage } from './CanvasComposer'
import { profiles } from './profileData'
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
const statesZh: typeof states = {
  missing: ['未找到', '请检查目标聊天的项目设置和用户设置，或改用手动的替代办法。'],
  project: ['缺少项目条目', '用户设置或其他位置无法确认锁文件里的项目条目。'],
  unknown: ['未确认', '请到目标应用里检查读不出来或只读到一部分的来源，然后刷新。'],
  conflict: ['证据互相冲突', '请检查这个项目实际用的是哪些设置和哪个版本的文件。'],
  disabled: ['发现禁用规则', '启用这个工具之前，请先检查项目限制和账号规则。'],
  cached: ['只有缓存', '请检查上级插件是否已启用并已加载。'],
  installed: ['只有安装记录', '请检查这个插件是否已为目标项目启用。'],
  different: ['SKILL.md 不同', '依赖相同的说明之前，请先对照两个文件。文件有差异，不一定和下一步有关。'],
  match: ['SKILL.md 一致', '检查过的主文件一致。参考文件和脚本需要另外检查。'],
  found: ['找到条目', '请在目标应用里确认所选账号、项目信任和实际权限。'],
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
  const l = useLanguage()
  return <div className="hc-files">
    {(['source', 'target'] as const).map(side => {
      const { path, order } = pair[side]
      const expression = orderExpression(order)
      return <div key={side}>
        <span>{side === 'source' ? l('Source', '来源') : l('Destination', '目标')}</span>
        {expression && <strong>{expression}</strong>}
        <code>{path}{expression && ':' + order?.line}</code>
      </div>
    })}
  </div>
}

export function HandoffTools({ request, from, to, preview, pending, action, brief, setGate, addRule }: Props) {
  const l = useLanguage()
  const zh = useSyncExternalStore(profiles.subscribe, chatLanguage)
  const label = zh ? statesZh : states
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
      setError(l('Could not verify this route. Refresh the sessions and check the workspace again.', '无法核实这条路径。请刷新聊天，再检查一次工作区。'))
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
  return <section className="hc-tools" aria-label={l('Destination tools', '目标聊天的工具')}>
    <div className="hc-top">
      <button className="hc-trigger" type="button" aria-controls={region} aria-expanded={open} disabled={pending} onClick={() => {
        if (!open) void inspect()
        setOpen(!open)
      }}>
        <ListChecks size={15} aria-hidden="true" />
        <strong>{l('Check tools', '检查工具')}</strong><span>{host[to]}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <span role="status" className={count || warning || error ? 'hc-warning' : ''}>
        {busy ? l('Checking…', '正在检查…') : error ? l('Unavailable', '不可用') : report ?
          count ? l(count + ' to review', count + ' 项待查看') : warning ? l('Partial check', '只检查了一部分') : visible.length ? l(visible.length + ' compared', '已对比 ' + visible.length + ' 项') : l('No requirements found', '没有发现要求')
          : preview ? l('Sample check', '示例检查') : l('Optional · local only', '可选 · 只在本机进行')}
      </span>
      {open && <button type="button" className="hc-refresh" aria-label={l('Check tools again', '再次检查工具')} disabled={pending || busy} onClick={() => void inspect()}>
        <RefreshCw size={13} aria-hidden="true" />
      </button>}
    </div>
    {affected && <div className="hc-impact">
      <strong role="alert"><CircleAlert size={14} aria-hidden="true" />{l('The final order check may give a different result', '“最后一个”的判断结果可能不同')}</strong>
      <p>{error ? l('The last check found different rules. Refresh failed. Verify both files manually.', '上次检查发现两边规则不同，这次刷新失败了。请手动核对两个文件。') :
        l('The source and destination may pick different orders as “last”. Check which rule the brief should use.', '来源和目标对“最后一个”可能按不同的顺序判断。请确认交接说明该用哪条规则。')}</p>
      {conflicts.map(row => <details key={keyFor(row)}>
        <summary>{l('Compare rules', '对比规则')} · {row.name}</summary>
        <SkillFiles pair={row.skill} />
        <p>{l('Rule summaries only. Verify the lines and which files each app loads.', '这里只是规则摘要。请核对具体行，以及两个应用各自加载哪些文件。')}</p>
        {suggestion && !brief.includes(suggestion) && <div className="hc-suggestion">
          <p>{suggestion}</p>
          <button type="button" className="toolbar-button" disabled={pending} onClick={() => addRule(suggestion)}>{l('Add source rule to brief', '把来源的规则加入交接说明')}</button>
        </div>}
      </details>)}
      <label><input type="checkbox" checked={reviewed} disabled={pending} onChange={e => setReviewed(e.target.checked)}/>{l('I checked the ordering rule in this brief', '我已检查过这份交接说明里的顺序规则')}</label>
    </div>}
    <div id={region} hidden={!open}>
      {error && <p className="hc-warning" role="alert">{error}</p>}
      {report && <div className="hc-result">
        <p>{preview ? l('Sample data. ', '示例数据。') : ''}{l(`Recent ${host[from]} calls and the target’s APM lockfile are checked against local settings. Confirm access in ${host[to]}. The check installs nothing and keeps your draft unchanged.`, `会用本机设置核对 ${host[from]} 最近的调用和目标聊天的 APM 锁文件。请在 ${host[to]} 里确认访问权限。检查不会安装任何东西，也不会改动你的草稿。`)}</p>
        {visible.length===0 && !absent.length && <p>{l('No matching calls or lockfile requirements were identified. Check any other tools the task needs.', '没有找到对应的调用或锁文件要求。请自己检查任务还需要哪些其他工具。')}</p>}
        {visible.map(row => <div key={keyFor(row)} className="hc-item">
          <details>
            <summary>
              <span className="hc-kind">{kind[row.kind]}</span>
              <strong>{row.name}</strong>
              <span className={needsAttention(row) ? 'hc-warning' : 'hc-info'}>{needsAttention(row) && <CircleAlert size={12} aria-hidden="true" />}{label[row.status][0]}</span>
              <ChevronDown size={13} aria-hidden="true" />
            </summary>
            <p>{[row.observed && l('Source call recorded', '记录到来源的调用'), row.expected && l('Target lockfile', '目标的锁文件'), !row.observed && !row.expected && l('Added for review', '已加入待查看')].filter(Boolean).join(' · ')}</p>
            {row.skill ? <>
              <SkillFiles pair={row.skill} />
              {differsOnOrder(row.skill) && <p className="hc-warning">{l('Check how each file defines the last order if that affects your next step.', '如果这会影响下一步，请看两个文件各自怎么定义“最后一个”。')}</p>}
            </> : row.sources.length > 0 && <code>{row.sources.join(' · ')}</code>}
            <p>{label[row.status][1]}</p>
          </details>
          {!row.observed && !row.expected && <button type="button" className="hc-refresh" aria-label={l('Remove ' + row.name + ' from review', '从待查看中移除 ' + row.name)} onClick={() => remove(keyFor(row))}><X size={13} /></button>}
        </div>)}
        {absent.map(key => <div className="hc-item" key={key}>
          <p className="hc-warning">{l(key.slice(key.indexOf(':')+1) + ' is no longer in this result.', '结果里已经没有 ' + key.slice(key.indexOf(':')+1) + '。')}</p>
          <button type="button" className="hc-refresh" aria-label={l('Dismiss missing selection', '忽略已不存在的选择')} onClick={() => remove(key)}><X size={13}/></button>
        </div>)}
        {available.length > 0 && <select aria-label={l('Add a source tool to review', '加入一个来源工具来检查')} value="" disabled={pending} onChange={event => {
          if (event.currentTarget.value) setExtras([...extras, event.currentTarget.value])
        }}><option value="">{l('+ Check another source tool', '+ 再检查一个来源工具')}</option>
          {available.map(r => <option value={keyFor(r)} key={keyFor(r)}>{kind[r.kind]} · {r.name}</option>)}
        </select>}
        <div className="hc-coverage">
          <span>{report.history === 'unavailable' ? l('Source history unavailable', '来源历史不可用') : report.history === 'partial' ? l('Earlier activity excluded', '更早的活动未检查') : l('Recent activity checked', '已检查最近的活动')}</span>
          <span>{zh ? ({read:'已检查 APM 锁文件',absent:'没有 APM 锁文件',partial:'APM 锁文件只读到一部分',unavailable:'APM 锁文件读不出来，或不支持'})[report.lock] : ({read:'APM lock checked',absent:'No APM lock',partial:'Partial APM lock',unavailable:'APM lock unreadable or unsupported'})[report.lock]}</span>
          {report.truncated && <span className="hc-warning">{l('Result limit reached', '已达到结果数量上限')}</span>}
        </div>
        {report.issues.length > 0 && <details className="hc-issues"><summary>{l('Incomplete sources', '没读完整的来源')} ({report.issues.length})</summary><code>{report.issues.join(' · ')}</code></details>}
      </div>}
    </div>
  </section>
}
