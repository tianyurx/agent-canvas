import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultFilters, filterLinks, pathOptions } from '../src/connectionFilters.ts'
import { indexNodes } from '../src/relations.ts'

const nodes = indexNodes([
  { id: 'design', name: 'Design', project: 'Atlas' },
  { id: 'release', name: 'Release', project: 'Orbit' },
], [
  { id: 'tokens', space: 'design', title: 'Review tokens' },
  { id: 'export', space: 'release', title: 'Export assets' },
])
const relation = (source, target, kind, count, at) => ({ source, target, kind, count, at, evidence: 'private sample' })
const message = relation('agent:tokens', 'agent:export', 'message', 3, 100)
const request = relation('agent:export', 'agent:tokens', 'request', 9, 90)
const traffic = relation('space:design', 'space:release', 'traffic', 3, 100)

test('paths keep common choices and the active type when the last matching record disappears', () => {
  assert.deepEqual(pathOptions([message,request,request], 'fork'),
    ['','wait','artifact','message','request','fork','handoff','structure'])
  assert.deepEqual(pathOptions([], 'handoff'), ['','wait','artifact','message','handoff','structure'])
})

test('search is case-insensitive across source, target, workspace, project and category labels', () => {
  assert.deepEqual(filterLinks([message, request], nodes, { ...defaultFilters, query: 'ＴＯＫＥＮＳ Export RELEASE Atlas received' }), [message])
  assert.deepEqual(filterLinks([traffic], nodes, { ...defaultFilters, query: 'design orbit cross-workspace' }), [traffic])
  assert.deepEqual(filterLinks([message], nodes, { ...defaultFilters, query: 'private' }), [])
})

test('category and search compose, and sorting does not mutate the supplied scope', () => {
  const records = [message, request]
  assert.deepEqual(filterLinks(records, nodes, defaultFilters), [message, request])
  assert.deepEqual(filterLinks(records, nodes, { ...defaultFilters, sort: 'count' }), [request, message])
  assert.deepEqual(filterLinks(records, nodes, { ...defaultFilters, category: 'request', query: 'Orbit' }), [request])
  assert.deepEqual(filterLinks([message], nodes, { ...defaultFilters, category: 'request' }), [])
  assert.deepEqual(records, [message, request])
})
