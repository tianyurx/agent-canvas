import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react'
import {
  Background, BackgroundVariant, BaseEdge, getViewportForBounds, Handle, MarkerType, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, useStore,
  type Edge, type EdgeProps, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react'
import {
  Bot, CodeXml, ChevronDown, ChevronRight, Focus, GitBranch, Globe, Image, LayoutGrid, Link, ListPlus, Minus, Paperclip,
  Plus, Scan, Sparkle, Sun, Target, Terminal, Workflow,
} from 'lucide-react'
import {
  agentKey, ancestorSet, buildForest, CARD_HEIGHT, CARD_WIDTH, initialExpansion, layoutArtifacts, layoutForest,
  branchLimit, layoutWorkbench, preservePositions, workbenchKey, type Branch, type Point,
} from './layout'
import type { GraphProps, Handoff, Relation } from './types'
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
  const zoom = Math.max(0.54, Math.min(1, horizontal, Math.max(0.78, vertical)))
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
  'node.a11yDescription.default': 'Press Enter to select a node. Use the arrow keys to move it.',
}

type CardData = {
  branch: Branch | null
  workbench?: GraphProps['workbench']
  remaining: number
  open: boolean
  parent: string | null
  sessionCount: number | null
  aggregate: string | null
  artifacts?: { count: number; show: () => void }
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
    const task = workbench.kind === 'task'
    const Icon = task ? Target : LayoutGrid
    return (
      <div className="canvas-card canvas-card--workbench" data-kind="workbench" title={workbench.name}>
        <Handle type="source" position={Position.Right} isConnectable={false} />
        <span className="canvas-card__icon" aria-hidden="true"><Icon size={17} strokeWidth={1.7} /></span>
        <div className="canvas-card__body">
          <div className="canvas-card__title">{workbench.name}</div>
          <div className="canvas-card__meta">{task ? 'Main task' : 'Workbench'} <ChevronRight size={12} /></div>
        </div>
      </div>
    )
  }
  if (!branch) {
    return (
      <button type="button" className="canvas-card canvas-card--more nodrag nopan" onClick={data.activate}>
        {parent && <Handle type="target" position={Position.Left} isConnectable={false} />}
        <ListPlus size={16} strokeWidth={1.7} />
        <span>More {parent ? 'nodes' : 'workspaces'}</span>
        <span className="canvas-card__remaining">+{remaining.toLocaleString()}</span>
      </button>
    )
  }

  const { agent, space, children } = branch
  const root = !agent
  const artifact = root && space.source === 'artifact'
  const member = parent === workbenchKey && !artifact
  const overview = sessionCount !== null
  const provider = providerInfo(agent?.provider ?? '')
  const Icon = artifact ? (space.branch === 'Source code' ? CodeXml : space.branch === 'Image' ? Image : space.branch === 'Local file' ? Link : Globe)
    : member ? GitBranch : root ? Workflow : provider.icon
  const scope = member ? [space.name, space.project].filter(Boolean).join(' · ') : artifact ? (parent===workbenchKey?'Deliverable':space.branch==='Source code'?'Source code':'Artifact') : overview
    ? `${sessionCount.toLocaleString()} ${sessionCount === 1 ? 'session' : 'sessions'}`
    : root ? 'Workspace' : branch.kind === 'subagent' ? 'Subagent' : provider.name
  const detail = member ? space.branch : root ? [space.project, space.branch].filter(Boolean).join(' · ') : ''
  const activeWorkspaceStatus = branch.priority === 0 ? 'working' : branch.priority === 1 ? 'waiting' : null
  const scopeState = artifact ? null : agent?.status ?? data.aggregate ?? activeWorkspaceStatus
  const status = scopeState ? statusNames[scopeState] || 'Unknown' : null
  const title = member ? space.branch || 'No branch' : root ? space.name : agent.title || 'Untitled session'
  const showLabel = data.artifacts && `Show ${data.artifacts.count} linked artifact${data.artifacts.count === 1 ? '' : 's'} for ${title}`

  return (
    <div className={['canvas-card', root && 'canvas-card--root', member && 'canvas-card--member', artifact && 'canvas-card--artifact', selected && 'canvas-card--selected'].filter(Boolean).join(' ')}
      title={member ? [title, scope, status].filter(Boolean).join(' · ') : title} data-kind={artifact ? 'artifact' : branch.kind}>
      {(!root || parent===workbenchKey) && <Handle type="target" position={Position.Left} isConnectable={false} />}
      {!overview && !artifact && (children.length > 0 || root) && <Handle type="source" position={Position.Right} isConnectable={false} />}
      <Handle id="relation" className="canvas-relation-handle" type="source" position={Position.Right} isConnectable={false} />
      <Handle id="relation" className="canvas-relation-handle" type="target" position={Position.Right} isConnectable={false} />
      <span className={`canvas-card__icon canvas-card__icon--${artifact ? 'artifact' : root ? 'space' : provider.color}`} aria-hidden="true">
        <Icon size={17} strokeWidth={1.7} />
      </span>
      <div className="canvas-card__body">
        <div className="canvas-card__title">{title}</div>
        <div className="canvas-card__meta">
          <span className="canvas-card__scope" title={[detail, scope].filter(Boolean).join(' · ')}>{scope || 'Workspace'}</span>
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
  streamKey, pathKind, artifactRelations, clearPaths, browsePaths,
  spaces, agents, selected, onSelect, viewKey, focusTick, relations, onRelation, highlighted,
  handoffs = noHandoffs, highlightedHandoff, onHandoff, overview = false, workbench, taskRoot, outputs, onWorkbench, lastFocus,
}: GraphProps & { lastFocus: RefObject<number> }) {
  const flow = useReactFlow<CanvasNode, Edge>()
  const canvas = useRef<HTMLElement>(null)
  const viewportWidth = useStore(state => state.width)
  const viewportHeight = useStore(state => state.height)
  const [overrides, setOverrides] = useState(new Map<string, number>())
  const [rootLimit, setRootLimit] = useState(overview ? 12 : rootPage)
  const [generation, setGeneration] = useState(0)
  const autoFrame = useRef(true)
  const previousSize = useRef('')
  const [settledViewport, setSettledViewport] = useState(initialViewport)
  const [requestedPath, setRequestedPath] = useState<string | null>(null)
  const [moved, setMoved] = useState(new Map<string, Point>())
  const pendingLocate = useRef<string | null>(null)
  const lastRelation = useRef<string | null>(null)
  const fitOnOpen = overview || Boolean(workbench)
  const fitted = useRef(false)
  const highlightKey = highlighted ? relationKey(highlighted) : null
  const activeHandoff = overview ? null : highlightedHandoff ?? null
  const handoffSource = activeHandoff ? agentKey(activeHandoff.source) : null
  const handoffTarget = activeHandoff ? agentKey(activeHandoff.target) : null
  const lastLayout = useRef<{ generation: number; positions: Map<string, Point> } | null>(null)
  const lastOrder = useRef(new Map<string, number>())
  const initial = useRef<Map<string, number> | null>(null)
  const { forest, parents } = useMemo(() => buildForest(spaces, agents, lastOrder.current), [spaces, agents])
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
  const expanded = useMemo(() => new Map([...defaults, ...overrides]), [defaults, overrides])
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
  const items = useMemo(() => {
    if (overview) return layoutTraffic(workspaces, relations, rootLimit, path)
    const roots = layoutForest(workspaces, expanded, rootLimit, path)
    const tree = workbench ? layoutWorkbench(roots,taskRoot) : roots
    // Path visibility must not remove the ownership anchors or move a shared artifact.
    return layoutArtifacts(tree, artifacts, artifactRelations, path, outputs)
  }, [overview, workbench, taskRoot, outputs, workspaces, artifacts, relations, artifactRelations, expanded, rootLimit, path])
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
    const view = getViewportForBounds(cardBounds(points), area.clientWidth, area.clientHeight, 0.18, 1.12, 0.23)
    autoFrame.current = false
    void flow.setViewport(view, { duration: duration(220) })
    return true
  }, [artifactPeers, positions, flow])

  const showMore = useCallback((parent: string | null) => {
    if (parent === null) setRootLimit(limit => limit + rootPage)
    else setOverrides(current => new Map(current).set(parent, (expanded.get(parent) || 4) + 6))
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
    const overflow = view.y + (point.y + CARD_HEIGHT) * view.zoom + 16 - viewportHeight
    if (overflow > 0) void flow.setViewport({ ...view, y: view.y - overflow })
  }, [rootLimit, workbench, overview, viewportHeight, workspaces, positions, flow])

  const selectBranch = useCallback((key: string) => {
    // A distant owner may only be mounted because its artifact is selected.
    // Keep this particular path open when navigating back to that owner.
    if (artifactSelection || highlighted?.kind === 'artifact') setRequestedPath(key)
    onSelect(key)
  }, [artifactSelection, highlighted?.kind, onSelect])

  const toggle = useCallback((branch: Branch) => {
    const isOpen = branchLimit(branch.key, expanded, path) > 0
    setOverrides(current => new Map(current).set(branch.key, isOpen ? 0 : 4))
    setRequestedPath(null)
    setGeneration(value => value + 1)
  }, [expanded, path])

  // Coordinate changes must not replace every card's icons and handlers.
  const actions = useRef({ frameArtifacts, selectBranch, onWorkbench, onRelation, onHandoff })
  useLayoutEffect(() => {
    actions.current = { frameArtifacts, selectBranch, onWorkbench, onRelation, onHandoff }
  })
  const templates = useMemo<CanvasNode[]>(() => items.map(item => {
    const branch = item.branch
    const agent = branch?.agent
    const board = item.key === workbenchKey ? workbench : undefined
    const interactive = Boolean(branch || board)
    const label = item.parent === workbenchKey && branch
      ? [branch.space.branch, branch.space.name, branch.space.project].filter(Boolean).join(' · ')
      : board?.name || agent?.title || branch?.space.name || 'Show more'
    const open = branch ? branchLimit(branch.key, expanded, path) > 0 : false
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
      draggable: interactive, selectable: interactive, focusable: interactive,
      data: {
        branch, workbench: board, parent: item.parent, remaining: item.remaining, open,
        sessionCount: branch ? summaries.get(branch.space.id)?.sessions.length ?? null : null,
        aggregate: branch ? summaries.get(branch.space.id)?.status ?? null : null,
        artifacts: count ? { count, show: () => actions.current.frameArtifacts(item.key) } : undefined,
        toggle: () => { if (branch) toggle(branch) },
        activate: () => {
          if (board) actions.current.onWorkbench?.()
          else if (branch) actions.current.selectBranch(branch.key)
          else showMore(item.parent)
        },
      },
    }
  }), [items, expanded, path, selected, showMore, toggle, highlighted, summaries, activeHandoff, handoffSource, handoffTarget, workbench, artifactPeers])
  const nodes = useMemo(() => templates.map(node => {
    const point = positions.get(node.id)!
    return node.position.x === point.x && node.position.y === point.y ? node : { ...node, position: point }
  }), [templates, positions])

  const selectionPath = useMemo(() => ancestorSet(selected ? selected : null, parents), [selected, parents])
  const structuralEdges = useMemo<Edge[]>(() => items.flatMap(item => {
    if (!item.parent) return []
    const deliverable = item.parent===workbenchKey && item.branch?.space.source==='artifact'
    if (pathKind && pathKind !== 'structure' && !(deliverable && pathKind==='artifact')) return []
    const picked = selectionPath.has(item.key)
    // Keep XYFlow's layout until a manual move changes the available lanes.
    // A moved obstacle can also cover a line between two stationary cards.
    const route = moved.size || deliverable ? indexedPath(positions, cards, item.parent, item.key) : undefined
    return [{
      id: item.key, source: item.parent, target: item.key, type: route ? 'tree' : 'smoothstep',
      data: route ? { path: roundedPath(route) } : undefined,
      animated: false,
      className: `canvas-connection${deliverable ? ' task-delivery' : item.parent === workbenchKey ? ' canvas-membership' : ''}${picked ? ' canvas-connection--selected' : ''}`,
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
    const ranked = relations.filter(relation => (!pathKind || pathKind === relation.kind)
      && !overlayOnly(pathKind) && relation.source !== relation.target
      && visibleKeys.has(relation.source) && visibleKeys.has(relation.target))
      .sort((a, b) => relationPriority(a, selected, highlightKey) - relationPriority(b, selected, highlightKey)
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
      .slice(0, 8)
    return { observedLinks, handoffLinks }
  }, [relations, items, selected, highlightKey, overview, handoffs, activeHandoff, pathKind])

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
      const width = 22 + label.length * 5.8 + relation.count.toLocaleString().length * 6
      const route = routeBetween(relation.source, relation.target, width)
      const color = relationColor(relation.kind)
      result.push({
        id: `relation:${key}`, type: 'relation', source: relation.source, target: relation.target,
        sourceHandle: 'relation', targetHandle: 'relation', selectable: false, focusable: false,
        className: 'canvas-relation', interactionWidth: 13, zIndex: emphasized ? 3 : 2,
        markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15, color },
        style: { stroke: color, strokeWidth: emphasized ? 'calc(2.5 * var(--canvas-px))' : 'calc(1.5 * var(--canvas-px))', strokeDasharray: 'calc(5 * var(--canvas-px)) calc(4 * var(--canvas-px))', opacity: emphasized ? 1 : 0.82 },
        data: { route, relation, emphasized, activate: () => actions.current.onRelation(relation) },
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
  }, [admitted, cards, positions, settledViewport, viewportWidth, viewportHeight, highlightKey, activeHandoff])
  const edges = useMemo(() => [...structuralEdges, ...interactionEdges], [structuralEdges, interactionEdges])
  const endpoints = useMemo(() => pathKind && pathKind !== 'structure' && edges.length
    ? new Set(edges.flatMap(edge => [edge.source, edge.target])) : null, [pathKind, edges])
  const displayNodes = useMemo(() => endpoints ? nodes.map(node => endpoints.has(node.id)
    ? node : {...node, className:'path-context'}) : nodes, [nodes, endpoints])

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
    if (event.key !== 'Enter' && event.key !== ' ') return
    const element = event.target as HTMLElement
    if (!element.matches('.react-flow__node-card')) return
    const key = element.dataset.id
    if (!key) return
    event.preventDefault()
    event.stopPropagation()
    flow.getNode(key)?.data.activate()
  }

  const fit = useCallback((ms = 200) => {
    void flow.fitView({ nodes: endpoints ? [...endpoints].map(id=>({id})) : undefined,
      padding: fitPadding, duration: duration(ms), minZoom: 0.18, maxZoom: 1.06 })
  }, [flow, fitPadding, endpoints])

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
    if (!fitOnOpen || !flow.viewportInitialized || !items.length || fitted.current) return
    fitted.current = true
    fit(0)
  }, [fit, flow.viewportInitialized, items.length, fitOnOpen])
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
        onNodeClick={(_, node) => (node.data.branch || node.data.workbench) && node.data.activate()}
        onMoveStart={event => { if (event) { autoFrame.current = false; invalidateRepair() } }}
        onMove={(_, viewport) => {
          const area = canvas.current
          if (!area) return
          area.style.setProperty('--canvas-px', 1 / viewport.zoom + 'px')
          area.toggleAttribute('data-small-scale', viewport.zoom < 0.73)
        }}
        onMoveEnd={(_, viewport) => setSettledViewport(viewport)}
        defaultViewport={initialViewport} minZoom={0.18} maxZoom={1.8}
        panOnDrag zoomOnScroll zoomOnPinch zoomOnDoubleClick={false}
        nodeDragThreshold={3} selectNodesOnDrag={false}
        nodesConnectable={false} deleteKeyCode={null}
        colorMode="dark"
        ariaLabelConfig={shortcuts}>
        <Background id="graph-grid" variant={BackgroundVariant.Dots} color="#2b2b36" gap={20} size={1} />
        {pathKind && items.length > 0 && !edges.length && <Panel position="top-center" className="path-empty">
          <span role="status">No matching paths on visible nodes.</span>
          {browsePaths && <button type="button" onClick={browsePaths}>{pathKind==='handoff'?'See history':'See interactions'}</button>}
          <button type="button" onClick={clearPaths}>Clear path filter</button>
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
          {canLocate && (
            <button type="button" aria-label="Locate selected node" title="Locate selected node" onClick={locateSelected}>
              <Focus size={15} />
            </button>
          )}
        </Panel>
      </ReactFlow>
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
