import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeSchedules, summarizeExtensions, taskProviders } from '../src/setupSummary.ts'
import { demoInventory } from '../src/schedules.ts'
import { examples } from '../src/extensions.ts'

const now = +new Date(2026, 11, 7, 8)
const task = demoInventory(now).tasks[1]

test('provider hints come only from recognized, non-archived client labels', () => {
  const agents = ['Codex', 'claude', 'Claude Code', 'claude-code', 'codex', ' VS CODE chat ',
    'copilot', 'GitHub Copilot CLI', 'Meta Muse Code', 'Google Antigravity', 'OpenCode',
    'Ollama', 'Unknown Codex', 'secret@example.org', 'constructor', 'Claude Agent ACP']
    .map(provider => ({ provider, title: 'Kimi Code', model: 'Cursor CLI', history: false }))
  agents.push({ provider: 'hermes', status: 'archived' }, { provider: 'gemini', history: true })
  assert.deepEqual(taskProviders(agents), [
    'codex', 'claude', 'vscode', 'copilot', 'muse', 'antigravity', 'opencode', 'ollama', 'claude-acp',
  ])
  assert.deepEqual(taskProviders([{ provider: 'unknown', model: 'Codex', title: 'Claude' }]), [])
})

test('automatic schedule review counts distinct pairs, including hidden OS starts, with no task text', () => {
  const result = summarizeSchedules(demoInventory(now, true), now)
  assert.deepEqual(result, {
    total: 11, active: 10, nearby: 5, sameInstructions: 1, uncertain: 1, partial: false,
    providers: ['codex', 'claude', 'openclaw', 'antigravity', 'hermes', 'cowork'],
  })
})

test('a name alone does not imply duplicate work and signed-out tips exclude paused and unknown sources', () => {
  const tasks = [
    { ...task, id: '1', source: 'cowork' },
    { ...task, id: '2', source: 'claude', contentKey: 'other', rule: '0 14 * * *' },
    { ...task, id: '3', source: 'codex', state: 'paused' },
    { ...task, id: '4', source: 'antigravity', state: 'unknown' },
    { ...task, id: '5', source: 'private', rule: '0 18 * * *' },
  ]
  assert.deepEqual(summarizeSchedules({ tasks, sources: [{ status: 'partial' }] }, now), {
    total: 5, active: 3, nearby: 0, sameInstructions: 1, uncertain: 1, partial: true,
    providers: ['cowork', 'claude'],
  })
})

test('extension review counts groups once and distinguishes material differences from mere overlaps', () => {
  assert.deepEqual(summarizeExtensions(examples()), {
    plugins: 2, mcp: 2, skills: 3, differences: 2, partial: false,
  })
  const base = examples().items[0]
  const items = [
    { ...base, version: '1' }, { ...base, version: '2', state: 'disabled' },
    { ...base, name: 'plugin@one' }, { ...base, name: 'plugin@two' },
    { ...base, kind: 'mcp', name: 'private' }, { ...base, kind: 'mcp', name: 'private', state: 'disabled' },
    { ...base, kind: 'mcp', name: 'shared' }, { ...base, kind: 'mcp', name: 'shared', host: 'claude' },
  ]
  assert.deepEqual(summarizeExtensions({ items, sources: [{ status: 'unavailable' }] }), {
    plugins: 2, mcp: 2, skills: 0, differences: 3, partial: true,
  })
  assert.equal(summarizeExtensions({ items: [], sources: [{ status: 'missing' }] }).partial, false)
})
