import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTasks, workbenches } from '../src/workbenches.ts'
import { planWorkstreams } from '../src/workstreamPlan.ts'
import { appendTasks, taskSuggestions, undoTasks } from '../src/workstreamTasks.ts'

const space = (id, branch = id, repository = 'github:project') =>
  ({ id, repository, branch, name: 'Private title', project: 'Private project', source: 'Conductor' })
const agent = (id, workspace = id) => ({ id, space: workspace, title: 'Private thread', status: 'working', history: false })
const team = (...ids) => ({ kind: 'team', ids })
const ref = ({ branch, repository }) => ({ branch, repository })
const task = (n, refs) => ({ id: String(n).padStart(32, '0'), name: 'Task ' + n, refs })
const a = space('a', 'Main'), b = space('b', 'main'), c = space('c', 'main', 'project:fork'), d = space('d')
const input = { spaces: [a,b,c,d], agents: [agent('a'),agent('b'),agent('c'),agent('d')], groups: [team('b','a'),team('d','c')], tasks: [] }

test('suggest only team branches, sorted by stable ref, counting additional checkouts without persisting labels', () => {
  const source = { ...input, spaces: [c,b,a,space('copy','Main'),{...d,source:'local'}],
    agents: [...input.agents,agent('child','a')], groups: [{kind:'attention',ids:['c','a']},team('b','child','d','a','a'),team('c')] }
  const snapshot = structuredClone(source)
  const suggestion = { group: 1, name: 'Coordination 1', refs: [ref(a),ref(b)], members: 3 }
  assert.deepEqual(taskSuggestions(source), [suggestion])
  assert.deepEqual(source, snapshot)
  assert.deepEqual(taskSuggestions({ ...source, spaces: source.spaces.toReversed(), agents: source.agents.toReversed() }), [suggestion])
  const created = appendTasks([], [suggestion], () => '1'.repeat(32))
  assert.equal(workbenches(source.spaces,created).boards.get(created[0].id).members.size,3)
  assert.doesNotMatch(JSON.stringify(created), /Private|members|group/)
})

test('ambiguous IDs, invalid branches and stale or missing agents never supply a second eligible branch', () => {
  const source = { ...input, groups: [team('a','b','gone')] }
  for (const spaces of [[a,b,space('b','other')],[a,b,space('','main')],[a,b,space('c','main'),d,{...d,id:'c'}],
    [a,space('b','Main')],[a,space('b','')],[a,space('b','main','project:bad/ref')],[a,{...b,source:'local'}]]) {
    assert.deepEqual(taskSuggestions({...source,spaces}),[])
  }
  for (const agents of [[agent('a'),agent('b'),agent('b','c')],[agent('a'),{...agent('b'),history:true}],
    [agent('a'),{...agent('b'),status:'archived'}],[agent('a'),agent('b','missing')]]) {
    assert.deepEqual(taskSuggestions({...source,agents}),[])
  }
})

test('preserve manual assignments, skip name collisions and do not allocate any branch twice', () => {
  const assigned = {...task(1,[ref(a)]),name:'COORDINATION 1'}
  const data = {...input,tasks:[assigned],groups:[team('a','c','b'),team('d','a','b')]}
  assert.deepEqual(taskSuggestions(data),[{group:0,name:'Coordination 2',refs:[ref(b),ref(c)],members:2}])
  const proposals = taskSuggestions(data)
  const tasks = appendTasks(data.tasks,proposals,()=>'b'.repeat(32))
  assert.deepEqual(taskSuggestions({...data,tasks}),[])
  assert.throws(()=>appendTasks(tasks,proposals,()=>'c'.repeat(32)))
  assert.throws(()=>appendTasks([task(2,[ref(c)])],proposals,()=>'d'.repeat(32)))
  assert.throws(()=>appendTasks(data.tasks,proposals,()=>assigned.id))
})

test('invalid, duplicate and stale proposals fail as a batch without touching the library', () => {
  const [first,second] = taskSuggestions(input)
  const original = [task(7,[ref(space('extra'))])]
  const snapshot = structuredClone(original)
  const generate = () => '3'.repeat(32)
  for(const change of [{group:first.group},{name:first.name},{name:'Private thread'},{members:1},{refs:[ref(a),ref(d)]},
    {refs:[ref(c),ref(c)]},{refs:[ref(c)]},{refs:[ref(c),ref(space('bad',''))]}]) {
    let i=1
    assert.throws(()=>appendTasks(original,[first,{...second,...change}],()=>String(i++).repeat(32)))
  }
  assert.throws(()=>appendTasks(original,[first,second],generate))
  assert.deepEqual(original,snapshot)
})

test('undo removes only the approved creations and refuses partial removal after a rename, edit or deletion', () => {
  let n = 1
  const created = appendTasks([],taskSuggestions(input),()=>String(n++).repeat(32))
  const [one,two] = created
  const unrelated = task(5,[ref(space('extra'))])
  const now = [two,unrelated,one]
  assert.deepEqual(undoTasks(now,created),[unrelated])
  assert.deepEqual(now,[two,unrelated,one])
  for(const changed of [{...one,name:'Edited'},{...one,refs:one.refs.toReversed()},{...one,refs:[ref(d)]},
    {...one,note:'Changed'},{...one,refs:one.refs.map(r=>({...r,note:'Changed'}))}]) {
    assert.throws(()=>undoTasks([changed,two],created))
  }
  assert.throws(()=>undoTasks([one],created))
  assert.throws(()=>undoTasks([one,two,two],created))
  assert.throws(()=>undoTasks(now,[one,one]))
})

test('respect task, ref and serialized size limits before offering to save', () => {
  const tasks=Array.from({length:100},(_,i)=>task(i,[ref(space('taken'+i))]))
  assert.deepEqual(taskSuggestions({...input,tasks}),[])
  assert.equal(taskSuggestions({...input,tasks:tasks.slice(1)}).length,1)
  const spaces=Array.from({length:201},(_,i)=>space('space'+i))
  const agents=spaces.map(s=>agent(s.id))
  const groups=[team(...agents.map(x=>x.id))]
  assert.deepEqual(taskSuggestions({spaces,agents,groups,tasks:[]}),[])
  const heavy=Array.from({length:5},(_,i)=>task(i,Array.from({length:190},(_,j)=>ref(space('x'.repeat(994)+i+j)))))
  assert.equal(parseTasks(JSON.stringify(heavy)).length,5)
  const many = spaces.slice(0,50).map(s=>({...s,branch:'x'.repeat(800)+s.id}))
  assert.deepEqual(taskSuggestions({spaces:many,agents,groups,tasks:heavy}),[])
})

test('recorded cross-project collaboration can become a main task, with no task from an unconfirmed request', () => {
  const { spaces, agents } = input
  const links = [
    { source: 'agent:a', target: 'agent:b', kind: 'message', count: 2, at: 1, evidence: 'received' },
    { source: 'agent:c', target: 'agent:b', kind: 'wait', count: 1, at: 2, evidence: 'wait' },
    { source: 'agent:d', target: 'agent:b', kind: 'request', count: 1, at: 3, evidence: 'unconfirmed' },
  ]
  const { groups } = planWorkstreams({ spaces, agents, relations: links, handoffs: [] })
  const proposals = taskSuggestions({ spaces, agents, groups, tasks: [] })
  const tasks = appendTasks([], proposals, () => 'a'.repeat(32))
  assert.equal(tasks.length,1)
  assert.deepEqual(workbenches(spaces,tasks).boards.get(tasks[0].id).members,new Set(['a','b','c']))
  assert.deepEqual(undoTasks(tasks,tasks),[])
})
