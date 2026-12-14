import assert from 'node:assert/strict'
import test from 'node:test'
import { journalKey, makeJournal } from '../src/forwardJournal.ts'

const token = (id = 1) => id.toString(16).padStart(32, '0')
const target = 'agent:managed:' + token(500)
const receipt = (state, id = 1, at = 100, extra = {}) => ({
  token: token(id), source: 'agent:l:antigravity:app:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa',
  target, harness: 'antigravity-cli', at, state, ...extra,
})
const memory = () => {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  }
}
const diskRecords = storage => JSON.parse(storage.getItem(journalKey)).records
const states = (journal, index = 0) => journal.read().records[index].steps.map(step => step.state)

test('defaults to memory and opt-in persists only newly queued tokens', () => {
  const storage = memory()
  const journal = makeJournal(storage)
  assert.equal(journal.read().enabled, false)
  journal.record(receipt('Queued', 1))
  assert.equal(storage.getItem(journalKey), null)
  journal.setEnabled(true)
  journal.record(receipt('Submitted', 1))
  journal.record(receipt('Queued', 2, 100, { source: 'agent:atlas-main', text: 'private' }))
  assert.deepEqual(diskRecords(storage).map(record => record.token), [token(2)])
  assert.ok(!storage.getItem(journalKey).includes('private'))
  journal.setEnabled(false)
  assert.equal(storage.getItem(journalKey), null)
  assert.equal(journal.read().records.length, 2)
  journal.setEnabled(true)
  journal.record(receipt('Submitted', 2, 100, { source: 'agent:atlas-main' }))
  assert.deepEqual(diskRecords(storage), [])
})

test('stable immutable snapshots ignore duplicates, unrelated events and impossible transitions', () => {
  const journal = makeJournal(null)
  let calls = 0
  const unsubscribe = journal.subscribe(() => calls++)
  journal.record(receipt('Submitted'))
  const empty = journal.read()
  journal.record(receipt('Queued', 1, 100, { source: 'agent:atlas-main\n' }))
  journal.record(receipt('Queued', 1, 100, { harness: 'codex\n' }))
  assert.equal(journal.read(), empty)
  journal.record(receipt('Queued'))
  const queued = journal.read()
  assert.ok(Object.isFrozen(queued) && Object.isFrozen(queued.records[0].steps[0]))
  journal.record(receipt('Queued', 1, 1000))
  journal.record(receipt('Submitted', 1, 101, { source: 'agent:somewhere-else' }))
  journal.record(receipt('Submitted', 1, 101, { harness: 'codex' }))
  journal.record(receipt('Submitted', 1, 101, { target: 'agent:managed:' + token(999) }))
  journal.record(receipt('Replied'))
  assert.equal(journal.read(), queued)
  journal.record(receipt('Submitted', 1, 99))
  journal.record(receipt('Replied', 1, 98))
  const replied = journal.read()
  journal.record(receipt('Canceled', 1, 900))
  journal.record(receipt('Replied', 1, 901))
  assert.equal(journal.read(), replied)
  assert.deepEqual(states(journal), ['Queued', 'Submitted', 'Replied'])
  assert.deepEqual(journal.read().records[0].steps.map(step => step.at), [100, 99, 98])
  assert.equal(calls, 3)
  unsubscribe()
  journal.clear()
  assert.equal(calls, 3)
})

test('distinguishes stop request, confirmed cancellation and backend-confirmed no launch', () => {
  const journal = makeJournal(null)
  for (const [id, outcome] of [[1, 'Stopped'], [2, 'Canceled'], [3, 'Not sent']]) {
    journal.record(receipt('Queued', id))
    journal.record(receipt('Not sent', id))
    journal.record(receipt('Submitted', id))
    journal.record(receipt(outcome, id))
    journal.record(receipt('Replied', id))
    assert.deepEqual(states(journal), ['Queued', 'Submitted', outcome])
  }
})

test('reload marks inflight receipts without delivering and preserves recorded times', () => {
  const storage = memory()
  const journal = makeJournal(storage)
  journal.setEnabled(true)
  journal.record(receipt('Queued', 1, 90))
  journal.record(receipt('Submitted', 1, 91))
  journal.record(receipt('Queued', 2, 93))
  const restored = makeJournal(storage)
  assert.equal(restored.read().enabled, true)
  assert.deepEqual(states(restored, 0), ['Queued', 'Cleared'])
  assert.deepEqual(states(restored, 1), ['Queued', 'Submitted', 'Unconfirmed'])
  assert.deepEqual(restored.read().records[1].steps.map(step => step.at), [90, 91, 91])
  assert.ok(restored.read().records.every(record => record.recovered))
  restored.record(receipt('Replied', 1, 123))
  assert.deepEqual(makeJournal(storage).read(), restored.read())
})

test('forget, clear and the 100-record cap prevent late completion from recreating receipts', () => {
  const storage = memory()
  const journal = makeJournal(storage)
  journal.setEnabled(true)
  for (let id = 1; id <= 101; id++) {
    journal.record(receipt('Queued', id))
    journal.record(receipt('Submitted', id))
    if (id === 1) journal.record(receipt('Replied', id))
  }
  assert.equal(journal.read().records.length, 100)
  assert.equal(diskRecords(storage).length, 100)
  journal.record(receipt('Replied'))
  journal.record(receipt('Queued'))
  assert.equal(journal.read().records.at(-1).token, token(2))
  journal.forget(token(2))
  journal.record(receipt('Replied', 2))
  assert.equal(journal.read().records.length, 99)
  journal.clear()
  journal.record(receipt('Replied', 101))
  journal.record(receipt('Queued', 101))
  assert.deepEqual(journal.read().records, [])
  assert.deepEqual(makeJournal(storage).read().records, [])
})

test('a full saved journal protects active and uncertain attempts until a safe slot is available', () => {
  const disk = memory()
  const journal = makeJournal(disk)
  journal.setEnabled(true)
  for (let id = 1; id <= 100; id++) {
    journal.record(receipt('Queued', id))
    if (id % 4) journal.record(receipt('Submitted', id))
    if (id % 4 === 1) journal.record(receipt('Unconfirmed', id))
    if (id % 4 === 2) journal.record(receipt('Stopped', id))
  }
  assert.equal(journal.canQueue(), false)
  const previous = disk.getItem(journalKey)
  assert.equal(journal.record(receipt('Queued', 101)), false)
  assert.equal(disk.getItem(journalKey), previous)
  journal.record(receipt('Replied', 3))
  assert.equal(journal.canQueue(), true)
  journal.record(receipt('Queued', 101))
  assert.equal(journal.canQueue(), false)
  assert.deepEqual(diskRecords(disk).slice(-3).map(r => r.token), [token(4), token(2), token(1)])
  journal.forget(token(2))
  assert.equal(journal.canQueue(), true)
})

test('protected loader rejects malformed structure and rebuilds allowlisted metadata', () => {
  const storage = memory()
  storage.setItem(journalKey, '{')
  assert.match(makeJournal(storage).read().issue, /could not be read/u)
  const start = { at: 300, state: 'Queued' }
  storage.setItem(journalKey, JSON.stringify({
    version: 1, records: [
      { ...receipt('Queued'), title: 'private', steps: [start] },
      { ...receipt('Queued', 2), steps: [{ at: 2, state: 'Submitted' }] },
      { ...receipt('Queued', 3, 5, { token: 'J'.repeat(32) }), steps: [start] },
      { ...receipt('Queued'), steps: [start] },
      { ...receipt('Queued', 4, 5, { target: 'agent:not-managed' }), steps: [start] },
    ],
  }))
  const journal = makeJournal(storage)
  assert.equal(journal.read().records.length, 1)
  assert.ok(!storage.getItem(journalKey).includes('private'))
  assert.deepEqual(Object.keys(diskRecords(storage)[0]).sort(),
    ['harness', 'recovered', 'source', 'steps', 'target', 'token'])
})

test('retry after an interrupted readback accepts only the last or attempted bytes', () => {
  for (const changed of [true,false]) {
    const storage=memory()
    const journal=makeJournal(storage)
    journal.setEnabled(true)
    const write=storage.setItem
    const read=storage.getItem
    storage.setItem=(key,value)=>{
      write(key,value)
      storage.getItem=()=>{throw Error('read interrupted')}
    }
    journal.record(receipt('Queued'))
    assert.match(journal.read().issue,/could not be saved/)
    storage.setItem=write
    storage.getItem=read
    const foreign='{"version":2,"records":[]}'
    if (changed) write(journalKey,foreign)
    journal.retrySave()
    if (changed) {
      assert.equal(read(journalKey),foreign)
      assert.equal(journal.read().conflict,'replaced')
    } else {
      assert.equal(journal.read().issue,'')
      assert.equal(diskRecords(storage)[0].token,token())
    }
  }
})

test('a replacement between writing and readback blocks dispatch and survives retry', () => {
  const storage=memory()
  const journal=makeJournal(storage)
  journal.setEnabled(true)
  journal.record(receipt('Queued'))
  const write=storage.setItem
  const foreign='{"version":1,"records":[]}'
  storage.setItem=(key,value)=>{
    write(key,value)
    write(key,foreign)
    storage.setItem=write
  }
  assert.equal(journal.record(receipt('Submitted')),false)
  journal.retrySave()
  assert.deepEqual(states(journal),['Queued','Submitted','Not sent'])
  assert.equal(journal.read().conflict,'replaced')
  assert.equal(storage.getItem(journalKey),foreign)
})

test('read, write, removal failures and null storage retain usable memory', () => {
  const broken = {
    getItem() { throw new Error('read') },
    setItem() { throw new Error('write') },
    removeItem() { throw new Error('remove') },
  }
  const journal = makeJournal(broken)
  assert.match(journal.read().issue, /read/u)
  journal.setEnabled(true)
  journal.record(receipt('Queued'))
  assert.match(journal.read().issue, /saved/u)
  assert.equal(journal.read().records.length, 1)
  journal.setEnabled(false)
  assert.match(journal.read().issue, /removed/u)
  assert.equal(journal.read().enabled, false)
  const demo = makeJournal(null)
  demo.setEnabled(true)
  assert.equal(demo.read().enabled, false)
  demo.record(receipt('Queued'))
  assert.equal(demo.read().records.length, 1)
})
