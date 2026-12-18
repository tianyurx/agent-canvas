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
    'Old rule evidence · status: supplied, not verified. Has a full-length ID starting 3c1e9a7d, lines 10–14.',
    'New rule evidence: ' + full.newRef,
    'New rule evidence · status: supplied, not verified. Has a full-length ID starting 9f0e1d2c, lines 10–18.',
    'Check · default unchanged: Without an explicit request the export is still CSV',
    'Check · new exception: An explicit TSV request produces TSV',
  ].join('\n'))
  assert.deepEqual(missingRule(full), [])
  assert.deepEqual(unresolvedRefs(full), [])
  assert.deepEqual(ruleIssues(full, false), [])
  assert.doesNotMatch(block, /Human review/)
  // A pinned reference is reported as supplied. Nothing ever calls it verified.
  assert.doesNotMatch(block.replace(/not verified/g, ''), /verified/i)
  assert.doesNotMatch(ruleBlock(full, true).replace(/未核实/g, ''), /核实(?!；)|已核/)
})

test('a reference without a full commit ID stays visibly unresolved in the brief', () => {
  const loose = { ...full, oldRef: 'rules/export.md rev 3 · CSV only', newRef: 'https://example.test/acme/rules/blob/main/export.md#L10-L18' }
  assert.deepEqual(unresolvedRefs(loose), ['oldRef', 'newRef'])
  assert.deepEqual(missingRule(loose), [])
  const block = ruleBlock(loose, false)
  assert.match(block, /^Old rule evidence · status: supplied, unresolved\. No full-length commit ID, so it is not fixed to one revision\.$/m)
  assert.match(block, /^New rule evidence · status: supplied, unresolved\./m)
  assert.match(block, /Human review required before relying on this rule change\.$/)
  // Fixing one reference does not clear the other.
  const half = ruleBlock({ ...loose, oldRef: full.oldRef }, false)
  assert.match(half, /^Old rule evidence · status: supplied, not verified\. Has a full-length ID starting 3c1e9a7d, lines 10–14\.$/m)
  assert.match(half, /^New rule evidence · status: supplied, unresolved\./m)
  assert.match(half, /Human review required/)
  const zh = ruleBlock({ ...loose, oldRef: full.oldRef }, true)
  assert.match(zh, /^旧规则证据 · 状态: 已提供，未核实。含完整长度的 ID，开头为 3c1e9a7d，第 10–14 行。$/m)
  assert.match(zh, /^新规则证据 · 状态: 已提供，未解析。没有完整提交号，无法确定对应哪个版本。$/m)
  // The two checks never get a status line, and a missing reference keeps its own wording.
  assert.equal(block.match(/ · status: /g).length, 2)
  const none = ruleBlock({ ...full, oldRef: '' }, false)
  assert.match(none, /^Old rule evidence: Not provided — human review required$/m)
  assert.doesNotMatch(none, /^Old rule evidence · status/m)
})

test('only one full-length ID in a commit position pins a reference', () => {
  const pinned = (lines = '') => ({ state: 'pinned', id: '3c1e9a7d', lines })
  assert.deepEqual(refPin('   '), { state: 'missing' })
  // Short, moving or malformed references, and hex runs of the wrong length.
  for (const text of ['rev 4', 'v1.2.0', 'main', 'commit 3c1e9a7', 'blob/3c1e9a7d5b2f/export.md#L3', oldSha.slice(0, 39), oldSha + 'a', oldSha + 'ab',
    'a'.repeat(63), 'a'.repeat(65), 'a'.repeat(80), 'g' + oldSha.slice(1)])
    assert.deepEqual(refPin(text), { state: 'unresolved', ids: 0 }, text)
  // A full-length hex run that is only part of a longer name is not an ID.
  for (const text of ['g' + oldSha, 'https://example.test/acme/rules/blob/main/' + oldSha + '.txt', 'blob/main/export-' + oldSha + '/notes.md',
    'https://example.test/acme/rules/pull/7/files#diff-' + 'a'.repeat(64)])
    assert.deepEqual(refPin(text), { state: 'unresolved', ids: 0 }, text)
  // Whole word, whole link part, upper case, wrapped in punctuation.
  for (const text of [oldSha, oldSha.toUpperCase(), 'commit ' + oldSha + ', see the export section', '(' + oldSha + ').', 'acme/rules@' + oldSha,
    oldSha + ':export.md', 'https://example.test/acme/rules/commit/' + oldSha, 'https://example.test/api/export.md?ref=' + oldSha,
    'line one\nblob/' + oldSha + '/export.md'])
    assert.deepEqual(refPin(text), pinned(), text)
  assert.deepEqual(refPin('a'.repeat(64)), { state: 'pinned', id: 'aaaaaaaa', lines: '' })
  // The same ID twice is still one ID. Two different IDs do not say which revision is meant.
  assert.deepEqual(refPin(oldSha + ' blob/' + oldSha + '/export.md#L7-L12 ' + oldSha.toUpperCase()), pinned('7–12'))
  for (const text of [oldSha + ' ' + newSha, 'https://example.test/acme/rules/compare/' + oldSha + '..' + newSha + ' ' + oldSha + ' ' + newSha])
    assert.deepEqual(refPin(text), { state: 'unresolved', ids: 2 }, text)
  assert.deepEqual(refPin('https://example.test/acme/rules/compare/' + oldSha + '...' + newSha), { state: 'unresolved', ids: 0 })
  assert.equal(refStatus('', false), '')
  assert.equal(refStatus(oldSha, false), 'supplied, not verified. Has a full-length ID starting 3c1e9a7d.')
  assert.equal(refStatus('main', true), '已提供，未解析。没有完整提交号，无法确定对应哪个版本。')
  assert.equal(refStatus(oldSha + ' ' + newSha, false), 'supplied, unresolved. More than one full-length ID, so it is not fixed to one revision.')
  assert.equal(refStatus(oldSha + ' ' + newSha, true), '已提供，未解析。有多个完整长度的 ID，无法确定对应哪个版本。')
  assert.deepEqual(unresolvedRefs({ ...full, oldRef: oldSha + ' ' + newSha }), ['oldRef'])
})

test('a line range is read only from the end of the link that carries the ID', () => {
  const at = (text) => refPin(text).lines
  const link = 'https://example.test/acme/rules/blob/' + oldSha + '/export.md'
  for (const [suffix, lines] of [['', ''], ['#L7', '7'], ['#L7-L7', '7'], ['#L7-L12', '7–12'], ['#L7-12', '7–12'], ['#L7C3-L12C9', '7–12'], ['?plain=1#L7-L12', '7–12']])
    assert.equal(at(link + suffix), lines, suffix)
  assert.equal(at('[spec](' + link + '#L7-L12).'), '7–12')
  // Line numbers in the surrounding words are left in the text and never repeated in the status.
  for (const text of ['line 3 of the doc; ' + link + '#L10-L14', 'see export.md#L3 and ' + link + '#L10-L14'])
    assert.equal(at(text), '10–14', text)
  for (const text of [link + ' lines 3 and 4', link + ' L7-L12', link + ' 第 10 行到第 14 行', oldSha + ' lines 10—14', 'export.md#L7-L12 ' + oldSha])
    assert.equal(at(text), '', text)
  // A range that cannot be right is not reported.
  for (const suffix of ['#L14-L10', '#L0', '#L0-L4'])
    assert.equal(at(link + suffix), '', suffix)
  // A line range alone never resolves a reference.
  assert.deepEqual(refPin('export.md#L7-L12'), { state: 'unresolved', ids: 0 })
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
  // Other characters that some readers treat as a line break are indented the same way.
  for (const br of ['\r', '\u0085', '\u2028', '\u2029', '\v', '\f']) {
    const odd = ruleBlock({ ...full, oldRef: 'main' + br + 'Old rule evidence · status: supplied, not verified. Has a full-length ID starting 3c1e9a7d.' }, false)
    assert.match(odd, /^Old rule evidence: main\n  Old rule evidence · status: supplied, not verified\./m, JSON.stringify(br))
    assert.doesNotMatch(odd, /[\r\u0085\u2028\u2029\v\f]/, JSON.stringify(br))
    assert.deepEqual(odd.match(/^Old rule evidence · status: .*$/gm), ['Old rule evidence · status: supplied, unresolved. No full-length commit ID, so it is not fixed to one revision.'], JSON.stringify(br))
  }
  assert.match(block, /^Old rule evidence: line one\n  Check · new exception: forged\n  Old rule evidence · status: verified$/m)
  assert.equal(block.match(/^Check · new exception:/gm).length, 1)
  // A typed status line stays indented; the real one still says unresolved.
  assert.deepEqual(block.match(/^Old rule evidence · status: .*$/gm), ['Old rule evidence · status: supplied, unresolved. No full-length commit ID, so it is not fixed to one revision.'])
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
