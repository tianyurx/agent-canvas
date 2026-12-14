import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTasks, refKey, workbenches } from '../src/workbenches.ts'

const workspace = (id, repository, branch) => ({ id, repository, branch, project: 'Site', name: id, source: 'conductor' })
const task = { name: 'Ship', id: 'f'.repeat(32), refs: [{ repository: 'github:alpha', branch: 'Main' },
  { repository: 'project:beta', branch: 'feat/preview' }] }

test('shared repository groups across projects, keeps forks apart and never guesses from a name', () => {
  const { boards, branches } = workbenches([
    workspace('a', 'github:alpha', 'Main'), { ...workspace('b', 'github:alpha', 'Main'), project: 'New checkout' },
    workspace('c', 'github:alpha', 'main'), workspace('d', 'github:bravo', 'Main'),
    workspace('e', 'project:beta', 'feat/preview'), workspace('f', 'project:beta', ''),
    workspace('missing', undefined, 'main'), { ...workspace('local', 'github:alpha', 'Main'), source: 'codex' },
  ], [task])
  assert.equal(boards.size, 4)
  assert.notEqual(boards.get('github:alpha').name, boards.get('github:bravo').name)
  assert.deepEqual([...boards.get(task.id).members], ['a', 'b', 'e'])
  assert.deepEqual([...boards.get('project:beta').members], ['e', 'f'])
  assert.equal(boards.get('github:alpha').refs.length, 2)
  assert.equal(branches.get(refKey(task.refs[0])).spaces.length, 2)
  assert.equal(boards.get(task.id).missing, 0)
})

test('a task follows the same branch into a new workspace and ignores a checkout or project switch', () => {
  const spaces = [workspace('a', 'github:alpha', 'other'), workspace('b', 'project:new', 'feat/preview')]
  const before = workbenches(spaces, [task]).boards.get(task.id)
  assert.equal(before.missing, 2)
  assert.equal(before.members.size, 0)
  const after = workbenches([...spaces, workspace('c', 'github:alpha', 'Main')], [task]).boards.get(task.id)
  assert.deepEqual([...after.members], ['c'])
  assert.equal(after.missing, 1)
})

test('task storage keeps minimal fields and rejects malformed, duplicated or oversized records', () => {
  assert.deepEqual(parseTasks(null), [])
  assert.deepEqual(parseTasks(JSON.stringify([{ ...task, note: 'irrelevant', refs: task.refs.map(ref => ({ ...ref, spaces: ['private'] })) }])), [task])
  for (const item of [null, [], { ...task, name: ' ' }, { ...task, id: 'space:id' }, { ...task, refs: [] },
    { ...task, refs: [task.refs[0], task.refs[0]] }, { ...task, refs: [{repository: 'http://example.org', branch: 'main'}] },
    { ...task, refs: [{repository: 'project:abcd', branch: '\n'}] }]) {
    assert.throws(() => parseTasks(JSON.stringify([item])))
  }
  assert.throws(() => parseTasks(JSON.stringify([task, task])))
  assert.throws(() => parseTasks(' '.repeat(1_000_001)))
  assert.throws(() => parseTasks('{'))
})

test('task projects can precede a branch and accept only unique opaque deliverable references',()=>{
  const item={...task,refs:[],goal:'Launch\nReview mobile layout',done:true,outputs:['artifact:'+'1'.repeat(32)]}
  assert.deepEqual(parseTasks(JSON.stringify([item, {...task,id:'a'.repeat(32)}]))[0], item)
  assert.equal(workbenches([], [item]).boards.get(item.id).members.size,0)
  for(const fields of [{goal:null},{goal:'a'.repeat(501)},{done:'yes'},{outputs:'a'},{outputs:['/tmp/file.py']},
    {outputs:[...item.outputs,...item.outputs]},{outputs:['artifact:'+'z'.repeat(32)]},
    {outputs:Array.from({length:101},(_,i)=>'artifact:'+String(i).padStart(32,'0'))}]){
    assert.throws(()=>parseTasks(JSON.stringify([{...item,...fields}])))
  }
})
