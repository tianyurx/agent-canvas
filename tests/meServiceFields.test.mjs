import test from 'node:test'
import assert from 'node:assert/strict'
import {check} from '../integrations/chat-plugin/plugins/agent-canvas-me/skills/agent-canvas-me/check.mjs'

const page = (s) => ({name: 'Mia', headline: 'Career help', expertise: 'PM for 10 years', services: [{title: 'Career chat', scope: 'Ask me about PM interviews', price: '29', currency: 'GBP', ...s}]})

test('delivery and consultation settings pass', () => {
  assert.deepEqual(check(page({days: 5, revisions: 2})), [])
  assert.deepEqual(check(page({kind: 'consult', mode: 'mixed', rounds: 5, days: 7})), [])
  assert.deepEqual(check(page({kind: 'consult', mode: 'rounds', rounds: '10'})), [])
  assert.deepEqual(check(page({kind: 'consult', mode: 'time', days: 7})), [])
})

test('bad settings are refused', () => {
  const errs = [page({days: 40}), page({revisions: 9}), page({kind: 'call'}), page({kind: 'consult', mode: 'hours'}),
    page({kind: 'consult', mode: 'mixed', rounds: 0}), page({mode: 'time'}), page({color: 'red'}), page({ai_only: true})].map(check)
  for (const e of errs) assert.ok(e.length, JSON.stringify(e))
})
