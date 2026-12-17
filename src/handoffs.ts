import { newIdentifier } from './identifier.ts'
import type { Activity, Agent, Handoff } from './types.ts'

export const maxRecords = 50
export const historyKey = 'canvas.conductor.handoffs.v1'
export type Observation = Pick<Handoff, 'token' | 'posted' | 'replied'>

export function canHandoff(agent: Agent | undefined): agent is Agent {
  return !!agent && agent.kind === 'session' && !agent.stale && !agent.history && agent.status !== 'archived'
}

export type RouteReview = { sourceRevision: string; targetRevision: string; acknowledged: string }

export function revision(agent: Agent | undefined, preview: boolean) {
  if (agent?.stale) return ''
  if (preview) return agent?.id ?? ''
  return agent?.routeRevision && /^[a-f0-9]{64}$/.test(agent.routeRevision) ? agent.routeRevision : ''
}

// A second brief might be intentional. Require a fresh decision if even one
// outstanding request has changed stage since the user last checked.
export function pendingRoute(records: Handoff[], source: string, target: string) {
  const rows = records.filter(row => row.source === source && row.target === target && !row.replied)
  return {
    key: rows.map(r => r.token + '/' + (r.posted ?? 'draft')).sort().join(','),
    posted: rows.filter(r => r.posted).length,
    drafts: rows.filter(r => !r.posted).length,
  }
}

// The WebView store contains routing metadata only. Never persist titles, drafts or chat text.
const primaryKey = /^s:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
function timestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15 ? value : null
}
export function restoreHistory(raw: string | null): Handoff[] {
  if (!raw) return []
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('Invalid local history')
  const seen = new Set<string>()
  const history: Handoff[] = []
  for (const row of parsed) {
    if (!row || typeof row !== 'object') continue
    const { token, source, target, at, posted, replied } = row
    if (typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token) || seen.has(token) ||
        typeof source !== 'string' || !primaryKey.test(source) ||
        typeof target !== 'string' || !primaryKey.test(target) || source === target || !timestamp(at)) continue
    seen.add(token)
    const record: Handoff = { token, source, target, at, posted: timestamp(posted), replied: timestamp(posted) ? timestamp(replied) : null }
    if (row.openFailed === true) record.openFailed = true
    const review = row.review
    if (record.replied && timestamp(review?.at) && (review.result === 'accepted' || review.result === 'rework')) {
      record.review = { result: review.result, at: review.at }
    }
    history.push(record)
    if (history.length === maxRecords) break
  }
  return history
}

export function newRecord(source: string, target: string): Handoff {
  const token = newIdentifier()
  return { token, source, target, at: Date.now(), posted: null, replied: null }
}

export function markedDraft(text: string, token: string) {
  const body = text.trim()
  if (!body) throw new Error('Add a task before continuing.')
  if (/\[UAC:[0-9a-f]{32}\]/i.test(body)) throw new Error('Remove the tracking line from the previous handoff first.')
  const draft = body + '\n\n[UAC:' + token + ']'
  if (new TextEncoder().encode(draft).length > 128 * 1024) throw new Error('Shorten this brief to fit the 128 KB clipboard limit.')
  return draft
}

const quote = (event: Activity) => event.error ? '' : event.text.replace(/\[UAC:[0-9a-f]{32}\]/ig, '').trim()

// Walk the current page in transcript order. Never cross a user boundary,
// even when timestamps are equal or the request itself is unusable.
export function latestExchange(events: readonly Activity[], source = '') {
  let response: Activity | undefined
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (!response && (event.kind === 'assistant' || (event.kind === 'system' && event.error))) response = event
    if (event.kind !== 'user') continue
    const request = quote(event)
    if (!request) return undefined
    return { source, request, requestAt: event.at, reply: response ? quote(response) : '', replyAt: response?.at }
  }
}

export type Exchange = NonNullable<ReturnType<typeof latestExchange>>

export function recentExcerpt(events: readonly Activity[]) {
  const exchange = latestExchange(events)
  if (!exchange) return ''
  return [exchange.request, exchange.reply].flatMap((content, index) => {
    if (!content) return []
    const chars = Array.from(content)
    return [(index === 0 ? 'Request: ' : 'Response: ') + chars.slice(0, 800).join('') + (chars.length > 800 ? '…' : '')]
  }).join('\n\n')
}

export function applyObservations(records: Handoff[], items: Observation[]) {
  const found = new Map(items.map(x => [x.token, x]))
  let changed = false
  const next = records.map(record => {
    const match = found.get(record.token)
    if (!match || !timestamp(match.posted) || (record.posted && record.posted !== match.posted)) return record
    const replied = record.replied ?? timestamp(match.replied)
    if (record.posted === match.posted && record.replied === replied) return record
    changed = true
    return { ...record, posted: match.posted, replied }
  })
  return changed ? next : records
}
