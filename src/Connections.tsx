import { WaitReport } from './WaitReportPanel'
import { NodeName } from './NodeName'
import { ProjectPolicy } from './ProjectRulesDialog'
import { WorkspaceNotes } from './WorkspaceNotes'
import { spaceRef } from './sidebarLayout'
import { displayName, nameHint, recentSessions } from './nodeNames'
import type { CheckScope } from './WorkReview'
import { ArrowDown, ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, Folder, Network, PanelRightClose, Search, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { ReviewControls } from './HandoffPanel'
import { connectionCategories as categories, defaultFilters, type LinkFilters } from './connectionFilters'
import { agentKey, workspaceSummary, type AgentNode } from './nodes'
import { linkKey, type indexLinks } from './relations'
import { Receipts } from './Receipts'
import type { Agent, Handoff, Relation, Space } from './types'
import './connectionFilters.css'

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' })
const turnTime = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'medium' })
const turnState = {started: 'Turn started', replied: 'Reply recorded', failed: 'Turn failed', interrupted: 'Turn interrupted'}
// Native receipts stay immutable. A personal verdict describes exactly one
// observed turn and goes away when the window closes.
const decisions = new Map<string, NonNullable<Handoff['review']>>()
function ImportDecision({id,scope}: {id: string; scope: CheckScope}) {
  const [value, setValue] = useState(() => decisions.get(id))
  return <ReviewControls scope={scope} temporary value={value} onChange={result => {
    decisions.delete(id)
    if (result) decisions.set(id, {result, at:Date.now()})
    if (decisions.size > 100) decisions.delete(decisions.keys().next().value!)
    setValue(decisions.get(id))
  }} />
}

function ImportHistory({link, artifacts}: {link: Relation; artifacts: CheckScope['artifacts']}) {
  const turn = link.importTurn
  if (!turn) return null
  const key = JSON.stringify([link.source, link.target, link.at, turn.id, turn.at, turn.started])
  return <section className="import-history" aria-label="Latest Codex turn" data-state={turn.status}>
    <h3>Latest Codex turn</h3>
    <ol>
      <li><strong>Transcript imported</strong><time>{turnTime.format(link.at)}</time></li>
      {turn.previousInterruption && <li className="import-interruption"><strong>Previous turn interrupted</strong>
        <time>{turnTime.format(turn.previousInterruption.at)}</time></li>}
      <li><strong>Turn started</strong><time>{turnTime.format(turn.started)}</time></li>
      {turn.status !== 'started' && <li><strong>{turnState[turn.status]}</strong><time>{turnTime.format(turn.at)}</time></li>}
    </ol>
    <details><summary>Turn ID</summary><code>{turn.id}</code></details>
    {turn.previousInterruption && <details><summary>Interrupted turn ID</summary><code>{turn.previousInterruption.id}</code></details>}
    {turn.status === 'replied' && <ImportDecision key={key} id={key} scope={{artifacts, targetKey:link.target, started:turn.started}}/>}
  </section>
}
const label = (node: AgentNode) => displayName(node.agent ?? node.space)
type Nodes = Map<string, AgentNode>
type Visit = (key: string) => void
type Open = (relation: Relation) => void

function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <aside className="inspector" aria-label={title}>
    <header className="inspector-bar">
      <span><Network size={15} />{title}</span>
      <button className="icon-button" aria-label="Hide details" onClick={close}><PanelRightClose size={16} /></button>
    </header>
    {children}
  </aside>
}

export function WorkbenchPanel({name,spaces,agents,visit,close,message}:{
  name:string; spaces:Space[]; agents:Agent[]; visit:Visit; close:()=>void; message:ReactNode
}) {
  const counts=new Map(spaces.map(s=>[s.id,0]))
  let sessions=0,working=0
  for(const agent of agents){
    const count=counts.get(agent.space)
    if(count===undefined)continue
    if(agent.status==='working')working++
    if(agent.kind!=='child'){counts.set(agent.space,count+1);sessions++}
  }
  return <Panel title="Workbench details" close={close}>
    <div className="inspector-summary">
      <div className="summary-eyebrow"><span><Network size={14}/>Workbench</span></div>
      <div className="summary-title"><h2>{name}</h2></div>
      <dl className="usage">
        <div><dt>Workspaces</dt><dd>{spaces.length}</dd></div>
        <div><dt>Sessions</dt><dd>{sessions}</dd></div>
        <div><dt>Working</dt><dd>{working}</dd></div>
      </dl>
    </div>
    <div className="link-scroll">
      <h3>Workspaces</h3>
      {spaces.map(s=><button key={s.id} className="node-jump workbench-space" onClick={()=>visit('space:'+s.id)}>
        <Folder size={14}/><span title={nameHint(s)}>{displayName(s)}<small>{s.branch}</small></span>
        <small>{counts.get(s.id)} {counts.get(s.id)===1?'session':'sessions'}</small><ChevronRight size={14}/>
      </button>)}
    </div>
    {message}
  </Panel>
}

export function WorkspacePanel({ tools, space, agents, visit, inspect, count, close, artifacts, message }: {
  tools:ReactNode
  message:ReactNode
  artifacts: ReactNode
  space: Space; agents: Agent[]; visit: Visit; inspect: () => void; count: number; close: () => void
}) {
  const stats = workspaceSummary(space, agents)
  return <Panel title="Workspace details" close={close}>
    <div className="inspector-summary">
      <div className="summary-eyebrow">
        <span><Folder size={14} />Workspace</span>
        <span className="agent-status"><span className={'status-dot status-' + stats.status} />{stats.status}</span>
      </div>
      <div className="summary-title"><h2 title={nameHint(space)}>{displayName(space)}</h2>
        <NodeName key={space.id} item={space} context={recentSessions(stats.sessions)}/>
        <button className="icon-button" onClick={() => visit('space:' + space.id)} aria-label="Locate on canvas"><ArrowUpRight size={17} /></button>
      </div>
      <div className="summary-meta"><span>{space.project}</span>{space.directoryName && <span title={space.directoryName}>{space.directoryName}</span>}{space.branch && <span title={space.branch}>{space.branch}</span>}</div>
      <dl className="usage">
        <div><dt>Sessions</dt><dd>{stats.sessions.length}</dd></div>
        <div><dt>Subagents</dt><dd>{stats.children}</dd></div>
        <div><dt>Working</dt><dd>{stats.working}</dd></div>
      </dl>
      <div className="ws-actions" key={spaceRef(space)}><WorkspaceNotes space={space}/>{tools}<ProjectPolicy space={space}/></div>
      {artifacts}
      <button className="open-interactions toolbar-button" onClick={inspect}><Network size={14} />Interactions · {count}<ChevronRight size={14} /></button>
    </div>
    <div className="link-scroll">
      <h3>Sessions in this workspace</h3>
      {!stats.sessions.length && <p className="inspector-hint">No sessions in this view.</p>}
      {stats.sessions.map(agent => <button className="node-jump" key={agent.id} onClick={() => visit(agentKey(agent.id))}>
        <span className={'status-dot status-' + agent.status} />
        <span title={nameHint(agent)}>{displayName(agent)}<small>{agent.provider} · {agent.status}</small></span>
        <ChevronRight size={14} />
      </button>)}
    </div>
    {message}
  </Panel>
}

function RelationList({ items, nodes, open }: { items: Relation[]; nodes: Nodes; open: Open }) {
  if (!items.length) return <p className="inspector-hint">No recorded interactions in this view.</p>
  return items.map(link => {
    const from = nodes.get(link.source)!
    const to = nodes.get(link.target)!
    return <button className="link-item" key={linkKey(link)} data-kind={link.kind} onClick={() => open(link)}>
      <span className="link-type">{categories[link.kind] ?? link.kind}{link.importTurn && ' · ' + turnState[link.importTurn.status]}<b>× {link.count}</b></span>
      <span className="link-route"><span title={label(from)}>{label(from)}</span><ArrowRight size={13} /><span title={label(to)}>{label(to)}</span></span>
      {link.kind !== 'traffic' && <small>{displayName(from.space)}{from.space.id !== to.space.id && ' → ' + displayName(to.space)}</small>}
    </button>
  })
}

function Endpoint({ node, role, visit }: { node: AgentNode; role: string; visit: Visit }) {
  return <button className="node-jump" data-role={role} onClick={() => visit(node.key)}>
    <span><small>{role} · {node.space.source === 'artifact' ? 'artifact' : node.kind}</small>{label(node)}<small>{node.space.project} / {displayName(node.space)}</small></span>
    <ArrowUpRight size={16} />
  </button>
}

function InteractionFilters({ filters, setFilters, items, count }: {
  filters: LinkFilters; setFilters: (filters: LinkFilters) => void; items: Relation[]; count: number
}) {
  const kinds = [...new Set(items.map(item => item.kind).concat(filters.category || []))]
    .sort((left, right) => (categories[left] ?? left).localeCompare(categories[right] ?? right))
  const changed = Boolean(filters.query || filters.category || filters.sort !== defaultFilters.sort)
  return <div className="interaction-filters">
    <div className="interaction-search">
      <Search size={14} aria-hidden="true" />
      <input type="search" aria-label="Search interactions" placeholder="Search interactions" value={filters.query}
        onChange={(event) => setFilters({ ...filters, query: event.target.value })} />
      {filters.query && <button type="button" className="icon-button" aria-label="Clear interaction search"
        onClick={() => setFilters({ ...filters, query: '' })}><X size={13} /></button>}
    </div>
    <div className="interaction-options">
      <select aria-label="Interaction type" value={filters.category}
        onChange={(event) => setFilters({ ...filters, category: event.target.value })}>
        <option value="">All types</option>
        {kinds.map(kind => <option key={kind} value={kind}>{categories[kind] ?? kind}</option>)}
      </select>
      <select aria-label="Sort interactions" value={filters.sort}
        onChange={(event) => setFilters({ ...filters, sort: event.target.value === 'count' ? 'count' : 'latest' })}>
        <option value="latest">Latest</option>
        <option value="count">Highest count</option>
      </select>
    </div>
    <div className="interaction-results">
      <span aria-live="polite">{count === items.length ? count : `${count} of ${items.length}`} {items.length === 1 ? 'interaction' : 'interactions'}</span>
      {changed && <button type="button" onClick={() => setFilters(defaultFilters)}>Clear filters</button>}
    </div>
  </div>
}

export function Connections({ links, artifacts, nodes, items, selected, highlighted, traffic, setTraffic, filtered, filters, setFilters, visit, open, back, close }: {
  artifacts: CheckScope['artifacts']; links: ReturnType<typeof indexLinks>; nodes: Nodes; items: Relation[]; selected?: AgentNode; highlighted: Relation | null
  filtered: Relation[]; filters: LinkFilters; setFilters: (filters: LinkFilters) => void
  traffic: boolean; setTraffic: (enabled: boolean) => void; visit: Visit; open: Open; back: () => void; close: () => void
}) {
  const link = highlighted
  const members = link && links.members.get(linkKey(link))
  const parent = selected?.agent?.parent && nodes.get(agentKey(selected.agent.parent))
  const children = selected?.agent && [...nodes.values()].filter(n => n.agent?.parent === selected.agent.id && n.kind === 'subagent')
  return <Panel title={link ? 'Interaction details' : 'Interactions'} close={close}>
    <div className="link-scroll" key={link ? linkKey(link) : String(traffic)}>
      {(link || selected) && <button className="back-to-list" onClick={back}><ChevronLeft size={14} />{link ? (traffic && link.kind === 'message' ? 'Workspace route' : 'Interactions') : 'Node details'}</button>}
      {link ? <>
        <div className="summary-title"><h2>{categories[link.kind] ?? link.kind} · {link.count}</h2></div>
        <Endpoint node={nodes.get(link.source)!} role="From" visit={visit} />
        <ArrowDown className="link-direction" size={15} />
        <Endpoint node={nodes.get(link.target)!} role="To" visit={visit} />
        <section className="link-evidence">
          <h3>Evidence</h3>
          <p>{link.evidence}</p>
          {['request', 'read', 'wait', 'cancel'].includes(link.kind) && <p>Tool invocation only. The outcome is unverified.</p>}
          {link.at > 0 && !link.importTurn && <small>Last recorded {date.format(link.at)}</small>}
        </section>
        {link.kind === 'wait' && <WaitReport relation={link} />}
        {link.kind === 'import' && <ImportHistory link={link} artifacts={artifacts}/>}
        {link.timeline && <section className="link-evidence" aria-label="Forward history">
          <h3>Latest status per turn</h3>
          {link.timeline.slice().reverse().map((record, i) =>
            <p key={i}>{record.state} · {date.format(record.at)}</p>)}
        </section>}
        {link.kind === 'message' && <Receipts link={link} key={linkKey(link)} />}
        {members && <><h3>Session breakdown</h3><RelationList items={members} nodes={nodes} open={open} /></>}
      </> : <>
        {selected && <div className="summary-title"><h2>{label(selected)}</h2></div>}
        {!selected && <div className="link-switch">
          <button aria-pressed={!traffic} onClick={() => setTraffic(false)}>Direct links</button>
          <button aria-pressed={traffic} onClick={() => setTraffic(true)}>Workspace traffic</button>
        </div>}
        <InteractionFilters filters={filters} setFilters={setFilters} items={items} count={filtered.length} />
        {filtered.length ? <RelationList items={filtered} nodes={nodes} open={open} /> : <div className="interaction-empty">
          <div>{items.length ? <Search size={18} /> : <Network size={18} />}</div>
          <strong>{items.length ? 'No matching interactions' : 'No recorded interactions'}</strong>
          <p>{items.length ? 'Try a different search or interaction type.' : 'Interactions will appear here when recorded.'}</p>
        </div>}
        {parent && <><h3>{selected?.kind === 'subagent' ? 'Parent agent' : 'Created by'}</h3><Endpoint node={parent} role="Parent" visit={visit} /></>}
        {!!children?.length && <><h3>Subagents · {children.length}</h3>
          {children.map(child => <Endpoint node={child} role="Child" visit={visit} key={child.key} />)}</>}
      </>}
    </div>
  </Panel>
}
