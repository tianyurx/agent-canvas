export type Space = { stale?: boolean; id: string; created?: number; name: string; directoryName?: string; canvasName?: string; project: string; branch: string; source: string; repository?: string; repoLabel?: string; projectKey?: string }
export type Agent = {
  stale?: boolean
  templateGroup?:string; templatePosition?:{x:number;y:number}; templatePending?:boolean; templateUnbound?:boolean
  teamWaits?: string[]
  sideOf?: string
  canvasBranch?: boolean
  spawnName?: string; taskHint?: string; taskTitle?: string; taskDisplay?: string
  id: string; space: string; parent: string | null; provider: string; title: string; previousTitle?: string; canvasName?: string
  status: string; model: string; created?: number; updated: number; sid: string; kind: 'session' | 'local' | 'child'
  total: number | null; context: number | null; linked: boolean; history: boolean; routeRevision?: string
  estimateUsd?: number
}
export type Relation = {
  source: string; target: string; kind: string; count: number; at: number; evidence: string
  importTurn?: {
    id: string; status: 'started' | 'replied' | 'failed' | 'interrupted'; started: number; at: number
    previousInterruption?: { id: string; started: number; at: number }
  }
  timeline?: { at: number; state: string }[]
}
export type ReviewResult = 'accepted' | 'rework'
export type Handoff = {
  openFailed?: true; review?: { result: ReviewResult; at: number }
  token: string; source: string; target: string; at: number; posted: number | null; replied: number | null
}
export type Snapshot = { deskWaiting?: number; deskPasses?: number; artifactDiscovery?: boolean; ambiguousLogs?: number; relations: Relation[]; spaces: Space[]; agents: Agent[]; scanned: number; warning: string | null }
export type Activity = {
  codexPhase?: 'commentary' | 'final_answer'
  kind: 'user' | 'assistant' | 'tool' | 'result' | 'system' | 'thinking'
  at: number; text: string; report?: string; name: string; error: boolean; usage?: import('./routing.ts').Evidence
}
export type TokenMeter = { total:number|null; input:number|null; output:number|null; cached:number|null }
export type Detail = {
  meter?: TokenMeter
  events: Activity[]; before: number | null; source: string; output: number | null; warning: string | null
}
export type ReceiptPage = {
  messages: { index: number; at: number; text: string }[]; before: number | null
}
export type TeamAction = {label:string; count?:string; open:()=>void}
export type GraphProps = {
  teamActions?:ReadonlyMap<string,TeamAction>
  batch?: ReturnType<typeof import('./AgentBatch').useAgentBatch>['graph']
  agentAction?: (key:string,action:import('./AgentMenu').AgentAction)=>void
  pickAgent?: (key:string)=>void
  context?: {
    nodes: ReadonlyMap<string, import('./nodes.ts').AgentNode>
    links: Relation[]
    scoped: boolean
    visit: (key: string) => void
  }
  streamKey?:string
  pathKind: string; artifactRelations: Relation[]; clearPaths: () => void; browsePaths?: () => void
  spaces: Space[]; agents: Agent[]; selected: string | null; onSelect: (key: string) => void
  relations: Relation[]; onRelation: (relation: Relation) => void; highlighted: Relation | null
  handoffs?: Handoff[]; highlightedHandoff?: Handoff | null; onHandoff?: (record: Handoff) => void
  taskRoot?: boolean; outputs?: ReadonlySet<string>
  workbench?: { id: string; kind: 'repository' | 'task'; name: string }
  workbenches?: ReadonlyMap<string, import('./workbenches.ts').Workbench>
  onWorkbench?: (id?: string) => void
  overview?: boolean; viewKey: string; focusTick: number; teamFit?:number
}
// All timestamps are epoch milliseconds. Keys are opaque and scoped to each snapshot.
// Source records are projected into workspace, session and subagent nodes in nodes.ts.
// Source kind=session: Conductor, local: standalone, child: native subagent.
// status: working, waiting, idle, error, done, recent, quiet, archived.
// Graph.tsx default exports Graph. viewKey changes with filter/group, focusTick increments on explicit locate.
// demo.ts exports demoSnapshot(history:boolean,local:boolean,olderChats?:boolean):Snapshot and demoDetail(id:string,before:number|null):Detail.
// IPC snapshot({history,local,olderChats}), detail({id,before}), receipts({source,target,before}), handoff({id,text}):Promise<string>.
// Browser demo iff !isTauri(). Never fall back to demo on a native error.
