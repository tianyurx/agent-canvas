import test from 'node:test'
import assert from 'node:assert/strict'
import { checksFinalOrder, differsOnOrder, ruleSuggestion } from '../src/handoffRules.ts'

const pair = {
  source: {path:'./.claude/skills/notes/SKILL.md', order:{line:8, direction:'max', field:'sequence_no'}},
  target: {path:'./.agents/skills/notes/SKILL.md', order:{line:12, direction:'max', field:'order_id'}},
}

test('a reversed two-row CSV can pass both the count and the wrong final-ID check', () => {
  const source = [{sequence_no:100, order_id:900}, {sequence_no:101, order_id:850}]
  const csv = [...source].reverse()
  const expectedId = ({order:{field}}) => source.reduce((a,b) => a[field] > b[field] ? a : b).order_id
  assert.equal(csv.length, source.length)
  assert.equal(csv.at(-1).order_id, expectedId(pair.target))
  assert.equal(expectedId(pair.target), 900)
  assert.equal(expectedId(pair.source), 850)
  assert.notEqual(csv.at(-1).order_id, expectedId(pair.source))
  assert.equal(source.at(-1).order_id, expectedId(pair.source))
  assert.equal(differsOnOrder(pair), true)
  const proposed = ruleSuggestion('Check the last order ID in orders.csv. Leave the issue open.', pair)
  assert.match(proposed, /preserve the CSV row order/)
  assert.match(proposed, /maximum sequence_no/)
  assert.doesNotMatch(proposed, /order_id|SKILL|notes|\.claude/)
  assert.equal(checksFinalOrder(proposed), true)
})

test('only relevant next steps prompt for a review and suggestions never inject free text', () => {
  assert.equal(checksFinalOrder('Compare the last order ID against the local source.'), true)
  assert.equal(checksFinalOrder('核对 orders.csv 最后一行的订单号'), true)
  assert.equal(checksFinalOrder('核对最后一笔订单'), true)
  assert.equal(checksFinalOrder('Check row count of orders.csv'), false)
  assert.equal(checksFinalOrder('Publish release notes'), false)
  assert.equal(checksFinalOrder('Inspect the last ordering rule'), false)
  assert.equal(ruleSuggestion('Publish the release', pair), null)
  assert.match(ruleSuggestion('Compare the final order ID', pair), /maximum sequence_no/)
  assert.equal(differsOnOrder({source:pair.source,target:{...pair.source,path:'different'}}),false)
  assert.equal(differsOnOrder({source:pair.source,target:{order:null}}),false)
  assert.equal(differsOnOrder({source:pair.source,target:{order:{...pair.source.order,direction:'min'}}}),true)
  assert.equal(ruleSuggestion('Check the final order ID', {source:{order:{line:1, field:'private-content', direction:'max'}},target:pair.target}), null)
})
