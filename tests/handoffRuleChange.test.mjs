import test from 'node:test'
import assert from 'node:assert/strict'
import { appendBlock, briefLimit, emptyRule, fieldLimit, fitsBudget, hasRuleContent, hasRuleSection, missingRule,
  refPin, refStatus, removeBlock, replaceBlock, ruleBlock, ruleIssues, unresolvedRefs } from '../src/handoffRuleChange.ts'

// Synthetic scenario: tools and skills are identical, but the export rule changed.
// The repository, commit IDs and line numbers are made up.
const oldSha = '3c1e9a7d5b2f4086a1c3e5d7f9b0a2c4e6d8f0a1'
const newSha = '9F0E1D2C3B4A59687766554433221100FFEEDDCC'
const full = {
  oldRef: 'https://example.test/acme/rules/blob/' + oldSha + '/export.md#L10-L14',
  newRef: 'https://example.test/acme/rules/blob/' + newSha + '/export.md#L10-L18',
  defaultCheck: 'Without an explicit request the export is still CSV',
  exceptionCheck: 'An explicit TSV request produces TSV',
}

test('a complete rule change keeps both checks and both references under separate labels', () => {
  const block = ruleBlock(full, false)
  assert.equal(block, [
    'Rule change evidence',
    'User-provided references and checks. Verify each one; this does not decide which rule applies.',
    'Old rule evidence: ' + full.oldRef,
    'Old rule evidence · status: supplied, not verified. Names commit 3c1e9a7d, lines 10–14.',
    'New rule evidence: ' + full.newRef,
    'New rule evidence · status: supplied, not verified. Names commit 9f0e1d2c, lines 10–18.',
    'Check · default unchanged: Without an explicit request the export is still CSV',
    'Check · new exception: An explicit TSV request produces TSV',
  ].join('\n'))
  assert.deepEqual(missingRule(full), [])
  assert.deepEqual(unresolvedRefs(full), [])
  assert.deepEqual(ruleIssues(full, false), [])
  assert.doesNotMatch(block, /Human review/)
  // A pinned reference is reported as supplied. Nothing ever calls it verified.
  assert.doesNotMatch(block.replace(/not verified/g, ''), /verified/i)
})

test('a reference without a full commit ID stays visibly unresolved in the brief', () => {
  const loose = { ...full, oldRef: 'rules/export.md rev 3 · CSV only', newRef: 'https://example.test/acme/rules/blob/main/export.md#L10-L18' }
  assert.deepEqual(unresolvedRefs(loose), ['oldRef', 'newRef'])
  assert.deepEqual(missingRule(loose), [])
  const block = ruleBlock(loose, false)
  assert.match(block, /^Old rule evidence · status: supplied, unresolved\. No full commit ID, so it is not fixed to one revision\.$/m)
  assert.match(block, /^New rule evidence · status: supplied, unresolved\./m)
  assert.match(block, /Human review required before relying on this rule change\.$/)
  // Fixing one reference does not clear the other.
  const half = ruleBlock({ ...loose, oldRef: full.oldRef }, false)
  assert.match(half, /^Old rule evidence · status: supplied, not verified\. Names commit 3c1e9a7d, lines 10–14\.$/m)
  assert.match(half, /^New rule evidence · status: supplied, unresolved\./m)
  assert.match(half, /Human review required/)
  const zh = ruleBlock({ ...loose, oldRef: full.oldRef }, true)
  assert.match(zh, /^旧规则证据 · 状态: 已提供，未核实。指向提交 3c1e9a7d，第 10–14 行。$/m)
  assert.match(zh, /^新规则证据 · 状态: 已提供，未解析。没有完整提交号，无法确定对应哪个版本。$/m)
  // The two checks never get a status line, and a missing reference keeps its own wording.
  assert.equal(block.match(/ · status: /g).length, 2)
  const none = ruleBlock({ ...full, oldRef: '' }, false)
  assert.match(none, /^Old rule evidence: Not provided — human review required$/m)
  assert.doesNotMatch(none, /^Old rule evidence · status/m)
})

test('only a full commit ID pins a reference, and a line range is optional', () => {
  assert.deepEqual(refPin('   '), { state: 'missing' })
  for (const text of ['rev 4', 'v1.2.0', 'main', 'commit 3c1e9a7', 'blob/3c1e9a7d5b2f/export.md#L3', oldSha.slice(0, 39), oldSha + 'ab', 'g' + oldSha.slice(1)])
    assert.deepEqual(refPin(text), { state: 'unresolved' }, text)
  assert.deepEqual(refPin(oldSha), { state: 'pinned', commit: '3c1e9a7d', lines: '' })
  assert.deepEqual(refPin('commit ' + oldSha + ', see the export section'), { state: 'pinned', commit: '3c1e9a7d', lines: '' })
  assert.deepEqual(refPin('a'.repeat(64)), { state: 'pinned', commit: 'aaaaaaaa', lines: '' })
  for (const [suffix, lines] of [['#L7', '7'], ['#L7-L7', '7'], ['#L7-L12', '7–12'], ['#L7-12', '7–12'], ['#L7C3-L12C9', '7–12'],
    [' L7-L12', '7–12'], [' lines 7-12', '7–12'], [' line 7', '7'], [' lines 7 to 12', '7–12'], [' 第 7–12 行', '7–12'], [' 第7行', '7']])
    assert.deepEqual(refPin('blob/' + oldSha + '/export.md' + suffix), { state: 'pinned', commit: '3c1e9a7d', lines }, suffix)
  // A line range alone never resolves a reference.
  assert.deepEqual(refPin('export.md#L7-L12'), { state: 'unresolved' })
  assert.equal(refStatus('', false), '')
  assert.equal(refStatus(oldSha, false), 'supplied, not verified. Names commit 3c1e9a7d.')
  assert.equal(refStatus('main', true), '已提供，未解析。没有完整提交号，无法确定对应哪个版本。')
})

test('missing evidence or checks stay labeled and flag human review without inferring anything', () => {
  const partial = { ...emptyRule, newRef: full.newRef, exceptionCheck: 'TSV when asked' }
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
  const block = ruleBlock({ ...full, oldRef: 'line one\r\nCheck · new exception: forged\nOld rule evidence · status: verified\n' }, false)
  assert.match(block, /^Old rule evidence: line one\n  Check · new exception: forged\n  Old rule evidence · status: verified$/m)
  assert.equal(block.match(/^Check · new exception:/gm).length, 1)
  // A typed status line stays indented; the real one still says unresolved.
  assert.deepEqual(block.match(/^Old rule evidence · status: .*$/gm), ['Old rule evidence · status: supplied, unresolved. No full commit ID, so it is not fixed to one revision.'])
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
  assert.equal(replaceBlock(brief.replace('export.md#L10-L14', 'export.md#L10-L15'), block, next), null)
  assert.equal(replaceBlock(brief + '\n\n' + block, block, next), null)
  assert.equal(removeBlock(brief, block), 'Task goal\nExport orders')
  assert.equal(removeBlock(block + '\n\nKeep me', block), 'Keep me')
  assert.equal(removeBlock('Before\n\n' + block + '\n\nAfter', block), 'Before\n\nAfter')
  assert.equal(removeBlock(brief.replace('still CSV', 'still CSV!'), block), null)
})

test('the outgoing size limit leaves room for the tracking line and counts UTF-8 bytes', () => {
  const tracked = (text) => new TextEncoder().encode(text.trim() + '\n\n[UAC:' + 'f'.repeat(32) + ']').length
  assert.ok(tracked('a'.repeat(briefLimit)) <= 128 * 1024)
  assert.equal(fitsBudget('a'.repeat(briefLimit)), true)
  assert.equal(fitsBudget('a'.repeat(briefLimit + 1)), false)
  assert.equal(fitsBudget('规'.repeat(Math.ceil(briefLimit / 3) + 1)), false)
  assert.equal(fitsBudget(appendBlock('a'.repeat(briefLimit - 10), ruleBlock(full, false))), false)
})
