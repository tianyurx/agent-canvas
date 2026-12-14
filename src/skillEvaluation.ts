// Offline, fixture-only adapter. No filesystem access, provider calls or write authority.
export interface SkillTarget {
  workspace: string
  account: string
  provider: string
  role: string
  roleVersion: string
  skill: string
  revision: string
  baselineSha256: string
  runId: string
}
export type SkillFiles = Partial<Record<'baseline_skill.md' | 'evolved_skill.md' | 'skill.diff' | 'metrics.json', string>>
export interface SkillEvaluation {
  status: 'reviewable' | 'keep' | 'rejected'
  reason: string
  baseline: string | null
  candidate: string | null
  candidateSha256: string | null
  diff: string | null
  cases: {id: string, label: string, before: boolean, after: boolean}[]
  confirmedUse: boolean | null
  durationMs: number | null
  costUsd: number | null
  canWrite: false
}

export async function sha256(text: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

// Only the two reviewed, frontmatter-free sample files may reach the UI.
export const sampleBaselineHash = '72f47a2034e913e799a4a3a6c84c8d28431133d7b219bacc7ac90d8f3f051a4f'
export const sampleCandidateHash = '7a10c2222eebaf4fd411747900845fd07adb58eb304d32e9f457b91b2a1c8268'
export const sampleChecks = [
  {id:'issues', label:'Warn about missing MCP issue search', expect:'warn-tool'},
  {id:'docs', label:'Warn about missing MCP document access', expect:'warn-tool'},
  {id:'calendar', label:'Warn about missing MCP calendar lookup', expect:'warn-tool'},
  {id:'build', label:'Warn about missing MCP build logs', expect:'warn-tool'},
  {id:'design', label:'Warn about missing MCP design lookup', expect:'warn-tool'},
  {id:'available', label:'Allow a handoff with the required MCP tool', expect:'allow'},
  {id:'goal', label:'Flag a missing goal', expect:'warn-goal'},
  {id:'plain', label:'Allow a complete handoff without tools', expect:'allow'},
] as const

function empty(reason: string): SkillEvaluation {
  return {status:'rejected', reason, baseline:null, candidate:null, candidateSha256:null,
    diff:null, cases:[], confirmedUse:null, durationMs:null, costUsd:null, canWrite:false}
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function bounded(value: unknown, bytes: number): value is string {
  return typeof value === 'string' && value.length <= bytes && !/[\u0000\uD800-\uDFFF]/u.test(value)
    && new TextEncoder().encode(value).length <= bytes
}

// The sample is a single contiguous edit. Keep common lines as context.
function displayDiff(before: string, after: string) {
  if (before === after) return ''
  const oldLines = before.trimEnd().split('\n'), newLines = after.trimEnd().split('\n')
  let start = 0
  while (start < oldLines.length && oldLines[start] === newLines[start]) start++
  return [
    ...oldLines.slice(0, start).map(line => '  ' + line),
    ...oldLines.slice(start).map(line => '- ' + line),
    ...newLines.slice(start).map(line => '+ ' + line),
  ].join('\n')
}

const scopeKeys: (keyof SkillTarget)[] = [
  'workspace','account','provider','role','roleVersion','skill','revision','baselineSha256','runId',
]
function matchesScope(scope: unknown, target: SkillTarget) {
  return record(scope) && scopeKeys.every(key => bounded(target[key], 128)
    && target[key].trim() !== '' && target[key] === scope[key])
}

function matchedConditions(value: unknown, model: unknown) {
  return record(value) && value.model === model && model === 'sample-model'
    && value.effort === 'medium' && value.tools === 'sample-tools-1' && value.checks === 'handoff-1'
}

function checkCases(metrics: Record<string, unknown>, canvas: Record<string, unknown>) {
  const {train, validation, holdout} = canvas
  const {baseline_scores: before, evolved_scores: after} = metrics
  if (!Array.isArray(train) || !Array.isArray(validation) || !Array.isArray(holdout)
    || !Array.isArray(before) || !Array.isArray(after) || !train.length || !validation.length
    || train.length !== metrics.train_examples || validation.length !== metrics.val_examples
    || holdout.length !== metrics.holdout_examples || holdout.length > sampleChecks.length
    || before.length !== holdout.length || after.length !== holdout.length) return null
  const seen = new Set<string>()
  for (const id of [...train, ...validation]) {
    if (!bounded(id, 64) || !id.trim() || seen.has(id)) return null
    seen.add(id)
  }
  const cases: SkillEvaluation['cases'] = []
  const outcomes = ['allow', 'warn-tool', 'warn-goal']
  for (const [i, row] of holdout.entries()) {
    if (!record(row)) return null
    const check = sampleChecks.find(c => c.id === row.id)
    if (!check || seen.has(check.id) || typeof row.before !== 'string' || typeof row.after !== 'string'
      || !outcomes.includes(row.before) || !outcomes.includes(row.after)) return null
    seen.add(check.id)
    const a = row.before === check.expect, b = row.after === check.expect
    if (before[i] !== Number(a) || after[i] !== Number(b)) return null
    cases.push({id:check.id, label:check.label, before:a, after:b})
  }
  return cases
}

export async function readSkillEvaluation(target: SkillTarget, files: SkillFiles): Promise<SkillEvaluation> {
  const invalid = empty('The evaluation report is invalid.')
  try {
    const {'baseline_skill.md':baseline, 'evolved_skill.md':candidate, 'skill.diff':diff, 'metrics.json':json} = files
    if ([baseline,candidate,diff,json].some(file => file == null)) return empty('A required evaluation file is missing.')
    if (!bounded(baseline, 8192) || !bounded(candidate, 8192) || !bounded(diff, 16384) || !bounded(json, 32768))
      return empty('A file exceeds the sample limits or contains invalid text.')
    const metrics: unknown = JSON.parse(json)
    if (!record(metrics) || !record(metrics.canvas)) return invalid
    const canvas = metrics.canvas
    if (!matchesScope(canvas.scope, target) || metrics.skill_name !== target.skill)
      return empty('This run belongs to a different project, account, role or skill revision.')
    if (canvas.providerError === true) return empty('The provider failed during evaluation.')
    if (canvas.providerError !== false) return invalid

    // Hermes hashes stripped bodies. Canvas also checks exact UTF-8 file contents.
    if (!globalThis.crypto?.subtle) return empty('SHA-256 verification requires a secure context.')
    const expected = target.baselineSha256
    const [original, proposed, oldBody, newBody] = await Promise.all([
      sha256(baseline), sha256(candidate), sha256(baseline.trim()), sha256(candidate.trim()),
    ])
    if (original !== expected || original !== sampleBaselineHash) return empty('The selected baseline has changed.')
    if (proposed !== original && proposed !== sampleCandidateHash)
      return empty('Only the reviewed sample instructions are allowed. Unverified changes are blocked.')
    if (proposed !== canvas.candidateSha256 || oldBody !== metrics.baseline_sha256 || newBody !== metrics.evolved_sha256
      || baseline.length !== metrics.baseline_size || candidate.length !== metrics.evolved_size) return invalid

    const result: SkillEvaluation = {...invalid, status:'keep', baseline, candidate, candidateSha256:proposed,
      diff:displayDiff(baseline,candidate), confirmedUse:typeof canvas.confirmedUse === 'boolean' ? canvas.confirmedUse : null}
    if (original === proposed) {
      if (metrics.status !== 'no_change' || metrics.constraints_passed !== null) return invalid
      return {...result, reason:'The skill is unchanged.'}
    }
    if (metrics.status === 'constraints_failed' && metrics.constraints_passed === false)
      return {...result, reason:'The candidate failed a required constraint.'}
    if (metrics.constraints_passed !== true || (metrics.status !== 'improved' && metrics.status !== 'not_improved'))
      return invalid
    if (metrics.constraints !== undefined && (!Array.isArray(metrics.constraints)
      || metrics.constraints.some(c => !record(c) || c.passed !== true))) return invalid
    if (!result.confirmedUse) return {...result, reason:'Use of this skill revision was not confirmed.'}
    if (!matchedConditions(canvas.before, metrics.eval_model) || !matchedConditions(canvas.after, metrics.eval_model))
      return empty('The model, effort, tools or checks differ or are unknown.')
    const cases = checkCases(metrics, canvas)
    if (!cases) return invalid
    result.cases = cases
    if (cases.length < sampleChecks.length) return {...result, reason:'Too few distinct held-out cases.'}
    const before = cases.filter(c => c.before).length / cases.length
    const after = cases.filter(c => c.after).length / cases.length
    if (metrics.baseline_score !== before || metrics.evolved_score !== after || metrics.improvement !== after - before)
      return invalid
    if (cases.some(c => c.before && !c.after)) return {...result, reason:'A previously passing case regressed.'}
    // For binary paired scores without regressions the one-sided sign-flip tail is 2^-wins.
    const wins = cases.filter(c => !c.before && c.after).length
    if (metrics.p_value !== 2 ** -wins) return invalid
    if (metrics.status !== 'improved' || metrics.p_value >= 0.05)
      return {...result, reason:'The held-out results are inconclusive.'}
    if (after !== 1) return {...result, reason:'A required handoff check still fails.'}
    return {...result, status:'reviewable', reason:'The reviewer caught missing MCP tools without blocking valid handoffs.'}
  } catch {
    return invalid
  }
}
