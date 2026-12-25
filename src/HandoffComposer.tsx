import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { simulateImport, simulateReceipt } from './demo'
import { invoke } from '@tauri-apps/api/core'
import { ArrowLeftRight, ArrowRight, ArrowUpRight, Clipboard, FileText, GitBranch, Search, Settings2, Terminal, Workflow, X } from 'lucide-react'
import { CodexImport, previewState, type ImportPreview, type ImportState, type PreviousImport } from './CodexImport'
import { demoCheckpoint, type Checkpoint } from './CodexContinue'
import { HandoffPreferencesPanel } from './HandoffPreferencesPanel'
import { handoffMessage } from './handoffMessages'
import { readHandoffPreferences, recommended, saveHandoffPreferences, type HandoffPreferences, type HandoffRoute } from './handoffPreferences'
import { noteCopy, noteKeys, noteSections, type HandoffNotes, type NoteKey } from './handoffNotes'
import { pendingRoute, revision, type RouteReview } from './handoffs'
import type { Agent, Handoff, Space } from './types'
import { HandoffTools, type ReviewGate } from './HandoffTools'
import type { DeskDraft } from './DeskDrafts'
import { HandoffRuleChange, type RuleStatus } from './RuleChangePanel'
import { appendBlock, emptyRule, fitsBudget, hasRuleContent, hasRuleSection, removeBlock, replaceBlock, ruleBlock,
  ruleIssues, ruleText, type RuleFields } from './handoffRuleChange'
import { chatLanguage } from './CanvasComposer'
import { profiles } from './profileData'
import './handoffComposer.css'

// Rule-change notes are bound to the target they were written for and live
// only in this dialog. They are never saved or sent anywhere by themselves.
type RuleNotes = { fields: RuleFields; target: string; label: string; inserted: string | null }
const noRule: RuleNotes = { fields: emptyRule, target: '', label: '', inserted: null }

type Props = {
  source: Agent | null
  agents: Agent[]
  spaces: Space[]
  records: Handoff[]
  excerpt: string
  // A draft a chat saved through the desk tools. It only fills the form: the person still reviews and starts the handoff.
  draft?: DeskDraft
  preview: boolean
  onClose: () => void
  onRevealImport: (sid: string) => Promise<void>
  onPrepare: (targetId: string, draft: string, review: RouteReview) => Promise<void>
}

function eligible(agent: Agent | null | undefined, space: Space | undefined) {
  return agent?.kind === 'session' && !agent.stale && !agent.history && agent.status !== 'archived'
    && space?.source.toLowerCase() === 'conductor'
}

type Provider = 'Claude' | 'Codex'

function chatProvider(value: string | undefined): Provider | null {
  switch (value?.trim().toLowerCase()) {
    case 'claude': return 'Claude'
    case 'codex': return 'Codex'
    default: return null
  }
}

function routeFor(route: HandoffRoute, provider: Provider | null): HandoffRoute {
  if (route === 'import') return provider === 'Claude' ? route : 'another'
  if (route === 'same') return provider ? route : 'another'
  return 'another'
}

function shortId(value: string) {
  const id = value.startsWith('s:') ? value.slice(2) : value
  return id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id
}

function routeLabel(agent?: Agent | null, space?: Space) {
  return [agent?.provider, space?.project, space?.name, space?.branch, agent && shortId(agent.id)].filter(Boolean).join(' · ')
}

// Demo checkpoints, like demo imports, disappear with this page.
const demoHistory = new Map<string, PreviousImport>()
function demoPrevious(id: string) {
  if (location.hash === '#checkpoint' && !demoHistory.has(id)) {
    const session = simulateImport(id)
    const turn = 'demo-interrupted-turn'
    simulateReceipt(session, { status: 'interrupted', turn, answer: null })
    demoHistory.set(id, { status: 'interrupted', session, turn, checkpoint: demoCheckpoint() })
  }
  return demoHistory.get(id)
}

function clearCheckpoint(state: ImportState, turn: string): ImportState {
  if (state.status !== 'done' || !state.checkpoint) return state
  return { ...state, checkpoint: undefined, receipt: undefined, previous: { status: 'interrupted', turn } }
}

export function HandoffComposer({ source, agents, spaces, records, excerpt, draft, preview, onClose, onRevealImport, onPrepare }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)
  const importAttempted = useRef(false)
  const defaultPreviewed = useRef(false)
  const [preferences, setPreferences] = useState(() => readHandoffPreferences(preview))
  const [editPreferences, setEditPreferences] = useState(false)
  const [preferencesIssue, setPreferencesIssue] = useState('')
  const [route, setRoute] = useState(() => routeFor(preferences.route, chatProvider(source?.provider)))
  const [importState, setImportState] = useState<ImportState>({ status: 'loading' })
  const [importApproved, setImportApproved] = useState(false)
  const [rememberImport, setRememberImport] = useState(false)
  const [switchWatch, setSwitchWatch] = useState<{id: string; from: Provider; to: Provider} | null>(null)
  const [revealIssue, setRevealIssue] = useState('')
  const [switchError, setSwitchError] = useState('')
  const [query, setQuery] = useState('')
  const [targetId, setTargetId] = useState(draft?.target ?? '')
  // The excerpt belongs to the source revision that was open when this draft began.
  const [original] = useState(() => revision(source ?? undefined, preview))
  const [from, setFrom] = useState(() => ({ revision: original, label: routeLabel(source, spaces.find(s => s.id === source?.space)) }))
  const [to, setTo] = useState(() => {
    const found = draft && agents.find(agent => agent.id === draft.target)
    return { revision: revision(found, preview), label: routeLabel(found, spaces.find(s => s.id === found?.space)) }
  })
  const [approval, setApproval] = useState('')
  const [reviewGate, setReviewGate] = useState<ReviewGate>('ready')
  const [goal, setGoal] = useState('')
  const [nextAction, setNextAction] = useState('')
  const [notes, setNotes] = useState<HandoffNotes>({})
  const [includedExcerpt, setIncludedExcerpt] = useState(() => preferences.includeExcerpt ? excerpt.trim() : '')
  const [customBrief, setCustomBrief] = useState<string | null>(() => !draft ? null : [
    draft.goal && `${chatLanguage() ? '任务目标' : 'Task goal'}\n${draft.goal}`,
    draft.nextAction && `${chatLanguage() ? '下一步' : 'Next action'}\n${draft.nextAction}`,
    ...noteSections(draft, chatLanguage()),
    draft.brief,
  ].filter(Boolean).join('\n\n'))
  // A chat wrote the draft, so it needs the same explicit check as an edited brief before the final step.
  const [excerptReview, setExcerptReview] = useState<'original' | 'removed' | 'pending' | 'checked'>(draft ? 'pending' : 'original')
  const [pending, setPending] = useState(false)
  const [continuing, setContinuing] = useState(false)
  const [error, setError] = useState('')
  const zh = useSyncExternalStore(profiles.subscribe, chatLanguage)
  const [rule, setRule] = useState<RuleNotes>(noRule)
  const l = (en: string, cn: string) => zh ? cn : en

  function lockContinuation(busy: boolean) {
    submitting.current = busy
    setPending(busy)
    setContinuing(busy)
  }

  function updateCheckpoint(turn: string, checkpoint?: Checkpoint) {
    if (importState.status !== 'done' || !importState.session) return
    if (preview) demoHistory.set(importState.id, {status:'interrupted', session:importState.session, turn, checkpoint})
    setImportState(checkpoint ? { ...importState, checkpoint } : clearCheckpoint(importState, turn))
  }

  useEffect(() => {
    if (pending || importState.status !== 'done' || !importState.checkpoint) return
    const turn = importState.previous?.turn ?? importState.receipt?.turn
    if (!turn) return
    // Unmount the form to discard its draft and release any unused review.
    const timer = window.setTimeout(() => setImportState(current => current === importState ? clearCheckpoint(current, turn) : current),
      Math.max(0, importState.checkpoint.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [pending, importState])

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    search.current?.focus()
    return () => { if (element.open) element.close() }
  }, [])

  const bySpace = new Map(spaces.map(space => [space.id, space]))
  const currentSource = source ? agents.find(agent => agent.id === source.id) : undefined
  const sourceSpace = source ? bySpace.get(source.space) : undefined
  const sourceAvailable = eligible(currentSource, currentSource && bySpace.get(currentSource.space))
  const provider = chatProvider(currentSource?.provider)
  const otherProvider = provider === 'Claude' ? 'Codex' : provider === 'Codex' ? 'Claude' : null
  const watch = switchWatch?.id === currentSource?.id ? switchWatch : null
  const switched = Boolean(watch && sourceAvailable && (preview || provider === watch.to))
  const switchFrom = watch?.from ?? provider
  const switchTo = watch?.to ?? otherProvider
  const sameChat = route === 'same'
  const importing = route === 'import'
  const importAvailable = Boolean(sourceAvailable && currentSource && provider === 'Claude')
  const approvalSaved = importState.status === 'review' && Boolean(importState.details.home)
    && importState.details.home === preferences.approvedHome
  const canImport = importAvailable && importState.status === 'review' && importState.id === currentSource?.id
    && (importApproved || approvalSaved) && !pending
  const showImportRoute = provider === 'Claude' || importing
  const candidates = agents.flatMap(agent => {
    const space = bySpace.get(agent.space)
    if (!space || !eligible(agent, space) || agent.id === source?.id) return []
    return [{ agent, space }]
  })
  const chosen = candidates.find(item => item.agent.id === targetId)
  const sourceRevision = revision(currentSource, preview)
  const targetRevision = revision(chosen?.agent, preview)
  const canUseExcerpt = original === sourceRevision && !!original && excerptReview === 'original'
  const missing = !sourceRevision || Boolean(chosen && !targetRevision)
  const fromChanged = from.revision !== sourceRevision
  const toChanged = Boolean(chosen && to.revision !== targetRevision)
  const changed = fromChanged || toChanged
  const prior = pendingRoute(records, source?.id ?? '', targetId)
  const needsApproval = !!prior.key && approval !== prior.key
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = candidates.filter(({ agent, space }) => {
    const searchable = [agent.title, agent.provider, space.name, space.project, space.branch, space.repoLabel, agent.id].join(' ').toLowerCase()
    return terms.every(term => searchable.includes(term))
  })
  const detailLines = source ? [
    `${l('Handoff from', '交接来源')}${zh ? '：' : ': '}${source.title}`,
    sourceSpace?.name && `${l('Workspace', '工作区')}${zh ? '：' : ': '}${sourceSpace.name}`,
    sourceSpace?.project && `${l('Project', '项目')}${zh ? '：' : ': '}${sourceSpace.project}`,
    sourceSpace?.branch && `${l('Branch', '分支')}${zh ? '：' : ': '}${sourceSpace.branch}`,
  ].filter(Boolean).join('\n') : ''
  const ruleHas = hasRuleContent(rule.fields)
  const ruleForeign = rule.target !== '' && rule.target !== targetId && (ruleHas || rule.inserted !== null)
  const ruleCurrent = ruleBlock(rule.fields, zh)
  const brief = customBrief ?? [
    detailLines,
    goal.trim() && `${l('Task goal', '任务目标')}\n${goal.trim()}`,
    nextAction.trim() && `${l('Next action', '下一步')}\n${nextAction.trim()}`,
    ...noteSections(notes, zh),
    canUseExcerpt && includedExcerpt && `${l('Recent excerpt', '最近摘录')}\n${includedExcerpt}`,
    // Notes written for another target never enter a field-built brief.
    !ruleForeign && rule.inserted,
  ].filter(Boolean).join('\n\n')
  const rulePresent = rule.inserted !== null && (customBrief === null ? !ruleForeign : customBrief.includes(rule.inserted))
  const ruleStatus: RuleStatus = rulePresent ? (rule.inserted === ruleCurrent ? 'current' : 'stale')
    : hasRuleSection(brief) ? (rule.inserted !== null && customBrief !== null ? 'edited' : 'other') : 'none'
  const ruleProblems = ruleIssues(rule.fields, zh)
  const ruleAdded = appendBlock(brief, ruleCurrent)
  const ruleUpdated = ruleStatus === 'stale' && rule.inserted !== null ? replaceBlock(brief, rule.inserted, ruleCurrent) : null
  const ruleRemoved = rulePresent && customBrief !== null && rule.inserted !== null ? removeBlock(customBrief, rule.inserted) : null
  const canAddRule = !!chosen && !ruleForeign && ruleHas && !ruleProblems.length && ruleStatus === 'none' && fitsBudget(ruleAdded)
  const canUpdateRule = !ruleForeign && !ruleProblems.length && ruleUpdated !== null && fitsBudget(ruleUpdated)
  const ruleOverBudget = ruleHas && !ruleProblems.length && (ruleStatus === 'none' ? !fitsBudget(ruleAdded)
    : ruleUpdated !== null ? !fitsBudget(ruleUpdated) : rulePresent && !fitsBudget(brief))
  // An edited copy still counts as carried over until the user clears or keeps it.
  const ruleForeignInBrief = ruleForeign && (rulePresent || (customBrief !== null && rule.inserted !== null && !!customBrief.trim()))
  const ruleBlocked = ruleForeignInBrief || (rulePresent && (ruleStatus === 'stale' || !fitsBudget(brief)))
  const hasTask = customBrief === null ? goal.trim() || nextAction.trim() || (canUseExcerpt && includedExcerpt)
    : customBrief.trim() && customBrief.trim() !== detailLines.trim()
  const ready = Boolean(sourceAvailable && chosen && hasTask && !pending && !missing && !changed && !needsApproval && excerptReview !== 'pending' && reviewGate === 'ready' && !ruleBlocked)

  function editBrief(next: string) {
    setCustomBrief(next)
    if (excerptReview === 'checked') setExcerptReview('pending')
  }

  const note = (key: NoteKey) => <label key={key}>{noteCopy(zh)[key].heading}
    <textarea value={notes[key] ?? ''} rows={2} placeholder={noteCopy(zh)[key].placeholder}
      onChange={(event) => setNotes({ ...notes, [key]: event.target.value })} />
  </label>

  const ruleChange = <HandoffRuleChange zh={zh} fields={rule.fields} pending={pending || !sourceAvailable} status={ruleStatus}
    issues={ruleProblems} needsTarget={!chosen} overBudget={ruleOverBudget}
    foreign={ruleForeign ? { label: rule.label, inBrief: ruleForeignInBrief } : null}
    canAdd={canAddRule} canUpdate={canUpdateRule} canRemove={rulePresent && (customBrief === null || ruleRemoved !== null)}
    setField={(key, value) => setRule(r => r.target ? { ...r, fields: { ...r.fields, [key]: value } }
      : { ...r, fields: { ...r.fields, [key]: value }, target: targetId, label: chosen ? routeLabel(chosen.agent, chosen.space) : '' })}
    add={() => {
      if (!canAddRule || !chosen) return
      if (customBrief !== null) editBrief(ruleAdded)
      setRule({ ...rule, target: targetId, label: routeLabel(chosen.agent, chosen.space), inserted: ruleCurrent })
    }}
    update={() => {
      if (!canUpdateRule || ruleUpdated === null) return
      if (customBrief !== null) editBrief(ruleUpdated)
      setRule({ ...rule, inserted: ruleCurrent })
    }}
    remove={() => {
      if (customBrief !== null) {
        if (ruleRemoved === null) return
        editBrief(ruleRemoved)
      }
      setRule({ ...rule, inserted: null })
    }}
    canClear={!ruleForeignInBrief || ruleRemoved !== null}
    clear={() => {
      if (ruleRemoved !== null) editBrief(ruleRemoved)
      setRule(noRule)
    }}
    // Keeping notes for a new target never re-adds them to a field-built brief;
    // text already in an edited brief stays exactly as the user left it.
    keep={() => setRule({ ...rule, target: targetId, inserted: customBrief === null ? null : rule.inserted,
      label: chosen ? routeLabel(chosen.agent, chosen.space) : '' })} />

  const recipient = route === 'another' ? chatProvider(chosen?.agent.provider) : otherProvider
  const canCheck = currentSource && sourceAvailable && provider && recipient && sourceRevision &&
    (route === 'another' ? chosen && !changed && targetRevision : !watch && (!importing || importState.status !== 'done'))
  const toolCheck = canCheck ? <HandoffTools
    key={JSON.stringify([route,currentSource.id,sourceRevision,chosen?.agent.id,targetRevision])}
    from={provider === 'Claude' ? 'claude' : 'codex'} to={recipient === 'Claude' ? 'claude' : 'codex'}
    action={route === 'another' ? customBrief ?? (nextAction.trim() || goal) : ''}
    brief={brief} setGate={setReviewGate} addRule={rule => {
      if (customBrief === null) setNextAction([nextAction.trimEnd(), rule].filter(Boolean).join('\n'))
      else {
        setCustomBrief(customBrief.trimEnd() + '\n' + rule)
        if (excerptReview === 'checked') setExcerptReview('pending')
      }
    }}
    preview={preview} pending={pending} request={{ route, source: currentSource.id, sourceRevision,
      ...(route === 'another' ? { target: chosen?.agent.id, targetRevision } : {}) }} /> : null

  function reviewRoute() {
    setFrom({ revision: sourceRevision, label: routeLabel(currentSource, sourceSpace) })
    setTo({ revision: targetRevision, label: routeLabel(chosen?.agent, chosen?.space) })
    if (excerptReview === 'checked') setExcerptReview('pending')
    if (fromChanged) setIncludedExcerpt('')
    setApproval('')
    setError('')
  }

  useEffect(() => {
    if (route === 'import' && importAvailable && !defaultPreviewed.current) void previewImport()
  }, [route, importAvailable])

  function savePreferences(next: HandoffPreferences) {
    try {
      saveHandoffPreferences(preview, next)
      setPreferences(next)
      setPreferencesIssue('')
      return true
    } catch {
      setPreferencesIssue(l('Could not save handoff preferences on this device.', '无法在这台设备上保存交接偏好。'))
      return false
    }
  }

  function applyDefaults(values: Pick<HandoffPreferences, 'route' | 'includeExcerpt'>) {
    if (!savePreferences({ ...preferences, ...values, configured: true })) return
    setEditPreferences(false)
    if (!preferences.configured && route === 'another' && !targetId && !goal && !nextAction && customBrief === null && !includedExcerpt) {
      setRoute(routeFor(values.route, provider))
      setIncludedExcerpt(values.includeExcerpt ? excerpt.trim() : '')
    }
  }

  function revokeApproval() {
    if (!savePreferences({ ...preferences, approvedHome: '' })) return
    setImportApproved(false)
    setRememberImport(false)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (route !== 'another' || !ready || !chosen || submitting.current) return
    submitting.current = true
    setPending(true)
    setError('')
    try {
      await onPrepare(chosen.agent.id, brief, { sourceRevision, targetRevision, acknowledged: prior.key })
    } catch (cause) {
      submitting.current = false
      setPending(false)
      setError(handoffMessage(cause instanceof Error ? cause.message : String(cause), zh))
    }
  }

  async function startSwitch() {
    if (!sourceAvailable || !currentSource || !provider || !otherProvider || submitting.current || switched) return
    const baseline = { id: currentSource.id, from: provider, to: otherProvider } as const
    setSwitchError('')
    setSwitchWatch(null)
    if (preview) {
      setSwitchWatch(baseline)
      return
    }
    submitting.current = true
    setPending(true)
    try {
      await invoke<string>('handoff', { id: baseline.id, text: '' })
      setSwitchWatch(baseline)
    } catch (cause) {
      setSwitchError(handoffMessage(cause instanceof Error ? cause.message : String(cause), zh))
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  function importError(cause: unknown) {
    // A later successful review cannot validate the excerpt from when this dialog opened.
    // Keep edits intact. Only a field-built brief can drop its excerpt automatically.
    setExcerptReview(customBrief === null ? 'removed' : 'pending')
    setIncludedExcerpt('')
    setTargetId('')
    setApproval('')
    setQuery('')
    setError('')
    // A failed recheck cannot prove an earlier submission created no thread.
    setImportState({ status: 'error', stage: importAttempted.current ? 'import' : 'preview',
      message: handoffMessage(cause instanceof Error ? cause.message : String(cause), zh) })
  }

  async function previewImport() {
    if (!importAvailable || !currentSource || submitting.current) return
    defaultPreviewed.current = true
    setRoute('import')
    if (importState.status === 'done') return
    setImportApproved(false)
    setRememberImport(false)
    setImportState({ status: 'loading' })
    submitting.current = true
    setPending(true)
    try {
      const id = currentSource.id
      const details = preview
        ? { workspace: `/demo/workspaces/${sourceSpace?.name ?? 'sample'}`, home: '/demo/.codex', bytes: 32_768, revision: 'demo',
            checkout: { branch: sourceSpace?.branch || 'main', commit:'79c31c39acb09577d7ceac6d608ab4254887eb20', index:true },
            previous: demoPrevious(id) }
        : await invoke<ImportPreview>('codex_import_preview', { id })
      setImportState(previewState(id, source?.title, details))
    } catch (cause) {
      importError(cause)
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  async function importTranscript() {
    if (!canImport || importState.status !== 'review' || submitting.current) return
    const { id, details } = importState
    importAttempted.current = true
    submitting.current = true
    setPending(true)
    try {
      const session = preview
        ? simulateImport(id)
        : await invoke<string>('codex_import', { id, revision: details.revision })
      setImportState({ status: 'done', id, details, session, title: source?.title })
      if (rememberImport && details.home) savePreferences({ ...preferences, approvedHome: details.home })
    } catch (cause) {
      setImportApproved(false)
      setRememberImport(false)
      importError(cause)
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  async function showImport() {
    if (importState.status !== 'done' || !importState.session || submitting.current) return
    submitting.current = true
    setPending(true)
    setRevealIssue('')
    try {
      await onRevealImport(importState.session)
    } catch (cause) {
      setRevealIssue(handoffMessage(cause instanceof Error ? cause.message : String(cause), zh))
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  return <dialog ref={dialog} className="handoff-composer" aria-labelledby="handoff-composer-title" aria-describedby="handoff-composer-description"
    onCancel={(event) => { event.preventDefault(); if (!submitting.current) onClose() }}>
    <form className="handoff-form" onSubmit={submit}>
      <header className="handoff-header">
        <div className="handoff-mark"><Workflow size={21} aria-hidden="true" /></div>
        <div><h2 id="handoff-composer-title">{l('Draft handoff', '起草交接')}</h2><p id="handoff-composer-description">{l('Choose where to continue this work.', '选择在哪里继续这项工作。')}</p></div>
        <button type="button" className="icon-button handoff-settings-button" aria-label={l('Handoff preferences', '交接偏好')} title={l('Handoff preferences', '交接偏好')}
          aria-controls="handoff-preferences" aria-expanded={editPreferences} disabled={pending}
          onClick={() => setEditPreferences(!editPreferences)}><Settings2 size={17} /></button>
        <button type="button" className="icon-button" aria-label={l('Close handoff', '关闭交接')} disabled={pending} onClick={onClose}><X size={18} /></button>
      </header>
      <div className="handoff-body">
        {!preferences.configured && !editPreferences && <div className="handoff-setup">
          <span>{l('Set defaults for future handoffs.', '为以后的交接设置默认选项。')}</span>
          <div>
            <button type="button" className="toolbar-button" disabled={pending}
              onClick={() => applyDefaults(recommended)}>{l('Use recommended defaults', '使用推荐默认值')}</button>
            <button type="button" className="toolbar-button" disabled={pending} onClick={() => setEditPreferences(true)}>{l('Customize', '自定义')}</button>
          </div>
        </div>}
        {editPreferences && <HandoffPreferencesPanel l={l} settings={preferences} pending={pending} close={() => setEditPreferences(false)} save={applyDefaults} revoke={revokeApproval} />}
        {preferencesIssue && <p className="handoff-problem" role="alert">{preferencesIssue}</p>}
        <div className={`handoff-route-options${showImportRoute ? ' has-import' : ''}`} role="group" aria-label={l('Handoff route', '交接方式')}>
          <button type="button" aria-label={l('Another chat', '另一个聊天')} aria-pressed={route === 'another'} disabled={pending} onClick={() => setRoute('another')}>
            <ArrowUpRight size={14} aria-hidden="true" /><span><strong>{l('Another chat', '另一个聊天')}</strong><small>{l('Prepare a brief', '准备交接说明')}</small></span>
          </button>
          <button type="button" aria-label={l('Same chat', '同一个聊天')} aria-pressed={sameChat} disabled={pending || (!provider && !sameChat)} onClick={() => setRoute('same')}>
            <ArrowLeftRight size={14} aria-hidden="true" /><span><strong>{l('Same chat', '同一个聊天')}</strong><small>{l('Switch between Claude and Codex', '在 Claude 和 Codex 之间切换')}</small></span>
          </button>
          {showImportRoute && <button type="button" aria-label="Codex CLI" aria-pressed={importing}
            disabled={pending || !importAvailable} onClick={() => void previewImport()}>
            <Terminal size={14} aria-hidden="true" /><span><strong>Codex CLI</strong><small>{importState.status === 'done' ? l('View import', '查看导入结果') : l('Import the transcript', '导入对话记录')}</small></span>
          </button>}
        </div>
        {!sourceAvailable && <p className="handoff-problem" role="alert">{l('The source session is unavailable. Close this draft and select an active Conductor session.', '来源聊天不可用。请关闭这份草稿，再选择一个正在使用的 Conductor 聊天。')}</p>}
        {(sameChat || importing) && toolCheck}
        {importing ? <>
          {sourceAvailable && !importAvailable && importState.status !== 'done' &&
            <p className="handoff-problem" role="alert">{l('This route requires a Claude session.', '这种方式需要来源是 Claude 聊天。')}</p>}
          <CodexImport title={source?.title} state={importState} preview={preview} available={importAvailable} approved={importApproved}
            approvalSaved={approvalSaved} remember={rememberImport} setRemember={setRememberImport}
            lock={lockContinuation} onCheckpoint={updateCheckpoint} onReceipt={(session, receipt) => {
              if (preview) {
                simulateReceipt(session, receipt)
                if (importState.status === 'done' && demoHistory.has(importState.id)) {
                  demoHistory.set(importState.id, {session, turn:receipt.turn ?? undefined,
                    status:receipt.status === 'interrupted' ? 'interrupted' : 'replied'})
                }
              }
              setImportState(current => current.status === 'done' && current.session === session
                ? { ...current, receipt, checkpoint: undefined, previous: undefined } : current)
            }}
            pending={pending} setApproved={setImportApproved} revoke={revokeApproval} reload={() => void previewImport()} />
        </> : sameChat ? <section className="handoff-switch" aria-label={l('Switch agent in the same chat', '在同一个聊天里切换 agent')}>
          <div className="handoff-switch-header">
            <div>
              <h3>{source?.title || l('Source unavailable', '来源聊天不可用')}</h3>
              {source && <p>{sourceSpace?.name && `${sourceSpace.name} · `}{shortId(source.id)}</p>}
            </div>
            {switchFrom && switchTo && <div className="handoff-switch-providers">
              <span>{switchFrom}</span><ArrowRight size={14} aria-hidden="true" /><span>{switchTo}</span>
            </div>}
          </div>
          <ol className="handoff-switch-steps">
            <li>{l('Open this chat in Conductor and verify its title.', '在 Conductor 里打开这个聊天，确认标题。')}</li>
            <li>{zh ? <>在同一个聊天的模型选择器里选 <strong>{switchTo ?? '另一个 agent'}</strong>。</> : <>Choose <strong>{switchTo ?? 'the other agent'}</strong> from the model picker in the same chat.</>}</li>
          </ol>
          <p className="handoff-switch-version">{l('Requires Conductor 0.104.1 or later.', '需要 Conductor 0.104.1 或更高版本。')}</p>
          {watch && sourceAvailable && <div className={`handoff-switch-status${switched ? ' is-observed' : ''}`} role="status">
            <strong>{switched ? (preview ? l('Simulated provider change', '模拟的提供方切换') : l('Provider change observed', '已看到提供方切换')) : l('Watching this chat', '正在观察这个聊天')}</strong>
            <p>{switched ? `${watch.from} → ${watch.to} · ${preview ? l('Demo metadata', '演示数据') : l('Conductor provider metadata', 'Conductor 提供方信息')}`
              : l(`Waiting for Conductor to report ${watch.to} for this chat.`, `正在等 Conductor 报告这个聊天已切换到 ${watch.to}。`)}</p>
          </div>}
        </section> : <>
        <div className="handoff-route" aria-label={l('Handoff route', '交接方式')}>
          <div><span>{l('From', '来自')}</span><strong>{source?.title || l('Source unavailable', '来源聊天不可用')}</strong>
            {sourceSpace && <small>{routeLabel(source, sourceSpace)}</small>}
          </div>
          <ArrowRight size={17} aria-hidden="true" />
          <div><span>{l('To', '发往')}</span><strong>{chosen?.agent.title || l('Choose a target', '请选择目标聊天')}</strong>
            {chosen && <small>{routeLabel(chosen.agent, chosen.space)}</small>}
          </div>
        </div>
        {excerptReview === 'removed' && <p>{l('Automatic excerpts are off for this draft. Include only text you have checked.', '这份草稿不会自动加入摘录。只加入你已检查过的文字。')}</p>}
        {draft && (() => {
          const who = draft.by && !draft.by.startsWith('p:') ? agents.find(agent => agent.id === draft.by)?.title || shortId(draft.by)
            : l('a chat that did not identify itself', '没有表明身份的聊天') + (draft.by ? ` (${draft.by.slice(2, 10)})` : '')
          const when = new Date(draft.at).toLocaleString(zh ? 'zh-CN' : 'en-US')
          return <p className="handoff-cross">{l(`Written by ${who} on ${when}. Check every line before you continue.`, `由 ${who} 于 ${when} 撰写。继续之前请逐行检查。`)}</p>
        })()}
        {targetId && !chosen && <p className="handoff-problem" role="alert">{l('That target is unavailable. Choose another session.', '这个目标聊天不可用。请另选一个聊天。')}</p>}
        {sourceAvailable && (missing ? <p className="handoff-problem" role="alert">{l('Cannot verify the session route. Refresh before copying.', '无法确认聊天路径。请先刷新，再复制。')}</p>
          : changed ? <div className="handoff-check" role="alert">
            <strong>{l('Session details changed. Verify the updated route above.', '聊天信息已变化。请核对上方更新后的路径。')}</strong>
            {fromChanged && <span>{l('Previous source', '之前的来源聊天')} · {from.label}. {customBrief !== null
              ? l('Your edited brief is unchanged. Check it for old context before continuing.', '你改过的交接说明没有变。继续之前，请检查里面有没有旧内容。')
              : l('The previous excerpt is excluded.', '之前的摘录已移除。')}</span>}
            {toChanged && <span>{l('Previous target', '之前的目标聊天')} · {to.label}</span>}
            <button type="button" className="toolbar-button" disabled={pending} onClick={reviewRoute}>{l('Use updated route', '使用更新后的路径')}</button>
          </div> : chosen && prior.key && <div className="handoff-check">
            <strong>{l('Earlier handoffs to this session', '之前发往这个聊天的交接')}</strong>
            <span>{zh ? `${prior.drafts} 条等待发出 · ${prior.posted} 条等待回复。请先看看目标聊天，避免重复做事。` : `${prior.drafts} awaiting a post · ${prior.posted} awaiting a reply. Check the target to avoid repeating work.`}</span>
            <label><input type="checkbox" checked={!needsApproval} disabled={pending}
              onChange={e => setApproval(e.target.checked ? prior.key : '')} /> {l('Prepare a separate handoff', '另外准备一份交接')}</label>
          </div>)}
        {chosen && chosen.space.id !== sourceSpace?.id && <p className="handoff-cross">{l('Different workspaces · Only the brief is copied. Check that the target has the required files and changes.', '工作区不同 · 只会复制交接说明。请确认目标聊天有需要的文件和改动。')}</p>}
        {toolCheck}
        <div className="handoff-columns">
          <fieldset className="handoff-targets" disabled={pending || !sourceAvailable}>
            <legend>{l('Target session', '目标聊天')}</legend>
            <div className="handoff-search">
              <Search size={14} aria-hidden="true" />
              <input ref={search} type="search" value={query} aria-label={l('Search target sessions', '搜索目标聊天')} placeholder={l('Search sessions, workspaces or branches', '搜索聊天、工作区或分支')}
                onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }}
                onChange={(event) => setQuery(event.target.value)} />
            </div>
            <div className="handoff-options">
              {matches.map(({ agent, space }) => <label className="handoff-target" key={agent.id}>
                <input type="radio" name="handoff-target" value={agent.id} checked={targetId === agent.id}
                  onChange={() => { setTargetId(agent.id); setError(''); setApproval('')
                    if (excerptReview === 'checked') setExcerptReview('pending')
                    setTo({ revision: revision(agent, preview), label: routeLabel(agent, space) }) }} />
                <span><strong>{agent.title || l('Untitled session', '未命名聊天')}</strong>
                  <small><span>{space.name}{space.branch && ' / ' + space.branch}</span><span>{agent.provider}</span><code title={agent.id}>{shortId(agent.id)}</code></small>
                </span>
              </label>)}
              {!matches.length && <p className="handoff-none">{candidates.length ? l('No sessions match your search.', '没有符合搜索的聊天。') : l('No other Conductor sessions are available.', '没有其他可用的 Conductor 聊天。')}</p>}
            </div>
          </fieldset>
          <div className="handoff-draft">
            <fieldset className="handoff-fields" disabled={pending || customBrief !== null || !sourceAvailable}>
              <legend className="handoff-visually-hidden">{l('Brief fields', '交接说明的内容')}</legend>
              <label>{l('Task goal', '任务目标')}
                <textarea value={goal} rows={2} placeholder={l('What is the intended outcome?', '想达成什么结果？')} onChange={(event) => setGoal(event.target.value)} />
              </label>
              <label>{l('Next action', '下一步')}
                <textarea value={nextAction} rows={2} placeholder={l('What should the target do next?', '目标聊天接下来该做什么？')} onChange={(event) => setNextAction(event.target.value)} />
              </label>
              {note('decisions')}
              <details className="handoff-notes">
                <summary>{l('Dead ends and checks (optional)', '走不通的路和验证方法（可选）')}</summary>
                {noteKeys.filter(key => key !== 'decisions').map(note)}
              </details>
              {canUseExcerpt && (excerpt.trim() || includedExcerpt) && <button className="toolbar-button handoff-excerpt" type="button"
                onClick={() => setIncludedExcerpt(includedExcerpt ? '' : excerpt.trim())}>
                <FileText size={13} />{includedExcerpt ? l('Remove excerpt', '移除摘录') : l('Add recent excerpt', '加入最近摘录')}
              </button>}
            </fieldset>
            {ruleChange}
            <div className="handoff-preview-label">
              <label htmlFor="handoff-brief">{l('Handoff brief', '交接说明')}</label>
              {customBrief !== null && <button type="button" disabled={pending} onClick={() => {
                setCustomBrief(null)
                if (excerptReview !== 'original') setExcerptReview('removed')
              }}>{l('Rebuild from fields', '按填写内容重新生成')}</button>}
            </div>
            <textarea id="handoff-brief" className="handoff-preview" rows={5} value={brief}
              disabled={pending || !sourceAvailable} onChange={(event) => {
                setCustomBrief(event.target.value)
                if (excerptReview === 'checked') setExcerptReview('pending')
              }} />
            {(excerptReview === 'pending' || excerptReview === 'checked') && <div className="handoff-check">
              <span>{l('Your edited brief may include text from an unverified transcript.', '你改过的交接说明可能含有未经核实的对话内容。')}</span>
              <label><input type="checkbox" checked={excerptReview === 'checked'} disabled={pending || !chosen || changed || missing}
                onChange={e => setExcerptReview(e.target.checked ? 'checked' : 'pending')} /> {l('I checked this brief for the selected recipient', '我已针对所选的接收方检查过这份交接说明')}</label>
            </div>}
          </div>
        </div>
        </>}
      </div>
      <footer className="handoff-footer">
        <div className="handoff-transfer-info">
          {importing && importState.status === 'done'
            ? <p role={revealIssue ? 'alert' : undefined}>{revealIssue || (importState.session
              ? l('Showing this link enables Standalone sessions.', '显示这个链接会打开筛选里的 Standalone sessions（独立聊天）。') : l('No verified session to show. No new import was created.', '没有可显示的已核实聊天。没有创建新的导入。'))}</p>
            : importing && importState.status === 'error' ? <p>{importState.stage === 'preview'
              ? l('No import requested. Check the source chat before sharing any text.', '没有发起导入。分享任何文字之前，请先检查来源聊天。')
              : l('Check Codex history before retrying. A thread may already exist.', '重试之前请先查看 Codex 历史。可能已经创建了一个对话。')}</p>
            : importing ? <p>{preview ? l('This route uses a simulated Codex session.', '这种方式使用模拟的 Codex 聊天。') : l('After import, review a first message here or resume in Terminal.', '导入后，可在这里查看第一条消息，也可以在终端里继续。')}</p>
          : sameChat ? <>
            <p>{preview ? l('Simulation changes the provider display here only.', '仅为模拟，只会改变这里显示的提供方。') : l('This action opens the current chat. Check for replies and work results in Conductor.', '这会打开当前聊天。请在 Conductor 里查看回复和工作结果。')}</p>
            {switchError && <p className="handoff-problem" role="alert">{switchError}</p>}
          </> : <>
          <p><GitBranch size={13} aria-hidden="true" /> {zh ? <>Agent Canvas 会加一行 <code>[UAC:…]</code>，用来发现你何时把交接说明发到目标聊天。</> : <>Agent Canvas adds a <code>[UAC:…]</code> line to detect when you post the brief in the target chat.</>}</p>
          <p>{preview ? l('Demo mode simulates copying and opening the target.', '演示模式只模拟复制和打开目标聊天。') : l('This copies the brief, replacing your clipboard, and opens the chat in Conductor. Nothing is sent: review the chat, then paste and send.', '这会复制交接说明（会替换剪贴板里的内容），并在 Conductor 里打开聊天。不会发送任何内容：请先看一下聊天，再粘贴并发送。')}</p>
          {!chosen && <p className="handoff-problem">{l('Choose a target chat to continue.', '请先选择目标聊天，才能继续。')}</p>}
          {reviewGate === 'review' && <p className="handoff-problem">{l('Review the ordering rule in Check tools before continuing.', '继续之前，请先在“检查工具”里看一下顺序规则。')}</p>}
          {ruleBlocked && <p className="handoff-problem">{ruleText(zh).blocked}</p>}
          {chosen && (!hasTask || changed || missing || needsApproval) && <p className="handoff-problem">
            {missing ? l('Session verification unavailable.', '无法核实聊天。') : changed ? l('Review the changed route above.', '请查看上方变化后的路径。') : needsApproval ? l('Check the earlier handoffs above.', '请先看上方之前的交接。') : l('Add a goal, next action or brief to continue.', '请填写任务目标、下一步或交接说明，才能继续。')}
          </p>}
          {error && <p className="handoff-problem" role="alert">{error}</p>}
          </>}
        </div>
        <div className="handoff-actions">
          <button type="button" className="toolbar-button" disabled={pending} onClick={onClose}>
            {importing && importState.status === 'done' ? l('Done', '完成') : l('Cancel', '取消')}
          </button>
          {importing && importState.status === 'error' && importState.stage === 'preview' && sourceAvailable && candidates.length > 0 &&
            <button className="handoff-button" type="button" disabled={pending} onClick={() => setRoute('another')}>
              <FileText size={14} />{customBrief === null ? l('Write a brief', '写交接说明') : l('Review edited brief', '查看改过的交接说明')}
            </button>}
          {importing && importState.status === 'done' && importState.session
            ? <button className="handoff-button" type="button" disabled={pending} onClick={() => void showImport()}>
              <Workflow size={14} />{pending && !continuing ? l('Finding import…', '正在查找导入结果…') : l('Show on canvas', '在画布上显示')}
            </button>
            : importing ? importState.status === 'review' && <button className="handoff-button" type="button" disabled={!canImport}
            onClick={() => void importTranscript()}><Terminal size={14} aria-hidden="true" />
            {pending ? l('Importing…', '正在导入…') : preview ? l('Simulate import', '模拟导入') : l('Import into Codex', '导入到 Codex')}
          </button> : sameChat ? <button className="handoff-button" type="button" disabled={!sourceAvailable || !provider || pending || switched}
            onClick={() => void startSwitch()}><ArrowUpRight size={15} aria-hidden="true" />
            {pending ? l('Opening…', '正在打开…') : preview ? l('Simulate provider switch', '模拟切换提供方') : l('Open this chat in Conductor', '在 Conductor 里打开这个聊天')}
          </button> : <button className="handoff-button" type="submit" disabled={!ready}>
            {preview ? <Clipboard size={14} /> : <ArrowUpRight size={15} />}
            {pending ? l('Preparing…', '正在准备…') : preview ? l('Simulate handoff', '模拟交接') : l('Copy and open target', '复制并打开目标聊天')}
          </button>}
        </div>
      </footer>
    </form>
  </dialog>
}
