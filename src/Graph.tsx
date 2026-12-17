import { reportBadge, useWaitReports } from './WaitReportPanel'
import { AgentMenu, type MenuAnchor } from './AgentMenu'
import { relatedAgents, relatedPageSize } from './relatedAgents'
import { BranchSort } from './BranchSort'
import { ranksFor, readOrder, recordOpen, storeOrder, type Order } from './branchOrder'
import { useCardPositions } from './useCardPositions'
import { chatLanguage } from './CanvasComposer'
import { useTitleQueue } from './TaskTitles'
import { cardName, displayName, nameHint, nameKey } from './nodeNames'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react'
import {
  Background, BackgroundVariant, BaseEdge, getViewportForBounds, Handle, MarkerType, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, useStore,
  type Edge, type EdgeProps, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react'
import {
  Bot, CodeXml, ChevronDown, ChevronRight, Focus, GitBranch, Globe, Image, LayoutGrid, Link, ListPlus, Minus, Paperclip,
  Pin, Play, Plus, Scan, Sparkle, Sun, Target, Terminal, Workflow,
} from 'lucide-react'
import {
  agentKey, ancestorSet, buildForest, CARD_HEIGHT, CARD_WIDTH, COLUMN_STEP, initialExpansion, layoutArtifacts, layoutForest,
  branchLimit, isGroup, layoutTemplateRoles, layoutWorkbench, layoutWorkbenches, workspacePage, preservePositions, workbenchKey, type Branch, type Point,
} from './layout'
import type { GraphProps, Handoff, Relation, TeamAction } from './types'
import { workspaceSummary } from './nodes'
import { layoutTraffic } from './trafficLayout'
import { handoffStage, newestHandoffs } from './handoffOverlay'
import { indexedPath, roundedPath } from './clearPath'
import { overlayOnly } from './connectionFilters'
import { useViewRepair } from './canvasViewRepair'
import { getBoundsOfRects } from '@xyflow/system'
import { CardIndex, cardBounds } from './cardGeometry'
import { edgeRouter } from './edgeRouting'
import {
  HandoffEdge, RelationEdge, handoffColor, relationColor, relationKey, relationLabels,
  type HandoffEdgeType, type RelationEdgeType,
} from './RelationEdge'
import '@xyflow/react/dist/style.css'
import './graph.css'

const rootPage = 8
const dragThreshold = 3
const noHandoffs: Handoff[] = []
const initialViewport = { x: 38, y: 52, zoom: 0.91 }
function duration(ms: number) {
  return document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms
}

// Keep the bottom toolbar out of the tree. For long or very deep forests,
// show a readable first screen and leave the full overview to Fit.
function openingView(positions: ReadonlyMap<string, Point>, width: number, height: number, selected: string | null) {
  const bounds = cardBounds(positions.values())
  const right = Math.max(0, bounds.x + bounds.width)
  const bottom = Math.max(0, bounds.y + bounds.height)
  // Outside arcs also need a lane beyond the rightmost card.
  const gutter = Math.min(28, Math.max(16, width / 30))
  const lane = Math.min(64, Math.max(0, (width - 640) / 3))
  const horizontal = (width - gutter * 2 - lane) / right
  const vertical = (height - 88) / bottom
  // Allow one extra column for the workbench on narrow screens. A very
  // deep tree should still open at a readable scale instead of fitting every leaf.
  const compact = right <= 3 * COLUMN_STEP + CARD_WIDTH && Array.from(positions.keys()).some(isGroup)
  const zoom = Math.max(compact ? 0.36 : 0.54, Math.min(1, horizontal, Math.max(0.78, vertical)))
  const x = Math.max(12, Math.min(52, (width - right * zoom - lane) / 2))
  const y = Math.max(14, Math.min(72, (height - bottom * zoom - 58) / 3))
  // A wide inspector may still leave less than three columns. Keep the
  // current selection reachable without further reducing the text size.
  const focus = selected && positions.get(selected)
  if (!focus) return { x, y, zoom }
  return {
    x: Math.min(x, width - 12 - (focus.x + CARD_WIDTH) * zoom),
    y: Math.min(y, height - 60 - (focus.y + CARD_HEIGHT) * zoom),
    zoom,
  }
}

function ZoomReadout() {
  const percent = useStore(state => Math.round(state.transform[2] * 100))
  return <span className="canvas-controls__zoom">{percent}%</span>
}

const statusNames: Record<string, string> = {
  working: 'Working', waiting: 'Waiting', idle: 'Idle', done: 'Done', error: 'Error',
  recent: 'Recent', quiet: 'Quiet', archived: 'Archived', empty: 'Empty',
}

const shortcuts = {
  'controls.ariaLabel': 'Canvas controls',
  'node.a11yDescription.default': 'Press Enter to select a node and show its children. Use the arrow keys to move it.',
}

function TeamButton({action}:{action:TeamAction}){
  return <button type="button" className="canvas-card__team nodrag nopan" aria-label={action.label} title={action.label}
    onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}
    onClick={e=>{e.stopPropagation();if(!e.shiftKey&&!e.metaKey&&!e.ctrlKey)action.open()}}>
    {action.count?<span>{action.count}</span>:<Play size={11} fill="currentColor"/>}{action.label}
  </button>
}

type CardData = {
  team?:TeamAction
  branch: Branch | null
  related?: boolean
  workbench?: GraphProps['workbench']
  workspaceCount?: number
  remaining: number
  open: boolean
  parent: string | null
  sessionCount: number | null
  aggregate: string | null
  artifacts?: { count: number; show: () => void }
  pin?: { active:boolean; toggle:()=>void }
  toggle: () => void
  activate: () => void
}
type CanvasNode = Node<CardData, 'card'>

function providerInfo(provider: string) {
  const key = provider.toLowerCase()
  if (key.includes('claude') || key.includes('anthropic')) return { name: 'Claude Code', icon: Sun, color: 'claude' }
  if (key.includes('codex') || key.includes('openai')) return { name: 'Codex', icon: Terminal, color: 'codex' }
  if (key.includes('antigravity')) return { name: 'Antigravity', icon: Sparkle, color: 'gemini' }
  if (key === 'vscode' || key === 'vs code chat') return { name: 'VS Code Chat', icon: LayoutGrid, color: 'gemini' }
  if (key.includes('copilot')) return { name: 'Copilot CLI', icon: Bot, color: 'neutral' }
  if (key.includes('muse')) return { name: 'Muse Code', icon: Bot, color: 'neutral' }
  if (key.includes('gemini') || key.includes('google')) return { name: 'Gemini', icon: Sparkle, color: 'gemini' }
  return { name: provider || 'Agent', icon: Bot, color: 'neutral' }
}

const GraphCard = memo(function GraphCard({ data, selected }: NodeProps<CanvasNode>) {
  const { branch, workbench, remaining, parent, open, sessionCount } = data
  if (workbench) {
    const count = data.workspaceCount
    const action = (open ? 'Collapse ' : 'Expand ') + workbench.name + ' workspaces'
    const task = workbench.kind === 'task'
    const Icon = task ? Target : LayoutGrid
    return (
      <div className="canvas-card canvas-card--workbench" data-kind="workbench" title={count ? 'Open workbench · ' + workbench.name : workbench.name}>
        <Handle type="source" position={Position.Right} isConnectable={false} />
        <span className="canvas-card__icon" aria-hidden="true"><Icon size={17} strokeWidth={1.7} /></span>
        <div className="canvas-card__body">
          <div className="canvas-card__title">{workbench.name}</div>
          <div className="canvas-card__meta">{data.team?<TeamButton action={data.team}/>:<>{task ? 'Main task' : 'Workbench'} <ChevronRight size={12} /></>}</div>
        </div>
        {count !== undefined && <button type="button" className="canvas-card__branch nodrag nopan"
          aria-label={action} aria-expanded={open} title={action}
          onClick={event => { event.stopPropagation(); data.toggle() }}>
          <span>{count.toLocaleString()}</span>
          {open ? <ChevronDown size={12}/> : <ChevronRight size={12}/>}
        </button>}
      </div>
    )
  }
  if (!branch) {
    return (
      <button type="button" className="canvas-card canvas-card--more nopan" onClick={data.activate}>
        {parent && <Handle type="target" position={Position.Left} isConnectable={false} />}
        <ListPlus size={16} strokeWidth={1.7} />
        <span>More {parent && !isGroup(parent) ? 'nodes' : 'workspaces'}</span>
        <span className="canvas-card__remaining">+{remaining.toLocaleString()}</span>
      </button>
    )
  }

  const { agent, space, children } = branch
  const root = !agent
  const artifact = root && space.source === 'artifact'
  const member = parent === workbenchKey && !artifact && space.source !== 'canvas'
  const overview = sessionCount !== null
  const provider = providerInfo(agent?.provider ?? '')
  const Icon = artifact ? (space.branch === 'Source code' ? CodeXml : space.branch === 'Image' ? Image : space.branch === 'Local file' ? Link : Globe)
    : member ? GitBranch : root ? Workflow : provider.icon
  const scope = member ? [displayName(space), space.project].filter(Boolean).join(' · ') : artifact ? (parent===workbenchKey?'Deliverable':space.branch==='Source code'?'Source code':'Artifact') : overview
    ? `${sessionCount.toLocaleString()} ${sessionCount === 1 ? 'session' : 'sessions'}`
    : root ? ['Workspace', space.directoryName].filter(Boolean).join(' · ') : agent.canvasBranch ? 'Branch' : agent.sideOf ? 'Side chat' : branch.kind === 'subagent' ? 'Subagent' : provider.name
  const origin = data.related ? [displayName(space), space.branch].filter(Boolean).join(' · ') : ''
  const detail = member ? space.branch : root ? [space.project, space.branch].filter(Boolean).join(' · ') : ''
  const activeWorkspaceStatus = branch.priority === 0 ? 'working' : branch.priority === 1 ? 'waiting' : null
  const scopeState = artifact ? null : agent?.status ?? data.aggregate ?? activeWorkspaceStatus
  const status = (agent?.stale || space.stale) ? (chatLanguage() ? '上次结果' : 'Stale') : agent?.templatePending&&scopeState==='idle'&&!overview
    ? agent.templateUnbound?(chatLanguage()?'待选模型':'Set model'):(chatLanguage()?'待分派':'Planned')
    : scopeState ? statusNames[scopeState] || 'Unknown' : null
  const title = member ? space.branch || 'No branch' : root ? displayName(space) : cardName(agent) || 'Untitled session'
  const showLabel = data.artifacts && `Show ${data.artifacts.count} linked artifact${data.artifacts.count === 1 ? '' : 's'} for ${title}`

  return (
    <div className={['canvas-card', data.related && 'canvas-card--related', root && 'canvas-card--root', member && 'canvas-card--member', artifact && 'canvas-card--artifact', selected && 'canvas-card--selected'].filter(Boolean).join(' ')}
      title={member ? [title, nameHint(space), space.project, status].filter(Boolean).join(' · ') : [nameHint(agent ?? space) || title, origin].filter(Boolean).join(' · ')} data-kind={artifact ? 'artifact' : branch.kind}>
      {(!root || parent===workbenchKey || isGroup(parent)) && <Handle type="target" position={Position.Left} isConnectable={false} />}
      {!overview && !artifact && (children.length > 0 || root) && <Handle type="source" position={Position.Right} isConnectable={false} />}
      <Handle id="relation" className="canvas-relation-handle" type="source" position={Position.Right} isConnectable={false} />
      <Handle id="relation" className="canvas-relation-handle" type="target" position={Position.Right} isConnectable={false} />
      <span className={`canvas-card__icon canvas-card__icon--${artifact ? 'artifact' : root ? 'space' : provider.color}`} aria-hidden="true">
        <Icon size={17} strokeWidth={1.7} />
      </span>
      <div className="canvas-card__body">
        <div className="canvas-card__title">{title}</div>
        <div className="canvas-card__meta">
          {data.related && <GitBranch size={12} aria-label="Related agent" />}
          {data.team?<TeamButton action={data.team}/>:<span className="canvas-card__scope" title={[origin, detail, scope].filter(Boolean).join(' · ')}>{agent?.sideOf ? scope : origin || scope || 'Workspace'}</span>}
          {status && (
            <span className="canvas-card__status" data-status={scopeState} title={status}>
              <span className="canvas-card__status-dot" />{!member && status}
            </span>
          )}
          {data.artifacts && <button type="button" className="canvas-card__artifacts nodrag nopan"
            title={showLabel} aria-label={showLabel}
            onClick={event => { event.stopPropagation(); data.artifacts?.show() }}>
            <Paperclip size={11} aria-hidden="true" />{data.artifacts.count}
          </button>}
        </div>
      </div>
      {data.pin && <button type="button" className="card-pin nodrag nopan"
        aria-pressed={data.pin.active} aria-label={data.pin.active ? 'Unpin node' : 'Pin node'}
        title={data.pin.active ? 'Unpin node' : 'Pin first in this branch'}
        onClick={event=>{event.stopPropagation(); data.pin?.toggle()}}>
        <Pin size={12} fill={data.pin.active ? 'currentColor' : 'none'}/>
      </button>}
      {!overview && children.length > 0 && (
        <button type="button" className="canvas-card__branch nodrag nopan"
          aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${children.length} nodes`}
          title={`${open ? 'Collapse' : 'Expand'} ${children.length} nodes`}
          onClick={event => { event.stopPropagation(); data.toggle() }}>
          <span>{children.length.toLocaleString()}</span>
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
      )}
    </div>
  )
}, (prev, next) => prev.data === next.data && prev.selected === next.selected)
// The card size is part of the layout contract. XYFlow can therefore route edges
// immediately, including before the WebView sends the first ResizeObserver event.
const portSize = 7
const rightPort = {
  x: CARD_WIDTH - portSize / 2, y: (CARD_HEIGHT - portSize) / 2,
  width: portSize, height: portSize, position: Position.Right,
}
const cardHandles: CanvasNode['handles'] = [
  { ...rightPort, type: 'source' },
  { ...rightPort, type: 'target', x: -portSize / 2, position: Position.Left },
  { ...rightPort, type: 'source', id: 'relation' },
  { ...rightPort, type: 'target', id: 'relation' },
]

const TreeEdge = memo(function TreeEdge({ id, data, style }: EdgeProps<Edge<{ path: string }>>) {
  return <BaseEdge id={id} path={data!.path} style={style} interactionWidth={0} />
})
const nodeTypes = { card: GraphCard }
const edgeTypes = { tree: TreeEdge, relation: RelationEdge, handoff: HandoffEdge }

function relationPriority(relation: Relation, selected: string | null, highlightedKey: string | null) {
  if (relationKey(relation) === highlightedKey) return 0
  const related = relation.source === selected || relation.target === selected
  const direct = relation.kind === 'message' || relation.kind === 'traffic'
  return related ? (direct ? 1 : 2) : (direct ? 3 : 4)
}

function Canvas({
  teamActions, batch, context, streamKey, pathKind, artifactRelations, clearPaths, browsePaths, pickAgent, agentAction,
  spaces, agents, selected, onSelect, viewKey, focusTick, teamFit, relations, onRelation, highlighted,
  handoffs = noHandoffs, highlightedHandoff, onHandoff, overview = false, workbench, workbenches, taskRoot, outputs, onWorkbench, lastFocus,
}: GraphProps & { lastFocus: RefObject<number> }) {
  const flow = useReactFlow<CanvasNode, Edge>()
  const canvas = useRef<HTMLElement>(null)
  const [menu,setMenu]=useState<MenuAnchor>()
  const closeMenu=useCallback(()=>setMenu(undefined),[])
  const viewportWidth = useStore(state => state.width)
  const viewportHeight = useStore(state => state.height)
  const [overrides, setOverrides] = useState(new Map<string, number>())
  const [rootLimit, setRootLimit] = useState(overview ? 12 : rootPage)
  const [generation, setGeneration] = useState(0)
  const autoFrame = useRef(true)
  const previousSize = useRef('')
  const [settledViewport, setSettledViewport] = useState(initialViewport)
  const [requestedPath, setRequestedPath] = useState<string | null>(null)
  const [moved, setMoved] = useCardPositions(viewKey,overview)
  const [order,setOrder] = useState(()=>readOrder())
  const recent = useRef(order)
  const [orderError,setOrderError] = useState(false)
  // Prune expired local history even if no new card is opened today.
  useEffect(()=>{ if (order.remember) storeOrder(recent.current) },[order.remember])
  const revealChildren = useRef<string|null>(null)
  const pendingLocate = useRef<string | null>(null)
  const lastRelation = useRef<string | null>(null)
  const fitOnOpen = overview || Boolean(workbench)
  const fitted = useRef<{request:number;width:number;team:boolean}|null>(null)
  const teamTask = workbench?.kind==='task' && agents.some(a=>a.templateGroup)
  const highlightKey = highlighted ? relationKey(highlighted) : null
  const activeHandoff = overview ? null : highlightedHandoff ?? null
  const handoffSource = activeHandoff ? agentKey(activeHandoff.source) : null
  const handoffTarget = activeHandoff ? agentKey(activeHandoff.target) : null
  const lastLayout = useRef<{ generation: number; positions: Map<string, Point> } | null>(null)
  const lastOrder = useRef(new Map<string, number>())
  const initial = useRef<Map<string, number> | null>(null)
  const ranks = useMemo(()=>ranksFor(order,spaces,agents,relations,handoffs),[order,spaces,agents,relations,handoffs])
  const { forest, parents } = useMemo(() => buildForest(spaces, agents, lastOrder.current,
    overview ? undefined : {mode:order.mode,ranks}), [spaces, agents, overview, order.mode, ranks])
  const workspaces = useMemo(() => forest.filter(branch => branch.space.source !== 'artifact'), [forest])
  const artifacts = useMemo(() => forest.filter(branch => branch.space.source === 'artifact'), [forest])
  const artifactSelection = artifacts.some(branch => branch.key === selected)
  const expandMatches = useMemo(() => {
    try {
      const flags: unknown = JSON.parse(viewKey)
      return Array.isArray(flags) && Boolean(flags[1] || flags[4])
    } catch {
      return false
    }
  }, [viewKey])
  const defaults = initial.current ?? initialExpansion(workspaces, expandMatches)
  // Expand before the first layout pass. Otherwise the parent can take
  // a different free offset from the children that arrive a render later.
  const seenCopies=useRef(new Set<string>())
  const opening=useMemo(()=>{
    if(overview)return
    const added=agents.filter(a=>a.templateGroup&&!seenCopies.current.has(a.id))
    if(!added.length)return
    const next=new Map(overrides)
    for(const a of added)for(const key of ancestorSet(agentKey(a.id),parents)){
      next.set(key,Math.max(next.get(key)??0,32))
    }
    return {added,next}
  },[agents,parents,overview,overrides])
  useLayoutEffect(()=>{
    if(!opening)return
    for(const a of opening.added)seenCopies.current.add(a.id)
    setOverrides(opening.next)
  },[opening])
  const expanded = useMemo(() => new Map([...defaults, ...(opening?.next??overrides)]), [defaults, opening, overrides])
  const forcedPath = useMemo(() => ancestorSet(requestedPath, parents), [requestedPath, parents])
  // A transfer can start from a workspace outside the first page. Reveal its
  // latest pair while inspecting either end, respecting a deliberate collapse.
  const forward = useMemo(() => {
    if (!selected || overview || highlighted || activeHandoff || (pathKind && pathKind !== 'forward')) return null
    let latest: Relation | null = null
    for (const link of relations) {
      if (link.kind !== 'forward' || (link.source !== selected && link.target !== selected)) continue
      if (!parents.has(link.source) || !parents.has(link.target)) continue
      if (!latest || link.at > latest.at) latest = link
    }
    if (!latest) return null
    for (const key of [latest.source, latest.target]) {
      for (const parent of ancestorSet(key, parents)) {
        if (parent !== key && overrides.get(parent) === 0) return null
      }
    }
    return latest
  }, [selected, overview, highlighted, activeHandoff, relations, parents, overrides, pathKind])
  const path = useMemo(() => {
    // A locate request can reveal a result outside the current page.
    const key = selected && focusTick > lastFocus.current ? selected : null
    const reveal = key ? ancestorSet(key, parents) : new Set(forcedPath)
    const endpoints = [highlighted?.source, highlighted?.target, handoffSource, handoffTarget, forward?.source, forward?.target]
    if (artifactSelection) {
      endpoints.push(selected)
      for (const { kind, source, target } of relations) {
        if (kind !== 'artifact') continue
        if (source === selected) endpoints.push(target)
        if (target === selected) endpoints.push(source)
      }
    }
    for (const endpoint of endpoints) {
      if (endpoint) for (const member of ancestorSet(endpoint, parents)) reveal.add(member)
    }
    return reveal
  }, [
    selected, focusTick, parents, forcedPath, lastFocus, highlighted?.source, highlighted?.target,
    handoffSource, handoffTarget, artifactSelection, relations, forward,
  ])

  useLayoutEffect(() => {
    if (!initial.current && workspaces.length) initial.current = defaults
    const next = new Map<string, number>()
    const pending = forest.slice().reverse()
    while (pending.length) {
      const branch = pending.pop()!
      next.set(branch.key, next.size)
      for (let i = branch.children.length - 1; i >= 0; i--) pending.push(branch.children[i])
    }
    lastOrder.current = next
  }, [defaults, forest, workspaces.length])

  const summaries = useMemo(() => {
    const index = new Map<string, ReturnType<typeof workspaceSummary>>()
    if (!overview) return index
    const grouped = new Map<string, typeof agents>()
    for (const agent of agents) {
      if (agent.kind === 'child') continue
      const entries = grouped.get(agent.space) ?? []
      entries.push(agent)
      grouped.set(agent.space, entries)
    }
    for (const space of spaces) index.set(space.id, workspaceSummary(space, grouped.get(space.id) ?? []))
    return index
  }, [agents, spaces, overview])
  const [relatedView, setRelatedView] = useState({ key: selected, page: 0 })
  const { nodes: contextNodes, links: contextLinks, scoped } = context ?? {}
  const archived = batch?.hidden
  const peers = useMemo(() => selected && contextNodes && contextLinks
    ? relatedAgents(selected, contextNodes, contextLinks, handoffs, pathKind, scoped ? parents : undefined)
      .filter(peer => !peer.node.agent || !archived?.has(nameKey(peer.node.agent)))
    : [], [selected, contextNodes, contextLinks, handoffs, pathKind, scoped, parents, archived])
  const pages = Math.ceil(peers.length / relatedPageSize)
  const page = selected === relatedView.key && relatedView.page < pages ? relatedView.page : 0
  const pagePeers = useMemo(() => page < 0 ? [] : peers.slice(page * relatedPageSize, (page+1) * relatedPageSize), [page, peers])
  const peerKeys = useMemo(() => new Set(pagePeers.map(p => p.node.key)), [pagePeers])
  const items = useMemo(() => {
    if (overview) return layoutTraffic(workspaces, relations, rootLimit, path)
    const roots = workbenches
      ? layoutWorkbenches(workspaces, expanded, rootLimit, path, workbenches)
      : layoutForest(workspaces, expanded, rootLimit, path)
    const tree = layoutTemplateRoles(workbench ? layoutWorkbench(roots,taskRoot) : roots)
    // Path visibility must not remove the ownership anchors or move a shared artifact.
    const laidOut = layoutArtifacts(tree, artifacts, artifactRelations, path, outputs)
    if (!selected || !pagePeers.length) return laidOut
    const mounted = new Set(laidOut.map(item => item.key))
    if (!mounted.has(selected)) return laidOut
    // A hidden peer is a temporary endpoint, never a new child or board member.
    const result = laidOut.slice()
    for (const { node } of pagePeers) {
      if (mounted.has(node.key)) continue
      result.push({
        key: node.key, contextFor: selected, parent: null, position: { x: 0, y: 0 }, remaining: 0,
        branch: { ...node, children: [], priority: 8, updated: node.agent.updated },
      })
    }
    return result
  }, [overview, workbench, workbenches, taskRoot, outputs, workspaces, artifacts, relations, artifactRelations, expanded, rootLimit, path, selected, pagePeers])
  const positions = useMemo(() => {
    const prior = lastLayout.current?.generation === generation ? lastLayout.current.positions : moved
    return preservePositions(items, new Map([...prior, ...moved]))
  }, [items, generation, moved])
  useLayoutEffect(() => { lastLayout.current = { generation, positions } }, [generation, positions])

  const cards = useMemo(() => new CardIndex(positions), [positions])
  const artifactPeers = useMemo(() => {
    const peers = new Map<string, string[]>()
    for (const { key, owners } of items) {
      if (!owners?.length) continue
      peers.set(key, owners)
      for (const owner of owners) {
        const keys = peers.get(owner) ?? []
        keys.push(key)
        peers.set(owner, keys)
      }
    }
    return peers
  }, [items])

  const frameArtifacts = useCallback((key: string) => {
    const peers = artifactPeers.get(key)
    const area = canvas.current
    if (!peers || !area?.clientWidth || !area.clientHeight) return false
    // A shelf click can mount previously collapsed owners in the same render.
    // Use their calculated bounds immediately, before XYFlow measures the nodes.
    const points = [key, ...peers].map(id => positions.get(id)!)
    // Opening the inspector can shrink the canvas before its resize event.
    const view = getViewportForBounds(cardBounds(points), area.clientWidth, Math.max(1,area.clientHeight-60), 0.18, 1.12, 0.23)
    autoFrame.current = false
    void flow.setViewport(view, { duration: duration(220) })
    return true
  }, [artifactPeers, positions, flow])

  const showMore = useCallback((parent: string | null) => {
    if (parent === null) setRootLimit(limit => limit + rootPage)
    else setOverrides(current => new Map(current).set(parent, (expanded.get(parent) || (isGroup(parent) ? workspacePage : 4)) + 6))
    setGeneration(value => value + 1)
  }, [expanded])

  // Keep the next page control reachable without shrinking a large workbench.
  // Only a user paging through branches should pan the view, never a refresh.
  const lastLimit = useRef(rootLimit)
  useLayoutEffect(() => {
    if (lastLimit.current === rootLimit) return
    lastLimit.current = rootLimit
    if (!workbench || overview || !viewportHeight) return
    const last = workspaces[Math.min(rootLimit, workspaces.length) - 1]
    const point = positions.get('more:roots') ?? (last && positions.get(last.key))
    if (!point) return
    const view = flow.getViewport()
    // An open details pane can put the paging card over the zoom controls.
    const overflow = view.y + (point.y + CARD_HEIGHT) * view.zoom + 68 - viewportHeight
    if (overflow > 0) void flow.setViewport({ ...view, y: view.y - overflow })
  }, [rootLimit, workbench, overview, viewportHeight, workspaces, positions, flow])

  // Keep polling inert. Only a deliberate sort or pin resets the sibling order.
  const applyOrder = useCallback((changes:Partial<Order>, pinKey?:string)=>{
    const next={...recent.current,...changes}
    recent.current=next
    setOrderError(!storeOrder(next))
    if (pinKey) {
      const parent=parents.get(pinKey)
      for (const key of lastOrder.current.keys()) {
        if (parents.get(key)===parent) lastOrder.current.delete(key)
      }
    } else lastOrder.current=new Map()
    setOrder(next)
    setGeneration(value=>value+1)
  },[parents])
  const pin = useCallback((branch:Branch)=>{
    const id=nameKey(branch.agent ?? branch.space)
    const pins=recent.current.pins
    applyOrder({pins:pins.includes(id) ? pins.filter(k=>k!==id) : [id,...pins].slice(0,1024)},branch.key)
  },[applyOrder])
  const selectBranch = useCallback((branch: Branch) => {
    const {key,children}=branch
    if (!overview && branch.space.source!=='artifact') {
      const next=recordOpen(recent.current,branch.agent ?? branch.space)
      if(next!==recent.current) {
        recent.current=next
        setOrderError(!storeOrder(next))
      }
      if (children.length && !expanded.get(key)) {
        // Re-evaluate the newly opened siblings only. Reading a card never collapses it.
        for(const child of children) lastOrder.current.delete(child.key)
        setOrder({...next})
        if (!path.has(key)) {
          revealChildren.current=key
          autoFrame.current=false
          setGeneration(value=>value+1)
        }
        setOverrides(current=>{
          const next=new Map(current).set(key,4)
          if(!path.has(key)) for(const child of children) {
            if(expanded.get(child.key)) next.set(child.key,0)
          }
          return next
        })
      }
    }
    // A distant owner may only be mounted because its artifact is selected.
    // Keep this particular path open when navigating back to that owner.
    if (artifactSelection || highlighted?.kind === 'artifact' || peerKeys.has(key)) setRequestedPath(key)
    if (branch.agent && !overview) {
      revealChildren.current = key
      setRelatedView({ key, page: 0 })
    }
    onSelect(key)
  }, [artifactSelection, highlighted?.kind, onSelect, overview, expanded, path, peerKeys])

  const toggle = useCallback((branch: Branch) => {
    const isOpen = branchLimit(branch.key, expanded, path) > 0
    setOverrides(current => new Map(current).set(branch.key, isOpen ? 0 : 4))
    setRequestedPath(null)
    setGeneration(value => value + 1)
  }, [expanded, path])

  const toggleGroup = useCallback((key: string, open: boolean) => {
    setOverrides(current => new Map(current).set(key, open ? 0 : workspacePage))
    setRequestedPath(null)
    setGeneration(value => value + 1)
  }, [])

  const openPeer = (key: string) => {
    // Leave a scoped workspace only when the user follows the preview.
    if (parents.has(key)) {
      setRequestedPath(key)
      setRelatedView({ key, page: 0 })
      revealChildren.current = key
      onSelect(key)
    } else context?.visit(key)
  }

  const titleCards=useMemo(()=>items.flatMap(item=>item.branch?.agent?.taskHint?[item.branch.agent]:[]),[items])
  useTitleQueue(titleCards)

  // Coordinate changes must not replace every card's icons and handlers.
  const actions = useRef({ frameArtifacts, selectBranch, openPeer, onWorkbench, onRelation, onHandoff, pickAgent })
  useLayoutEffect(() => {
    actions.current = { frameArtifacts, selectBranch, openPeer, onWorkbench, onRelation, onHandoff, pickAgent }
  })
  const templates = useMemo<CanvasNode[]>(() => items.map(item => {
    const branch = item.branch
    const agent = branch?.agent
    const board = item.key === workbenchKey ? workbench : item.group?.board
    const selectable = Boolean(branch || board)
    const label = item.parent === workbenchKey && branch
      ? [branch.space.branch, displayName(branch.space), branch.space.project].filter(Boolean).join(' · ')
      : board?.name || (agent&&cardName(agent)) || branch?.space.canvasName || branch?.space.name || 'Show more'
    const open = branch ? branchLimit(branch.key, expanded, path) > 0 : item.group?.open ?? false
    const count = !item.owners && artifactPeers.get(item.key)?.length
    return {
      id: item.key, type: 'card', position: item.position,
      width: CARD_WIDTH, height: CARD_HEIGHT, zIndex: 4,
      // These cards have fixed dimensions. Retain the handle bounds when
      // updating controlled positions so edges stay drawn throughout a drag.
      measured: { width: CARD_WIDTH, height: CARD_HEIGHT }, handles: cardHandles,
      ariaLabel: label,
      selected: activeHandoff ? item.key === handoffSource || item.key === handoffTarget
        : highlighted ? [highlighted.source, highlighted.target].includes(item.key) : selected === item.key,
      // Paging cards move like any other card. Their button owns clicks and keyboard focus.
      draggable: true, selectable, focusable: selectable,
      data: {
        team: activeHandoff||overview?undefined:agent?.templateGroup?teamActions?.get(agent.templateGroup)
          : board?.kind==='task'?teamActions?.get('task:'+board.id):undefined,
        branch, related: peerKeys.has(item.key), workbench: board, workspaceCount: item.group?.count, parent: item.parent, remaining: item.remaining, open,
        sessionCount: branch ? summaries.get(branch.space.id)?.sessions.length ?? null : null,
        aggregate: branch ? summaries.get(branch.space.id)?.status ?? null : null,
        artifacts: count ? { count, show: () => actions.current.frameArtifacts(item.key) } : undefined,
        pin: branch && !item.contextFor && !overview && branch.space.source!=='artifact'
          ? { active: Boolean(ranks.get(branch.key)?.pin), toggle:()=>pin(branch) } : undefined,
        toggle: () => {
          if (branch) toggle(branch)
          else if (item.group) toggleGroup(item.key, open)
        },
        activate: () => {
          if (agent && actions.current.pickAgent) actions.current.pickAgent(item.key)
          else if (board) actions.current.onWorkbench?.(item.group?.board.id)
          else if (item.contextFor) actions.current.openPeer(item.key)
          else if (branch) actions.current.selectBranch(branch)
          else showMore(item.parent)
        },
      },
    }
  }), [items, teamActions, expanded, path, selected, showMore, toggle, toggleGroup, pin, ranks, overview, highlighted, summaries, activeHandoff, handoffSource, handoffTarget, workbench, artifactPeers, peerKeys])
  const nodes = useMemo(() => templates.map(node => {
    const point = positions.get(node.id)!
    return node.position.x === point.x && node.position.y === point.y ? node : { ...node, position: point }
  }), [templates, positions])

  const selectionPath = useMemo(() => ancestorSet(selected ? selected : null, parents), [selected, parents])
  const structuralEdges = useMemo<Edge[]>(() => items.flatMap(item => {
    if (!item.parent) return []
    const role=item.branch?.agent
    if(role?.templateGroup&&role.teamWaits?.some(id=>positions.has(agentKey(id))))return []
    const deliverable = item.parent===workbenchKey && item.branch?.space.source==='artifact'
    if (pathKind && pathKind !== 'structure' && !(deliverable && pathKind==='artifact')) return []
    const membership = item.branch && (item.parent === workbenchKey || isGroup(item.parent))
    const picked = selectionPath.has(item.key)
    // Keep XYFlow's layout until a manual move changes the available lanes.
    // A moved obstacle can also cover a line between two stationary cards.
    const route = moved.size || deliverable ? indexedPath(positions, cards, item.parent, item.key) : undefined
    return [{
      id: item.key, source: item.parent, target: item.key, type: route ? 'tree' : 'smoothstep',
      data: route ? { path: roundedPath(route) } : undefined,
      animated: false,
      className: `canvas-connection${deliverable ? ' task-delivery' : membership ? ' canvas-membership' : ''}${picked ? ' canvas-connection--selected' : ''}`,
      style: item.branch ? undefined : { strokeDasharray: 'calc(4 * var(--canvas-px)) calc(5 * var(--canvas-px))' },
      selectable: false, focusable: false, interactionWidth: 0,
    }]
  }), [items, selectionPath, positions, cards, moved, pathKind])

  // Admission uses only the visible graph and interaction priorities. Moving
  // cards changes curve and badge coordinates, never which edges are admitted.
  const admitted = useMemo(() => {
    // A workbench and pagination controls cannot be message endpoints.
    const visibleKeys = new Set(items.filter(item => item.branch).map(item => item.key))
    const unique = new Set<string>()
    // Choose the family before ranking so busy message traffic cannot crowd out waits.
    const previews = new Set(items.filter(item => item.contextFor).map(item => item.key))
    const reserved = new Set(pagePeers.map(p => p.link))
    // Admit only evidence for the current selection across a workspace boundary.
    // A shared deliverable stays connected through its two real ownership edges.
    const outputs = new Set(artifactPeers.get(selected ?? '') ?? [])
    const records = !previews.size ? relations : [
      ...relations.filter(link => !previews.has(link.source) && !previews.has(link.target)),
      ...(contextLinks ?? []).filter(link =>
        (previews.has(link.source) || previews.has(link.target)) &&
        (link.source === selected || link.target === selected || (link.kind === 'artifact' && outputs.has(link.target)))),
    ]
    const ranked = records.filter(relation => (!pathKind || pathKind === relation.kind)
      && !overlayOnly(pathKind) && relation.source !== relation.target
      && visibleKeys.has(relation.source) && visibleKeys.has(relation.target))
      .sort((a, b) => Number(reserved.has(b)) - Number(reserved.has(a))
        || relationPriority(a, selected, highlightKey) - relationPriority(b, selected, highlightKey)
        || b.count - a.count || b.at - a.at || relationKey(a).localeCompare(relationKey(b)))
    let observed = 0
    const observedLinks = ranked.filter(relation => {
      const key = relationKey(relation)
      if (unique.has(key)) return false
      if (relation.kind !== 'artifact' && observed >= 22) return false
      unique.add(key)
      if (relation.kind !== 'artifact') observed++
      return true
    })
    const sessions = new Set(items.filter(item => item.branch?.kind === 'session').map(item => item.key))
    const handoffLinks = overview || (pathKind && pathKind !== 'handoff') ? [] : newestHandoffs(handoffs, activeHandoff)
      .filter(record => sessions.has(agentKey(record.source)) && sessions.has(agentKey(record.target)))
      .filter(row => (!previews.has(agentKey(row.source)) && !previews.has(agentKey(row.target))) ||
        agentKey(row.source) === selected || agentKey(row.target) === selected)
      .sort((a, b) => Number(pagePeers.some(p => p.handoff === b)) - Number(pagePeers.some(p => p.handoff === a)))
      .slice(0, 8)
    return { observedLinks, handoffLinks }
  }, [relations, items, selected, highlightKey, overview, handoffs, activeHandoff, pathKind, pagePeers, artifactPeers, contextLinks])

  const waitReports = useWaitReports()
  const badgeChinese = chatLanguage()
  const interactionEdges = useMemo<(RelationEdgeType | HandoffEdgeType)[]>(() => {
    const { x, y, zoom: scale } = settledViewport
    const bounds = viewportWidth && viewportHeight
      ? { x: -x / scale, y: -y / scale, width: viewportWidth / scale, height: viewportHeight / scale }
      : undefined
    const routeBetween = edgeRouter(positions, bounds, cards)
    const result: (RelationEdgeType | HandoffEdgeType)[] = []
    for (const relation of admitted.observedLinks) {
      const key = relationKey(relation)
      const emphasized = key === highlightKey
      const label = relationLabels[relation.kind] ?? relation.kind
      const badge = reportBadge(relation, waitReports)
      const report = badge?.[badgeChinese ? 1 : 0]
      const width = (report ? 118 : 0) + 22 + label.length * 5.8 + relation.count.toLocaleString().length * 6
      const route = routeBetween(relation.source, relation.target, width)
      const color = relationColor(relation.kind)
      result.push({
        id: `relation:${key}`, type: 'relation', source: relation.source, target: relation.target,
        sourceHandle: 'relation', targetHandle: 'relation', selectable: false, focusable: false,
        className: 'canvas-relation', interactionWidth: 13, zIndex: emphasized ? 3 : 2,
        markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15, color },
        style: { stroke: color, strokeWidth: emphasized ? 'calc(2.5 * var(--canvas-px))' : 'calc(1.5 * var(--canvas-px))', strokeDasharray: 'calc(5 * var(--canvas-px)) calc(4 * var(--canvas-px))', opacity: emphasized ? 1 : 0.82 },
        data: { route, relation, emphasized, report, jump: () => actions.current.openPeer(relation.target), activate: () => actions.current.onRelation(relation) },
      })
    }

    for (const record of admitted.handoffLinks) {
      const source = agentKey(record.source)
      const target = agentKey(record.target)
      const emphasized = record.token === activeHandoff?.token
      const width = 25 + handoffStage(record).length * 6
      const route = routeBetween(source, target, width)
      result.push({
        id: `handoff:${record.token}`, type: 'handoff', source, target,
        sourceHandle: 'relation', targetHandle: 'relation', selectable: false, focusable: false,
        className: 'canvas-handoff', interactionWidth: 12, zIndex: emphasized ? 3 : 2,
        markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15, color: handoffColor },
        style: { stroke: handoffColor, strokeWidth: emphasized ? 'calc(2.5 * var(--canvas-px))' : 'calc(1.7 * var(--canvas-px))', opacity: emphasized ? 1 : 0.85 },
        data: { route, record, emphasized, activate: () => actions.current.onHandoff?.(record) },
      })
    }
    return result
  }, [admitted, cards, positions, settledViewport, viewportWidth, viewportHeight, highlightKey, activeHandoff, waitReports, badgeChinese])
  // Keep copied prerequisites separate from real messages and historical waits.
  const planEdges=useMemo<Edge[]>(()=>{
    if(overview||pathKind&&pathKind!=='structure')return []
    const visible=new Set(items.map(item=>item.key))
    return items.flatMap(item=>(item.branch?.agent?.teamWaits??[]).filter(id=>visible.has(agentKey(id))).map(id=>({
      id:'team-wait:'+id+':'+item.key,source:agentKey(id),target:item.key,type:'smoothstep',
      sourceHandle:'relation',targetHandle:item.branch?.agent?.templateGroup?null:'relation',className:'team-wait-link',
      ...(item.branch?.agent?.templateGroup?{markerEnd:{type:MarkerType.ArrowClosed,color:'#57d6c2',width:15,height:15}}:{}),
      style:{stroke:'#57d6c2',strokeDasharray:'3 5'},selectable:false,focusable:false,interactionWidth:0
    })))
  },[items,pathKind,overview])
  const edges = useMemo(() => [...structuralEdges, ...planEdges, ...interactionEdges], [structuralEdges, planEdges, interactionEdges])
  const endpoints = useMemo(() => pathKind && pathKind !== 'structure' && edges.length
    ? new Set(edges.flatMap(edge => [edge.source, edge.target])) : null, [pathKind, edges])
  const pickedKeys=batch?.selected
  const displayNodes = useMemo(() => endpoints || pickedKeys?.size ? nodes.map(node => {
    const a=node.data.branch?.agent
    const picked=a && pickedKeys?.has(nameKey(a))
    if(picked)return {...node,className:'batch-picked'}
    return endpoints && !endpoints.has(node.id) ? {...node,className:'path-context'} : node
  }) : nodes, [nodes, endpoints,pickedKeys])
  const boxStart=useRef<{x:number;y:number}|undefined>(undefined)
  const canBatch=!!batch && !overview && !pickAgent
  function activate(event:{metaKey:boolean;ctrlKey:boolean;shiftKey:boolean},node?:CanvasNode){
    const a=node?.data.branch?.agent
    if(canBatch && a && (batch?.active||event.metaKey||event.ctrlKey||event.shiftKey)){
      batch?.toggle(a)
    }else if(node?.data.branch||node?.data.workbench)node.data.activate()
  }

  // Count only the nodes that Fit would frame. A path filter can
  // intentionally leave unrelated context outside the viewport.
  const outside = useMemo(() => {
    if (!viewportWidth || !viewportHeight) return 0
    const { x, y, zoom } = settledViewport
    let count = 0
    for (const [key, point] of positions) {
      if (endpoints && !endpoints.has(key)) continue
      const left = x + point.x * zoom, top = y + point.y * zoom
      if (left < -1 || top < -1 || left + CARD_WIDTH * zoom > viewportWidth + 1 ||
          top + CARD_HEIGHT * zoom > viewportHeight + 1) count++
    }
    return count
  }, [positions, endpoints, settledViewport, viewportWidth, viewportHeight])

  const distantPeer = pagePeers.find(({ node }) => {
    const point = positions.get(node.key)
    if (!point) return false
    const { x, y, zoom } = settledViewport
    const left = x + point.x * zoom, top = y + point.y * zoom
    return left < -1 || top < -1 || left + CARD_WIDTH * zoom > viewportWidth + 1 ||
      top + CARD_HEIGHT * zoom > viewportHeight + 1
  })

  const pointerDrag = useRef(false)
  const fitPadding = overview ? 0.22 : workbench ? 0.08 : 0.14
  const invalidateRepair = useViewRepair({
    canvas, pointerDrag, items, edges, generation, positions, cards, moved, fitPadding,
    apply(next, manual) {
      autoFrame.current = false
      lastLayout.current = { generation, positions: next }
      setMoved(new Map(manual))
    },
  })
  const onNodesChange = useCallback((changes: NodeChange<CanvasNode>[]) => {
    const updates = changes.filter(change => change.type === 'position' && change.position !== undefined)
    if (updates.length) {
      invalidateRepair()
      // Keep a pointer drag in the current view. Blank-space panning, zoom
      // and keyboard movement remain independent of this constraint.
      const { x, y, zoom } = flow.getViewport()
      const constrain = pointerDrag.current
      const clamp = (value: number, offset: number, size: number, card: number) => {
        const min = (8 - offset) / zoom
        const max = (size - offset - 8) / zoom - card
        return constrain && max >= min ? Math.min(max, Math.max(min, value)) : value
      }
      autoFrame.current = false
      setMoved(current => {
        let next = current
        for (const change of updates) {
          if (change.type !== 'position' || !change.position) continue
          const left = clamp(change.position.x, x, viewportWidth, CARD_WIDTH)
          const top = clamp(change.position.y, y, viewportHeight, CARD_HEIGHT)
          const prior = current.get(change.id)
          if (prior?.x === left && prior.y === top) continue
          if (next === current) next = new Map(current)
          next.set(change.id, { x: left, y: top })
        }
        return next
      })
    }
  }, [flow, viewportWidth, viewportHeight, invalidateRepair])

  const activateFromKeyboard = (event: KeyboardEvent<HTMLElement>) => {
    const contextKey=event.key==='ContextMenu'||(event.shiftKey && event.key==='F10')
    if (!contextKey && event.key !== 'Enter' && event.key !== ' ') return
    const element = event.target as HTMLElement
    if (!element.matches('.react-flow__node-card')) return
    const key = element.dataset.id
    if (!key) return
    event.preventDefault()
    event.stopPropagation()
    const node=flow.getNode(key)
    if(contextKey){
      const agent=node?.data.branch?.agent
      const box=element.getBoundingClientRect()
      if(agent&&agentAction)setMenu({agent,element,x:box.left+box.width/2,y:box.top+box.height/2})
    }else activate(event,node)
  }

  // Keep the paging card and first branch clear of the overview and selection controls.
  const pagedWorkbench = !!workbench && workspaces.length > rootPage
  const fit = useCallback((ms = 200) => {
    void flow.fitView({ nodes: endpoints ? [...endpoints].map(id=>({id})) : undefined,
      padding: pagedWorkbench ? { x: fitPadding, top: '76px', bottom: '76px' } : fitPadding,
      duration: duration(ms), minZoom: 0.18, maxZoom: 1.06 })
  }, [flow, fitPadding, endpoints, pagedWorkbench])

  // Change framing once per explicit choice. Preserve drag offsets and the
  // pre-group camera within this view across refreshes and group changes.
  const preGroup=useRef<ReturnType<typeof flow.getViewport>|null>(null)
  const framedGroup=useRef<string|undefined>(undefined)
  useEffect(()=>{
    if(!flow.viewportInitialized || framedGroup.current===streamKey)return
    if(!streamKey){
      if(preGroup.current)void flow.setViewport(preGroup.current)
      preGroup.current=null
      framedGroup.current=undefined
      return
    }
    preGroup.current??=flow.getViewport()
    const frame=requestAnimationFrame(()=>{framedGroup.current=streamKey;fit(0)})
    return ()=>cancelAnimationFrame(frame)
  },[flow,flow.viewportInitialized,streamKey,fit])

  // Frame a new path choice once. Refreshes, polling and drags leave the camera alone.
  const beforePaths = useRef<ReturnType<typeof flow.getViewport> | null>(null)
  const framedKind = useRef({kind:'', ready:false})
  useEffect(() => {
    if (!flow.viewportInitialized) return
    if (pathKind === framedKind.current.kind && (framedKind.current.ready || !endpoints)) return
    if (!pathKind) {
      if (beforePaths.current) void flow.setViewport(beforePaths.current)
      beforePaths.current = null
    } else {
      beforePaths.current ??= flow.getViewport()
      if (endpoints) fit(0)
      else void flow.setViewport(beforePaths.current)
    }
    framedKind.current = {kind:pathKind, ready:!!endpoints}
  }, [flow, flow.viewportInitialized, pathKind, fit, endpoints])

  useEffect(() => {
    if (!fitOnOpen || !flow.viewportInitialized || !items.length || !viewportWidth) return
    const request=teamFit??0
    const previous=fitted.current
    const resizeTeam=teamTask && autoFrame.current && !pathKind && !streamKey && !activeHandoff && !highlighted &&
      (!previous?.team || previous.width!==viewportWidth)
    if (previous?.request===request && !resizeTeam) return
    // Opening a role takes space for the inspector. Fit this team again once
    // the width changes, keeping manual pan, zoom and drag choices intact.
    const frame=requestAnimationFrame(()=>{
      if(previous && previous.request!==request)autoFrame.current=true
      fitted.current={request,width:viewportWidth,team:teamTask}
      fit(0)
    })
    return ()=>cancelAnimationFrame(frame)
  }, [fit, flow.viewportInitialized, items.length, fitOnOpen, teamFit, teamTask, viewportWidth, pathKind, streamKey, activeHandoff, highlighted])
  // Adapt a pristine tree on open and resize. Never chase a poll or undo
  // a manual camera move, a focused relationship or a repair.
  useLayoutEffect(() => {
    if (fitOnOpen || pathKind || streamKey || activeHandoff || highlighted || !viewportWidth ||
        !viewportHeight || !positions.size || !flow.viewportInitialized || !autoFrame.current) return
    const size = viewportWidth + '/' + viewportHeight
    if (previousSize.current === size) return
    previousSize.current = size
    void flow.setViewport(openingView(positions, viewportWidth, viewportHeight, selected))
  }, [flow, flow.viewportInitialized, viewportWidth, viewportHeight, positions, selected, fitOnOpen, pathKind, streamKey, activeHandoff, highlighted])

  // The details pane may have taken space in this same render. Frame the new
  // row once, moving the camera only as far as needed to see the first page.
  useLayoutEffect(()=>{
    const key=revealChildren.current
    const area=canvas.current
    if(!key || !area || !flow.viewportInitialized) return
    revealChildren.current=null
    if (forward || activeHandoff || highlighted || !positions.has(key)) return
    const points=[positions.get(key)!]
    for (const item of items) if(item.parent===key && !item.owners) points.push(positions.get(item.key)!)
    if (points.length === 1 && !pagePeers.length) return
    autoFrame.current = false
    const top = pagePeers.length ? 54 : 16
    const width=area.clientWidth-32, height=area.clientHeight-80-top
    if(width<=0 || height<=0) return
    const current=flow.getViewport()
    let bounds = cardBounds(points)
    function include(candidate: Point | undefined, min: number) {
      if (!candidate) return
      const next = getBoundsOfRects(bounds, cardBounds([candidate]))
      if (width / next.width >= min && height / next.height >= min) bounds = next
    }
    // A far-away manually positioned peer must not shrink the whole screen.
    // Retain its original location and offer a camera jump instead.
    for (const { node, via } of pagePeers) {
      include(positions.get(node.key), 0.5)
      if (via) include(positions.get(via), 0.5)
    }
    if (pagePeers.length) include(positions.get(parents.get(key) ?? ''), 0.85)
    const zoom=Math.max(0.18,Math.min(current.zoom,width/bounds.width,height/bounds.height))
    const within=(offset:number,start:number,size:number,available:number,inset=16)=>
      Math.max(inset-start*zoom,Math.min(offset,inset+available-(start+size)*zoom))
    const x=within(current.x,bounds.x,bounds.width,width)
    const y=within(current.y,bounds.y,bounds.height,height,top)
    if(x!==current.x || y!==current.y || zoom!==current.zoom) void flow.setViewport({x,y,zoom},{duration:duration(150)})
  },[positions,items,flow,flow.viewportInitialized,forward,activeHandoff,highlighted,pagePeers,parents])

  function changePeers(next: number) {
    invalidateRepair()
    if (next >= 0) revealChildren.current = selected
    setRelatedView({ key: selected, page: next })
  }

  const reflow = () => {
    setMoved(new Map())
    setGeneration(value => value + 1)
    if (fitOnOpen || pathKind || streamKey) requestAnimationFrame(() => fit())
    else {
      autoFrame.current = true
      previousSize.current = ''
    }
  }

  const locate = useCallback((point: Point) => {
    autoFrame.current = false
    void flow.setCenter(point.x + CARD_WIDTH / 2, point.y + CARD_HEIGHT / 2, {
      zoom: Math.max(0.91, Math.min(flow.getZoom(), 1.18)), duration: duration(220),
    })
  }, [flow])

  useEffect(() => {
    if (!flow.viewportInitialized || !focusTick || focusTick === lastFocus.current || !selected) return
    const key = selected
    const point = positions.get(key)
    if (!point) return
    lastFocus.current = focusTick
    setRequestedPath(key)
    if (artifactSelection && frameArtifacts(key)) return
    locate(point)
  }, [flow, focusTick, selected, positions, locate, lastFocus, artifactSelection, frameArtifacts])

  useEffect(() => {
    const key = pendingLocate.current
    if (!key) return
    const point = positions.get(key)
    if (point) {
      pendingLocate.current = null
      locate(point)
    }
  }, [positions, locate])

  useEffect(() => {
    const focusId = activeHandoff ? `handoff:${activeHandoff.token}` : highlightKey ?? (forward ? relationKey(forward) : null)
    const sourceKey = handoffSource ?? highlighted?.source ?? forward?.source
    const targetKey = handoffTarget ?? highlighted?.target ?? forward?.target
    if (!focusId || !sourceKey || !targetKey) {
      lastRelation.current = null
      return
    }
    if (!flow.viewportInitialized || lastRelation.current === focusId) return
    const source = positions.get(sourceKey)
    const target = positions.get(targetKey)
    if (!source || !target) return
    autoFrame.current = false
    lastRelation.current = focusId
    // Either endpoint can have been offscreen or collapsed when the inspector opened.
    // Use the layout positions immediately instead of waiting for React Flow to measure it.
    const edge = interactionEdges.find(item => item.id === (activeHandoff ? focusId : 'relation:' + focusId))
    const { labelX, labelY } = edge?.data?.route ?? {
      labelX: (source.x + target.x + CARD_WIDTH) / 2,
      labelY: (source.y + target.y + CARD_HEIGHT) / 2,
    }
    const bounds = getBoundsOfRects(cardBounds([source, target]),
      { x: labelX - 44, y: labelY - 14, width: 88, height: 28 })
    void flow.fitBounds(bounds,
      { padding: 0.24, duration: duration(220) })
  }, [flow, highlighted, highlightKey, positions, activeHandoff, handoffSource, handoffTarget, interactionEdges, forward])

  const canLocate = selected && (forest.some(root => root.key === selected) || (!overview && parents.has(selected)))
  const locateSelected = () => {
    if (!selected) return
    const key = selected
    if (artifactSelection && frameArtifacts(key)) return
    const point = positions.get(key)
    if (point) locate(point)
    else {
      pendingLocate.current = key
      setRequestedPath(key)
    }
  }

  return (
    <section ref={canvas} className={`agent-canvas${overview ? ' agent-canvas--overview' : ''}`}
      aria-label={overview ? 'Workspace traffic canvas' : 'Agent canvas'} data-view={viewKey}
      style={{ '--canvas-px': 1 / initialViewport.zoom + 'px' } as CSSProperties}
      onPointerDownCapture={event=>{
        boxStart.current=canBatch && event.button===0 && (event.target as Element).classList.contains('react-flow__pane')
          ? flow.screenToFlowPosition({x:event.clientX,y:event.clientY}) : undefined
      }}
      onKeyDownCapture={activateFromKeyboard}>
      <ReactFlow<CanvasNode, Edge>
        nodes={displayNodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        onEdgeClick={(_, edge) => {
          if (edge.type === 'relation' || edge.type === 'handoff') {
            (edge as RelationEdgeType | HandoffEdgeType).data?.activate()
          }
        }}
        autoPanOnNodeDrag={false}
        onNodeDragStart={() => { pointerDrag.current = true }}
        onNodeDragStop={() => { pointerDrag.current = false }}
        onNodesChange={onNodesChange}
        onNodeContextMenu={(event,node)=>{
          const agent=node.data.branch?.agent
          if(!agent||!agentAction)return
          event.preventDefault()
          const element=(event.target as Element).closest<HTMLElement>('.react-flow__node')
          if(element)setMenu({agent,element,x:event.clientX,y:event.clientY})
        }}
        onNodeClick={activate}
        selectionKeyCode={canBatch?'Shift':null}
        selectionOnDrag={canBatch&&batch?.active}
        onSelectionEnd={event=>{
          const start=boxStart.current
          boxStart.current=undefined
          if(!canBatch||!start)return
          const end=flow.screenToFlowPosition({x:event.clientX,y:event.clientY})
          const rect={x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),
            width:Math.abs(start.x-end.x),height:Math.abs(start.y-end.y)}
          const inside=flow.getIntersectingNodes(rect,true)
          batch?.box(inside.flatMap(n=>n.data.branch?.agent?[n.data.branch.agent]:[]))
        }}
        onMoveStart={event => { if (event) { autoFrame.current = false; invalidateRepair() } }}
        onMove={(_, viewport) => {
          const area = canvas.current
          if (!area) return
          area.style.setProperty('--canvas-px', 1 / viewport.zoom + 'px')
          area.toggleAttribute('data-small-scale', viewport.zoom < 0.73)
        }}
        onMoveEnd={(_, viewport) => setSettledViewport(viewport)}
        defaultViewport={initialViewport} minZoom={0.18} maxZoom={1.8}
        panOnDrag={canBatch&&batch?.active?[1,2]:true} zoomOnScroll zoomOnPinch zoomOnDoubleClick={false}
        nodeDragThreshold={dragThreshold} nodeClickDistance={dragThreshold} selectNodesOnDrag={false}
        nodesConnectable={false} deleteKeyCode={null}
        colorMode="dark"
        ariaLabelConfig={shortcuts}>
        <Background id="graph-grid" variant={BackgroundVariant.Dots} color="#2b2b36" gap={20} size={1} />
        {pathKind && items.length > 0 && !edges.length && <Panel position="top-center" className="path-empty">
          <span role="status">No matching paths on visible nodes.</span>
          {browsePaths && <button type="button" onClick={browsePaths}>{pathKind==='handoff'?'See history':'See interactions'}</button>}
          <button type="button" onClick={clearPaths}>Clear path filter</button>
        </Panel>}
        {selected && positions.has(selected) && peers.length > 0 && <Panel position="top-right" className="canvas-related" aria-label="Related agents">
          <button type="button" aria-pressed={page >= 0} onClick={() => changePeers(page < 0 ? 0 : -1)}
            title={page < 0 ? 'Show related agents' : 'Hide related previews and highlights'}>
            <GitBranch size={14} />Related {peers.length}
          </button>
          {distantPeer && <button type="button" aria-label="Locate related agent"
            title={'Locate ' + displayName(distantPeer.node.agent)} onClick={() => locate(positions.get(distantPeer.node.key)!)}>
            <Focus size={14} />
          </button>}
          {pages > 1 && page >= 0 && <button type="button" aria-label="Next related agents" title="Next related agents"
            onClick={() => changePeers((page + 1) % pages)}>{page + 1} / {pages}<ChevronRight size={14}/></button>}
        </Panel>}
        <Panel position="bottom-left" className="canvas-controls" aria-label="Zoom and layout" onClickCapture={() => { autoFrame.current = false; invalidateRepair() }}>
          <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => { invalidateRepair(); void flow.zoomOut({ duration: duration(130) }) }}>
            <Minus size={15} />
          </button>
          <ZoomReadout/>
          <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => { invalidateRepair(); void flow.zoomIn({ duration: duration(130) }) }}>
            <Plus size={15} />
          </button>
          <span className="canvas-controls__divider" />
          <button type="button" aria-label="Fit visible nodes"
            title={outside ? `Fit visible nodes · ${outside} partially or fully outside the view` : 'Fit visible nodes'} onClick={() => { invalidateRepair(); fit() }}>
            <Scan size={15} /><span>Fit</span>
            {outside > 0 && <span className="canvas-outside">{outside}<span> outside</span></span>}
          </button>
          <button type="button" aria-label="Auto layout" title="Auto layout" onClick={reflow}>
            <LayoutGrid size={14} /><span>Layout</span>
          </button>
          {!overview && batch?.controls}
          {!overview && <BranchSort order={order} apply={applyOrder} failed={orderError}/>}
          {canLocate && (
            <button type="button" aria-label="Locate selected node" title="Locate selected node" onClick={locateSelected}>
              <Focus size={15} />
            </button>
          )}
        </Panel>
      </ReactFlow>
      {menu&&agentAction&&<AgentMenu team={menu.agent.templateGroup&&!activeHandoff?teamActions?.get(menu.agent.templateGroup):undefined} anchor={menu} close={closeMenu} choose={action=>{
        const {id,sid,provider,space}=menu.agent
        if(agents.some(a=>a.id===id && a.sid===sid && a.provider===provider && a.space===space))
          agentAction('agent:'+id,action)
      }}/>}
    </section>
  )
}

export default function Graph(props: GraphProps) {
  const lastFocus = useRef(props.focusTick)
  return (
    <ReactFlowProvider key={`${props.overview ? 'traffic' : 'tree'}:${props.viewKey}`}>
      <Canvas {...props} lastFocus={lastFocus} />
    </ReactFlowProvider>
  )
}
