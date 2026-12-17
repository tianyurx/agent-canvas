import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkStatus, fullRevision, waitKey } from '../src/waitReport.ts'

test('only the complete reviewed object name and a fresh clean test report reach manual review', () => {
  const expected = 'a'.repeat(40)
  const base = {revision:{sha:expected},tests:2,errors:0,failures:0,skipped:0,modified:100}
  const check = (patch,commit=expected) => checkStatus({expected:commit,report:{...base,...patch}},100)
  for (const value of ['a'.repeat(7), 'g'.repeat(40), '0'.repeat(40), 'a'.repeat(41), expected+'x']) {
    assert.equal(fullRevision(value),false)
    assert.equal(check({},value),'expected')
  }
  assert.equal(check({},expected.toUpperCase()),'matched')
  const long = 'd'.repeat(64)
  assert.equal(check({revision:{sha:long}},long),'matched')
  assert.equal(check({},'b'.repeat(40)),'mismatch')
  for (const modified of [99, NaN, Date.now()+120000]) assert.equal(check({modified}),'stale')
  for (const bad of [{tests:0},{failures:1},{errors:1},{skipped:1}]) assert.equal(check(bad),'failed')
  for (const revision of ['unknown','conflict']) assert.equal(check({revision}),revision)
  assert.equal(checkStatus({expected}, 100),'missing')
})

test('a different wait cannot inherit the earlier evidence', () => {
  const wait = {source:'a',target:'b',at:100,count:1,kind:'wait'}
  for (const patch of [{source:'b'},{target:'a'},{at:200},{count:2},{kind:'read'}]) {
    assert.notEqual(waitKey(wait),waitKey({...wait,...patch}))
  }
})
