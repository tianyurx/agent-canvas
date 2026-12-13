import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handoffStage, newestHandoffs } from '../src/handoffOverlay.ts'

const record = (token, at, source = 'first', target = 'second') => ({
  token, source, target, at, posted: null, replied: null,
})

test('labels the farthest observed stage without inventing evidence', () => {
  const draft = record('one', 1)
  assert.equal(handoffStage(draft), 'Draft')
  assert.equal(handoffStage({ ...draft, posted: 2 }), 'Posted')
  assert.equal(handoffStage({ ...draft, posted: 2, replied: 3 }), 'Reply')
})

test('keeps the newest matching direction and an explicitly selected older handoff', () => {
  const old = record('old', 1)
  const latest = record('latest', 4)
  const reverse = record('reverse', 3, 'second', 'first')
  const same = record('same', 5, 'second', 'second')
  const records = [old, latest, reverse, same]
  assert.deepEqual(newestHandoffs(records, null), [latest, reverse])
  assert.deepEqual(newestHandoffs(records, old), [old, reverse])
})
