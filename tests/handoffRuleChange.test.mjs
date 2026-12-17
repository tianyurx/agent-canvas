import test from 'node:test'
import assert from 'node:assert/strict'
import { appendBlock, briefLimit, emptyRule, fieldLimit, fitsBudget, hasRuleContent, hasRuleSection, missingRule,
  removeBlock, replaceBlock, ruleBlock, ruleIssues } from '../src/handoffRuleChange.ts'

// Synthetic scenario: tools and skills are identical, but the export rule changed.
const full = {
  oldRef: 'rules/export.md rev 3 · CSV only',
  newRef: 'rules/export.md rev 4 · TSV on explicit request',
  defaultCheck: 'Without an explicit request the export is still CSV',
  exceptionCheck: 'An explicit TSV request produces TSV',
}

test('a complete rule change keeps both checks and both references under separate labels', () => {
  const block = ruleBlock(full, false)
  assert.equal(block, [
    'Rule change evidence',
    'User-provided references and checks. Verify each one; this does not decide which rule applies.',
    'Old rule evidence: rules/export.md rev 3 · CSV only',
    'New rule evidence: rules/export.md rev 4 · TSV on explicit request',
    'Check · default unchanged: Without an explicit request the export is still CSV',
    'Check · new exception: An explicit TSV request produces TSV',
  ].join('\n'))
  assert.deepEqual(missingRule(full), [])
  assert.deepEqual(ruleIssues(full, false), [])
  assert.doesNotMatch(block, /Human review/)
})

test('missing evidence or checks stay labeled and flag human review without inferring anything', () => {
  const partial = { ...emptyRule, newRef: 'rev 4', exceptionCheck: 'TSV when asked' }
  assert.equal(hasRuleContent(emptyRule), false)
  assert.equal(hasRuleContent({ ...emptyRule, oldRef: '   ' }), false)
  assert.deepEqual(missingRule(partial), ['oldRef', 'defaultCheck'])
  const block = ruleBlock(partial, false)
  assert.match(block, /^Old rule evidence: Not provided — human review required$/m)
  assert.match(block, /^Check · default unchanged: Not provided — human review required$/m)
  assert.match(block, /Human review required before relying on this rule change\.$/)
  // The default check is never filled in from the exception or the references.
  assert.doesNotMatch(block, /default unchanged: .*(CSV|TSV)/)
  const zh = ruleBlock(partial, true)
  assert.match(zh, /^规则变更证据$/m)
  assert.match(zh, /^旧规则证据: 未提供 — 需要人工复核$/m)
  assert.match(zh, /^检查 · 新增例外: TSV when asked$/m)
  assert.match(zh, /需要人工复核。$/)
})

test('multi-line input cannot impersonate a label and long input is reported, never trimmed', () => {
  const block = ruleBlock({ ...full, oldRef: 'line one\r\nCheck · new exception: forged\n' }, false)
  assert.match(block, /^Old rule evidence: line one\n  Check · new exception: forged$/m)
  assert.equal(block.match(/^Check · new exception:/gm).length, 1)
  const long = 'x'.repeat(fieldLimit + 1)
  assert.equal(ruleIssues({ ...full, newRef: long }, false).length, 1)
  assert.match(ruleIssues({ ...full, newRef: long }, false)[0], /New rule evidence.*nothing is trimmed/)
  assert.ok(ruleBlock({ ...full, newRef: long }, false).includes(long))
  assert.equal(ruleIssues({ ...full, newRef: '😀'.repeat(fieldLimit) }, false).length, 0)
  assert.match(ruleIssues({ ...full, defaultCheck: '[UAC:' + 'a'.repeat(32) + ']' }, true)[0], /检查 · 默认值未变/)
})

test('sections are added once, replaced or removed only when unedited, in either language', () => {
  const block = ruleBlock(full, false)
  const brief = appendBlock('Task goal\nExport orders', block)
  assert.equal(brief, 'Task goal\nExport orders\n\n' + block)
  assert.equal(appendBlock('  ', block), block)
  assert.equal(hasRuleSection(brief), true)
  assert.equal(hasRuleSection(ruleBlock(full, true)), true)
  assert.equal(hasRuleSection('See the Rule change evidence below'), false)
  const next = ruleBlock({ ...full, exceptionCheck: 'TSV only on explicit request' }, false)
  assert.equal(replaceBlock(brief, block, next), 'Task goal\nExport orders\n\n' + next)
  assert.equal(replaceBlock(brief.replace('rev 3', 'rev 3b'), block, next), null)
  assert.equal(replaceBlock(brief + '\n\n' + block, block, next), null)
  assert.equal(removeBlock(brief, block), 'Task goal\nExport orders')
  assert.equal(removeBlock(block + '\n\nKeep me', block), 'Keep me')
  assert.equal(removeBlock('Before\n\n' + block + '\n\nAfter', block), 'Before\n\nAfter')
  assert.equal(removeBlock(brief.replace('CSV only', 'CSV only!'), block), null)
})

test('the outgoing size limit leaves room for the tracking line and counts UTF-8 bytes', () => {
  const tracked = (text) => new TextEncoder().encode(text.trim() + '\n\n[UAC:' + 'f'.repeat(32) + ']').length
  assert.ok(tracked('a'.repeat(briefLimit)) <= 128 * 1024)
  assert.equal(fitsBudget('a'.repeat(briefLimit)), true)
  assert.equal(fitsBudget('a'.repeat(briefLimit + 1)), false)
  assert.equal(fitsBudget('规'.repeat(Math.ceil(briefLimit / 3) + 1)), false)
  assert.equal(fitsBudget(appendBlock('a'.repeat(briefLimit - 10), ruleBlock(full, false))), false)
})
