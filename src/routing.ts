import { classifyByRules, DEFAULT_ROUTING_CONFIG, estimateTokens } from '@blockrun/router-core'
import { assessInitialRoute } from '../vendor/switchboard/policy.ts'
import type { Catalog, Classification, Complexity, Policy, Profile, Tool } from '../vendor/switchboard/types.ts'
import { rates } from './modelRates.ts'

type Choice = { id: string; efforts: string[]; default: boolean }
export type RoutingInfo = {
  identity?: string
  models: Choice[]
  windows: { usedPercent: number; durationMins: number | null; resetsAt: number | null }[]
}
type Snapshot = RoutingInfo & { at: number }
let snapshot: Snapshot | null = null
const listeners = new Set<() => void>()
export function setSnapshot(info: RoutingInfo | null) {
  snapshot = info && { ...info, at: Date.now() }
  listeners.forEach(f => f())
}
export const getSnapshot = () => snapshot
export function subscribeSnapshot(f: () => void) {
  listeners.add(f)
  return () => { listeners.delete(f) }
}

export type Override = 'auto' | 'routine' | 'standard' | 'complex'
export type Route = { model: string; effort: string; reason: string; level: Complexity }
export const routable = (id: string): id is Tool => id === 'claude' || id === 'codex'
const levels = ['low', 'medium', 'high']
const risk = /鉴权|认证|授权|密钥|权限|安全|并发|死锁|竞态|迁移|回滚|数据丢失|支付|加密|生产环境|分布式|架构设计|网络分区|多区域|事务一致性|网络一致性|数据一致性|跨区域|network partition|multi.region|consistency guarantee|security|authentication|authorization|permissions?|encryption|deadlock|race condition|concurren|migration|rollback|data loss|payment|production|distributed|architecture/i
const coding = /实现|函数|编写|调试|重构|测试|开发|排查|修复|接口|部署|分析|算法|新增|增加|添加|支持|修改|适配|\b(?:add|create|build|modify|integrate|update|enable|support)\b|implement|refactor|tests?|debug|diagnos|review|algorithm|deploy|function|analy[sz]e|fix (?:the |a )?bug/i
// A single quoted term in a translation request is content, not an engineering operation.
// Keep the risk floor if the prompt also asks for work beyond the translation.
const termTranslation = /^(?:(?:please\s+)?translate\s+["“][^"”\n]{1,80}["”]\s+(?:into|to)\s+[a-z-]{2,20}|(?:请)?[把将]["“][^"”\n]{1,80}["”]翻译(?:成|为)[\u4e00-\u9fff]{1,4}(?:文|语))[.!。！]?$/i
const tiers = { SIMPLE: 'routine', MEDIUM: 'standard', COMPLEX: 'complex', REASONING: 'demanding' } as const
const groups = { routine: 'light', standard: 'base', complex: 'deep', demanding: 'deep', uncertain: 'base' }

export function routeHold(harness: string, pinned?: Route, info = snapshot, now = Date.now()) {
  if (harness !== 'codex') return ''
  const refresh = 'Open Settings → Accounts & usage → Read models & limits.'
  if (!info) return refresh
  if (now < info.at || now - info.at >= 900000 || info.windows.some(w => w.resetsAt != null && w.resetsAt * 1000 <= now)) {
    return 'Codex snapshot expired. ' + refresh
  }
  if (info.windows.some(w => w.usedPercent >= 100)) return 'Codex limit reached. Refresh after reset.'
  if (pinned) {
    const match = info.models.find(m => m.id === pinned.model)
    if (!match || (pinned.effort && !match.efforts.includes(pinned.effort))) return 'Pinned route unavailable. Refresh or create a new agent.'
  } else if (!info.models.some(m => m.default)) return 'No Codex default model reported. Use manual selection.'
  return ''
}

// Compare only like-for-like text API rates. Never infer entitlement, throughput or billing from a name.
function choices(tool: Tool, info: Snapshot | null): [Choice, Choice] {
  if (tool === 'claude') return [
    { id: 'haiku', efforts: [], default: false },
    { id: 'sonnet', efforts: levels, default: true },
  ]
  const base = info?.models.find(m => m.default)
  if (!base) throw Error('Read the Codex model list first.')
  const standard = rates[base.id]
  if (!standard) return [base, base]
  const lighter = info!.models.filter(m => {
    const price = rates[m.id]
    return /-(mini|nano|luna)$/.test(m.id) && price && price.input < standard.input && price.output < standard.output
  }).sort((a, b) => rates[a.id].input + rates[a.id].output - rates[b.id].input - rates[b.id].output)
  return [lighter[0] ?? base, base]
}

function profile(tool: Tool, model: Choice): Profile {
  // Null omits the flag and delegates to the CLI when the desired level is unsupported.
  const supported = (v: string) => model.efforts.includes(v) ? v : null
  return { tool, model: model.id, efforts: { low: supported('low'), medium: supported('medium'),
    high: supported('high'), xhigh: supported('high'), max: supported('high') } }
}

export function recommend(harness: string, prompt: string, override: Override = 'auto', info = snapshot, now = Date.now()): Route {
  if (!routable(harness)) throw Error('Automatic selection unavailable for this harness.')
  const hold = routeHold(harness, undefined, info, now)
  if (hold) throw Error(hold)
  const [light, base] = choices(harness, info)
  const models = [light, base].filter((m, i) => !i || m.id !== light.id)
  const catalog: Catalog = { version: 1, compatibility: [], models: models.map(m => ({
    id: m.id, tool: harness, provider: harness === 'claude' ? 'anthropic' : 'openai',
    family: m.id, efforts: [...m.efforts, null],
  })) }
  const policy: Policy = {
    version: 1, id: 'canvas-v1', enabledTools: [harness],
    classifier: { timeoutMs: 0, maxContextChars: 8000, modelMinConfidence: 0.65, effortMinConfidence: 0.65 },
    history: { limit: 0, capturePrompts: false }, excludedModels: { claude: [], codex: [] },
    profiles: { light: profile(harness, light), base: profile(harness, base), deep: profile(harness, base) },
    routing: { claude: groups, codex: groups },
  }
  // The rule library compiles a lookbehind on first use, and WebKit before macOS 13.3 refuses
  // it. Without the library's opinion the request counts as uncertain, so it is not routine.
  let raw: Pick<ReturnType<typeof classifyByRules>, 'tier' | 'confidence'>
  try { raw = classifyByRules(prompt, undefined, estimateTokens(prompt), DEFAULT_ROUTING_CONFIG.scoring) }
  catch { raw = { tier: null, confidence: 0 } }
  const translating = termTranslation.test(prompt.trim())
  const guarded = !translating && risk.test(prompt)
  const guess = raw.tier ? tiers[raw.tier] : 'standard'
  const uncertainty = !raw.tier || raw.confidence < policy.classifier.modelMinConfidence
  let level: Complexity = guarded ? 'complex' : guess
  if (level === 'routine' && ((!translating && coding.test(prompt)) || uncertainty || prompt.length > 400)) level = 'standard'
  if (override !== 'auto') level = override
  const confidence = override === 'auto' ? raw.confidence : 1
  const classification: Classification = {
    taskType: null, complexity: level, sufficientContext: true,
    reasoning: level === 'routine' ? 'low' : level === 'standard' ? 'medium' : 'high',
    confidences: { model: confidence, effort: confidence, context: 1, taskType: null },
  }
  const { selection } = assessInitialRoute(policy, catalog, harness, classification)
  const reason = override !== 'auto' ? 'Your selection' : guarded ? 'Risk-sensitive task'
    : level === 'routine' ? 'Routine request' : level !== 'standard' ? 'Complex request'
    : uncertainty ? 'Uncertain difficulty' : 'Standard task'
  return { level, reason, model: selection.model, effort: selection.effort ?? '' }
}

export type Reply = {
  chatOnly?: boolean
  text: string; input: number | null; output: number | null; cached: number | null; cacheWrite: number | null
  costUsd: number | null; model: string | null; effort: string | null
}
export type Evidence = Omit<Reply, 'text'> & {
  requestedModel: string; requestedEffort: string; harness: string; elapsedMs: number; estimate: number | null
}
function count(n: number | null) { return n != null && Number.isSafeInteger(n) && n >= 0 ? n : null }
export function evidence(harness: string, requestedModel: string, requestedEffort: string, reply: Reply, elapsedMs: number): Evidence {
  const input = count(reply.input), output = count(reply.output), cached = count(reply.cached), cacheWrite = count(reply.cacheWrite)
  const costUsd = Number.isFinite(reply.costUsd) && reply.costUsd! >= 0 ? reply.costUsd : null
  const model = reply.model || null
  const id = model ?? (harness === 'codex' ? requestedModel : '')
  const rate = Object.hasOwn(rates, id) ? rates[id] : null
  let estimate = null
  // Codex includes reads in input. Claude separates both reads and writes. Skip unpriced cache writes.
  if (rate && input != null && output != null && cached != null && (!cached || rate.cacheRead != null) &&
    ((harness === 'codex' && id.startsWith('gpt-') && input >= cached) ||
     (harness === 'claude' && id.startsWith('claude-') && cacheWrite === 0))) {
    const fresh = harness === 'codex' ? input - cached : input
    estimate = (fresh * rate.input + output * rate.output + cached * (rate.cacheRead ?? 0)) / 1e6
  }
  return { harness, requestedModel, requestedEffort, model, effort: reply.effort || null, elapsedMs,
    input, output, cached, cacheWrite, costUsd, estimate }
}
