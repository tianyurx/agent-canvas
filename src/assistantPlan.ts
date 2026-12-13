export type Diagnostic = {
  nodes: number; edges: number; offscreen: number; moved: number; available: boolean
  filtered: boolean; warning: boolean
}
export const actions = {
  fit: { title: 'Fit visible nodes', effect: 'Recenter and zoom to the visible cards. Keep their positions.' },
  layout: { title: 'Rebuild layout', effect: 'Recompute positions and links. Replace manual positions in this view.' },
  clear: { title: 'Clear view filters', effect: 'Clear search, working-only and interaction filters. Leave history sources unchanged.' },
  refresh: { title: 'Refresh sessions', effect: 'Read the current sources again. No task will be sent.' },
}
export type Repair = keyof typeof actions
export type Intent = 'diagnose' | 'compare' | 'patch' | 'custom'
export type Plan = { text: string; action?: Repair }
export function permitted(d: Diagnostic): Repair[] {
  const result: Repair[] = []
  if (d.available && d.nodes > 0) result.push('fit', 'layout')
  if (d.filtered) result.push('clear')
  if (d.warning || d.nodes === 0) result.push('refresh')
  return result
}

export function requestText(intent: Intent, question: string, data: Diagnostic, memory: string, extra: string) {
  const input = question.trim()
  const rules = 'You are the built-in assistant for Universal Agent Canvas. Answer in the user’s language. Use only this request. Do not call tools, execute code, access files or claim actions were applied.'
  let job = ''
  if (intent === 'diagnose') {
    // Build the disclosure field by field. No identifiers, DOM text, logs or error payloads.
    const {nodes, edges, offscreen, moved, filtered, warning} = data
    job = [
      'Diagnose a display or discovery issue. Give one brief explanation and how to check the result.',
      'Choose fit for offscreen cards, layout for misplaced cards or stale links, clear for restrictive filters, refresh for discovery issues. Use none if no safe option fits.',
      'Only return a JSON object with exactly two keys: {"advice":"your explanation","action":"one allowed option"}.',
      'Allowed options: ' + [...permitted(data), 'none'].join(', '),
      'Current view: ' + JSON.stringify({nodes, edges, offscreen, moved, filtered, warning}),
    ].join('\n')
  } else if (intent === 'compare') {
    job = 'Compare only similar task categories and model settings. Distinguish requested models from reported ones. Use reviewed quality before time. Explain uncertainty and suggest one controlled trial. Do not claim savings from different tasks. Local aggregates:\n' + extra
  } else if (intent === 'patch') {
    job = 'Use only the supplied code or reproduction. Suggest a minimal code fix and regression test. If context is missing, explain what to capture. Never claim to have run tests or changed the app.'
  } else job = 'Selected user skill:\n' + extra
  return [rules, job, memory ? 'User preferences:\n' + memory : '', input ? 'User request:\n' + input : ''].filter(Boolean).join('\n\n')
}

// Only a complete constrained recommendation can expose one prewritten UI action.
// Never interpret commands, paths, URLs, code or arguments from model output.
export function readPlan(raw: string, intent: Intent, d: Diagnostic): Plan {
  const text = raw.trim()
  if (intent !== 'diagnose' || !text || text.length > 4096) return { text }
  try {
    const obj = JSON.parse(text.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'))
    if (!obj || typeof obj.advice !== 'string' || !obj.advice.trim() || Object.keys(obj).length !== 2) return { text }
    if (obj.action === 'none') return { text: obj.advice }
    if (permitted(d).includes(obj.action)) return { text: obj.advice, action: obj.action }
  } catch { /* Plain text is useful even without an action. */ }
  return { text }
}

export function preferredRepair(d: Diagnostic): Repair | undefined {
  if (d.filtered) return 'clear'
  if (d.warning || !d.nodes) return 'refresh'
  if (d.available) return d.moved && !d.offscreen ? 'layout' : 'fit'
}
