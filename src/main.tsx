import {TeamReplay} from './TeamReplayPanel'
import { indexProjects, scopeRef, refsFor } from './projectPolicy'
import { lazy, Suspense } from 'react'
import { ownerFor,type Owner } from './executionClient'
import type { RunTool } from './execution'
import { SidebarSpaces } from './SidebarSpaces'
import { SessionUsage, UsagePanel } from './UsagePanel'
import { Gauge } from 'lucide-react'
import { NodeName, useNodeNames, withName } from './NodeName'
import { useAgentBatch } from './AgentBatch'
import { useTaskTitles } from './TaskTitles'
import { cardName, displayName, nameKey, nameHint, recentMessages } from './nodeNames'
import { QuestionContext } from './QuestionShortcut'
import { ReplyChoices } from './ReplyChoices.tsx'
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode, Ref } from 'react'
import { ForgePanel } from './ForgePanel'
import { version } from '../src-tauri/tauri.conf.json'
import { MainChatPreview } from './MainChatPreview'
import { createRoot } from 'react-dom/client'
import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  Activity as ActivityIcon, CalendarClock, Archive, ArrowDown, ArrowUpRight, MessageCircle, Bot, ChevronDown, ChevronRight,
  CircleAlert, Folder, Files, GitBranch, Hourglass, Layers3, Monitor, Network, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, RefreshCw, Search,
  Settings, SlidersHorizontal, TextCursorInput, X, Route, LocateFixed, Workflow,
} from 'lucide-react'
import { PathPicker } from './PathPicker'
import { defaultFilters, filterLinks, overlayOnly } from './connectionFilters'
import { Connections, WorkbenchPanel, WorkspacePanel } from './Connections'
import { ScopeChat } from './ScopeChat'
import { ChildChat } from './ChildChat'
import { OriginalChat } from './OriginalChat'
import type { AgentDefaults } from './MainAgent'
import { childRoute, placeAgents, spaceIdentity, type Placement, type Scope } from './scopePlan'
import { agentKey, spaceKey } from './nodes'
import { indexLinks, indexNodes, linkKey, touches } from './relations'
import Graph from './Graph'
import { BoardBar, TaskDialog, TaskList, useWorkbenches, type Workbenches } from './WorkbenchViews'
import { TaskHome, ProjectStrip, ProjectChat, TemplateShortcut, WorkflowShortcut } from './TaskProjects'
import { ScopeSummary } from './ScopeSummary'
import type { Scope as CollaborationScope } from './collaboration'
import { TaskHistory } from './TaskHistory'
import type { Task, Workbench } from './workbenches'
import { demoDetail, demoSnapshot } from './demo'
import type { Activity, Agent, Detail, Snapshot, Space, Relation, Handoff } from './types'
import { HandoffComposer } from './HandoffComposer'
import { SharePlan } from './SharePlan'
import {Reviewer} from './Reviewer'
import type {ReviewCase} from './dualReview'
import { newIdentifier } from './identifier'
import { NodeBranch } from './NodeBranch'
import { branchPrefix, type BranchSnapshot } from './branchContext'
import { endpoint, type Endpoint } from './handoffBrief'
import { useNodeHandoff } from './NodeHandoff'
import { HandoffPanel } from './HandoffPanel'
import { DeskDrafts, clearDeskDraft, readDeskDrafts, type DeskDraft } from './DeskDrafts'
import { DeskActions } from './DeskActions'
import { approveDeskAction, decideDeskAction, readDeskActions, type DeskAction } from './deskActionRun'
import { DeskAccess, decideDeskAccess, readDeskAccess, revokeDeskAccess, type DeskAccessState } from './DeskAccess'
import { useHandoffs } from './useHandoffs'
import { canHandoff, latestExchange, recentExcerpt } from './handoffs'
import { DetailsPane } from './DetailsPane'
import { AgentFiles } from './AgentFiles'
import { LibraryDialog } from './AgentLibraryView'
import { TeamRunDialog, useTeamActions } from './ProjectPlanner'
import { NextShortcut, NextUp } from './NextUp'
import { canvasWeb } from './canvasWeb'
import { WebBar } from './WebBar'
import { useWorkflows, WorkflowStudio, type StartedWorkflow } from './WorkflowStudio'
import { workflowStore } from './workflowStore'
import { finished, projectRuns } from './projectRun'
import { guardProjectSessions, projectNext, projectReceipts, projectWorkers, projectSource, type ProjectNext } from './projectNext'
import type { ForwardRecord } from './forwardJournal'
import { parseTasks, repositoryBoard, taskKey, workbenches } from './workbenches'
import { nextTasks, type NextTask } from './nextTasks'
import { profiles } from './profileData'
import { SyncOffer } from './CanvasProfile'
import { useWorkstreams } from './useWorkstreams'
import { filterStream } from './workstreamReview'
import { StreamBar } from './Workstreams'
import { RemoteTasks } from './RemoteTasks'
import type { RemoteDraft } from './dispatch'
import { usePlaybooks } from './usePlaybooks'
import { CloudSessions } from './CloudSessions'
import { CanvasDock, CanvasDraftProvider, chatLanguage } from './CanvasComposer'
import { SchedulePanel } from './SchedulePanel'
import { RunNote } from './TaskPlanPanel'
import { SetupShortcut, SetupWelcome } from './AutoSetup'
import { setupPreview, useAutoSetup, useSetupPreference } from './useAutoSetup'

import { ArtifactDialog, ArtifactLinks, ArtifactPanel, ArtifactShelf, useArtifacts } from './ArtifactViews'
import { useArtifactSources } from './useArtifactSources'
import { codeAddress, projectArtifacts } from './artifacts'
import { inspectView, repairView, viewRevision } from './canvasViewRepair'
import { GraphRecovery } from './GraphRecovery'
import { getAccount } from './CanvasProfile'
import { runCheck, readAutoRepair, setAutoRepair, type Repairs } from './chatRepair'
import type { Repair } from './assistantPlan'
import { useDeviceSettings } from './useDeviceSettings'
import { RuntimeSettings, RuntimeComposer } from './RuntimeUI'
import runtime, { createManaged, detect, startManagedChat } from './runtimeBridge'
import { QuestionsButton, QuestionsDialog, useQuestions } from './Questions.tsx'
import { MessageCircleQuestion } from 'lucide-react'
import { UpdatesButton, UpdatesDialog, useAgentUpdates } from './AgentUpdates'
import { ForwardHistory } from './ForwardHistory'
import { ForwardDialog, ForwardMessage } from './ForwardMessage'
import { asAgent, forwardLinks, managedSpace, type Setup } from './runtime'
import './app.css'
import './handoffPanel.css'
import { isProgress } from './codexMessages'
import { ActivityEvent, ChatTranscript, Deliverables, ReportResources } from './ReportChat'
import './reportChat.css'
import { ConductorComposer } from './ConductorComposer'
import { SessionComposer } from './SessionComposer'

const RunPanel=lazy(()=>import('./RunPanel').then(m=>({default:m.RunPanel})))
const native = isTauri()
const taskPreview = !native && location.hash==='#tasks'
const otherDesktop = native && /Windows|Linux/.test(navigator.userAgent)
const initialSnapshot: Snapshot = native ? { spaces: [], agents: [], relations: [], scanned: 0, warning: null } : demoSnapshot(false, false)
const refreshMs = 5_000
const statusText: Record<string, string> = {
  working: 'Working', waiting: 'Waiting', idle: 'Idle', error: 'Error', done: 'Done',
  recent: 'Recent', quiet: 'Quiet', archived: 'Archived',
}
const time = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' })

const historySources: Record<string, string> = {
  'local:antigravity': 'Antigravity', 'local:muse': 'Muse Code',
  'local:vscode': 'VS Code Chat', 'local:copilot': 'Copilot CLI',
}

function readSnapshot(history: boolean, local: boolean, olderChats: boolean) {
  return native ? invoke<Snapshot>('snapshot', { history, local, olderChats }) : Promise.resolve(demoSnapshot(history, local, olderChats))
}

function readDetail(id: string, before: number | null, handoff = false) {
  return native ? invoke<Detail>('detail', { id, before, ...(handoff?{handoff}:{}) }) : Promise.resolve(demoDetail(id, before))
}

// Summaries are display-only. Do not request them on handoff, naming, or
// routing reads. Keep the inspector's copy out of all message composers.
function readTranscript(id:string, before:number|null) {
  return native ? invoke<Detail>('detail', {id,before,inspector:true}) : readDetail(id,before)
}

function withoutThinking(page:Detail) {
  return page.events.some(e=>e.kind==='thinking')
    ? {...page,events:page.events.filter(e=>e.kind!=='thinking')} : page
}

function formatError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function eventKey(event: Activity) {
  return JSON.stringify([event.at, event.kind, event.name, event.report ?? event.text, event.error, event.codexPhase])
}

function StatusDot({ status }: { status: string }) {
  return <span className={`status-dot status-${status}`} aria-hidden="true" />
}

function Sidebar({ home, templates, workflows, spaces, agents, active, selected, hidden, choose, shelf, model, open, chat, next, crowded, visit }: {
  visit:(key:string)=>void
  selected:string|null; hidden:ReadonlySet<string>|null
  home: () => void
  templates: () => void
  workflows: () => void
  crowded:boolean
  next:ReactNode
  model: Workbenches; open: (board: Workbench | Task | null) => void
  chat: () => void
  shelf: ReactNode
  spaces: Space[]; agents: Agent[]; active: string | null; choose: (id: string | null) => void
}) {
  return <aside id="workspace-sidebar" className="sidebar" aria-label="Workspaces">
    <button type="button" className="canvas-chat-link" aria-label="Canvas chat" title={crowded ? "Canvas chat · Review a grouping suggestion for your agents" : "Canvas chat · Troubleshoot the view and organize work"} onClick={chat}><MessageCircle size={16}/>Canvas chat{crowded && <i className="stream-dot" aria-hidden="true"/>}</button>
    {next}
    <TemplateShortcut open={templates}/>
    <WorkflowShortcut open={workflows}/>
    <nav className="sidebar-nav">
      <CloudSessions agents={agents} visit={visit}/>
      <TaskList model={model} open={open} home={home} />
      <SidebarSpaces spaces={spaces} agents={agents} model={model} active={active} choose={choose} open={open}
        selected={selected} visit={visit} hidden={hidden}/>
    </nav>
    {shelf}
    <div className="sidebar-foot">
      <span className="connection-icon"><Monitor size={15} strokeWidth={1.65} /></span>
      <div><strong>{native ? 'This device' : 'Demo workspace'}</strong><small>{native ? 'Local data' : 'Sample data'}</small></div>
    </div>
  </aside>
}

// Keep composition and quick keystrokes local. Only a committed query
// changes the graph key, which remounts the React Flow provider.
type SearchHandle = { focus: () => void; replace: (text: string) => void }

function WorkspaceSearch({ ref, apply }: { ref: Ref<SearchHandle>; apply: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const composing = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const cancel = () => { window.clearTimeout(timer.current); timer.current = undefined }
  useEffect(() => cancel, [])
  const replace = (value: string) => { cancel(); setText(value) }
  const commit = (value: string) => { replace(value); apply(value) }
  const edit = (value: string) => {
    replace(value)
    if (composing.current) return
    if (!value) apply('')
    else timer.current = window.setTimeout(() => commit(value), 120)
  }
  useImperativeHandle(ref, () => ({ focus: () => input.current?.select(), replace }))
  return <label className="search-field">
    <Search size={15} /><input ref={input} aria-label="Search workspaces or sessions" value={text}
      placeholder="Search workspaces or sessions"
      onCompositionStart={() => { composing.current = true; cancel() }}
      onCompositionEnd={e => { composing.current = false; edit(e.currentTarget.value) }}
      onChange={e => edit(e.currentTarget.value)}
      onBlur={() => {
        if (timer.current !== undefined) commit(text)
      }}
      onKeyDown={e => {
        if (composing.current || e.nativeEvent.isComposing) return
        if (e.key === 'Escape' && text) { e.preventDefault(); commit('') }
        if (e.key === 'Enter' && timer.current !== undefined) { e.preventDefault(); commit(text) }
      }}/>
    {text ? <button type="button" className="search-clear" title="Clear search" aria-label="Clear search"
      onClick={() => { commit(''); input.current?.focus() }}><X size={14} /></button>
      : <kbd>{otherDesktop ? 'Ctrl K' : '⌘ K'}</kbd>}
  </label>
}

// Drafts stay in this window and survive inspector switches. The composer
// subscribes to its draft and dispatch always checks the latest snapshot.
function sessionDrafts() {
  let values: Record<string,string> = {}
  const listeners = new Set<() => void>()
  return {
    read: () => values,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    write(key: string, value: string) {
      if (values[key] === value) return
      values = { ...values, [key]: value }
      for (const listener of listeners) listener()
    },
  }
}

type Origin = { source: string; fresh: boolean }
type Thread = ReturnType<typeof runtime.read>[number]
function Inspector({ openTeam,rescan,branch,beginReview,beginBranch,showUsage, handoff, agents, child,draftKey,respond, proceed,managed, recipients, forward, origin, agent, space, drafts, setDraft, close, locate, inspect, visit, count, compose, artifacts, library }: {
  rescan:()=>void
  showUsage:()=>void
  openTeam:(source:string)=>void
  branch?:BranchSnapshot
  beginReview:(key:string)=>void
  beginBranch:(key:string)=>void
  handoff: Pick<ReturnType<typeof useNodeHandoff>,'begin'|'label'>
  agents: Agent[]
  child?: {defaults:AgentDefaults; thread?:Thread; start:(setup:Setup)=>void; restore?:()=>void; parent?:()=>void}
  draftKey:string|null
  respond?: () => void
  recipients: ReturnType<typeof runtime.read>
  forward: (target: string | null, text: string, fresh: boolean) => void
  origin?: Origin
  managed?: Thread
  proceed:()=>void
  artifacts: ReactNode
  library: ReturnType<typeof useArtifacts>
  compose: (id: string, excerpt: string) => void
  inspect: () => void; visit: (key: string) => void; count: number
  agent: Agent | undefined; space: Space | undefined; drafts: ReturnType<typeof sessionDrafts>; setDraft: (text: string) => void
  close: () => void; locate: () => void
}) {
  const id = agent?.id
  const conductor: boolean = canHandoff(agent)
  const parents = agent?.provider==='codex' && agent.sideOf ? agents.filter(a => a.provider==='codex' && a.sid===agent.sideOf &&
    a.id!==id && a.linked && !a.history && !a.id.startsWith('managed:')) : []
  const sideParent = parents.length===1 ? parents[0] : undefined
  const draft = useSyncExternalStore(drafts.subscribe, () => draftKey ? drafts.read()[draftKey] ?? '' : '')
  const linked=child?.thread
  const runner=managed??linked
  const pendingBranch=managed&&!managed.started&&!origin?branch:undefined
  const inherited=branch?branchPrefix(branch):''
  const role=managed?.role
  const roleIntro=role&&!managed.started&&!origin
    ? [role.title,role.instruction,role.acceptance].join('\n')+'\n\n':''
  const prefix=pendingBranch?inherited:roleIntro
  const original=branch&&agent?.parent ? agentKey(agent.parent) : undefined
  const [activity, setActivity] = useState<{ latest: Detail | null; older: Detail[]; retained: Activity[] }>({
    latest: null, older: [], retained: [],
  })
  const { older, retained } = activity
  const latest = managed?.detail ?? activity.latest
  const [error, setError] = useState<string | null>(null)
  const [earlierError, setEarlierError] = useState<string | null>(null)
  // Cached messages can stay visible after a failed poll but cannot supply a new excerpt.
  const current = useMemo(()=>latest && !error && !latest.warning ? withoutThinking(latest) : null,[latest,error])
  const exchange = useMemo(() => current ? latestExchange(current.events, current.source) : undefined, [current])
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [tab, setTab] = useState<'chat' | 'artifacts' | 'activity'>('chat')
  const [toolsOnly, setToolsOnly] = useState(false)
  const files = useMemo(() => id ? library.items.filter(file => file.links.some(link => link.key === agentKey(id))) : [], [id, library.items])
  const viewedTab = useRef('')
  const openedReply = useRef<string | null>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  const [showLatest, setShowLatest] = useState(false)
  const followLatest = useRef(true)
  const loadAnchor = useRef<{ height: number; top: number } | null>(null)
  const alive = useRef(true)
  const readForQuote = useRef<() => Promise<Detail | undefined>>(async () => undefined)

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  useEffect(() => {
    if (!id || managed) return
    let live = true
    let pending = false
    let generation = 0
    const refresh = async (forQuote = false) => {
      // An explicit check supersedes an older poll, even if that poll completes last.
      if (!live || (pending && !forQuote)) return
      const read = ++generation
      pending = true
      try {
        const result = await readTranscript(id, null)
        if (live && generation === read) {
          setActivity((previous) => {
            const prior = previous.latest
            if (!prior || prior.source !== result.source) return { latest: result, older: [], retained: [] }
            if (!previous.older.length || prior.before === result.before) return { ...previous, latest: result }
            const current = new Set(result.events.map(eventKey))
            const retainedKeys = new Set(previous.retained.map(eventKey))
            const displaced = prior.events.filter((event) => !current.has(eventKey(event)) && !retainedKeys.has(eventKey(event)))
            return { ...previous, latest: result, retained: [...previous.retained, ...displaced] }
          })
          setError(null)
          return withoutThinking(result)
        }
      } catch (cause) {
        if (live && generation === read) setError(formatError(cause))
      } finally {
        if (generation === read) pending = false
      }
    }
    readForQuote.current = () => refresh(true)
    void refresh()
    const timer = window.setInterval(() => void refresh(), refreshMs)
    return () => { live = false; window.clearInterval(timer) }
  }, [id])

  useLayoutEffect(() => {
    const region = scroll.current
    const anchor = loadAnchor.current
    if (!region) return
    const view=tab==='chat'&&linked?linked.id:tab
    const changed = viewedTab.current !== view
    viewedTab.current = view
    if (tab === 'artifacts') {
      if (changed) region.scrollTop = 0
      loadAnchor.current = null
      setShowLatest(false)
      return
    }
    const reply = region.querySelector<HTMLElement>(linked?'.child-followup [data-latest-reply]':'[data-latest-reply]')
    const replyTime = reply?.querySelector('time')?.dateTime ?? ''
    const reading = !!region.querySelector('.report-thinking button[aria-expanded="true"]')
    if (changed || (reply && openedReply.current !== replyTime && !anchor && followLatest.current && !reading)) {
      // Start long reports at their heading. For short replies keep the work
      // summary and the linked deliverables together in the viewport.
      if (reply) {
        const top = region.scrollTop + reply.getBoundingClientRect().top - region.getBoundingClientRect().top
        const disclosure = reply.previousElementSibling
        const extra = disclosure?.matches('.report-thinking') ? Math.min(40,disclosure.clientHeight) : 0
        region.scrollTop = Math.max(0, top - 10 - extra)
        openedReply.current = replyTime
      } else region.scrollTop = region.scrollHeight
      loadAnchor.current = null
    } else if (anchor) {
      region.scrollTop = anchor.top + region.scrollHeight - anchor.height
      loadAnchor.current = null
    } else if (followLatest.current && !reading) {
      region.scrollTop = region.scrollHeight
    }
    followLatest.current = region.scrollHeight - region.scrollTop - region.clientHeight < 16
    setShowLatest(!followLatest.current)
  }, [latest, older, tab, compact, files, toolsOnly, linked])

  const before = older.length ? older[0].before : latest?.before

  async function loadEarlier(automatic = false) {
    if (!id || before == null || loadingOlder) return
    setLoadingOlder(true)
    try {
      const page = await readTranscript(id, before)
      if (!alive.current) return
      if (!automatic && scroll.current) loadAnchor.current = { height: scroll.current.scrollHeight, top: scroll.current.scrollTop }
      setActivity((previous) => {
        if (previous.latest?.source !== page.source) return previous
        const retained = previous.older.length || latest === previous.latest
          ? previous.retained
          : [...(latest?.events ?? []), ...previous.retained]
        return { ...previous, retained, older: [page, ...previous.older] }
      })
      setEarlierError(null)
    } catch (cause) {
      if (alive.current) setEarlierError(formatError(cause))
    } finally {
      if (alive.current) setLoadingOlder(false)
    }
  }

  // Trailing tool results can fill a page. Look behind up to three such
  // pages on open, stopping at user input, a warning or a source boundary.
  // Keep the latest page separate for quote / forward consent checks.
  const searched = useRef(new Set<number>())
  useEffect(() => {
    if (managed || tab !== 'chat' || !latest || error || earlierError || loadingOlder ||
        before == null || searched.current.has(before) || searched.current.size >= 3 ||
        retained.length || older.length !== searched.current.size) return
    if (![latest, ...older].every(page => !page.warning && page.events.length &&
        page.events.every(e => e.kind === 'thinking' || e.kind === 'tool' || e.kind === 'result' || isProgress(page.source,e)))) return
    searched.current.add(before)
    void loadEarlier(true)
  }, [tab, latest, older, retained, before, loadingOlder, earlierError, error, managed])

  const events = useMemo(() => {
    const seen = new Set<string>()
    return [...older.flatMap((page) => page.events), ...retained, ...(latest?.events ?? [])].filter((event) => {
      const key = eventKey(event)
      if (event.kind === 'thinking' && tab !== 'chat') return false
      if (seen.has(key)) return false
      seen.add(key)
      return tab !== 'activity' || !toolsOnly || event.kind === 'tool' || event.kind === 'result'
    })
  }, [latest, older, retained, tab, toolsOnly])

  // Keep the reviewed quote separate from what the user typed. Activity
  // retains the exact request sent to the client.
  const sentBackground=!!inherited&&events[0]?.kind==='user'&&events[0].text.startsWith(inherited)
  const transcript=sentBackground?[{...events[0],text:events[0].text.slice(inherited.length)},...events.slice(1)]:events
  return <aside className="inspector" aria-label="Session details">
    <header className="inspector-bar">
      {agent ? <button type="button" className="summary-toggle" aria-expanded={!compact}
        title={compact ? 'Show session information' : 'Make more room for messages'}
        onClick={() => setCompact(value => !value)}>
        {compact ? <ChevronRight size={15}/> : <ChevronDown size={15}/>}
        {branch?(chatLanguage()?'分支详情':'Branch details'):agent.kind === 'child' ? 'Subagent details' : 'Session details'}
      </button> : <span>Session details</span>}
      {agent && (managed ? <button type="button" className="original-focus" onClick={()=>{
        setTab('chat')
        scroll.current?.closest('.inspector')?.querySelector<HTMLTextAreaElement>('.runtime-composer textarea')?.focus()
      }}>Focus chat</button> : native && <OriginalChat agent={agent} agents={agents} mac={!otherDesktop}/>)}
      <button className="icon-button" title="Hide details" aria-label="Hide details" onClick={close}><PanelRightClose size={16} /></button>
    </header>
    {!agent ? <div className="inspector-empty"><TextCursorInput size={22} /><p>Select an agent to see its details.</p></div> : <>
      <div className={compact ? 'inspector-summary compact' : 'inspector-summary'}>
        <div className="summary-eyebrow">
          <span><Bot size={14} /> {agent.provider ? agent.provider.charAt(0).toUpperCase() + agent.provider.slice(1) : 'Agent'}</span>
          <span className="agent-status" title={agent.status==='recent'
            ? 'The log changed recently. There is no clear sign of a running turn.'
            : agent.status==='working' && agent.provider==='codex' && (agent.kind==='local'||agent.kind==='child')
              ? 'Codex recorded work within 90 seconds, or its local history confirms the same open turn for up to five minutes.'
            : agent.status==='working' && agent.kind==='local' ? 'The local client reported recent activity on this session.' : undefined}>
            <StatusDot status={agent.status} />{statusText[agent.status] ?? agent.status}
          </span>
        </div>
        <div className="summary-title">
          <h2 title={nameHint(agent)}>{cardName(agent)}</h2>
          <NodeName item={agent} context={recentMessages(current)}/>
          <button className="icon-button" title="Locate on canvas" aria-label="Locate on canvas" onClick={locate}><LocateFixed size={16} /></button>
        </div>
        <div className="summary-meta">
          {space && <button className="workspace-jump" title={nameHint(space)} onClick={() => visit(spaceKey(space.id))}><Folder size={12} />{displayName(space)}</button>}
          {agent.model && <span title={agent.model}>{agent.model}</span>}
          <span>{managed ? 'Canvas' : agent.sideOf ? 'Side chat' : agent.kind === 'child' ? 'Subagent' : agent.kind === 'local' ? 'Standalone' : 'Conductor'}</span>
        </div>
        {!!agent.updated && <time className="session-time" dateTime={new Date(agent.updated).toISOString()}>Updated {date.format(agent.updated)}</time>}
        <SessionUsage agent={agent} detail={current} open={showUsage}/>
        {respond ? <button type="button" className="toolbar-button" onClick={respond}>
          <MessageCircleQuestion size={14}/>Review request
        </button> : !managed && agent.status==='waiting' && <p className="runtime-hint">
          No live request connected. Check the original session for questions or approvals.
        </p>}
        <div className="node-tools">
          <button type="button" className="branch-trigger" onClick={()=>beginBranch(agentKey(agent.id))}>
            <GitBranch size={13}/>{chatLanguage()?'创建分支':'Branch'}
          </button>
          <button type="button" className="review-trigger" onClick={()=>beginReview(agentKey(agent.id))}>
            <Network size={13}/>{chatLanguage()?'添加监督者':'Add reviewer'}
          </button>
          <button type="button" className="nh-trigger" onClick={()=>handoff.begin(agentKey(agent.id))}
            title="Choose another agent on the canvas and review the handoff">
            <Route size={13}/>{conductor&&handoff.label==='Hand off'?'Hand off on canvas':handoff.label}
          </button>
          {artifacts}
          <ForwardMessage title={agent.title} exchange={exchange}
            readExchange={managed ? undefined : async () => {
              const detail = await readForQuote.current()
              return detail && !detail.warning ? latestExchange(detail.events, detail.source) : undefined
            }}
            targets={recipients.filter(target => target.id !== agent.id)} onDraft={forward} preview={!native} />
        </div>
      </div>
      {role&&<details className="tm-origin" open={!managed.started}>
        <summary>{role.title} · {role.assigned?(chatLanguage()?'已分派':'Assigned'):(chatLanguage()?'待分派':'Planned')}</summary>
        <button type="button" className="toolbar-button" onClick={()=>openTeam(role.source)}>
          {chatLanguage()?'查看分工和模型':'Team and models'} <ArrowUpRight size={12}/></button>
        <p>{role.instruction}</p><p>{role.acceptance}</p>
        {role.after.map(id=><button key={id} type="button" className="toolbar-button" onClick={()=>visit(agentKey(id))}>
          {chatLanguage()?'依赖':'After'} · {agents.find(a=>a.id===id)?.title??'—'}</button>)}
      </details>}
      {original&&<div className="side-origin branch-origin">
        <GitBranch size={14}/><span title={branch?.title}>{branch?.title}</span>
        <button type="button" className="toolbar-button" onClick={()=>visit(original)}>
          {chatLanguage()?'查看来源':'View source'} <ArrowUpRight size={13}/>
        </button>
      </div>}
      {agent.sideOf && <div className="side-origin">
        <span>{chatLanguage()?'分支对话':'Side chat'} · {agent.sid.slice(-6)}</span>
        {sideParent ? <button className="toolbar-button" title={displayName(sideParent)+' · '+sideParent.sid.slice(-6)}
          onClick={()=>visit(agentKey(sideParent.id))}>
          <StatusDot status={sideParent.status}/>{chatLanguage()?'查看主会话':'View main chat'} · {statusText[sideParent.status]??sideParent.status}
          <ArrowUpRight size={13}/>
        </button> : <span>Main chat unavailable in this view</span>}
      </div>}
      <div className="inspector-tabs report-tabs" aria-label="Activity type">
        <button className={tab === 'chat' ? 'is-current' : ''} aria-pressed={tab === 'chat'} onClick={() => setTab('chat')}>Chat</button>
        <button className={tab === 'artifacts' ? 'is-current' : ''} aria-pressed={tab === 'artifacts'} onClick={() => setTab('artifacts')}>Artifacts{!!files.length && <span> {files.length}</span>}</button>
        <button className={tab === 'activity' ? 'is-current' : ''} aria-pressed={tab === 'activity'} onClick={() => setTab('activity')}>Activity</button>
        <button onClick={inspect} aria-label={'Interactions · '+count} title="Interactions"><Network size={13}/><span className="report-interaction-label">Interactions · {count}</span></button>
      </div>
      <ReportResources.Provider value={{library, files, visit}}>
      <div className="activity-pane">
        <div className={'events report-'+tab} ref={scroll} onScroll={(event) => {
          const region = event.currentTarget
          followLatest.current = region.scrollHeight - region.scrollTop - region.clientHeight < 16
          setShowLatest(tab !== 'artifacts' && !followLatest.current)
        }}>
          {tab === 'artifacts' ? <Deliverables owner={agent.id}/> : <>
          {tab === 'activity' && <button type="button" className="older-button" aria-pressed={toolsOnly}
            onClick={()=>setToolsOnly(!toolsOnly)}>{toolsOnly ? 'Show all events' : 'Tools only'}</button>}
          {error && <p className="inline-notice is-error">{error}</p>}
          {earlierError && !error && <p className="inline-notice is-error">{earlierError}</p>}
          {(latest?.warning ?? older[0]?.warning) && <p className="inline-notice">{latest?.warning ?? older[0]?.warning}</p>}
          {!latest && !error && <p className="inspector-hint">Loading conversation…</p>}
          {before != null && <button className="older-button" disabled={loadingOlder} onClick={() => void loadEarlier()}>
            <Archive size={13} />{loadingOlder ? 'Loading…' : 'Load earlier'}
          </button>}
          {latest && events.length === 0 && !(pendingBranch&&tab==='chat') && <p className="inspector-hint">{tab === 'activity' && toolsOnly ? 'No tool activity' :
            agent.sideOf && before == null && !latest.warning && !error ? (chatLanguage()?'此分支还没有独立消息。':'No messages in this side chat yet.') :
            tab==='chat'&&managed&&!managed.started&&draft ? (/[\u3400-\u9fff]/.test(draft)?
              '草稿还未发送。可以继续补充要求，点击 Start 开始对话。':'Your draft is ready. Edit it below and choose Start to send.') : 'No messages yet'}</p>}
          {managed?.note && tab==='chat' && <RunNote note={managed.note} />}
          {tab === 'chat' ? <>
            {branch&&(pendingBranch||sentBackground)&&<details key={sentBackground?'sent':'draft'} open={!!pendingBranch}
              className="branch-snapshot">
              <summary>{chatLanguage()?'分支背景':'Branch context'}</summary>
              {pendingBranch&&<p>{prefix?(chatLanguage()?'以下背景将随第一条消息发送。':'This context goes with your first message.')
                :(chatLanguage()?'此分支未带入历史。':'Starting without history.')}</p>}
              {inherited&&<pre>{branch.body}</pre>}
            </details>}
            {sideParent && current?.source==='codex' && !events.length && before==null && !earlierError && !older.some(p=>p.warning) &&
              <MainChatPreview key={sideParent.id} id={sideParent.id} read={readDetail} interval={refreshMs}
                open={()=>visit(agentKey(sideParent.id))}/>}
            <ChatTranscript events={transcript} completedReport={!!child&&agent.status==='done'} source={latest?.source} conductor={space?.source==='conductor' || latest?.source==='conductor'}/>
            <Deliverables owner={agent.id} more={()=>setTab('artifacts')}/>
            {linked&&<section className="child-followup" aria-label="Canvas chat">
              <button type="button" className="child-thread" onClick={()=>visit(agentKey(linked.id))}>
                Canvas chat · {linked.name} · {linked.model||'Default'} <ArrowUpRight size={14}/>
              </button>
              {child?.restore&&!draft&&<div className="child-recover">
                <span>{chatLanguage()?'首次消息未发送。':'First message not sent.'}</span>
                <button type="button" className="toolbar-button" onClick={child.restore}>
                  {chatLanguage()?'恢复草稿并重选客户端':'Restore draft and choose client'}
                </button>
              </div>}
              <ReportResources.Provider value={{library,visit,files:library.items.filter(f=>f.links.some(l=>l.key===agentKey(linked.id)))}}>
                <ChatTranscript events={linked.detail.events} source={linked.detail.source} conductor={false}/>
              </ReportResources.Provider>
            </section>}
          </> : events.map((event, index) => <ActivityEvent key={`${event.at}-${event.kind}-${index}`} event={event} />)}
          </>}
        </div>
        {showLatest && <button type="button" className="jump-latest" onClick={() => {
          const region = scroll.current
          if (region) region.scrollTop = region.scrollHeight
          followLatest.current = true
          setShowLatest(false)
        }}><ArrowDown size={13}/>Latest</button>}
      </div>
      </ReportResources.Provider>
      {runner && !respond && !origin && tab === 'chat' && <ReplyChoices thread={runner} draft={draft} fill={setDraft}/>}
      {runner && <RuntimeComposer key={runner.id} prefix={prefix} proceed={linked?undefined:proceed} runner={runner} draft={draft} setDraft={setDraft}
        label={linked?'Canvas chat · '+linked.name:undefined}
        context={roleIntro?(chatLanguage()?'首条消息会附上角色说明和验收要求。私聊不会推进分派。':'Includes role instructions and checks. Chat does not advance the plan.'):prefix ? (chatLanguage()?'含分支背景 · ':'Including context · ')+(prefix.length+draft.length)+' / 8,000' :origin ? origin.fresh ? 'Forward · draft only' : 'Forward · with recent turns' : undefined}
        act={(action, text, override) => {
          runtime.act(runner.id, action, text, origin?.source, override, origin?.fresh)
          if(action==='send'&&linked){followLatest.current=true;setTab('chat')}
        }} preview={!native} />}
      {!managed && conductor && <ConductorComposer agents={agents} rescan={rescan} agent={agent} detail={current} draft={draft} setDraft={setDraft}
        allowDirect={native && !otherDesktop && !respond && space?.source==='conductor'}
        currentDraft={()=>drafts.read()[agentKey(agent.id)]??''}
        refresh={()=>{ if (alive.current) void readForQuote.current() }}
        compose={()=>compose(agent.id, recentExcerpt(current?.events ?? []))}/>}
      {child&&!linked&&<ChildChat agent={agent} defaults={child.defaults} detail={current} draft={draft} setDraft={setDraft}
        parent={child.parent} start={setup=>{child.start(setup);setTab('chat')}}/>}
      {!managed && !conductor && !child && <SessionComposer agents={agents} agent={agent} detail={current} draft={draft} setDraft={setDraft}
        currentDraft={()=>drafts.read()[agentKey(agent.id)]??''}
        refresh={()=>{ if (alive.current) void readForQuote.current() }}
        newAgent={()=>forward(null,draft,true)}/>}
    </>}
  </aside>
}

function App() {
  const [usage,showUsage]=useState(false)
  const [snapshot, setSnapshot] = useState(initialSnapshot)
  const [history, setHistory] = useState(false)
  const device = useDeviceSettings()
  const preference = useSetupPreference(otherDesktop)
  const {local, setLocal} = preference
  const [olderChats, setOlderChats] = useState(false)
  const [pendingForward, setPendingForward] = useState<{ source: string; text: string } | null>(null)
  const [origins, setOrigins] = useState<Record<string, Origin | undefined>>({})
  const [review, setReview] = useState<string | null>(null)
  const journal = useSyncExternalStore(runtime.journal.subscribe, runtime.journal.read)
  const retry = review ? runtime.retryDraft(review) : undefined
  const [branchDraft,setBranchDraft]=useState<string>()
  const [remote,setRemote]=useState<RemoteDraft|null>(!native&&location.hash==='#dispatch'?{title:'',prompt:''}:null)
  const [schedules, setSchedules] = useState<boolean | 'chat' | 'send' | 'organize' | {book:string;goal?:string}>(
    !native && location.hash==='#playbooks'?{book:'',goal:'Prepare a morning report'}:!native && ['#organize','#organize-zh'].includes(location.hash) ? 'organize' :
    !native && ['#chat','#chat-zh'].includes(location.hash) ? 'chat' : false)
  const chatting = schedules==='chat'||schedules==='send'
  const [transfer,setTransfer]=useState<{source:ReturnType<typeof runtime.read>[number];draft:string}>()
  const [settings, setSettings] = useState<boolean | 'assistant' | 'setup' | 'accounts' | 'profile' | 'planner'>(!native && location.hash==='#accounts' ? 'accounts' : setupPreview ? 'setup' :
    !native && location.hash==='#profile' ? 'profile' : !native && ['#planner','#settings'].includes(location.hash))
  useEffect(()=>{if(!settings){setTransfer(undefined);setBranchDraft(undefined)}},[settings])
  const [libraryExample,showLibraryExample]=useState(!native && location.hash==='#library')
  const [nextOpen,openNext]=useState<boolean|string|{templates:true}|{started:StartedWorkflow}>(!native && location.hash==='#next')
  const workflows=useWorkflows()
  const [studio,openStudio]=useState<string|boolean|{members:Agent[]}>(canvasWeb ? canvasWeb.workflow||true : !native && location.hash==='#workflows')
  const showTemplates=()=>openNext({templates:true})
  const [skipped,skip]=useState(new Map<string,string>())
  const [automatic,setAutomatic]=useState(readAutoRepair)
  const [fix, setFix] = useState<{id?:symbol; message:string; restoreKey?:string; undo?:()=>boolean} | null>(null)
  const managed = useSyncExternalStore(runtime.subscribe, runtime.read)
  const [statusFilter, setStatusFilter] = useState<'' | 'working' | 'waiting'>('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [workspace, setWorkspace] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(native || taskPreview ? null : agentKey('atlas-main'))
  const [connections, setConnections] = useState<'all' | 'node' | null>(null)
  const [fileOwner, setFileOwner] = useState<{owner:string;title:string} | null>(null)
  const [composer, setComposer] = useState<{ id: string; excerpt: string; draft?: DeskDraft } | null>(null)
  const [handoffView, setHandoffView] = useState<string | null>(null)
  const [deskDrafts, setDeskDrafts] = useState<DeskDraft[]>([])
  const refreshDeskDrafts = useCallback(() => { readDeskDrafts().then(setDeskDrafts, () => undefined) }, [])
  useEffect(() => { if (handoffView === 'list') refreshDeskDrafts() }, [handoffView, refreshDeskDrafts])
  const [deskAccess, setDeskAccess] = useState<DeskAccessState>({ requests: [], grants: [] })
  const refreshDeskAccess = useCallback(() => { readDeskAccess().then(setDeskAccess, () => undefined) }, [])
  const [deskActions, setDeskActions] = useState<DeskAction[]>([])
  const refreshDeskActions = useCallback(() => { if (native) readDeskActions().then(setDeskActions, () => undefined) }, [])
  useEffect(() => { if (handoffView === 'list') refreshDeskActions() }, [handoffView, refreshDeskActions])
  // Requests arrive while the panel is closed too. Each scan of the chats brings their number.
  const deskWaiting = handoffView === 'list' ? deskAccess.requests.length + deskActions.filter(a => a.state === 'waiting').length
    : snapshot.deskWaiting ?? 0
  const [traffic, setTraffic] = useState(false)
  const [linkFilters, setLinkFilters] = useState(() => ({
    ...defaultFilters, category: native ? '' : location.hash === '#waiting' ? 'wait'
      : location.hash === '#artifact-paths' ? 'artifact' : '',
  }))
  const pathKind = traffic ? '' : linkFilters.category
  const [highlight, setHighlight] = useState<string | null>(null)
  const [inspectorOpen, setInspectorOpen] = useState(!native && !taskPreview)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [query, commitQuery] = useState('')
  const [drafts] = useState(sessionDrafts)
  const [placements,setPlacements]=useState(()=>new Map<string,Placement>())
  const [focusTick, setFocusTick] = useState(0)
  const [chatVisit,setChatVisit]=useState(0)
  const [busy, setBusy] = useState(native)
  const [scanError, setScanError] = useState<string | null>(null)
  const search = useRef<SearchHandle>(null)
  function setQuery(text: string) {
    search.current?.replace(text)
    commitQuery(text)
  }
  const filter = useRef<HTMLDivElement>(null)
  const refreshNow = useRef<() => Promise<unknown>>(() => Promise.resolve(false))
  const scanQueue = useRef<Promise<unknown>>(Promise.resolve())

  useEffect(() => {
    let live = true
    let pending = false
    const refresh = () => {
      if (pending) return scanQueue.current
      pending = true
      setBusy(true)
      scanQueue.current = scanQueue.current.then(async () => {
        if (!live) return
        try {
          const result = await readSnapshot(history, local, olderChats)
          if (live) {
            setSnapshot(result)
            setScanError(null)
            return true
          }
        } catch (cause) {
          if (live) setScanError(formatError(cause))
        } finally {
          pending = false
          if (live) setBusy(false)
        }
      })
      return scanQueue.current
    }
    refreshNow.current = refresh
    refresh()
    const timer = window.setInterval(refresh, refreshMs)
    return () => { live = false; window.clearInterval(timer) }
  }, [history, local, olderChats])

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return
      if ((event.metaKey || event.ctrlKey) && event.key===',' && !event.altKey && !event.shiftKey && !event.isComposing) {
        event.preventDefault()
        setFilterOpen(false)
        setSettings(true)
      }
      if (event.isComposing || event.altKey || event.shiftKey) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'b' &&
          !(event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]'))) {
        event.preventDefault()
        if (!event.repeat) setSidebarOpen(open => !open)
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        search.current?.focus()
      }
      if (event.key === 'Escape') setFilterOpen(false)
    }
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !filter.current?.contains(event.target)) setFilterOpen(false)
    }
    window.addEventListener('keydown', keydown)
    window.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('pointerdown', outside)
    }
  }, [])

  const viewedNode = inspectorOpen && !connections && !composer && !handoffView && !settings &&
    !usage && !schedules && !nextOpen && !fileOwner && !retry ? selected : null
  const names = useNodeNames()
  const {spaces,availableAgents:originalAgents} = useMemo(() => {
    const folders=snapshot.spaces.filter(space => local || space.source.toLowerCase() === 'conductor')
    const visibleSpaces = new Set(folders.map((space) => space.id))
    const rows = snapshot.agents.filter(agent => visibleSpaces.has(agent.space) && (history || !agent.history))
    const threads=placeAgents(managed.map(asAgent),placements,[managedSpace,...folders],rows)
    const all=threads.some(a=>a.space===managedSpace.id)?[managedSpace,...folders]:folders
    return {spaces:all.map(item=>withName(item,names)),availableAgents:[...threads,...rows].map(item=>withName(item,names))}
  }, [snapshot.agents,snapshot.spaces,local,history,managed,names,placements])
  const {agents:availableAgents,open:editTaskTitle,dialog:taskTitleDialog}=useTaskTitles(originalAgents)
  const visibleChat=viewedNode&&availableAgents.find(a=>a.parent&&agentKey(a.parent)===viewedNode&&placements.get(a.id)?.continuation)
  const viewing=visibleChat?agentKey(visibleChat.id):viewedNode
  const questions = useQuestions(native, availableAgents)
  const updates = useAgentUpdates(managed,viewing,native,questions.rows)
  const {notice,queue:notices} = updates
  const questionNodes = useMemo(() => new Set(questions.rows.map(r=>r.node)),[questions.rows])
  const [reviews,updateReviews]=useState(new Map<string,ReviewCase>())
  const agents = useMemo(() => {
    const badges=new Map<string,string>()
    for(const r of reviews.values()){
      if(r.pending)badges.set(r.pending.target,r.paused?'Ⅱ':'?')
      for(const round of r.history)badges.set(round.target,round.outcome==='pass'?'✓':round.outcome==='return'?'↩':'?')
    }
    if(!badges.size&&!questionNodes.size)return availableAgents
    return availableAgents.map(a=>{
      const badge=badges.get(a.id)
      return {...a,...(questionNodes.has(a.id)?{status:'waiting'}:{}),...(badge?{taskDisplay:badge+' '+a.title}:{})}
    })
  },[availableAgents,questionNodes,reviews])
  const boards = useWorkbenches(spaces)
  useLayoutEffect(()=>indexProjects(spaces,agents,boards.boards,managed,chatLanguage),
    [spaces,agents,boards.boards,managed])
  const playbooks=usePlaybooks(boards,updates.playbook,t=>{setSchedules(false);openWorkbench(t)})
  const board = boards.active
  const task = boards.tasks.find(t=>t.id===board?.id)
  const mainAgent=task&&boards.mainAgents.get(task.id)
  const workers = useMemo(()=>{
    const ids=task?projectWorkers(task.id,journal.records):new Set<string>()
    if(mainAgent)ids.add(agentKey(mainAgent))
    if(task)for(const r of managed)if(r.role?.source===projectSource(task.id))ids.add(agentKey(r.id))
    return ids
  },[task,journal.records,mainAgent,managed])
  const historyTask = boards.tasks.find(t=>t.id===boards.historyId)
  const outputKeys = useMemo(()=>new Set(task?.outputs?.map(spaceKey)),[task])
  const space = spaces.find((item) => item.id === workspace)
  const missingLocal = local && !space && workspace ? historySources[workspace] : null
  const canBrowseOlder = workspace === 'local:vscode' || workspace === 'local:copilot'
  const sources = useArtifactSources(!!snapshot.artifactDiscovery, agents, managed, selected, snapshot.scanned)
  const library = useArtifacts(sources)
  const checks = useAutoSetup(preference.enabled, agents, !!snapshot.scanned)
  function reviewSetup() {
    preference.dismissWelcome()
    setSettings('setup')
  }
  function toggleSetup() {
    if (checks.enabled && !preference.restoreLocal) {
      setOlderChats(false)
      if (workspace?.startsWith('local:')) chooseSpace(null)
    }
    preference.toggle()
  }
  const artifacts = useMemo(() => projectArtifacts(library.shown), [library.shown])
  const hiddenOwnership=useMemo(()=>{
    if(library.filter==='All')return []
    const shown=new Set(library.shown)
    return projectArtifacts(library.items.filter(item=>!shown.has(item))).links
  },[library.filter,library.shown,library.items])
  const nodes = useMemo(() => indexNodes([...spaces, ...artifacts.roots], agents), [spaces, agents, artifacts])
  const [sentLinks,setSentLinks]=useState<Relation[]>([])
  const links = useMemo(() => indexLinks([...snapshot.relations, ...artifacts.links, ...forwardLinks(managed, !native), ...sentLinks], nodes), [snapshot.relations, nodes, artifacts, managed, sentLinks])
  const reviewRelations=useMemo(()=>hiddenOwnership.length?[...links.direct,...hiddenOwnership]:links.direct,[links.direct,hiddenOwnership])
  const selectedArtifact = library.shown.find(item => spaceKey(item.id) === selected)
  const openedSample=useRef(false)
  useEffect(()=>{
    if(native || openedSample.current || !['#code','#viewer'].includes(location.hash))return
    const address=location.hash==='#viewer'?'http://localhost:4173/release':'/demo/relay/src/Canvas.tsx'
    const file=library.items.find(item=>item.address===address)
    if(file){openedSample.current=true;setSelected(spaceKey(file.id));setFocusTick(n=>n+1)}
  },[library.items])
  const handoffs = useHandoffs(agents, snapshot.scanned)
  const suggestions=useMemo(()=>nextTasks({agents,spaces,relations:snapshot.relations,handoffs:handoffs.records,
    forwards:journal.records,now:snapshot.scanned}),[agents,spaces,snapshot.relations,handoffs.records,journal.records,snapshot.scanned])
  const projectInput=useMemo(()=>({
    incomplete:!!snapshot.warning,tasks:boards.tasks,boards:boards.boards,rows:suggestions,artifacts:new Set(library.bookmarks.map(b=>b.id)),
  }),[boards.tasks,boards.boards,suggestions,library.bookmarks,snapshot.warning])
  const runs=useSyncExternalStore(projectRuns.subscribe,projectRuns.read)
  const projects=useMemo(()=>projectNext({...projectInput,records:journal.records}).map((p):ProjectNext=>{
    const run=runs.get(p.source)
    if(run?.phase==='sharing')return {...p,category:'review',awaitingShare:true,assignable:false,
      title:'Review before sharing',reason:'Check the replies and recipients before starting the next steps.'}
    if(!run||!p.assignable)return p
    return {...p,assignable:false,category:finished(run)?'review':'running',
      title:finished(run)?'Check the project plan':'Follow the assignment',reason:'Review the current plan and its receipts.'}
  }),[projectInput,journal.records,runs])
  const createTeamTask=async(name:string,goal:string)=>{
    if(boards.tasks.some(t=>t.name.toLowerCase()===name.toLowerCase()))throw Error('Duplicate task')
    const id=newIdentifier()
    const item={id,name,goal,refs:[]}
    await boards.save([...boards.tasks,item])
    openWorkbench(item)
    return id
  }
  const requests=workflows.active.filter(r=>r.state==='requested'&&r.executor!=='chat').length
  // A chat may ask to show a workflow. Wait until no other dialog is open.
  const workflowFocus=!nextOpen&&!settings&&!schedules&&!remote&&!retry&&!composer?workflows.focus:null
  useEffect(()=>{
    if(!workflowFocus)return
    workflowStore.clearFocus()
    openStudio(workflowFocus)
  },[workflowFocus])
  const teamRun=useTeamActions(managed,projects,runs,task&&!nextOpen&&!scanError?projectSource(task.id):undefined)
  const heldProjects=useMemo(()=>new Set(projects.filter(p=>{
    const run=runs.get(p.source)
    return run?(!finished(run)||run.phase==='interrupted'||run.steps.some(s=>s.rating!=='accepted')):
      projectReceipts(journal.records,p.source).some(r=>['Queued','Submitted','Stopped','Unconfirmed','Replied'].includes(r.steps.at(-1)?.state??''))
  }).map(p=>p.source)),[projects,journal.records,runs])
  const guardedSuggestions=useMemo(()=>guardProjectSessions(suggestions,projects,heldProjects),[suggestions,projects,heldProjects])
  const activeSuggestions=guardedSuggestions.filter(r=>skipped.get(r.key)!==r.version)
  const heldSessionKeys=useRef(new Set<string>())
  useLayoutEffect(()=>{heldSessionKeys.current=new Set(projects.filter(p=>heldProjects.has(p.source)).flatMap(p=>p.related))},[projects,heldProjects])
  // Hypothetical eligibility for the review screen only. Dispatch below needs
  // explicit confirmation of each restored attempt for this exact project.
  const cleared=useMemo(()=>projectNext({...projectInput,records:journal.records.filter(r=>
    !r.source.startsWith('agent:project:')||(r.steps.at(-1)?.state!=='Replied'&&!runtime.journal.canCheckProject(r)))}),[projectInput,journal.records])
  const lastProjects=useRef({boards,projectInput,history,local,olderChats})
  useLayoutEffect(()=>{lastProjects.current={boards,projectInput,history,local,olderChats}})
  const lastHandoffs=useRef(handoffs.records)
  useLayoutEffect(()=>{lastHandoffs.current=handoffs.records},[handoffs.records])
  async function verifyTask(row:NextTask) {
    // Serialize final discovery with ordinary polls. Identity, revision, delivery
    // and in-flight family work must still match the row the user saw.
    const next=scanQueue.current.then(()=>readSnapshot(history,local,olderChats))
    scanQueue.current=next.catch(()=>undefined)
    try{
      const fresh=await next
      setSnapshot(fresh);setScanError(null)
      const matched=nextTasks({agents:[...placeAgents(runtime.read().map(asAgent),placements,fresh.spaces,fresh.agents),...fresh.agents],spaces:[managedSpace,...fresh.spaces],
        relations:fresh.relations,handoffs:lastHandoffs.current,forwards:runtime.journal.read().records,now:fresh.scanned})
        .find(t=>t.key===row.key)
      return !heldSessionKeys.current.has(row.key) && !!matched && matched.version===row.version && (matched.assignable||!!matched.needsCheck)
    }catch{setScanError('Could not verify current tasks. Refresh before assigning.');return false}
  }
  async function verifyProject(row:ProjectNext,own:ReadonlySet<string>,checked:readonly ForwardRecord[]){
    const before=lastProjects.current
    const next=scanQueue.current.then(()=>readSnapshot(before.history,before.local,before.olderChats))
    scanQueue.current=next.catch(()=>undefined)
    try{
      const fresh=await next
      const latest=lastProjects.current
      if(latest.history!==before.history||latest.local!==before.local||latest.olderChats!==before.olderChats||latest.boards.issue)return false
      const tasks=native?parseTasks(localStorage.getItem(taskKey)):latest.boards.tasks
      if(JSON.stringify(tasks)!==JSON.stringify(latest.boards.tasks))return false
      const records=runtime.journal.read().records.filter(r=>!own.has(r.token)&&
        (!r.source.startsWith('agent:project:')||r.steps.at(-1)?.state!=='Replied')&&
        !(r.source.startsWith(row.source+':')&&checked.includes(r)&&runtime.journal.canCheckProject(r)))
      const rows=nextTasks({agents:[...placeAgents(runtime.read().map(asAgent),placements,fresh.spaces,fresh.agents),...fresh.agents],spaces:[managedSpace,...fresh.spaces],
        relations:fresh.relations,handoffs:lastHandoffs.current,forwards:records,now:fresh.scanned})
      const project=projectNext({incomplete:!!fresh.warning,tasks,boards:workbenches(fresh.spaces,tasks).boards,artifacts:latest.projectInput.artifacts,
        rows,records}).find(p=>p.source===row.source)
      setSnapshot(fresh);setScanError(null)
      return !!project?.assignable&&project.version===row.version
    }catch{setScanError('Could not verify the project. Refresh and check saved tasks.');return false}
  }
  function showNext(project?:string){
    setSchedules(false)
    const name=project?.trim().toLowerCase()
    const preferred=name?projects.find(p=>p.task.name.toLowerCase()===name):undefined
    if(project!==undefined&&(!projects.length||name&&!preferred)){
      // An unknown name is a new editable draft, never a similarly named target.
      boards.edit({refs:[],draft:{name:project.length<=80?project:'',goal:project.length>80?project:''}})
      return
    }
    openNext(preferred?.task.id??projects.find(p=>p.awaitingShare)?.task.id??task?.id??projects[0]?.task.id??true)
  }
  const openRecord = handoffs.records.find(row => row.token === handoffView) ?? null
  const candidate = selected ? nodes.get(selected) : undefined
  const selectedNode = !board || (candidate && (board.members.has(candidate.space.id) || workers.has(selected??'') || selectedArtifact)) ? candidate : undefined
  // A checkout can move the selected workspace away from a task during refresh.
  useEffect(() => {
    if (!board || !selected || selectedNode) return
    setSelected(null)
    if (!connections && !handoffView) setInspectorOpen(false)
  }, [board, selected, selectedNode, connections, handoffView])
  const selectedAgent = selectedNode?.agent ?? undefined
  const selectedSpace = selectedNode?.space
  async function freshDirectory(){
      const next=scanQueue.current.then(()=>readSnapshot(history,local,olderChats))
      scanQueue.current=next.catch(()=>undefined)
      const fresh=await next
      setSnapshot(fresh)
      const spaces=[managedSpace,...fresh.spaces]
      const rows=placeAgents(runtime.read().map(asAgent),placements,spaces,fresh.agents)
      return {spaces,agents:[...rows,...fresh.agents],placements}
  }
  const occupiedDraft=(key:string)=>!!drafts.read()[key]||!!origins[key]
  const [branchFrom,setBranchFrom]=useState<Endpoint>()
  const directory={agents,spaces,placements}
  const sourceTasks=(id:string)=>boards.tasks.filter(t=>boards.mainAgents.get(t.id)===id || managed.some(r=>r.id===id&&r.role?.source===projectSource(t.id)) || projectWorkers(t.id,journal.records).has(agentKey(id)))
  const handoff=useNodeHandoff({agents,spaces,placements,defaults:{device,checks},artifacts:library.items,
    mac:native&&!otherDesktop,detail:readDetail,records:handoffs.records,
    sourceTasks,
    fresh:freshDirectory, occupied:occupiedDraft,
    draft:(key,text)=>drafts.write(key,text),
    startChild:(to,setup,text,source,others)=>openChild(to.agent,to.space,to.draftKey,setup,text,source,others),
    visit:key=>{setChatVisit(n=>n+1);visit(key)},
    recorded:(from,to)=>{
      const target=to.key,at=Date.now(),keys=new Set(from.map(a=>a.key))
      setSentLinks(rows=>{
        const links=from.map(({key:source}):Relation=>{
          const old=rows.find(r=>r.source===source&&r.target===target)
          const timeline=[...old?.timeline??[],{at,state:to.agent.kind==='session'?'Posted':'Replied'}].slice(-50)
          return {source,target,at,count:(old?.count??0)+1,kind:'forward',timeline,
            evidence:'Confirmed canvas handoff in this window. Delivery does not verify task completion.'}
        })
        return [...links,...rows.filter(r=>r.target!==target||!keys.has(r.source))].slice(0,100)
      })
      void refreshNow.current()
    },
  })
  const [teamFit,requestTeamFit]=useState(0)
  const batch=useAgentBatch({agents,workflow:members=>openStudio({members}),picking:!!handoff.pick,handoff:handoff.beginMany,archived:keys=>{
    if(selectedAgent && keys.has(nameKey(selectedAgent))){close();setSelected(null)}
  }})
  const [reviewFrom,setReviewFrom]=useState<Endpoint>()
  const [runView,showRun]=useState<{owner:Owner;tool:RunTool;key:string;viewId:string;docked?:'working'|'settled'}>()
  function openRun(item:string|Task,tool:RunTool='run'){
    const owner=ownerFor(item,directory,batch.hidden)
    // A second entry point must never retarget or replace a live execution.
    if(!owner)return
    const viewId=newIdentifier()
    showRun(prev=>prev?.docked==='working'
      ? {...prev,docked:undefined}
      : {owner,tool,viewId,key:typeof item==='string'?item:''})
  }
  const runItem=runView&&(runView.key||boards.tasks.find(t=>t.id===runView.owner.task?.id))
  function beginReview(key:string){
    const existing=[...reviews.values()].find(x=>x.pending&&agentKey(x.pending.target)===key||x.history.some(r=>agentKey(r.target)===key))
    const from=endpoint(directory,existing?.source??key)
    if(from)setReviewFrom(from)
  }
  function startReviewer(setup:Setup,text:string,source:string){
    if(!reviewFrom)throw Error('Select a source.')
    const {agent,space}=reviewFrom
    const id=startManagedChat({...setup,restricted:true},text,source)
    setPlacements(rows=>new Map(rows).set(id,{workspace:spaceIdentity(space),
      parent:{id:agent.id,sid:agent.sid,provider:agent.provider}}))
    selectNode(agentKey(id));setFocusTick(n=>n+1)
    return id
  }
  function beginBranch(key:string){
    const from=endpoint(directory,key)
    handoff.cancel()
    if(from)setBranchFrom(from)
  }
  function createBranch(setup:Setup,branch:BranchSnapshot){
    if(!branchFrom)return
    const {agent,space,chat}=branchFrom
    const projects=[...new Set([...refsFor(branchFrom.key),...refsFor(agentKey(chat.id))])]
    const id=createManaged({...setup,projects})
    const placement:Placement={branch,workspace:spaceIdentity(space),parent:{id:agent.id,sid:agent.sid,provider:agent.provider}}
    setPlacements(rows=>new Map(rows).set(id,placement))
    setBranchFrom(undefined)
    // A new node is not in the previous render's index yet.
    if(streams.focused)streams.choose(null)
    if(board&&!board.members.has(space.id))boards.select(null)
    if(workspace&&workspace!==space.id)setWorkspace(null)
    setQuery('')
    setStatusFilter('')
    selectNode(agentKey(id))
    setFocusTick(tick=>tick+1)
    requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('.inspector:has(.branch-snapshot) .runtime-composer textarea')?.focus())
  }
  function openChild(agent:Agent,space:Space,key:string,setup:Setup,text:string,source?:string,others?:string[]){
    const id=startManagedChat({...setup,projects:[scopeRef(space)]},text,source,others)
    const placement:Placement={workspace:spaceIdentity(space),continuation:key,
      parent:{id:agent.id,sid:agent.sid,provider:agent.provider}}
    setPlacements(previous=>new Map(previous).set(id,placement))
  }
  const child=selectedAgent&&selectedSpace&&childRoute(selectedAgent,selectedSpace,placements)
  const messageKey=child?.id?agentKey(child.id):child?.key??selected
  const questionId=child?.id??selectedAgent?.id
  const parent=child&&selectedAgent?.parent&&!selectedAgent.history
    ? agents.find(a=>a.id===selectedAgent.parent&&a.space===selectedAgent.space&&!a.history):undefined
  const continuation=child?.id?managed.find(row=>row.id===child.id):undefined
  const childChat=child&&selectedAgent&&selectedSpace?{
    defaults:{device,checks},thread:continuation,
    restore:continuation?.unsentDraft&&continuation.error&&!continuation.busy&&!continuation.queued?()=>{
      const row=runtime.read().find(r=>r.id===child.id)
      if(!row?.unsentDraft||row!==continuation||row.busy||row.queued||!row.error||
        drafts.read()[agentKey(row.id)]||drafts.read()[child.key]||placements.get(row.id)?.continuation!==child.key)return
      // Keep the failed thread under My agents. A restored draft needs a new
      // explicit Send and must never carry a previous account or tool grant.
      drafts.write(child.key,row.unsentDraft)
      setPlacements(previous=>{
        if(previous.get(row.id)?.continuation!==child.key)return previous
        const next=new Map(previous)
        next.delete(row.id)
        return next
      })
    }:undefined,
    start:(setup:Setup)=>{
      const draft=drafts.read()[child.key]
      if(child.id||!draft?.trim())throw Error('Check the selected subagent and message.')
      openChild(selectedAgent,selectedSpace,child.key,setup,draft)
      drafts.write(child.key,'')
    },
    parent:parent?()=>{
      const route=childRoute(parent,selectedSpace,placements)
      const key=route?.id?agentKey(route.id):route?.key??agentKey(parent.id)
      const text=drafts.read()[child.key]
      if(text?.trim()){
        if(drafts.read()[key]||origins[key])throw Error('The parent already has a draft. Copy this message to keep both.')
        drafts.write(key,text)
      }
      visit(agentKey(parent.id))
    }:undefined,
  }:undefined
  const related = selectedNode ? links.direct.filter(link => touches(link, selectedNode, nodes)) : []
  const highlighted = highlight ? links.byKey.get(highlight) ?? null : null
  const overview = traffic && (!highlighted || highlighted.kind === 'traffic')
  const allLinks = traffic ? links.traffic : links.direct
  const normalized = query.trim().toLowerCase()
  const filtering = Boolean(normalized || statusFilter)
  const baseVisible = useMemo(() => {
    if (missingLocal) return { nodes: [], spaces: [], working: 0, waiting: 0 }
    const scopedSpaces = board ? spaces.filter(item => board.members.has(item.id)||item.id===managedSpace.id&&workers.size>0) : space ? [space] : spaces
    const scoped = board ? agents.filter(agent => board.members.has(agent.space)||workers.has(agentKey(agent.id)))
      : space ? agents.filter(agent => agent.space === space.id) : agents
    const unarchived = batch.hidden?.size ? scoped.filter(a=>!batch.hidden!.has(nameKey(a))) : scoped
    const byId = new Map(unarchived.map((agent) => [agent.id, agent]))
    const bySpace = new Map(scopedSpaces.map((item) => [item.id, item]))
    const included = new Set<string>()
    let working = 0
    let waiting = 0
    for (const agent of unarchived) {
      const agentSpace = bySpace.get(agent.space)
      const fields = [agent.title, agent.taskTitle, agent.canvasName, agent.previousTitle, agentSpace?.directoryName, agentSpace?.canvasName, agent.provider, agent.model, statusText[agent.status], agent.sid, agent.id, agentSpace?.name, agentSpace?.project, agentSpace?.branch, agentSpace?.repoLabel]
      if (statusFilter && agent.status !== statusFilter) continue
      if (normalized && !fields.some((field) => field?.toLowerCase().includes(normalized))) continue
      if (agent.status === 'working') working++
      if (agent.status === 'waiting') waiting++
      let ancestor: Agent | undefined = agent
      while (ancestor && !included.has(ancestor.id)) {
        included.add(ancestor.id)
        ancestor = ancestor.parent ? byId.get(ancestor.parent) : undefined
      }
    }
    const nodes = unarchived.filter((agent) => included.has(agent.id))
    const populated = new Set(nodes.map((agent) => agent.space))
    const matchedSpaces = filtering ? scopedSpaces.filter((item) => populated.has(item.id) || (
      normalized && !statusFilter &&
      [item.name, item.canvasName, item.directoryName, item.project, item.branch, item.repoLabel].some((field) => field?.toLowerCase().includes(normalized))
    )) : scopedSpaces
    return { nodes, spaces: matchedSpaces, working, waiting }
  }, [agents, batch.hidden, board, workers, filtering, missingLocal, normalized, space, spaces, statusFilter])

  const streams=useWorkstreams({
    snapshot,boards,spaces:baseVisible.spaces,agents:baseVisible.nodes,relations:reviewRelations,handoffs:handoffs.records,allSpaces:spaces,
    scope:JSON.stringify([board?.id,workspace,normalized,history,local,statusFilter,olderChats]),
    safe:!!snapshot.scanned && !scanError && !snapshot.warning,
    refresh:()=>refreshNow.current(),
    activate:()=>{boards.showHome(false);resetLinks();setLinkFilters(defaultFilters);setInspectorOpen(false);setFix(null)},
    leaveTask:()=>openWorkbench(null),
  })
  const visible=useMemo(()=>filterStream(baseVisible,streams.focused),[baseVisible,streams.focused])
  const visibleSpaceKeys = new Set(visible.spaces.map(item => spaceKey(item.id)))
  const inBoard = (key: string) => workers.has(key)||board?.members.has(nodes.get(key)?.space.id ?? '')
  const baseLinks = overview && (filtering || board)
    ? allLinks.filter(link => visibleSpaceKeys.has(link.source) && visibleSpaceKeys.has(link.target))
    : board ? allLinks.filter(link => inBoard(link.source) && (link.kind === 'artifact' || inBoard(link.target)))
    : space ? allLinks.filter(link =>
        nodes.get(link.source)?.space.id === space.id || nodes.get(link.target)?.space.id === space.id
      ) : allLinks

  const admitted=streams.focused?new Set([...visibleSpaceKeys,...visible.nodes.map(a=>agentKey(a.id))]):null
  const scopedLinks=admitted?baseLinks.filter(link=>admitted.has(link.source) && (link.kind==='artifact'||admitted.has(link.target))):baseLinks
  const scopeItems = connections === 'node' ? related : scopedLinks
  const filteredLinks = connections ? filterLinks(scopeItems, nodes, linkFilters) : board || admitted ? scopedLinks : allLinks
  const graphLinks = highlighted ? [highlighted] : filteredLinks
  const matchingRoutes = overview && (highlighted || linkFilters.category || linkFilters.query.trim())
    ? new Set(graphLinks.flatMap(link => [link.source, link.target])) : null
  const graphSpaces = useMemo(() => {
    if (missingLocal) return []
    if (matchingRoutes) return visible.spaces.filter(item => matchingRoutes.has(spaceKey(item.id)))
    if (overview || !artifacts.roots.length) return visible.spaces
    const owners = new Set([...visible.spaces.map(item => spaceKey(item.id)), ...visible.nodes.map(item => agentKey(item.id))])
    const linked = new Set(artifacts.links.filter(link => owners.has(link.source)).map(link => link.target))
    const roots = artifacts.roots.filter(item => linked.has(spaceKey(item.id)) ||
      (!filtering && outputKeys.has(spaceKey(item.id))) || (item.id === selectedArtifact?.id && !filtering && !space && !board))
    return [...visible.spaces, ...roots]
  }, [matchingRoutes, missingLocal, visible, overview, artifacts, selectedArtifact, filtering, space, board, outputKeys])
  const summarySpace = !selectedArtifact && inspectorOpen && selectedNode?.kind==='workspace'
    ? selectedNode.space : space
  const summaryScope = useMemo<CollaborationScope | undefined>(() => {
    if (task) {
      const project = projects.find(p=>p.task.id===task.id)
      return project && {kind:'task',project,workers,workspace:summarySpace?.id}
    }
    if (summarySpace) return {kind:'workspace',id:summarySpace.id}
  }, [task,projects,workers,summarySpace])
  const atHome = boards.home && !board && !workspace && !selected && !connections && !handoffView && !streams.focused
  const taskRoot = !!task && !filtering && !overview && (!task.refs.length || graphSpaces.length>0)
  const allBoards = !board && !space && !overview && !streams.focused ? boards.boards : undefined
  const boardCount = allBoards ? new Set(visible.spaces.map(item => repositoryBoard(item, allBoards)).filter(Boolean)).size
    : taskRoot || (board && visible.spaces.length) ? 1 : 0
  const nodeCount = overview ? graphSpaces.length : visible.nodes.length + graphSpaces.length + boardCount
  const artifactLinks = selectedNode && !selectedArtifact
    ? <>
      <ArtifactLinks buttonOnly={!!selectedAgent} library={library} owner={selectedNode.key} visit={visit} />
      {selectedNode.space.id !== managedSpace.id && !selectedAgent?.id.startsWith('managed:') && !selectedAgent?.history && !historySources[selectedNode.space.id] && (!otherDesktop || selectedNode.space.source === 'conductor') && <button className="files-trigger" onClick={() =>
        setFileOwner({ owner: selectedNode.key, title: selectedAgent?.title || selectedNode.space.name })}>
        <Files size={13} />Agent files
      </button>}
    </> : null

  function stageForward(source: string, target: string | null, text: string, fresh: boolean) {
    if (!target) {
      setPendingForward({ source, text })
      setSettings(true)
      return
    }
    const key = agentKey(target)
    if (source === key || !runtime.read().some(row => row.id === target)) throw Error('Target no longer available.')
    if (drafts.read()[key]?.trim()) throw Error('This agent has an unsent draft. Choose another agent or clear the draft first.')
    setOrigins(current => ({ ...current, [key]: { source, fresh } }))
    drafts.write(key, text)
    setWorkspace(null)
    visit(key)
  }

  function switchView(value: boolean) {
    if(streams.focused)streams.choose(null)
    setHandoffView(null)
    if (value) {
      setWorkspace(null)
      setQuery('')
      setStatusFilter('')
    }
    setHighlight(null)
    setLinkFilters(defaultFilters)
    setTraffic(value)
    setConnections('all')
    setInspectorOpen(true)
  }

  function resetLinks() {
    setHandoffView(null)
    setLinkFilters({...defaultFilters, category:pathKind})
    setHighlight(null)
    setConnections(null)
    setTraffic(false)
  }

  function taskHome() {
    openWorkbench(null)
    boards.showHome(true)
  }

  function openWorkbench(item: Workbench | Task | null) {
    boards.showHome(false)
    if(streams.focused)streams.choose(null)
    close()
    setWorkspace(null)
    setSelected(null)
    setQuery('')
    setStatusFilter('')
    boards.select(item && { id: item.id, name: item.name, kind: 'kind' in item ? item.kind : 'task' })
    if(item&&'kind' in item&&item.kind==='repository')setInspectorOpen(true)
  }

  function showMainAgent(item:Task,id:string) {
    openWorkbench(item)
    selectNode(agentKey(id))
    setChatVisit(value=>value+1)
    setFocusTick(tick=>tick+1)
  }

  function chooseSpace(id: string | null) {
    boards.showHome(false)
    if(streams.focused)streams.choose(null)
    boards.select(null)
    resetLinks()
    if (id && selectedSpace?.id !== id) {
      const show=nodes.has(spaceKey(id))&&!id.startsWith('artifact:')
      setSelected(show?spaceKey(id):null)
      setInspectorOpen(show)
    }
    setWorkspace(id)
  }

  function selectNode(key: string) {
    resetLinks()
    setSelected(key)
    setInspectorOpen(true)
  }

  function reveal(...keys: string[]) {
    if(admitted && keys.some(k=>!admitted.has(k) && !scopedLinks.some(l=>l.kind==='artifact' && l.target===k)))streams.choose(null)
    if (board && keys.some(key => !inBoard(key) && !outputKeys.has(key) &&
      !artifacts.links.some(link => link.target === key && inBoard(link.source)))) boards.select(null)
    if (workspace && keys.some(key => nodes.get(key)?.space.id !== workspace)) setWorkspace(null)
    if (filtering) {
      setQuery('')
      setStatusFilter('')
    }
  }

  function visit(key: string) {
    boards.showHome(false)
    if (outputKeys.has(key) && traffic) setTraffic(false)
    if(key.startsWith('space:artifact:') && !nodes.has(key))library.setFilter('All')
    reveal(key)
    selectNode(key)
    setFocusTick(tick => tick + 1)
  }

  function inspect(scope: 'all' | 'node') {
    setHandoffView(null)
    if (scope !== connections) setLinkFilters({...defaultFilters, category:overlayOnly(pathKind) ? '' : pathKind})
    setHighlight(null)
    setConnections(scope)
    if (scope === 'node') setTraffic(false)
    setInspectorOpen(true)
  }

  function choosePaths(category: string) {
    setHighlight(null)
    setHandoffView(null)
    // A canvas-wide choice replaces a node-specific interaction search.
    // Structural paths and handoffs do not have interaction-list records.
    if (connections) setConnections(overlayOnly(category) ? null : 'all')
    if ((handoffView || (connections && overlayOnly(category))) && !selectedNode) setInspectorOpen(false)
    setLinkFilters({...defaultFilters, category})
  }

  function filterStatus(status: typeof statusFilter) {
    boards.showHome(false)
    setHighlight(null)
    if (openRecord) setHandoffView('list')
    setStatusFilter(status)
  }

  function openLink(link: Relation) {
    setHandoffView(null)
    reveal(link.source, link.target)
    setConnections(connections ?? 'all')
    if (link.kind === 'traffic') setTraffic(true)
    setHighlight(linkKey(link))
    setInspectorOpen(true)
  }

  function showHandoffs(record?: Handoff) {
    resetLinks()
    if (record) {
      if (pathKind !== 'handoff') setLinkFilters(defaultFilters)
      reveal(agentKey(record.source), agentKey(record.target))
      setSelected(null)
    }
    setHandoffView(record?.token ?? 'list')
    setInspectorOpen(true)
  }

  function back() {
    if (!highlighted) return resetLinks()
    if (traffic && highlighted.kind === 'message') {
      const route = links.traffic.find(item => links.members.get(linkKey(item))?.includes(highlighted))
      if (route) return setHighlight(linkKey(route))
    }
    setHighlight(null)
  }

  function close() {
    setInspectorOpen(false)
    resetLinks()
  }

  const scope:Scope|undefined=selectedNode?.kind==='workspace'&&!selectedArtifact
    ? {key:'workspace:'+spaceIdentity(selectedNode.space),name:displayName(selectedNode.space),spaces:[selectedNode.space]}
    : !selectedNode&&board?.kind==='repository'
      ? {key:'workbench:'+board.id,name:board.name,spaces:spaces.filter(s=>board.members.has(s.id))}
      : undefined
  const message=scope&&<ScopeChat key={scope.key} scope={scope} agents={agents} defaults={{device,checks}}
    visit={id=>{
      const key=agentKey(id)
      if(nodes.has(key))return visit(key)
      // A new managed child joins the graph on the next render. A lookup
      // against the previous index would incorrectly leave its workbench.
      if(streams.focused)streams.choose(null)
      setQuery('')
      setStatusFilter('')
      selectNode(key)
      setFocusTick(tick=>tick+1)
    }} prepare={(item,setup)=>{
      let id=item.agent?.id
      if(item.create){
        id=createManaged({...setup,projects:[scopeRef(item.space)],title:item.title})
        const parent=item.agent
        const placement={workspace:spaceIdentity(item.space),parent:parent&&{id:parent.id,sid:parent.sid,provider:parent.provider}}
        const created=id
        setPlacements(previous=>new Map(previous).set(created,placement))
      }
      if(!id)throw Error('Check the destination.')
      const key=agentKey(id)
      if(drafts.read()[key]||origins[key])throw Error('This chat already has a draft. Review it first.')
      drafts.write(key,item.message)
      return id
    }}/>

  const historyCount = handoffs.records.length + journal.records.length
  const activeFilters = Number(history) + Number(local) + Number(Boolean(statusFilter)) + Number(olderChats)
  const warning = scanError ?? snapshot.warning
  const restricted = Boolean(filtering || linkFilters.category || linkFilters.query.trim())
  // Restoring a filter may hide a newer search. Never replace an edited view.
  const filterState = JSON.stringify([query, statusFilter, linkFilters, workspace, board?.id, overview])
  useEffect(() => { setFix(old => old?.restoreKey && old.restoreKey !== filterState ? null : old) }, [filterState])
  function applyRepair(action: Repair,id?:symbol) {
    if (action === 'clear') {
      if (!restricted) return false
      setQuery(''); setStatusFilter(''); setLinkFilters(defaultFilters)
      setFix({id,message:'Search and interaction filters cleared.', restoreKey:JSON.stringify(['', '', defaultFilters, workspace, board?.id, overview]), undo:() => {
        setQuery(query); setStatusFilter(statusFilter); setLinkFilters(linkFilters)
        return true
      }})
    } else if (action === 'refresh') {
      if (busy) return false
      refreshNow.current()
      setFix({message:'Refresh requested. Check the source status.'})
    } else {
      if (!repairView(action)) return false
      setFix({id,message: action === 'fit' ? 'View recentered.' : 'Layout rebuilt. Check both ends of the link.', undo:()=>repairView('undo')})
    }
    if(!id){
      setSettings(false)
      setPendingForward(null)
    }
    return true
  }

  const latest=useRef({restricted,warning,agents,filterState,fix,schedules})
  useLayoutEffect(()=>{latest.current={restricted,warning,agents,filterState,fix,schedules}})
  const checking=useRef(false)
  const repairs:Repairs={
    ...automatic,
    toggle:on=>setAutomatic(setAutoRepair(on)),
    current:fix?.id,
    undo:id=>{
      const last=latest.current.fix
      if(last?.id!==id || !last.undo || last.restoreKey && latest.current.filterState!==last.restoreKey)return false
      const ok=last.undo()
      setFix(ok?null:{message:'The view changed. Kept your latest edits.'})
      return ok
    },
    review:()=>{setSchedules(false);setSettings('assistant')},
    account:()=>{setSchedules(false);setSettings('profile')},
    view:()=>setSchedules(false),
    async run(issue,zh,checkOnly){
      const enabled=automatic.enabled && !checking.current
      if(enabled)checking.current=true
      try{
        return await runCheck(issue,zh,version,enabled,{
          inspect:()=>({...inspectView(),filtered:latest.current.restricted,warning:!!latest.current.warning,sources:latest.current.agents.length}),
          apply:applyRepair,
          refit:id=>{
            const {fix:last,schedules:open,filterState:key}=latest.current
            if(!open || last?.id!==id || last.restoreKey!==key || !last.undo || !repairView('fit'))return false
            const revision=viewRevision()
            const restore=last.undo
            setFix({...last,message:'Filters cleared and view recentered.',undo:()=>{
              if(viewRevision()!==revision || !repairView('undo'))return false
              return restore()
            }})
            return true
          },
          refresh:()=>refreshNow.current(),
          current:()=>latest.current.fix?.id,
          revision:viewRevision,
          send:getAccount(!native).captureBug(),
        },checkOnly)
      }finally{if(enabled)checking.current=false}
    }
  }

  const canAddOutput = task && !task.done && (task.outputs?.length ?? 0)<100
  return <QuestionContext.Provider value={questions}><TeamReplay live={{projects:cleared,
    gate:{verify:verifyProject,drafts:drafts.read},blocked:!!scanError||!snapshot.scanned||!!boards.issue}}
    visit={id=>{teamRun.close();setSchedules(false);openNext(id)}}><div data-grid={device.values.hideGrid?'off':'on'} data-contrast={device.values.highContrast?'high':'normal'} className={otherDesktop ? 'app native-title' : 'app'}>
    {canvasWeb&&<WebBar/>}
    <header className="titlebar" data-tauri-drag-region>
      {!native && <div className="traffic-lights" aria-hidden="true"><i /><i /><i /></div>}
      <div className="brand" data-tauri-drag-region>
        <button className="icon-button sidebar-toggle" aria-expanded={sidebarOpen} aria-controls="workspace-sidebar"
          aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
          title={`${sidebarOpen ? 'Hide' : 'Show'} sidebar · ${otherDesktop ? 'Ctrl' : '⌘'} B`}
          onClick={() => setSidebarOpen(!sidebarOpen)}>
          {sidebarOpen ? <PanelLeftClose size={17}/> : <PanelLeftOpen size={17}/>}
        </button>
        <img src="/mark.svg" alt="" width="27" height="27" draggable="false" data-tauri-drag-region />
        <span data-tauri-drag-region>Agent Canvas</span><small className="app-version" data-tauri-drag-region>{version}</small>
      </div>
      <div className="toolbar">
        <WorkspaceSearch ref={search} apply={value => {
          boards.showHome(false)
          setHighlight(null)
          if (openRecord) setHandoffView('list')
          commitQuery(value)
        }}/>
        <div className="filter-anchor" ref={filter}>
          <button className={`toolbar-button filter-button ${filterOpen || activeFilters ? 'is-active' : ''}`} aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}>
            <SlidersHorizontal size={15} /><span>Filter</span>{activeFilters > 0 && <span className="filter-count">{activeFilters}</span>}
          </button>
          {filterOpen && <div className="filter-menu">
            <label><ActivityIcon size={15} /> Working only <input type="checkbox" checked={statusFilter==='working'} onChange={event => filterStatus(event.target.checked ? 'working' : '')} /></label>
            <label title="Current waiting status, including ancestors for context"><Hourglass size={15} /> Waiting only <input type="checkbox" checked={statusFilter==='waiting'} onChange={event => filterStatus(event.target.checked ? 'waiting' : '')} /></label>
            <label><Monitor size={15} /> Standalone sessions <input type="checkbox" aria-describedby="standalone-scope" checked={local} onChange={(event) => {
              setLocal(event.target.checked)
              if (!event.target.checked) setOlderChats(false)
              if (!event.target.checked && workspace?.startsWith('local:')) chooseSpace(null)
            }} /></label>
            <small id="standalone-scope">{chatLanguage()
              ? '最近 48 小时的本机会话，最多 60 个主会话。要查看云端会话，请从左侧打开「云端会话」并启用对应来源。'
              : 'Up to 60 local chats from the last 48 hours. For cloud threads, open Cloud sessions in the sidebar and enable a source.'}</small>
            {local && <label title="Also include up to 60 older local VS Code and Copilot CLI chats"><Archive size={15} /> Older VS Code &amp; Copilot <input type="checkbox" checked={olderChats} onChange={event => setOlderChats(event.target.checked)} /></label>}
            <label><Archive size={15} /> Archived sessions <input type="checkbox" checked={history} onChange={(event) => setHistory(event.target.checked)} /></label>
          </div>}
        </div>
      </div>
      <div className="toolbar-right">
        <button className="toolbar-button up-trigger" title="Usage · Limits and tokens by platform" aria-label="Usage" onClick={()=>showUsage(true)}>
          <Gauge size={15}/><span>Usage</span>
        </button>
        <button className="toolbar-button sc-trigger" title="Schedules" aria-label="Schedules" onClick={()=>setSchedules(true)}>
          <CalendarClock size={15}/><span>Schedules</span>
        </button>
        <button className="toolbar-button relay-trigger" title={deskWaiting?(chatLanguage()?'等你确认的请求：':'Requests waiting for you: ')+deskWaiting:'Handoff history'}
          aria-label={deskWaiting?`Handoffs, ${deskWaiting} waiting`:'Handoffs'} aria-pressed={handoffView !== null}
          onClick={() => handoffView === 'list' ? close() : showHandoffs()}>
          <Route size={14} /><span>Handoffs</span>{!!historyCount && <b>{historyCount}</b>}
          {!!deskWaiting && <b className="relay-waiting">{deskWaiting}</b>}
        </button>
        <span className={`sync-label ${warning ? 'sync-warning' : ''}`} title={snapshot.scanned ? `Last refreshed ${time.format(snapshot.scanned)}` : undefined}>
          <StatusDot status={warning ? 'waiting' : 'working'} />{native ? (warning ? 'Read warning' : snapshot.scanned ? 'Live' : 'Connecting') : 'Demo mode'}
        </span>
        <button className="toolbar-button" title={chatLanguage()?'工作流':'Workflows'} aria-label={chatLanguage()?'工作流':'Workflows'} aria-haspopup="dialog" onClick={()=>openStudio(true)}>
          <Workflow size={15}/>{requests>0&&<b className="wf-badge">{requests}</b>}
        </button>
        <QuestionsButton inbox={questions} />
        <UpdatesButton updates={updates} />
        <button className="icon-button" title="Refresh" aria-label="Refresh" onClick={() => refreshNow.current()}><RefreshCw size={15} className={busy ? 'spin' : ''} /></button>
        <button className="icon-button" title="Settings · Connect or create an agent (⌘ / Ctrl + ,)" aria-label="Settings"
          onClick={() => setSettings(true)}><Settings size={16} /></button>
        <span className="toolbar-divider" />
        <button className={`icon-button ${inspectorOpen ? 'is-active' : ''}`} title={inspectorOpen ? 'Hide details' : 'Show details'} aria-label={inspectorOpen ? 'Hide details' : 'Show details'} aria-pressed={inspectorOpen} onClick={() => inspectorOpen ? close() : setInspectorOpen(true)}>
          <PanelRightOpen size={17} />
        </button>
      </div>
    </header>
    {usage&&<UsagePanel agents={agents} managed={managed} local={local} close={()=>showUsage(false)}
      accounts={()=>{showUsage(false);setSettings('accounts')}}/>}
    {preference.welcome && checks.enabled && <div className="welcome-slot">
      <SetupWelcome preview={!native} review={reviewSetup}
        turnOff={toggleSetup} dismiss={preference.dismissWelcome} plan={()=>{preference.dismissWelcome();setSettings('planner')}}/>
    </div>}
    <div className={`app-body ${sidebarOpen ? '' : 'without-sidebar'} ${inspectorOpen ? 'with-inspector' : ''}`}>
      <Sidebar home={taskHome} templates={showTemplates} workflows={()=>openStudio(true)} visit={visit} selected={selectedNode?.key??null} hidden={batch.hidden} crowded={streams.suggest} next={<NextShortcut projects={projects} rows={activeSuggestions} open={()=>showNext()}/>} chat={()=>setSchedules('chat')} model={boards} open={openWorkbench} spaces={spaces} agents={agents} active={space?.id ?? null} choose={chooseSpace}
        shelf={<><ArtifactShelf library={library} change={kind=>{
          if(library.filter===kind)return
          if(highlighted?.kind==='artifact' || (selectedArtifact && kind!=='All' && codeAddress(selectedArtifact.address)!==(kind==='Code'))){
            close()
            setSelected(null)
          }
          library.setFilter(kind)
        }} active={selected} visit={visit} owner={selectedNode && !selectedArtifact ? selectedNode.key : undefined} />
          <SetupShortcut checks={checks} open={reviewSetup}/>
          <SyncOffer preview={!native} open={()=>setSettings('profile')}/></>} />
      <main className="canvas">
        {runView&&<Suspense fallback={<div role="status" className="ca-toast">{chatLanguage()?'正在加载执行面板…':'Loading Auto Run…'}</div>}>
          <RunPanel key={runView.viewId} owner={runView.owner}
            current={runItem?ownerFor(runItem,directory,batch.hidden):undefined}
            zh={chatLanguage()} initial={runView.tool} defaults={{device,checks}} detail={readDetail}
            docked={!!runView.docked} dock={()=>showRun({...runView,docked:'working'})}
            reopen={()=>showRun({...runView,docked:undefined})}
            settled={()=>showRun(view=>view?.docked==='working'?{...view,docked:'settled'}:view)}
            close={()=>showRun(undefined)}/>
        </Suspense>}
        {atHome ? <TaskHome workflows={()=>openStudio(true)} templates={showTemplates} projects={projects} plan={openNext} model={boards} bookmarks={library.bookmarks} agents={agents} open={openWorkbench} chat={()=>setSchedules('chat')}/> : <>
        <div className="canvas-heading">
          <div className="canvas-caption">
            {space ? <Folder size={17} /> : <Layers3 size={17} />}
            <h1 title={board?.name}>{board?.name || (overview ? 'Workspace map' : space?.canvasName || space?.name || missingLocal || 'All workspaces')}</h1>
            {space?.branch && <span className="branch"><GitBranch size={12} /> {space.branch}</span>}
          </div>
          <div className="canvas-counts">
            <span title="Workbenches, workspaces, sessions, subagents and artifacts, including collapsed branches">{nodeCount.toLocaleString('en-US')} {nodeCount === 1 ? 'node' : 'nodes'}</span>
            {overview
              ? <span>{graphLinks.reduce((sum, link) => sum + link.count, 0)} messages</span>
              : statusFilter === 'waiting' ? <span><StatusDot status="waiting" />{visible.waiting} waiting</span>
              : <span title="Working agents matching the current view, including collapsed branches. Recent log updates alone do not count.">
                  <StatusDot status="working" />{visible.working} working
                </span>}
            <button className="toolbar-button map-toggle" aria-pressed={overview}
              aria-label={overview ? 'Show session tree' : 'Show workspace map'} onClick={() => switchView(!overview)}>
              <GitBranch size={13} />{overview ? 'Session tree' : 'Map'}
            </button>
            <button className="toolbar-button interaction-button" aria-pressed={!!connections}
              title="Browse interactions, including collapsed nodes" onClick={() => inspect('all')}>
              <Network size={13} />Interactions <b>{connections ? filteredLinks.length : pathKind && !overlayOnly(pathKind)
                ? scopedLinks.filter(link=>link.kind===pathKind).length : scopedLinks.length}</b>
            </button>
            {!traffic && <PathPicker items={scopedLinks} value={pathKind} change={choosePaths} />}
          </div>
        </div>
        {preference.warning && !settings && <div className="canvas-warning" role="alert">{preference.warning}</div>}
        {!!snapshot.ambiguousLogs && <div className="canvas-warning" role="status">
          <CircleAlert size={15} aria-hidden="true"/><span>Conflicting logs hidden for {snapshot.ambiguousLogs === 1
            ? 'one session ID' : snapshot.ambiguousLogs + ' session IDs'}. Check the original tools for duplicate copies.</span>
        </div>}
        {journal.issue && <div className="canvas-warning" role="alert">
          <CircleAlert size={15} aria-hidden="true" /><span>{journal.issue}</span>
          {journal.enabled && <button className="ca-shortcut" onClick={runtime.journal.retrySave}>Retry save</button>}
        </div>}
        {board && <BoardBar model={boards} open={openWorkbench} run={task?()=>openRun(task):undefined}/>}
        {task && <ProjectStrip repeat={()=>setSchedules({book:'',goal:task.goal||task.name})} plan={()=>openNext(task.id)} model={boards} task={task} bookmarks={library.bookmarks} home={taskHome}
          chat={()=>mainAgent?showMainAgent(task,mainAgent):boards.edit({task,refs:task.refs,chat:{message:'',zh:chatLanguage()}})}
          link={()=>library.edit({taskId:task.id})} visit={id=>visit(spaceKey(id))}/>}
        {summaryScope && !streams.focused && <ScopeSummary
          key={JSON.stringify([task?.id,summarySpace?.id])}
          scope={summaryScope} title={summarySpace ? displayName(summarySpace) : task?.name ?? ''}
          nodes={nodes} questions={questionNodes} relations={snapshot.relations} sent={sentLinks}
          handoffs={handoffs.records} journal={journal.records} visit={visit} openLink={openLink} openHandoff={showHandoffs}/>}
        {warning && <div className="canvas-warning" role="status"><CircleAlert size={15} /><span>{warning}</span>
          <button className="ca-shortcut" onClick={()=>setSettings('assistant')}>Troubleshoot</button></div>}
        <StreamBar model={streams} open={()=>setSchedules('organize')} visit={visit}/>
        {teamRun.notice}
        {batch.bar}
        {handoff.banner}
        <div className="graph-shell">
          <GraphRecovery enabled={automatic.enabled} review={repairs.review} begin={()=>{
            const send=getAccount(!native).captureBug()
            return recovered=>{if(automatic.enabled)void send({v:1,build:version,issue:'render',action:'remount',outcome:recovered?'verified':'failed'})}
          }}>
          <Graph teamActions={handoff.pick||batch.graph?.active?undefined:teamRun.actions} batch={batch.graph} agentAction={(key,action)=>action==='reviewer'?beginReview(key):action==='title'?editTaskTitle(key):action==='branch'?beginBranch(key):action==='handoff'?handoff.begin(key):openRun(key,action)}
            pickAgent={handoff.pick} taskRoot={taskRoot} outputs={filtering ? undefined : outputKeys} streamKey={streams.focused?JSON.stringify(streams.choice):undefined} workbench={board}
            workbenches={allBoards}
            context={inspectorOpen && selectedAgent && !overview && !connections && !handoffView ? {
              nodes, links: links.direct, scoped: Boolean(filtering || streams.focused || task), visit,
            } : undefined}
            onWorkbench={id => {
              if (!id) {
                if(board?.kind!=='repository'||(inspectorOpen&&!selectedNode&&!connections&&!handoffView))return boards.configure(board)
                resetLinks()
                setSelected(null)
                setInspectorOpen(true)
                return
              }
              const target = boards.boards.get(id)
              if (target?.kind === 'repository') openWorkbench(target)
            }}
            spaces={graphSpaces} agents={visible.nodes} selected={selected} onSelect={key => overview || nodes.get(key)?.space.source === 'artifact' ? visit(key) : selectNode(key)}
            handoffs={connections ? undefined : handoffs.records} highlightedHandoff={openRecord} onHandoff={showHandoffs}
            pathKind={pathKind} artifactRelations={artifacts.links} clearPaths={()=>choosePaths('')}
            browsePaths={pathKind === 'handoff' ? () => showHandoffs() :
              !connections && scopedLinks.some(link => link.kind === pathKind) ? () => inspect('all') : undefined}
            overview={overview} relations={graphLinks} highlighted={highlighted} onRelation={openLink}
            viewKey={JSON.stringify([space?.id, normalized, history, local, statusFilter, overview && linkFilters.query.trim(), overview && linkFilters.category, overview && highlight, board?.id, board?.kind === 'task' && board.refs])} focusTick={focusTick} teamFit={teamFit} />
          </GraphRecovery>
          {!taskRoot && !graphSpaces.length && <div className="canvas-empty">
            <span><Layers3 size={25} /></span>
            <h2>{busy && (!snapshot.scanned || missingLocal) ? 'Loading workspaces…' : missingLocal ? canBrowseOlder && olderChats ? `No supported ${missingLocal} sessions found` : `No ${missingLocal} sessions found in the last 48 hours` : matchingRoutes ? 'No matching routes' : filtering ? 'No matching sessions' : board ? 'No linked workspaces available' : 'No sessions'}</h2>
            {missingLocal && canBrowseOlder && !olderChats && !busy && <button className="toolbar-button" onClick={() => setOlderChats(true)}>Include older VS Code &amp; Copilot chats</button>}
            {missingLocal && <button className="toolbar-button" onClick={() => chooseSpace(null)}>Show all workspaces</button>}
            {!board && !missingLocal && !filtering && !matchingRoutes && !busy && <button className="toolbar-button" onClick={() => setSettings(true)}>Connect an agent</button>}
            {(filtering || matchingRoutes) && <button className="toolbar-button" onClick={() => { setQuery(''); setStatusFilter(''); setLinkFilters(defaultFilters) }}>Clear filters</button>}
          </div>}
        </div>
        </>}
        <CanvasDock project={!!canAddOutput} open={setSchedules} next={
          <NextShortcut dock projects={projects} rows={activeSuggestions} open={()=>showNext()}/>
        }/>
      </main>
      <DetailsPane sidebarOpen={sidebarOpen}>{inspectorOpen && (handoffView ? <HandoffPanel artifacts={library.items} records={handoffs.records} record={openRecord} nodes={nodes}
        desk={handoffView === 'list' ? <>
          <DeskActions actions={deskActions} nodes={nodes} refresh={refreshDeskActions}
            decline={action => { decideDeskAction(action, false).then(setDeskActions, refreshDeskActions) }}
            approve={action => { approveDeskAction(action, nodes.get(agentKey(action.target))?.agent ?? undefined, setDeskActions)
              .then(setDeskActions, refreshDeskActions).finally(() => refreshNow.current()) }} />
          <DeskAccess access={deskAccess} nodes={nodes} refresh={refreshDeskAccess}
            decide={(id, allow) => { decideDeskAccess(id, allow).then(setDeskAccess, refreshDeskAccess) }}
            revoke={id => { revokeDeskAccess(id).then(setDeskAccess, refreshDeskAccess) }} />
          <DeskDrafts drafts={deskDrafts} nodes={nodes} refresh={refreshDeskDrafts}
            open={draft => setComposer({ id: draft.source, excerpt: '', draft })}
            dismiss={id => { clearDeskDraft(id).then(refreshDeskDrafts, refreshDeskDrafts) }} />
        </> : null}
        forwards={<ForwardHistory projects={boards.tasks} journal={runtime.journal} nodes={nodes} visit={visit} preview={!native}
          control={runtime.forwardControl} recoverable={token => !!runtime.retryDraft(token)} recover={setReview} />}
        open={showHandoffs} visit={visit} back={() => showHandoffs()} close={close} issue={handoffs.issue}
        preview={!native} simulate={handoffs.simulate} review={handoffs.review} forget={token => { handoffs.forget(token); showHandoffs() }} />
        : connections ? <Connections artifacts={library.items} nodes={nodes} links={links} items={scopeItems}
        filters={linkFilters} filtered={filteredLinks} setFilters={setLinkFilters}
        selected={connections === 'node' ? selectedNode : undefined} highlighted={highlighted} traffic={traffic}
        setTraffic={switchView} open={openLink} visit={visit} close={close}
        back={back} />
        : selectedArtifact ? <ArtifactPanel key={JSON.stringify([selectedArtifact.id,selectedArtifact.address])} library={library} item={selectedArtifact} nodes={nodes}
          relatedTasks={boards.tasks.filter(t=>t.outputs?.includes(selectedArtifact.id))} openTask={openWorkbench}
          visit={visit} close={close} remove={() => {
            library.save(library.bookmarks.filter(a => a.id !== selectedArtifact.id))
            setSelected(null)
            close()
          }} />
        : !selectedNode&&scope ? <WorkbenchPanel name={scope.name} spaces={scope.spaces} agents={agents} visit={visit} close={close} message={message}/>
        : selectedNode?.kind === 'workspace' ? <WorkspacePanel message={message}
          tools={<SharePlan space={selectedNode.space} index={{spaces,agents,placements}} fresh={freshDirectory} mac={native&&!otherDesktop} occupied={occupiedDraft}/>} artifacts={artifactLinks && <div className="node-tools">{artifactLinks}</div>} space={selectedNode.space} agents={agents}
          visit={visit} count={related.length} inspect={() => inspect('node')} close={close} />
        : <Inspector openTeam={source=>{const project=projects.find(t=>t.source===source); if(project)openNext(project.task.id)}} rescan={()=>refreshNow.current()} beginReview={beginReview} beginBranch={beginBranch} branch={selectedAgent?placements.get(selectedAgent.id)?.branch:undefined}
          showUsage={()=>showUsage(true)} handoff={handoff} agents={agents} library={library} child={childChat} draftKey={messageKey}
          respond={questionId && questionNodes.has(questionId) ? ()=>questions.show(questionId) : undefined}
          recipients={managed} proceed={()=>{
          const source=managed.find(r=>r.id===selectedAgent?.id)
          if(!source||source.busy||source.queued||source.stopping)return
          setTransfer({source,draft:drafts.read()[agentKey(source.id)]??''})
          setSettings('planner')
        }} origin={messageKey ? origins[messageKey] : undefined}
        forward={(target, text, fresh) => {
          if (!selected || !selectedAgent) throw Error('Source no longer available.')
          stageForward(selected, target, text, fresh)
        }}
        managed={managed.find(r => r.id === selectedAgent?.id)} artifacts={artifactLinks} key={JSON.stringify([selectedAgent?.id, selectedAgent?.provider, selectedAgent?.sid,child?.key,chatVisit])} agent={selectedAgent} space={selectedSpace}
        visit={visit} count={related.length} inspect={() => inspect('node')}
        compose={(id, excerpt) => setComposer({ id, excerpt })}
        drafts={drafts} setDraft={(text) => { if (messageKey) {
          drafts.write(messageKey, text)
          if (!text.trim() && origins[messageKey]) setOrigins(current => ({ ...current, [messageKey]: undefined }))
        } }}
        close={close} locate={() => selected && visit(selected)} />)}</DetailsPane>
    </div>
    {taskTitleDialog}
    {batch.dialog}
    {handoff.dialog}
    {reviewFrom&&<Reviewer directory={directory} from={reviewFrom} zh={chatLanguage()} defaults={{device,checks}}
      record={reviews.get(reviewFrom.key)} detail={readDetail} start={startReviewer} close={()=>setReviewFrom(undefined)}
      save={value=>updateReviews(rows=>new Map(rows).set(reviewFrom.key,value))}/>}
    {branchFrom&&<NodeBranch directory={directory} from={branchFrom} zh={chatLanguage()} defaults={{device,checks}}
      tasks={sourceTasks(branchFrom.chat.id)} artifacts={library.items} detail={readDetail}
      close={()=>setBranchFrom(undefined)} create={createBranch}/>}
    {questions.open && <QuestionsDialog inbox={questions} visit={visit} />}
    {updates.open && <UpdatesDialog updates={updates} visit={visit} showBook={book=>setSchedules({book})} />}
    {notice && !library.notice && !settings && !schedules && !nextOpen && !retry && !composer && <div className="artifact-notice" role="status">
      <button className="toolbar-button" onClick={() => { if(notice.playbook)setSchedules({book:notice.playbook});else visit(agentKey(notice.id)); updates.dismiss(notice.id) }}>
        {notice.label} · {notice.title.slice(0, 40)}{notices.length > 1 && <span>+{notices.length - 1} more</span>}
      </button>
      <button className="icon-button" aria-label="Dismiss update" onClick={() => updates.dismiss(notice.id)}><X size={14} /></button>
    </div>}
    {retry && <ForwardDialog title={nodes.get(retry.source)?.agent?.title ?? 'Previous source · ' + retry.source.slice(-8)}
      retry={retry} targets={managed.filter(row => agentKey(row.id) !== retry.source)} preview={!native}
      close={() => setReview(null)} onDraft={(target, text, fresh) => stageForward(retry.source, target, text, fresh)} />}
    {historyTask && <TaskHistory task={historyTask} restore={boards.update}
      close={()=>boards.history(undefined)}/>}
    {boards.editing && <TaskDialog key={boards.editing.task?.id} bookmarks={library.bookmarks} model={boards} open={openWorkbench}
      run={item=>{boards.edit(null);openWorkbench(item);openRun(item)}}
      editing={boards.editing} defaults={{device,checks}} startChat={(item,setup)=>{
        let id=boards.mainAgents.get(item.id)
        if(!id){
          try {
            const projects=item.refs.flatMap(ref=>{
              const matches=spaces.filter(s=>s.repository===ref.repository&&s.branch===ref.branch)
              return matches.length?matches.map(scopeRef):['']
            })
            id=createManaged({...setup,projects})
          }
          catch(e) {
            openWorkbench(item)
            boards.edit({task:item,refs:item.refs,chat:boards.editing?.chat,error:(e as Error).message})
            return
          }
          boards.bindAgent(item.id,id)
          drafts.write(agentKey(id),[item.name,item.goal].filter(Boolean).join('\n\n'))
        }
        boards.edit(null)
        showMainAgent(item,id)
      }}/>}
    {teamRun.target&&<TeamRunDialog target={teamRun.target} projects={projects} cleared={cleared}
      checks={checks} failed={!!scanError} scanned={snapshot.scanned} gate={{verify:verifyProject,drafts:drafts.read}}
      visit={visit} edit={openNext} close={teamRun.close}/>}
    {studio && <WorkflowStudio initial={typeof studio==='string'?studio:undefined} members={typeof studio==='object'?studio.members:undefined} taskNames={boards.tasks.map(t=>t.name)}
      createTask={createTeamTask} close={()=>openStudio(false)}
      started={value=>{openStudio(false);openNext({started:value})}}
      openTask={id=>{openStudio(false);openNext(id)}}/>}
    {nextOpen && <NextUp key={typeof nextOpen==='string'?nextOpen:typeof nextOpen==='object'&&'started' in nextOpen?nextOpen.started.task:typeof nextOpen}
      initialTemplates={typeof nextOpen==='object'&&'templates' in nextOpen} started={typeof nextOpen==='object'&&'started' in nextOpen?nextOpen.started:undefined} approveNode={teamRun.approve} library={library} projects={projects} cleared={cleared} initialProject={typeof nextOpen==='string'?nextOpen:undefined}
      createTeamTask={createTeamTask}
      gate={{verify:verifyProject,drafts:drafts.read}}
      showTeam={row=>openWorkbench(row.task)} openProject={row=>{
        openNext(false)
        openWorkbench(row.task)
        if(managed.some(r=>r.role?.source===row.source))requestTeamFit(n=>n+1)
      }} spaces={spaces} rows={guardedSuggestions} boards={boards.boards} checks={checks}
      skipped={skipped} skip={item=>{
        if(!item){skip(new Map());return}
        profiles.count('hidden')
        skip(old=>new Map([...old.entries(),[item.key,item.version] as const].slice(-500)))
      }} drafts={drafts.read()} recipients={managed} verify={verifyTask} detail={id=>readDetail(id,null)}
      failed={!!scanError} scanned={snapshot.scanned} refreshing={busy} refresh={()=>refreshNow.current()}
      local={local} includeLocal={()=>setLocal(true)}
      accounts={()=>{openNext(false);setSettings('accounts')}}
      history={()=>{openNext(false);showHandoffs()}}
      visit={key=>{openNext(false);visit(key)}} close={()=>openNext(false)}/>}
    {boards.cloud && <ForgePanel model={boards} preview={!native} spaces={spaces} agents={agents}
      plan={text=>{boards.showCloud(false);setBranchDraft(text);setSettings('planner')}}
      remote={draft=>{boards.showCloud(false);setRemote(draft)}}
      visit={item=>{boards.showCloud(false);openWorkbench(item)}}/>}
    {remote && <RemoteTasks draft={remote} preview={!native} close={()=>setRemote(null)}
      login={()=>{setRemote(null);setSettings('profile')}}/>}
    {schedules && <SchedulePanel teamContext={task?{id:task.id,row:cleared.find(p=>p.task.id===task.id),gate:{verify:verifyProject,drafts:drafts.read}}:undefined} onMergeReview={zh=>{
      setSchedules(false)
      boards.showCloud(zh?'merge-zh':'merge')
    }} playbooks={playbooks} initialBook={typeof schedules==='object'?schedules:undefined} remote={draft=>{
      setSchedules(false)
      const context=draft?.plan&&task?.goal?'\n\nCanvas project context\n'+task.goal:''
      setRemote({title:task?.name??'',prompt:(draft?.prompt||task?.goal||'')+context,plan:draft?.plan})
    }} projectPanel={(task || atHome) && chatting ? zh=>
      <ProjectChat model={boards} task={task} zh={zh} bookmarks={library.bookmarks}
        close={()=>setSchedules(false)} visit={id=>visit(spaceKey(id))} open={openWorkbench}/> : undefined}
      projectAction={canAddOutput ?
      ()=>{setSchedules(false);library.edit({taskId:task.id})} : undefined} createTask={draft=>{
      setSchedules(false)
      boards.edit({ draft, chat:draft, refs: board?.kind==='repository' ? board.refs : [] })
    }} repairs={repairs} streams={streams} startChat={chatting||schedules==='organize'} submitOnOpen={schedules==='send'} organize={schedules==='organize'} next={showNext} close={()=>setSchedules(false)}
      setup={checks} welcome={preference.welcome} reviewSetup={()=>{setSchedules(false);reviewSetup()}}/>}
    {fix && !schedules && <div className="ca-toast" role="status">{fix.message}
      {fix.undo && <button className="toolbar-button" onClick={()=>setFix(fix.undo!() ? null :
        {message:'The view changed. Kept your latest edits.'})}>Undo repair</button>}
      <button className="icon-button" aria-label="Dismiss repair" onClick={()=>setFix(null)}><X size={14}/></button>
    </div>}
    {settings && <RuntimeSettings hub={{device,updates,boards,artifactWarning:sources.warning,leave:(action,id)=>{
        const project=id?boards.tasks.find(t=>t.id===id):undefined
        if(id&&!project)return
        setSettings(false)
        setPendingForward(null)
        if(action==='git')boards.showCloud(true)
        if(action==='remote')setRemote({title:'',prompt:''})
        if(action==='new')boards.configure()
        if(action==='edit'&&project)boards.edit({task:project,refs:project.refs})
        if(action==='history'&&project)boards.history(project.id)
        if(action==='artifact')library.edit({})
        if(action==='home')taskHome()
      }}} branchDraft={branchDraft} continuation={transfer?{draft:transfer.draft,from:transfer.source.name+' · '+(transfer.source.account?.label??'Default'),
        identity:transfer.source.account?.identity,excerpt:recentExcerpt(transfer.source.detail.events),exclude:transfer.source.harness+':'+(transfer.source.account?.profile??'default')}:undefined}
      openPlanner={settings==='planner'} openAccounts={settings==='accounts'||settings==='profile'} openProfile={settings==='profile'} preview={!native} detect={detect} openAssistant={settings==='assistant'} openSetup={settings==='setup'}
      setup={{...checks, preset:pendingForward && selectedAgent && pendingForward.source===agentKey(selectedAgent.id)
          ? {id:selectedAgent.provider,model:''} : checks.preset,
        warning:preference.warning, local, tasks:agents.filter(a=>!a.history).length,
        artifacts:library.items.length, discovery:sources.active, available:sources.available,
        toggleArtifacts:sources.toggle, toggle:toggleSetup,
        schedules:()=>{setSettings(false); setPendingForward(null); setSchedules(true)}
      }}
      context={{ warning:!!warning, filtered:restricted, apply:applyRepair }} close={() => { setSettings(false); setPendingForward(null) }}
      recent={pendingForward ? undefined : provider => {
        setSettings(false)
        close()
        setSelected(null)
        setLocal(true)
        boards.select(null)
        setWorkspace('local:' + provider)
        setStatusFilter('')
        setQuery('')
        setFocusTick(tick => tick + 1)
      }}
      create={(setup,plan) => {
        if (plan && pendingForward) throw Error('Finish the forward before starting an independent task.')
        if(plan&&transfer){
          const old=transfer.source
          if(!runtime.read().includes(old)||old.busy||old.queued||old.stopping||runtime.assignmentIssue(agentKey(old.id))||
            (setup.harness===old.harness&&((plan.account?.profile??'default')===(old.account?.profile??'default')||
              (old.account?.identity&&old.account.identity===plan.account?.identity)))){
            throw Error('The source or destination changed. Review the original conversation.')
          }
        }
        const contextual=pendingForward?refsFor(pendingForward.source):scope?.spaces.map(scopeRef)
        const id = createManaged({...setup,projects:contextual},plan,plan&&transfer?agentKey(transfer.source.id):undefined)
        if(plan?.rememberPriority)profiles.remember(plan.record.task,plan.record.priority,plan.rememberPriority==='override-memory')
        setSettings(false)
        if (pendingForward) {
          stageForward(pendingForward.source, id, pendingForward.text, true)
          setPendingForward(null)
          return
        }
        // A new agent is already visible in All workspaces, even if the local scan is still running.
        chooseSpace(workspace || board ? managedSpace.id : null)
        setStatusFilter('')
        setQuery('')
        selectNode(agentKey(id))
        setFocusTick(tick => tick + 1)
      }} />}
    {fileOwner && <AgentFiles {...fileOwner} preview={!native} close={() => setFileOwner(null)} />}
    {libraryExample && <LibraryDialog close={()=>showLibraryExample(false)}/>}
    {library.editing && <ArtifactDialog deliver={async (taskId, id)=>{
      const owner = boards.tasks.find(t=>t.id===taskId)
      if (!owner) throw Error('This task is no longer available.')
      if (!owner.outputs?.includes(id)) await boards.update({...owner, outputs:[...(owner.outputs ?? []),id]})
      library.setFilter('All')
      close()
      setSelected(spaceKey(id))
      setInspectorOpen(true)
      setFocusTick(tick=>tick+1)
    }} library={library} nodes={nodes} editing={library.editing} visit={visit} />}
    {library.notice && <div className="artifact-notice" role="status">{library.notice}
      <button className="icon-button" aria-label="Dismiss" onClick={library.dismiss}><X size={14} /></button>
    </div>}
    {composer && <HandoffComposer source={agents.find(a => a.id === composer.id) ?? null} agents={agents} draft={composer.draft}
      spaces={spaces} records={handoffs.records} excerpt={composer.excerpt} preview={!native} onClose={() => setComposer(null)}
      onRevealImport={async (sid) => {
        const fresh = await readSnapshot(history, true, olderChats)
        const thread = fresh.agents.find(a => a.sid === sid && a.provider.toLowerCase() === 'codex' && a.kind === 'local')
        const edge = thread && fresh.relations.find(r => r.kind === 'import'
          && r.source === agentKey(composer.id) && r.target === agentKey(thread.id))
        if (!edge) throw new Error('The import link is not visible yet. Refresh the view or check Codex history.')
        setSnapshot(fresh)
        setLocal(true)
        setComposer(null)
        setWorkspace(null)
        setSelected(null)
        switchView(false)
        openLink(edge)
        setFocusTick(n => n + 1)
      }}
      onPrepare={async (target, brief, review) => {
        const record = await handoffs.prepare(composer.id, target, brief, review)
        if (composer.draft) clearDeskDraft(composer.draft.id).catch(() => undefined)
        setComposer(null)
        showHandoffs(record)
      }} />}
  </div></TeamReplay></QuestionContext.Provider>
}

createRoot(document.getElementById('root')!).render(<CanvasDraftProvider><App /></CanvasDraftProvider>)
