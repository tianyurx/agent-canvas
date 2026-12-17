// Optional, user-written evidence that an upstream rule changed even when the
// tools and skills on both sides match. Text here is only ever what the user
// typed. Nothing is fetched, inferred or decided, and nothing is persisted.

export const ruleKeys = ['oldRef', 'newRef', 'defaultCheck', 'exceptionCheck'] as const
export type RuleKey = typeof ruleKeys[number]
export type RuleFields = Record<RuleKey, string>
export const emptyRule: RuleFields = { oldRef: '', newRef: '', defaultCheck: '', exceptionCheck: '' }

// Per-field and whole-brief limits. Over-limit text is reported, never trimmed.
export const fieldLimit = 1000
// markedDraft() rejects briefs over 128 KB after adding "\n\n[UAC:<32 hex>]".
export const briefLimit = 128 * 1024 - 64

const en = {
  title: 'Rule change',
  hint: 'Optional · for upstream rules that changed while tools stayed the same',
  header: 'Rule change evidence',
  note: 'User-provided references and checks. Verify each one; this does not decide which rule applies.',
  labels: {
    oldRef: 'Old rule evidence',
    newRef: 'New rule evidence',
    defaultCheck: 'Check · default unchanged',
    exceptionCheck: 'Check · new exception',
  },
  placeholders: {
    oldRef: 'Where the earlier rule is recorded',
    newRef: 'Where the changed rule is recorded',
    defaultCheck: 'e.g. Without an explicit request, export stays CSV',
    exceptionCheck: 'e.g. An explicit TSV request is now allowed',
  },
  missing: 'Not provided — human review required',
  review: 'Human review required before relying on this rule change.',
  status: { optional: 'Optional', review: 'Review needed', ready: 'Ready to add', included: 'In brief', stale: 'Out of date' },
  add: 'Add rule change to brief', update: 'Update in brief', remove: 'Remove from brief',
  clear: 'Clear notes', keep: 'Keep for this target',
  needsTarget: 'Choose a target before adding these notes.',
  flagged: (names: string[]) => 'Human review needed · missing ' + names.join(', ') + '.',
  noDecision: 'Only your text is added. Agent Canvas does not check or decide which rule applies.',
  tooLong: (name: string) => name + ' is over ' + fieldLimit.toLocaleString('en') + ' characters. Shorten it; nothing is trimmed.',
  marker: (name: string) => 'Remove the [UAC:…] tracking line from ' + name + '.',
  budget: 'This would exceed the 128 KB brief limit. Shorten the brief or the notes; nothing is trimmed.',
  duplicate: 'The brief already has a rule-change section. Edit it there to avoid a duplicate.',
  edited: 'You edited the rule-change section in the brief. Check it manually.',
  stale: 'The rule-change section in the brief is out of date. Update or remove it.',
  foreign: (label: string) => 'These notes were written for another target' + (label ? ' · ' + label : '') + '. They are not in this brief.',
  foreignInBrief: 'This brief may still contain rule-change notes for another target. Review your edits before keeping it for this target.',
  blocked: 'Review the rule-change section above the brief.',
}
const zh: typeof en = {
  title: '规则变更',
  hint: '可选 · 工具相同但上游规则已变化时使用',
  header: '规则变更证据',
  note: '以下为用户提供的引用和检查项。请逐项核实；这里不判断应采用哪条规则。',
  labels: {
    oldRef: '旧规则证据',
    newRef: '新规则证据',
    defaultCheck: '检查 · 默认值未变',
    exceptionCheck: '检查 · 新增例外',
  },
  placeholders: {
    oldRef: '旧规则记录在哪里',
    newRef: '新规则记录在哪里',
    defaultCheck: '例如：未明确要求时仍导出 CSV',
    exceptionCheck: '例如：现在允许明确要求的 TSV',
  },
  missing: '未提供 — 需要人工复核',
  review: '依赖此规则变更前需要人工复核。',
  status: { optional: '可选', review: '需要复核', ready: '可添加', included: '已在简报中', stale: '已过期' },
  add: '将规则变更加入简报', update: '更新简报中的内容', remove: '从简报中移除',
  clear: '清除记录', keep: '保留给当前目标',
  needsTarget: '请先选择目标会话。',
  flagged: (names: string[]) => '需要人工复核 · 缺少' + names.join('、') + '。',
  noDecision: '只会加入你填写的文字。Agent Canvas 不核实、也不判断应采用哪条规则。',
  tooLong: (name: string) => name + '超过 ' + fieldLimit + ' 个字符。请缩短；不会自动截断。',
  marker: (name: string) => '请从' + name + '中删除 [UAC:…] 跟踪行。',
  budget: '加入后会超过 128 KB 的简报上限。请缩短简报或记录；不会自动截断。',
  duplicate: '简报中已有规则变更部分。请直接在简报中修改，避免重复。',
  edited: '你修改了简报中的规则变更部分，请人工核对。',
  stale: '简报中的规则变更内容已过期，请更新或移除。',
  foreign: (label: string) => '这些记录是为另一个目标填写的' + (label ? ' · ' + label : '') + '，未加入当前简报。',
  foreignInBrief: '简报可能仍有其他目标的规则变更记录。请核对修改，再决定是否保留给当前目标。',
  blocked: '请先处理简报上方的规则变更部分。',
}
export const ruleText = (isZh: boolean) => isZh ? zh : en

const marker = /\[UAC:[0-9a-f]{32}\]/i
const clean = (value: string) => value.replace(/\r\n?/g, '\n').trim()

export const hasRuleContent = (f: RuleFields) => ruleKeys.some(k => clean(f[k]) !== '')
export const missingRule = (f: RuleFields) => ruleKeys.filter(k => clean(f[k]) === '')

export function ruleIssues(f: RuleFields, isZh: boolean) {
  const t = ruleText(isZh)
  return ruleKeys.flatMap(k => {
    const value = clean(f[k])
    return [
      [...value].length > fieldLimit && t.tooLong(t.labels[k]),
      marker.test(value) && t.marker(t.labels[k]),
    ].filter((x): x is string => !!x)
  })
}

// Every label is always present. Continuation lines are indented so a pasted
// multi-line reference can never look like another label.
export function ruleBlock(f: RuleFields, isZh: boolean) {
  const t = ruleText(isZh)
  const lines = ruleKeys.map(k => {
    const value = clean(f[k])
    return t.labels[k] + ': ' + (value ? value.split('\n').map(l => l.trimEnd()).join('\n  ') : t.missing)
  })
  return [t.header, t.note, ...lines, missingRule(f).length ? t.review : ''].filter(Boolean).join('\n')
}

// Detect a section in either language so a language switch cannot duplicate it.
export const hasRuleSection = (brief: string) => new RegExp('^(?:' + en.header + '|' + zh.header + ')$', 'm').test(brief)

export const appendBlock = (brief: string, block: string) => brief.trim() ? brief.trimEnd() + '\n\n' + block : block

// Only exact, unedited text is replaced or removed. Otherwise return null and
// leave the user's edit alone.
export function replaceBlock(brief: string, previous: string, next: string) {
  const at = brief.indexOf(previous)
  if (at < 0 || brief.indexOf(previous, at + 1) >= 0) return null
  return brief.slice(0, at) + next + brief.slice(at + previous.length)
}

export function removeBlock(brief: string, previous: string) {
  const out = replaceBlock(brief, previous, '\u0000')
  if (out === null) return null
  return out.replace(/\n*\u0000\n*/, (_, i: number) => i === 0 ? '' : '\n\n').replace(/\n\n$/, '').trimEnd()
}

export const fitsBudget = (brief: string) => new TextEncoder().encode(brief.trim()).length <= briefLimit
