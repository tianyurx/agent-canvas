import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCanvasMemory, limits } from '../src/canvasMemory.ts'

function disk(value = null) {
  return {
    value,
    getItem() { return this.value },
    setItem(_, data) { this.value = data },
    removeItem() { this.value = null },
  }
}
const skill = { id: 'custom-check', name: 'Check', instructions: 'Review the latest result.' }
const notes = (memory, skills = []) => ({ memory, skills })

test('demo starts blank, isolates instances, and only notifies on changes', () => {
  const store = createCanvasMemory()
  const blank = store.read()
  assert.deepEqual(blank, { memory: '', skills: [], history: [], error: null })
  assert.equal(blank, store.read())
  let calls = 0
  const unsubscribe = store.subscribe(() => calls++)
  store.save(notes(' Summarize ', [skill]))
  store.save(notes('Summarize', [skill]))
  assert.equal(calls, 1)
  assert.equal(store.read().memory, 'Summarize')
  assert.deepEqual(createCanvasMemory().read(), blank)
  unsubscribe()
  store.clear()
  assert.equal(calls, 1)
  assert.deepEqual(store.read(), blank)
})

test('native revisions survive reopen and restore memory and skills as one change', () => {
  const local = disk()
  const store = createCanvasMemory(() => local)
  store.save(notes('First', [skill]))
  store.save(notes('Second'))
  const reopened = createCanvasMemory(() => local)
  const first = reopened.read().history[0]
  reopened.restore(first)
  assert.equal(reopened.read().memory, 'First')
  assert.deepEqual(reopened.read().skills, [skill])
  assert.equal(reopened.read().history[0].memory, 'Second')
  reopened.clearHistory()
  assert.throws(() => reopened.restore(first))
  assert.deepEqual(createCanvasMemory(() => local).read(), { ...notes('First', [skill]), history: [], error: null })
  reopened.clear()
  assert.equal(local.value, null)
})

test('memory, skill size, identifiers, reserved names and history are bounded', () => {
  const store = createCanvasMemory()
  for (let i = 0; i < 30; i++) store.save(notes(String(i)))
  const saved = store.read()
  assert.equal(saved.history.length, limits.history)
  assert.equal(saved.history.at(-1).memory, String(29 - limits.history))
  for (const invalid of [
    notes('a'.repeat(limits.memory + 1)),
    notes('', Array(limits.skills + 1).fill(skill)),
    notes('', [skill, { ...skill, name: 'Other' }]),
    notes('', [skill, { ...skill, id: 'custom-two', name: 'CHECK ' }]),
    ...[{ name: 'Compare  models' }, { name: 'Troubleshoot canvas' }, { name: ' ' },
      { instructions: ' ' }, { id: 'built-in' }, { name: 'a'.repeat(limits.name + 1) },
      { instructions: 'a'.repeat(limits.instructions + 1) }].map(change => notes('', [{ ...skill, ...change }])),
  ]) assert.throws(() => store.save(invalid))
  assert.equal(store.read(), saved)
})

test('invalid records fail closed until explicitly cleared', () => {
  for (const raw of ['{', 'null', ' '.repeat(512001), JSON.stringify({ ...notes('do not send'), history: [null] })]) {
    const local = disk(raw)
    const store = createCanvasMemory(() => local)
    assert.match(store.read().error, /unreadable/)
    assert.equal(store.read().memory, '')
    assert.throws(() => store.save(notes('replacement')))
    assert.throws(() => store.clearHistory())
    assert.equal(local.value, raw)
    store.clear()
    assert.equal(store.read().error, null)
    assert.equal(local.value, null)
  }
})

test('storage denial and quota failures never announce a successful save or clear', () => {
  const local = disk()
  let denied = true
  const store = createCanvasMemory(() => {
    if (denied) throw new Error()
    return local
  })
  assert.match(store.read().error, /unavailable/)
  denied = false
  store.refresh()
  store.save(notes('retained'))
  const saved = store.read()
  local.setItem = local.removeItem = () => { throw new Error('quota') }
  assert.throws(() => store.save(notes('lost')), /space/)
  assert.throws(() => store.clear(), /space/)
  assert.equal(store.read(), saved)
})

test('a stale window cannot overwrite or erase a more recent save', () => {
  const local = disk()
  const store = createCanvasMemory(() => local)
  const stale = createCanvasMemory(() => local)
  store.save(notes('new'))
  assert.throws(() => stale.save(notes('old')), /changed elsewhere/)
  assert.equal(stale.read().memory, 'new')
  store.save(notes('newer'))
  assert.throws(() => stale.clear(), /changed elsewhere/)
  assert.equal(stale.read().memory, 'newer')
})
