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

test('work style shares one memory write and one revision, including across legacy restores', () => {
  const legacy = notes('Original', [skill])
  const local = disk(JSON.stringify({ ...legacy, history: [] }))
  const writes = []
  local.setItem = (key, data) => { writes.push(key); local.value = data }
  const store = createCanvasMemory(() => local)
  assert.deepEqual(store.read(), { ...legacy, history: [], error: null })
  const workStyle = { purpose: 'Review releases', priority: 'balanced' }
  store.save({ ...legacy, workStyle: { priority: 'balanced', purpose: '  Review releases\n' } })
  store.save({ ...legacy, workStyle })
  assert.deepEqual(writes, ['canvas.assistant.memory.v1'])
  const saved = JSON.parse(local.value)
  assert.deepEqual(saved.workStyle, workStyle)
  assert.equal(saved.history.length, 1)
  assert.equal('workStyle' in saved.history[0], false)
  const current = { ...notes('Updated'), workStyle: { purpose: '', priority: 'speed' } }
  store.save(current)
  assert.equal(writes.length, 2)
  const reopened = createCanvasMemory(() => local)
  assert.deepEqual(reopened.read(), store.read())
  const [styled, original] = reopened.read().history
  reopened.restore(original)
  assert.equal('workStyle' in reopened.read(), false)
  assert.equal('workStyle' in JSON.parse(local.value), false)
  assert.deepEqual(reopened.read().history[0].workStyle, current.workStyle)
  reopened.restore(styled)
  reopened.clearHistory()
  assert.deepEqual(JSON.parse(local.value), { ...legacy, workStyle, history: [] })
  assert.deepEqual(createCanvasMemory(() => local).read(), { ...legacy, workStyle, history: [], error: null })
  reopened.clear()
  assert.equal(local.value, null)
  assert.deepEqual(reopened.read(), createCanvasMemory().read())
})

test('purpose and priority can be set separately, and clearing both omits work style', () => {
  const local = disk()
  const store = createCanvasMemory(() => local)
  const save = (purpose, priority) => store.save({ ...notes(''), workStyle: { purpose, priority } })
  save('   ', '')
  assert.equal(local.value, null)
  assert.equal(limits.purpose, 360)
  const purpose = '目'.repeat(limits.purpose)
  save(purpose, '')
  assert.deepEqual(store.read().workStyle, { purpose, priority: '' })
  save(' ', 'cost')
  assert.deepEqual(store.read().workStyle, { purpose: '', priority: 'cost' })
  save(' ', '')
  assert.equal('workStyle' in store.read(), false)
  assert.deepEqual(JSON.parse(local.value).history[0].workStyle, { purpose: '', priority: 'cost' })
  store.clearHistory()
  assert.deepEqual(JSON.parse(local.value), { ...notes(''), history: [] })
})

test('invalid work styles cannot be saved or loaded from current notes or history', () => {
  const store = createCanvasMemory()
  const blank = store.read()
  const valid = { purpose: 'Triage', priority: 'speed' }
  for (const workStyle of [
    null, [], 'speed', {}, { purpose: '' }, { priority: 'cost' }, { ...valid, purpose: 0 },
    { ...valid, purpose: 'a'.repeat(limits.purpose + 1) }, { ...valid, priority: 'local' },
    { ...valid, priority: null }, { ...valid, priority: ['speed'] }, { ...valid, provider: 'extra' },
  ]) {
    const invalid = { ...notes('private'), workStyle }
    assert.throws(() => store.save(invalid))
    for (const data of [{ ...invalid, history: [] }, { ...notes(''), history: [{ ...invalid, savedAt: 1 }] }]) {
      const raw = JSON.stringify(data)
      const local = disk(raw)
      const reopened = createCanvasMemory(() => local)
      assert.match(reopened.read().error, /unreadable/)
      assert.throws(() => reopened.save(notes('replace')))
      assert.equal(local.value, raw)
    }
  }
  for (const workStyle of [Object.create(valid), { ...valid, [Symbol('extra')]: true },
    Object.defineProperty({ ...valid }, 'extra', { value: 1 })]) {
    assert.throws(() => store.save({ ...notes(''), workStyle }))
  }
  assert.equal(store.read(), blank)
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

test('silently ignored writes and deletes leave the last confirmed work style and history intact', () => {
  const local = disk()
  const store = createCanvasMemory(() => local)
  store.save({ ...notes(''), workStyle: { purpose: 'Check results', priority: 'cost' } })
  const saved = store.read()
  let calls = 0
  store.subscribe(() => calls++)
  local.setItem = local.removeItem = () => {}
  assert.throws(() => store.save(notes('')), /space/)
  assert.throws(() => store.clearHistory(), /space/)
  assert.throws(() => store.clear(), /space/)
  assert.equal(calls, 0)
  assert.equal(store.read(), saved)
  assert.deepEqual(createCanvasMemory(() => local).read(), saved)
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
  store.save({ ...notes('newer'), workStyle: { purpose: '', priority: 'speed' } })
  assert.throws(() => stale.clearHistory(), /changed elsewhere/)
  assert.deepEqual(stale.read(), store.read())
})

function archiveFixture() {
  const entries = []
  const archive = {
    mode: 'git', entries,
    async list() { return entries.map(({ id, kind }) => ({ id, kind, at: 1 })) },
    async read(id) { return entries.find(entry => entry.id === id).data },
    async record({ expected, next, restore, source }) {
      assert.equal(expected, entries[0]?.id ?? null)
      if (source) assert.deepEqual(next, await archive.read(source))
      const id = (entries.length + 1).toString(16).padStart(40, '0')
      entries.unshift({ id, data: next, kind: restore ? 'restore' : next ? 'edit' : 'missing' })
      return id
    },
    async erase(expected) {
      assert.equal(expected, entries[0]?.id ?? null)
      entries.length = 0
    },
  }
  return archive
}

test('Git failure blocks every cache mutation, including a clear, quick restore and permanent erase', async () => {
  const archive = archiveFixture()
  const local = disk()
  const memory = createCanvasMemory(() => local, archive)
  await memory.save(notes('One', [skill]))
  await memory.save(notes('Two'))
  const saved = memory.read()
  const bytes = local.value
  const history = await memory.versions()
  const review = await memory.preview(history[1].id, history[0].id)
  archive.record = archive.erase = async () => { throw 'Git offline' }
  for (const action of [
    () => memory.save(notes('Three')), memory.clearHistory, memory.clear,
    () => memory.restore(saved.history[0]), () => memory.restoreVersion(review),
    () => memory.erase(history[0].id),
  ]) {
    await assert.rejects(action(), /Git history update failed/)
    assert.equal(memory.read(), saved)
    assert.equal(local.value, bytes)
  }
  archive.record = async () => ''
  await assert.rejects(memory.clear(), /No Git commit/)
  assert.equal(local.value, bytes)
})

test('intervening edits win while Git is pending and old previews cannot restore', async () => {
  const archive = archiveFixture()
  const local = disk()
  const memory = createCanvasMemory(() => local, archive)
  await memory.save(notes('One'))
  const tip = archive.entries[0].id
  const review = await memory.preview(tip, tip)
  const original = archive.record
  archive.record = async change => {
    assert.throws(() => memory.clear(), /in progress/)
    const id = await original(change)
    local.value = JSON.stringify({ ...notes('From another editor'), history: [] })
    return id
  }
  await assert.rejects(memory.save(notes('Pending')), /changed elsewhere/)
  assert.equal(memory.read().memory, 'From another editor')
  assert.equal(JSON.parse(local.value).memory, 'From another editor')
  assert.equal(archive.entries[0].data.memory, 'Pending')
  assert.throws(() => memory.restoreVersion(review), /changed elsewhere/)
})

test('failed first import retries all 10 legacy revisions oldest first and marks only verified writes', async () => {
  const archive = archiveFixture()
  const history = Array.from({ length: 10 }, (_, i) => ({ ...notes(String(9-i)), savedAt: 100-i }))
  const legacy = JSON.stringify({ ...notes('current'), history })
  const local = disk(legacy)
  const memory = createCanvasMemory(() => local, archive)
  const original = archive.record
  const save = local.setItem
  const imports = []
  archive.record = async change => {
    imports.push(change.legacy.map(x => x.memory))
    if (imports.length === 1) {
      await original({ ...change, next: change.legacy[0] })
      throw 'Git interrupted'
    }
    return original(change)
  }
  await assert.rejects(memory.clearHistory(), /Git interrupted/)
  assert.equal(local.value, legacy)
  local.setItem = () => {}
  await assert.rejects(memory.clearHistory(), /version is in history/)
  assert.equal(local.value, legacy)
  local.setItem = save
  await memory.clearHistory()
  assert.equal(memory.read().history.length, 0)
  assert.equal(JSON.parse(local.value).gitImported, true)
  await memory.save(notes('new'))
  const expected = history.map(i => i.memory).reverse()
  assert.deepEqual(imports, [expected, expected, expected, []])
})

test('archive preview and restore survive clearing current notes and quick revisions', async () => {
  const archive = archiveFixture()
  const local = disk()
  const memory = createCanvasMemory(() => local, archive)
  const first = { ...notes('One', [skill]), workStyle: { priority: 'speed', purpose: 'Review' } }
  await memory.save(first)
  await memory.save(notes('Two'))
  await memory.clearHistory()
  await memory.clear()
  assert.equal(local.value, null)
  const reopened = createCanvasMemory(() => local, archive)
  const history = await reopened.versions()
  const review = await reopened.preview(history.at(-1).id, history[0].id)
  assert.deepEqual(review.notes, first)
  assert.equal(local.value, null)
  await reopened.restoreVersion(review)
  assert.equal(archive.entries[0].kind, 'restore')
  assert.deepEqual(archive.entries[0].data, first)
  assert.equal(archive.entries[1].kind, 'missing')
  assert.equal(reopened.read().history[0].memory, '')
  await reopened.erase(archive.entries[0].id)
  assert.equal(local.value, null)
  assert.deepEqual(await reopened.versions(), [])
})
