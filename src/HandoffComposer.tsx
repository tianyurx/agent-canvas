import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { simulateImport, simulateReceipt } from './demo'
import { invoke } from '@tauri-apps/api/core'
import { ArrowLeftRight, ArrowRight, ArrowUpRight, Clipboard, FileText, GitBranch, Search, Settings2, Terminal, Workflow, X } from 'lucide-react'
import { CodexImport, previewState, type ImportPreview, type ImportState, type PreviousImport } from './CodexImport'
import { demoCheckpoint, type Checkpoint } from './CodexContinue'
import { HandoffPreferencesPanel } from './HandoffPreferencesPanel'
import { readHandoffPreferences, recommended, saveHandoffPreferences, type HandoffPreferences, type HandoffRoute } from './handoffPreferences'
import { pendingRoute, revision, type RouteReview } from './handoffs'
import type { Agent, Handoff, Space } from './types'
import { HandoffTools, type ReviewGate } from './HandoffTools'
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

export function HandoffComposer({ source, agents, spaces, records, excerpt, preview, onClose, onRevealImport, onPrepare }: Props) {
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
  const [targetId, setTargetId] = useState('')
  // The excerpt belongs to the source revision that was open when this draft began.
  const [original] = useState(() => revision(source ?? undefined, preview))
  const [from, setFrom] = useState(() => ({ revision: original, label: routeLabel(source, spaces.find(s => s.id === source?.space)) }))
  const [to, setTo] = useState({ revision: '', label: '' })
  const [approval, setApproval] = useState('')
  const [reviewGate, setReviewGate] = useState<ReviewGate>('ready')
  const [goal, setGoal] = useState('')
  const [nextAction, setNextAction] = useState('')
  const [includedExcerpt, setIncludedExcerpt] = useState(() => preferences.includeExcerpt ? excerpt.trim() : '')
  const [customBrief, setCustomBrief] = useState<string | null>(null)
  const [excerptReview, setExcerptReview] = useState<'original' | 'removed' | 'pending' | 'checked'>('original')
  const [pending, setPending] = useState(false)
  const [continuing, setContinuing] = useState(false)
  const [error, setError] = useState('')
  const zh = useSyncExternalStore(profiles.subscribe, chatLanguage)
  const [rule, setRule] = useState<RuleNotes>(noRule)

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
    `Handoff from: ${source.title}`,
    sourceSpace?.name && `Workspace: ${sourceSpace.name}`,
    sourceSpace?.project && `Project: ${sourceSpace.project}`,
    sourceSpace?.branch && `Branch: ${sourceSpace.branch}`,
  ].filter(Boolean).join('\n') : ''
  const ruleHas = hasRuleContent(rule.fields)
  const ruleForeign = rule.target !== '' && rule.target !== targetId && (ruleHas || rule.inserted !== null)
  const ruleCurrent = ruleBlock(rule.fields, zh)
  const brief = customBrief ?? [
    detailLines,
    goal.trim() && `Task goal\n${goal.trim()}`,
    nextAction.trim() && `Next action\n${nextAction.trim()}`,
    canUseExcerpt && includedExcerpt && `Recent excerpt\n${includedExcerpt}`,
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
      setPreferencesIssue('Could not save handoff preferences on this device.')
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
      setError(cause instanceof Error ? cause.message : String(cause))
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
      setSwitchError(cause instanceof Error ? cause.message : String(cause))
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
      message: cause instanceof Error ? cause.message : String(cause) })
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
      setRevealIssue(cause instanceof Error ? cause.message : String(cause))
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
        <div><h2 id="handoff-composer-title">Draft handoff</h2><p id="handoff-composer-description">Choose where to continue this work.</p></div>
        <button type="button" className="icon-button handoff-settings-button" aria-label="Handoff preferences" title="Handoff preferences"
          aria-controls="handoff-preferences" aria-expanded={editPreferences} disabled={pending}
          onClick={() => setEditPreferences(!editPreferences)}><Settings2 size={17} /></button>
        <button type="button" className="icon-button" aria-label="Close handoff" disabled={pending} onClick={onClose}><X size={18} /></button>
      </header>
      <div className="handoff-body">
        {!preferences.configured && !editPreferences && <div className="handoff-setup">
          <span>Set defaults for future handoffs.</span>
          <div>
            <button type="button" className="toolbar-button" disabled={pending}
              onClick={() => applyDefaults(recommended)}>Use recommended defaults</button>
            <button type="button" className="toolbar-button" disabled={pending} onClick={() => setEditPreferences(true)}>Customize</button>
          </div>
        </div>}
        {editPreferences && <HandoffPreferencesPanel settings={preferences} pending={pending} close={() => setEditPreferences(false)} save={applyDefaults} revoke={revokeApproval} />}
        {preferencesIssue && <p className="handoff-problem" role="alert">{preferencesIssue}</p>}
        <div className={`handoff-route-options${showImportRoute ? ' has-import' : ''}`} role="group" aria-label="Handoff route">
          <button type="button" aria-label="Another chat" aria-pressed={route === 'another'} disabled={pending} onClick={() => setRoute('another')}>
            <ArrowUpRight size={14} aria-hidden="true" /><span><strong>Another chat</strong><small>Prepare a brief</small></span>
          </button>
          <button type="button" aria-label="Same chat" aria-pressed={sameChat} disabled={pending || (!provider && !sameChat)} onClick={() => setRoute('same')}>
            <ArrowLeftRight size={14} aria-hidden="true" /><span><strong>Same chat</strong><small>Switch between Claude and Codex</small></span>
          </button>
          {showImportRoute && <button type="button" aria-label="Codex CLI" aria-pressed={importing}
            disabled={pending || !importAvailable} onClick={() => void previewImport()}>
            <Terminal size={14} aria-hidden="true" /><span><strong>Codex CLI</strong><small>{importState.status === 'done' ? 'View import' : 'Import the transcript'}</small></span>
          </button>}
        </div>
        {!sourceAvailable && <p className="handoff-problem" role="alert">The source session is unavailable. Close this draft and select an active Conductor session.</p>}
        {(sameChat || importing) && toolCheck}
        {importing ? <>
          {sourceAvailable && !importAvailable && importState.status !== 'done' &&
            <p className="handoff-problem" role="alert">This route requires a Claude session.</p>}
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
        </> : sameChat ? <section className="handoff-switch" aria-label="Switch agent in the same chat">
          <div className="handoff-switch-header">
            <div>
              <h3>{source?.title || 'Source unavailable'}</h3>
              {source && <p>{sourceSpace?.name && `${sourceSpace.name} · `}{shortId(source.id)}</p>}
            </div>
            {switchFrom && switchTo && <div className="handoff-switch-providers">
              <span>{switchFrom}</span><ArrowRight size={14} aria-hidden="true" /><span>{switchTo}</span>
            </div>}
          </div>
          <ol className="handoff-switch-steps">
            <li>Open this chat in Conductor and verify its title.</li>
            <li>Choose <strong>{switchTo ?? 'the other agent'}</strong> from the model picker in the same chat.</li>
          </ol>
          <p className="handoff-switch-version">Requires Conductor 0.104.1 or later.</p>
          {watch && sourceAvailable && <div className={`handoff-switch-status${switched ? ' is-observed' : ''}`} role="status">
            <strong>{switched ? (preview ? 'Simulated provider change' : 'Provider change observed') : 'Watching this chat'}</strong>
            <p>{switched ? `${watch.from} → ${watch.to} · ${preview ? 'Demo metadata' : 'Conductor provider metadata'}`
              : `Waiting for Conductor to report ${watch.to} for this chat.`}</p>
          </div>}
        </section> : <>
        <div className="handoff-route" aria-label="Handoff route">
          <div><span>From</span><strong>{source?.title || 'Source unavailable'}</strong>
            {sourceSpace && <small>{routeLabel(source, sourceSpace)}</small>}
          </div>
          <ArrowRight size={17} aria-hidden="true" />
          <div><span>To</span><strong>{chosen?.agent.title || 'Choose a target'}</strong>
            {chosen && <small>{routeLabel(chosen.agent, chosen.space)}</small>}
          </div>
        </div>
        {excerptReview === 'removed' && <p>Automatic excerpts are off for this draft. Include only text you have checked.</p>}
        {targetId && !chosen && <p className="handoff-problem" role="alert">That target is unavailable. Choose another session.</p>}
        {sourceAvailable && (missing ? <p className="handoff-problem" role="alert">Cannot verify the session route. Refresh before copying.</p>
          : changed ? <div className="handoff-check" role="alert">
            <strong>Session details changed. Verify the updated route above.</strong>
            {fromChanged && <span>Previous source · {from.label}. {customBrief !== null
              ? 'Your edited brief is unchanged. Check it for old context before continuing.'
              : 'The previous excerpt is excluded.'}</span>}
            {toChanged && <span>Previous target · {to.label}</span>}
            <button type="button" className="toolbar-button" disabled={pending} onClick={reviewRoute}>Use updated route</button>
          </div> : chosen && prior.key && <div className="handoff-check">
            <strong>Earlier handoffs to this session</strong>
            <span>{prior.drafts} awaiting a post · {prior.posted} awaiting a reply. Check the target to avoid repeating work.</span>
            <label><input type="checkbox" checked={!needsApproval} disabled={pending}
              onChange={e => setApproval(e.target.checked ? prior.key : '')} /> Prepare a separate handoff</label>
          </div>)}
        {chosen && chosen.space.id !== sourceSpace?.id && <p className="handoff-cross">Different workspaces · Only the brief is copied. Check that the target has the required files and changes.</p>}
        {toolCheck}
        <div className="handoff-columns">
          <fieldset className="handoff-targets" disabled={pending || !sourceAvailable}>
            <legend>Target session</legend>
            <div className="handoff-search">
              <Search size={14} aria-hidden="true" />
              <input ref={search} type="search" value={query} aria-label="Search target sessions" placeholder="Search sessions, workspaces or branches"
                onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }}
                onChange={(event) => setQuery(event.target.value)} />
            </div>
            <div className="handoff-options">
              {matches.map(({ agent, space }) => <label className="handoff-target" key={agent.id}>
                <input type="radio" name="handoff-target" value={agent.id} checked={targetId === agent.id}
                  onChange={() => { setTargetId(agent.id); setError(''); setApproval('')
                    if (excerptReview === 'checked') setExcerptReview('pending')
                    setTo({ revision: revision(agent, preview), label: routeLabel(agent, space) }) }} />
                <span><strong>{agent.title || 'Untitled session'}</strong>
                  <small><span>{space.name}{space.branch && ' / ' + space.branch}</span><span>{agent.provider}</span><code title={agent.id}>{shortId(agent.id)}</code></small>
                </span>
              </label>)}
              {!matches.length && <p className="handoff-none">{candidates.length ? 'No sessions match your search.' : 'No other Conductor sessions are available.'}</p>}
            </div>
          </fieldset>
          <div className="handoff-draft">
            <fieldset className="handoff-fields" disabled={pending || customBrief !== null || !sourceAvailable}>
              <legend className="handoff-visually-hidden">Brief fields</legend>
              <label>Task goal
                <textarea value={goal} rows={2} placeholder="What is the intended outcome?" onChange={(event) => setGoal(event.target.value)} />
              </label>
              <label>Next action
                <textarea value={nextAction} rows={2} placeholder="What should the target do next?" onChange={(event) => setNextAction(event.target.value)} />
              </label>
              {canUseExcerpt && (excerpt.trim() || includedExcerpt) && <button className="toolbar-button handoff-excerpt" type="button"
                onClick={() => setIncludedExcerpt(includedExcerpt ? '' : excerpt.trim())}>
                <FileText size={13} />{includedExcerpt ? 'Remove excerpt' : 'Add recent excerpt'}
              </button>}
            </fieldset>
            {ruleChange}
            <div className="handoff-preview-label">
              <label htmlFor="handoff-brief">Handoff brief</label>
              {customBrief !== null && <button type="button" disabled={pending} onClick={() => {
                setCustomBrief(null)
                if (excerptReview !== 'original') setExcerptReview('removed')
              }}>Rebuild from fields</button>}
            </div>
            <textarea id="handoff-brief" className="handoff-preview" rows={5} value={brief}
              disabled={pending || !sourceAvailable} onChange={(event) => {
                setCustomBrief(event.target.value)
                if (excerptReview === 'checked') setExcerptReview('pending')
              }} />
            {(excerptReview === 'pending' || excerptReview === 'checked') && <div className="handoff-check">
              <span>Your edited brief may include text from an unverified transcript.</span>
              <label><input type="checkbox" checked={excerptReview === 'checked'} disabled={pending || !chosen || changed || missing}
                onChange={e => setExcerptReview(e.target.checked ? 'checked' : 'pending')} /> I checked this brief for the selected recipient</label>
            </div>}
          </div>
        </div>
        </>}
      </div>
      <footer className="handoff-footer">
        <div className="handoff-transfer-info">
          {importing && importState.status === 'done'
            ? <p role={revealIssue ? 'alert' : undefined}>{revealIssue || (importState.session
              ? 'Showing this link enables Standalone sessions.' : 'No verified session to show. No new import was created.')}</p>
            : importing && importState.status === 'error' ? <p>{importState.stage === 'preview'
              ? 'No import requested. Check the source chat before sharing any text.'
              : 'Check Codex history before retrying. A thread may already exist.'}</p>
            : importing ? <p>{preview ? 'This route uses a simulated Codex session.' : 'After import, review a first message here or resume in Terminal.'}</p>
          : sameChat ? <>
            <p>{preview ? 'Simulation changes the provider display here only.' : 'This action opens the current chat. Check for replies and work results in Conductor.'}</p>
            {switchError && <p className="handoff-problem" role="alert">{switchError}</p>}
          </> : <>
          <p><GitBranch size={13} aria-hidden="true" /> Agent Canvas adds a <code>[UAC:…]</code> line to detect when you post the brief in the target chat.</p>
          <p>{preview ? 'Demo mode simulates copying and opening the target.' : 'This copies the brief, replacing your clipboard, and opens the chat in Conductor. Nothing is sent: review the chat, then paste and send.'}</p>
          {!chosen && <p className="handoff-problem">Choose a target chat to continue.</p>}
          {reviewGate === 'review' && <p className="handoff-problem">Review the ordering rule in Check tools before continuing.</p>}
          {ruleBlocked && <p className="handoff-problem">{ruleText(zh).blocked}</p>}
          {chosen && (!hasTask || changed || missing || needsApproval) && <p className="handoff-problem">
            {missing ? 'Session verification unavailable.' : changed ? 'Review the changed route above.' : needsApproval ? 'Check the earlier handoffs above.' : 'Add a goal, next action or brief to continue.'}
          </p>}
          {error && <p className="handoff-problem" role="alert">{error}</p>}
          </>}
        </div>
        <div className="handoff-actions">
          <button type="button" className="toolbar-button" disabled={pending} onClick={onClose}>
            {importing && importState.status === 'done' ? 'Done' : 'Cancel'}
          </button>
          {importing && importState.status === 'error' && importState.stage === 'preview' && sourceAvailable && candidates.length > 0 &&
            <button className="handoff-button" type="button" disabled={pending} onClick={() => setRoute('another')}>
              <FileText size={14} />{customBrief === null ? 'Write a brief' : 'Review edited brief'}
            </button>}
          {importing && importState.status === 'done' && importState.session
            ? <button className="handoff-button" type="button" disabled={pending} onClick={() => void showImport()}>
              <Workflow size={14} />{pending && !continuing ? 'Finding import…' : 'Show on canvas'}
            </button>
            : importing ? importState.status === 'review' && <button className="handoff-button" type="button" disabled={!canImport}
            onClick={() => void importTranscript()}><Terminal size={14} aria-hidden="true" />
            {pending ? 'Importing…' : preview ? 'Simulate import' : 'Import into Codex'}
          </button> : sameChat ? <button className="handoff-button" type="button" disabled={!sourceAvailable || !provider || pending || switched}
            onClick={() => void startSwitch()}><ArrowUpRight size={15} aria-hidden="true" />
            {pending ? 'Opening…' : preview ? 'Simulate provider switch' : 'Open this chat in Conductor'}
          </button> : <button className="handoff-button" type="submit" disabled={!ready}>
            {preview ? <Clipboard size={14} /> : <ArrowUpRight size={15} />}
            {pending ? 'Preparing…' : preview ? 'Simulate handoff' : 'Copy and open target'}
          </button>}
        </div>
      </footer>
    </form>
  </dialog>
}
