import type { Activity, Agent, Detail, Snapshot, Space, ReceiptPage } from './types'

const started = Date.now()
const minute = 60_000

const spaces: Space[] = [
  { id: 'atlas', name: 'atlas', project: 'Relay Studio', repository: 'github:demo-relay', repoLabel: 'studio/relay', branch: 'feat/session-graph', source: 'Conductor' },
  { id: 'orbit', name: 'orbit', project: 'Relay Studio', repository: 'github:demo-relay', repoLabel: 'studio/relay', branch: 'feat/export', source: 'Conductor' },
  { id: 'signal', name: 'signal', project: 'Release Engine', repository: 'project:demo-release', branch: 'main', source: 'Conductor' },
  { id: 'local:antigravity', name: 'Antigravity', project: 'Local · 48h', branch: '', source: 'antigravity' },
  { id: 'local:muse', name: 'Muse Code', project: 'Local · 48h', branch: '', source: 'muse' },
  { id: 'local:vscode', name: 'VS Code Chat', project: 'Local · 48h', branch: '', source: 'vscode' },
  { id: 'local:copilot', name: 'Copilot CLI', project: 'Local · 48h', branch: '', source: 'copilot' },
  { id: 'local', name: 'Local sessions', project: 'Standalone', branch: '', source: 'local' },
]

const agents: Agent[] = [
  { id: 'atlas-main', space: 'atlas', parent: null, title: 'Build the session canvas', status: 'working', provider: 'Claude', model: 'Sonnet', updated: started - 12_000, sid: 'demo-atlas-main', kind: 'session', total: 62_400, context: 30.2, linked: true, history: false },
  { id: 'atlas-layout', space: 'atlas', parent: 'atlas-main', title: 'Refine tree layout', status: 'working', provider: 'Claude', model: 'Sonnet', updated: started - 25_000, sid: 'demo-atlas-layout', kind: 'child', total: 19_936, context: 9.8, linked: false, history: false },
  { id: 'atlas-review', space: 'atlas', parent: 'atlas-main', title: 'Review layout edge cases', status: 'done', provider: 'Claude', model: 'Haiku', updated: started - 3 * minute, sid: 'demo-atlas-review', kind: 'child', total: 8_640, context: 5.3, linked: false, history: false },
  { id: 'orbit-main', space: 'orbit', parent: null, title: 'Design release exports', status: 'waiting', provider: 'Codex', model: 'GPT-5', updated: started - 5 * minute, sid: 'demo-orbit-main', kind: 'session', total: 28_400, context: 14.2, linked: true, history: false },
  { id: 'orbit-schema', space: 'orbit', parent: 'orbit-main', title: 'Check export schema', status: 'done', provider: 'Codex', model: 'GPT-5', updated: started - 8 * minute, sid: 'demo-orbit-schema', kind: 'child', total: 6430, context: 11.4, linked: false, history: false },
  { id: 'orbit-csv', space: 'orbit', parent: 'orbit-main', title: 'Validate CSV samples', status: 'done', provider: 'Codex', model: 'GPT-5', updated: started - 6 * minute, sid: 'demo-orbit-csv', kind: 'child', total: 3910, context: 10.8, linked: false, history: false },
  { id: 'signal-main', space: 'signal', parent: null, title: 'Review release checklist', status: 'idle', provider: typeof location !== 'undefined' && location.hash === '#questions' ? 'OpenCode' : 'Claude', model: 'Sonnet', updated: started - 18 * minute, sid: 'demo-signal-main', kind: 'session', total: 17_520, context: 11.9, linked: true, history: false },
  { id: 'l:antigravity:app:demo', space: 'local:antigravity', parent: null, title: 'Antigravity App · 85a70531', status: 'recent', provider: 'antigravity', model: '', updated: started - minute, sid: 'demo-ag', kind: 'local', total: null, context: null, linked: true, history: false },
  { id: 'l:muse:demo', space: 'local:muse', parent: null, title: 'Muse Code · 9c41d2a3', status: 'quiet', provider: 'muse', model: '', updated: started - 6 * minute, sid: 'demo-muse', kind: 'local', total: null, context: null, linked: true, history: false },
  { id: 'l:vscode:demo:current', space: 'local:vscode', parent: null, title: 'Fix keyboard navigation', status: 'recent', provider: 'vscode', model: '', updated: started - minute, sid: 'demo-editor', kind: 'local', total: null, context: null, linked: true, history: false },
  { id: 'l:vscode:demo:earlier', space: 'local:vscode', parent: null, title: 'Review keyboard shortcuts', status: 'quiet', provider: 'vscode', model: '', updated: started - 72 * 60 * minute, sid: 'demo-earlier', kind: 'local', total: null, context: null, linked: true, history: false },
  { id: 'l:copilot:demo', space: 'local:copilot', parent: null, title: 'Copilot CLI · 495a6671', status: 'quiet', provider: 'copilot', model: '', updated: started - 3 * minute, sid: 'demo-cli', kind: 'local', total: null, context: null, linked: true, history: false },
  { id: 'local-main', space: 'local', parent: null, title: 'Evaluate build caching', status: 'recent', provider: 'Codex', model: 'GPT-5', updated: started - 10 * minute, sid: 'demo-local-main', kind: 'local', total: 16_240, context: 8, linked: false, history: false },
  { id: 'atlas-archive', space: 'atlas', parent: null, title: 'Validate canvas prototype', status: 'archived', provider: 'Claude', model: 'Sonnet', updated: started - 1_520 * minute, sid: 'demo-atlas-archive', kind: 'session', total: 24_376, context: 12.4, linked: false, history: true },
]

type ScriptLine = [Activity['kind'], string, string?]

const scripts: Record<string, ScriptLine[]> = {
  'atlas-main': [
    ['user', 'Make it easy to locate parallel sessions across workspaces.'],
    ['assistant', 'I will verify the session tree and test opening details from the canvas.'],
    ['tool', 'Read node, workspace and activity types.', 'Read'],
    ['result', 'Read the session and workspace interfaces.', 'Read'],
    ['assistant', 'The canvas groups sessions by workspace and keeps the current viewport after refresh.'],
    ['tool', 'Delegate tree layout and edge-case review.', 'Agent'],
    ['result', 'Started two subagents.', 'Agent'],
    ['user', 'Make recent tool activity available on subagents too.'],
    ['assistant', 'The details panel shows messages and tool activity in time order.'],
    ['tool', 'Inspect conversation pagination.', 'Read'],
    ['result', 'Earlier records load in batches.', 'Read'],
  ],
  'atlas-layout': [
    ['user', 'Check node spacing and edge direction across multiple levels.'],
    ['assistant', 'I set minimum spacing for sibling nodes and am testing shallow and three-level trees.'],
    ['tool', 'Run the layout tests.', 'Bash'],
  ],
  'atlas-review': [
    ['user', 'Check duplicate session titles and empty workspaces.'],
    ['assistant', 'Session IDs distinguish matching titles. Empty workspaces have their own empty state.'],
  ],
  'orbit-main': [
    ['user', 'Design a release export flow that the team can use.'],
    ['assistant', 'The export flow is ready. Which format should be the default?'],
  ],
  'orbit-schema': [['user', 'Check the export schema against the public contract.'], ['assistant', 'All required fields are present and the optional fields have defaults.']],
  'orbit-csv': [['user', 'Check the sample exports for quoting and encoding.'], ['tool', 'Run the CSV round-trip tests.', 'Shell'], ['result', '12 checks passed.', 'Shell']],
  'signal-main': [
    ['user', 'Review the checklist and version number before release.'],
    ['assistant', 'The checklist is up to date. The release tag is ready to verify.'],
  ],
  'l:antigravity:app:demo': [
    ['user', 'Check the release page on a narrow screen.'],
    ['tool', '', 'inspect_page'],
    ['assistant', 'The sign-in button wraps at 360 px. The download link is still visible.'],
  ],
  'l:muse:demo': [
    ['user', 'Check the layout rules for the release page.'],
    ['tool', '', 'read_file'],
    ['assistant', 'The header has a fixed gap of 48 px. Try 16 px on small screens.'],
  ],
  'l:vscode:demo:current': [
    ['user', 'Check keyboard focus after the settings dialog closes.'],
    ['assistant', 'Focus should return to the Settings button. Add a test for Escape.'],
  ],
  'l:vscode:demo:earlier': [
    ['user', 'Check keyboard shortcuts in the session list.'],
    ['assistant', 'Tab reaches each row. The selected session opens with Enter.'],
  ],
  'l:copilot:demo': [
    ['user', 'Check the focused session in the terminal tests.'],
    ['tool', '', 'view'],
    ['assistant', 'The session stays selected when a second response arrives.'],
  ],
  'local-main': [
    ['user', 'Compare cold and warm build times.'],
    ['assistant', 'I recorded both builds and will check the cache hit rate.'],
  ],
  'atlas-archive': [
    ['user', 'Confirm that the prototype can display three levels of agents.'],
    ['assistant', 'The prototype passed. I saved the layout comparison.'],
  ],
}

// Demo imports live only in this page. Keep the same source and target on repeated clicks.
const demoImports = new Map<string, { thread: Agent; at: number; turn?: import('./types').Relation['importTurn'] }>()
export function simulateReceipt(session: string, receipt: import('./CodexContinue').TurnReceipt) {
  const item = [...demoImports.values()].find(record => record.thread.sid === session)
  if (!item || !receipt.turn || (receipt.status !== 'replied' && receipt.status !== 'interrupted')) return
  const at = Date.now()
  const prior = item.turn
  const previousInterruption = prior?.status === 'interrupted' && prior.id === receipt.afterTurn
    ? {id:prior.id,started:prior.started,at:prior.at} : undefined
  item.turn = {status:receipt.status, id:receipt.turn, at, started:Math.max(previousInterruption?.at ?? item.at, at - 1800),previousInterruption}
  item.thread = {...item.thread, updated:at}
  if (receipt.answer) scripts[item.thread.id].push(['assistant', receipt.answer])
}

export function simulateImport(sourceId: string) {
  const prior = demoImports.get(sourceId)
  if (prior) return prior.thread.sid
  const source = agents.find(a => a.id === sourceId && a.provider === 'Claude' && a.kind === 'session')
  if (!source) throw new Error('Choose an open Claude session.')
  const sid = crypto.randomUUID()
  const at = Date.now()
  const thread: Agent = { ...source, id: 'l:codex:' + sid, sid, space: 'local', provider: 'Codex', model: '',
    updated: at, title: 'Imported · ' + source.title, kind: 'local', status: 'recent', total: null, context: null }
  scripts[thread.id] = scripts[sourceId].filter(([role]) => role === 'user' || role === 'assistant')
  demoImports.set(sourceId, { thread, at })
  return sid
}

export function demoSnapshot(history: boolean, local: boolean, olderChats = false): Snapshot {
  const imports = local ? [...demoImports.entries()] : []
  return {
    spaces: spaces.filter((space) => local || space.source === 'Conductor')
      .map(space => olderChats && ['copilot', 'vscode'].includes(space.source) ? { ...space, project: 'Local · History' } : space),
    agents: agents.concat(imports.map(([, item]) => item.thread)).filter((agent) => (local || agent.kind !== 'local') && (history || !agent.history) && (olderChats || agent.sid !== 'demo-earlier')),
    relations: [
      ...imports.map(([source, { thread, at, turn }]) => ({source: 'agent:' + source, target: 'agent:' + thread.id,
        kind: 'import', count: 1, at, importTurn:turn, evidence: turn
          ? 'Simulated transcript import and follow-up. No model was contacted.'
          : 'Simulated transcript import. No task was sent.'})),
      ...(history ? [{source: 'agent:atlas-archive', target: 'agent:signal-main', kind: 'message', count: 23,
        at: started - 1_521 * minute, evidence: 'Received message recorded by Conductor'}] : []),
      {source: 'agent:atlas-main', target: 'agent:orbit-main', kind: 'message', count: 3, at: started - 30_000, evidence: 'Received message recorded by Conductor'},
      {source: 'agent:atlas-layout', target: 'agent:atlas-review', kind: 'request', count: 2, at: started - minute, evidence: 'Claude Code SendMessage tool call'},
      {source: 'agent:orbit-main', target: 'agent:signal-main', kind: 'message', count: 1, at: started - 6 * minute, evidence: 'Received message recorded by Conductor'},
      {source: 'agent:signal-main', target: 'agent:orbit-main', kind: 'wait', count: 1, at: started - 9 * minute, evidence: 'Conductor WaitForSessions tool call'},
    ],
    scanned: Date.now(),
    warning: null,
  }
}

export function demoDetail(id: string, before: number | null): Detail {
  const script = scripts[id] ?? []
  const agent = agents.find((item) => item.id === id) ?? [...demoImports.values()].find(item => item.thread.id === id)?.thread
  const events: Activity[] = script.map(([kind, text, name], index) => ({
    kind,
    text,
    name: name ?? '',
    at: (agent?.updated ?? started) - (script.length - index - 1) * 27_000,
    error: false,
  }))
  const end = before ?? events.length
  const start = Math.max(0, end - 5)
  return { events: events.slice(start, end), before: start || null, source: 'Sample activity', output: agent?.total ? Math.round(agent.total / 8) : null, warning: null }
}

export function demoReceipts(source: string, at: number, before: number | null): ReceiptPage {
  const messages = source === 'agent:atlas-main' ? [
    'The new layout is ready. Please verify the updated export.',
    'Include a separate column for each parent session.',
    'Can you check how the exported graph handles nested agents?',
  ] : source === 'agent:atlas-archive'
    ? Array.from({length: 23}, (_, i) => 'Verified the export for prototype build ' + (23 - i) + '.')
    : ['Please include the new export in the release checklist.']
  const rows = messages.map((text, i) => ({ text, at: at - i * minute, index: messages.length - i }))
    .filter(row => before === null || row.index < before)
  return { messages: rows.slice(0, 20), before: rows.length > 20 ? rows[19].index : null }
}
