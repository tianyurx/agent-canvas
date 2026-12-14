import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readSkillEvaluation } from '../src/skillEvaluation.ts'
import { makeSkillFixture, skillProjects, skillScenarios } from '../src/skillFixtures.ts'

const digest = text => createHash('sha256').update(text).digest('hex')
const evaluate = ({target,files}) => readSkillEvaluation(target,files)

function changeReport(edit) {
  const fixture = makeSkillFixture('Atlas')
  const metrics = JSON.parse(fixture.files['metrics.json'])
  edit(metrics, fixture)
  fixture.files['metrics.json'] = JSON.stringify(metrics)
  return fixture
}

async function rejected(fixture) {
  const result = await evaluate(fixture)
  assert.equal(result.status,'rejected')
  assert.equal(result.canWrite,false)
  assert.equal(result.baseline,null)
  assert.equal(result.candidate,null)
  assert.equal(result.candidateSha256,null)
  assert.equal(result.diff,null)
  assert.equal(result.confirmedUse,null)
  assert.deepEqual(result.cases,[])
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE/)
}

test('matching project shows only verified text and paired checks, with no inferred savings or write permission', async () => {
  for (const project of skillProjects) {
    const fixture = makeSkillFixture(project)
    const snapshot = structuredClone(fixture)
    const result = await evaluate(fixture)
    assert.deepEqual(fixture,snapshot)
    assert.equal(result.status,'reviewable')
    assert.equal(result.confirmedUse,true)
    assert.equal(result.canWrite,false)
    assert.equal(result.durationMs,null)
    assert.equal(result.costUsd,null)
    assert.equal(digest(result.baseline),fixture.target.baselineSha256)
    assert.equal(digest(result.candidate),result.candidateSha256)
    assert.equal(result.cases.length,8)
    assert.equal(result.cases.filter(c => c.before).length,3)
    assert.ok(result.cases.every(c => c.after))
    assert.deepEqual(result.cases.filter(c => c.before).map(c => c.id),['available','goal','plain'])
    assert.match(result.diff,/^\+ Check required MCP tools/m)
  }
})

test('same role and identical files do not transfer evidence between scopes', async () => {
  const a = makeSkillFixture('Atlas'), b = makeSkillFixture('Beacon')
  assert.equal(a.target.role,b.target.role)
  assert.equal(a.target.baselineSha256,b.target.baselineSha256)
  await rejected({target:a.target, files:b.files})
  for (const key of Object.keys(a.target)) {
    await rejected({target:{...a.target,[key]:'PRIVATE'}, files:a.files})
    await rejected(changeReport(m => delete m.canvas.scope[key]))
  }
  await rejected(changeReport(m => delete m.canvas))
})

test('every scenario fails closed except a matched improvement', async () => {
  for (const scenario of skillScenarios) {
    if (scenario === 'improved') continue
    const fixture = makeSkillFixture('Atlas',scenario)
    const result = await evaluate(fixture)
    assert.equal(result.canWrite,false)
    if (['insufficient','unconfirmed','unchanged','regression','inconclusive'].includes(scenario)) {
      assert.equal(result.status,'keep',scenario)
    } else await rejected(fixture)
    if (scenario === 'regression') {
      assert.deepEqual(result.cases.filter(c => c.before && !c.after).map(c => c.id),['available'])
      assert.match(result.reason,/regressed/)
    }
    if (scenario === 'unconfirmed') assert.equal(result.confirmedUse,null)
    if (scenario === 'unchanged') assert.equal(result.diff,'')
    if (scenario === 'insufficient') assert.equal(result.cases.length,2)
  }
})

test('a forged diff, file references, scores in extra fields and raw errors never reach the view', async () => {
  const original = await evaluate(makeSkillFixture('Atlas'))
  const fixture = changeReport(m => Object.assign(m, {
    skill_path:'/PRIVATE/token', error_details:'PRIVATE', costUsd:1000, elapsed_seconds:2000, canWrite:true,
  }))
  fixture.files['skill.diff'] = '+ <script>PRIVATE()</script>\n--- ../../PRIVATE'
  fixture.files['../../PRIVATE'] = 'PRIVATE'
  assert.deepEqual(await evaluate(fixture),original)
  await rejected(changeReport((m,f) => {
    const text = '<script>PRIVATE()</script>\n'
    f.files['evolved_skill.md'] = text
    m.evolved_sha256 = digest(text.trim())
    m.canvas.candidateSha256 = digest(text)
    m.evolved_size = text.length
  }))
})

test('all four copies are required, byte bounded and checked before decoding the report', async () => {
  for (const name of Object.keys(makeSkillFixture('Atlas').files)) {
    for (const bad of [undefined,{},'\0','\uD800','界'.repeat(12000)]) {
      const fixture = makeSkillFixture('Atlas')
      fixture.files[name] = bad
      await rejected(fixture)
    }
  }
  for (const raw of ['null','[]','{}','{','true']) {
    const fixture = makeSkillFixture('Atlas')
    fixture.files['metrics.json'] = raw
    await rejected(fixture)
  }
})

test('reject altered metrics, train/validation overlap, reused observations and unpaired conditions', async () => {
  for (const edit of [
    m => m.baseline_sha256 = m.canvas.scope.baselineSha256,
    m => m.evolved_sha256 = m.canvas.candidateSha256,
    m => m.canvas.candidateSha256 = 'PRIVATE',
    m => m.skill_name = 'PRIVATE',
    m => m.status = 'other',
    m => m.train_examples++,
    m => m.canvas.train[0] = 'issues',
    m => m.canvas.validation[0] = 'available',
    m => m.canvas.holdout[0].id = 'docs',
    m => m.canvas.holdout[0].id = 'PRIVATE',
    m => m.canvas.holdout[0].after = 'allow',
    m => m.canvas.holdout[0].before = 'PRIVATE',
    m => m.baseline_scores[0] = true,
    m => m.evolved_scores.pop(),
    m => m.baseline_score = 0,
    m => m.improvement = 42,
    m => m.p_value = 0,
    m => delete m.constraints_passed,
    m => m.constraints = [{passed:false}],
    ...['model','tools','effort','checks'].map(key => m => m.canvas.after[key] = 'other'),
  ]) await rejected(changeReport(edit))
})

test('failed constraints and unconfirmed use keep the original', async () => {
  const failed = await evaluate(changeReport(m => {
    m.status = 'constraints_failed'
    m.constraints_passed = false
  }))
  assert.equal(failed.status,'keep')
  assert.match(failed.reason,/constraint/)
  for (const use of [undefined,'true',false]) {
    const result = await evaluate(changeReport(m => m.canvas.confirmedUse = use))
    assert.equal(result.status,'keep')
    assert.equal(result.confirmedUse,use === false ? false : null)
    assert.deepEqual(result.cases,[])
  }
})
