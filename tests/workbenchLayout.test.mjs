import { workbenches } from '../src/workbenches.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  agentKey, ancestorSet, buildForest, COLUMN_STEP, layoutForest, layoutWorkbench, layoutWorkbenches,
  preservePositions, spaceKey, workbenchKey,
} from '../src/layout.ts'

const space = id => ({ id, name: id, branch: 'main', project: id, source: 'conductor' })

test('workbench groups only visible workspace cards without rewriting the observed hierarchy', () => {
  const { forest, parents } = buildForest(
    [space('one'), space('two'), { ...space('file'), source: 'artifact' }],
    [{ id: 'session', kind: 'session', space: 'one' }, { id: 'child', kind: 'child', space: 'one', parent: 'session' }],
  )
  const tree = layoutForest(forest, new Map([[spaceKey('one'), 4], [agentKey('session'), 3]]), 8)
  const board = layoutWorkbench(tree)
  const root = board.find(item => item.key === workbenchKey)
  const members = board.filter(item => item.parent === workbenchKey)
  assert.equal(root.branch, null)
  assert.equal(root.position.x, -COLUMN_STEP)
  assert.equal(root.position.y, (members[0].position.y + members[1].position.y) / 2)
  assert.deepEqual(members.map(item => item.key).sort(), [spaceKey('one'), spaceKey('two')])
  assert.equal(board.find(item => item.key === spaceKey('file')).parent, null)
  assert.equal(board.find(item => item.key === agentKey('session')).parent, spaceKey('one'))
  assert.equal(board.find(item => item.key === agentKey('child')).parent, agentKey('session'))
  assert.equal(tree.find(item => item.key === spaceKey('one')).parent, null)
  assert.ok(!ancestorSet(agentKey('child'), parents).has(workbenchKey))
  assert.deepEqual(layoutWorkbench([]), [])
})

test('workbench leaves pagination controls independent and preserves a moved root across refreshes', () => {
  const { forest } = buildForest([space('one'), space('two'), space('three')], [])
  const limited = layoutWorkbench(layoutForest(forest, new Map(), 1))
  const more = limited.find(item => item.remaining)
  assert.equal(more.parent, null)
  assert.equal(more.remaining, 2)
  const moved = { x: -500, y: 150 }
  const resized = layoutWorkbench(layoutForest(forest, new Map(), 8))
  const positions = preservePositions(resized, new Map([[workbenchKey, moved]]))
  assert.deepEqual(positions.get(workbenchKey), moved)
  assert.equal(resized.filter(item => item.parent === workbenchKey).length, 3)
})

test('All workspaces groups interleaved roots by repository ID and leaves local and task nodes independent', () => {
  const spaces = [
    {...space('a'), project:'Daily', repository:'project:daily1'},
    {...space('b'), project:'Daily', repository:'project:daily2'},
    {...space('c'), project:'Daily', repository:'project:daily1'},
    {...space('d'), project:'Daily', source:'local', repository:'project:daily1'},
    {...space('e'), project:'Daily'},
  ]
  const task = {id:'a'.repeat(32),name:'Daily',refs:[{repository:'project:daily1',branch:'main'}]}
  const {boards} = workbenches(spaces, [task])
  const {forest,parents}=buildForest(spaces, [{id:'lead',space:'a',status:'working',updated:1}])
  const rows=layoutWorkbenches(forest,new Map([['space:a',4]]),8,new Set(),boards)
  const byKey=new Map(rows.map(row=>[row.key,row]))
  assert.equal(rows.length,byKey.size)
  assert.deepEqual(rows.filter(row=>row.group).map(row=>row.group.board.name),['Daily · daily1','Daily · daily2'])
  assert.equal(byKey.get('space:a').parent,'workbench:project:daily1')
  assert.equal(byKey.get('space:c').parent,'workbench:project:daily1')
  assert.equal(byKey.get('space:b').parent,'workbench:project:daily2')
  assert.equal(byKey.get('space:d').parent,null)
  assert.equal(byKey.get('space:e').parent,null)
  assert.equal(byKey.get('agent:lead').parent,'space:a')
  assert.equal(parents.has('space:a'),false)
  assert.ok(byKey.get('space:c').position.y < byKey.get('space:b').position.y)
  assert.equal(byKey.get('space:a').position.x,COLUMN_STEP)
  assert.equal(byKey.get('agent:lead').position.x,2*COLUMN_STEP)
})

test('a locate request can reveal a workspace past both pages without dropping the other groups', () => {
  const spaces=Array.from({length:12},(_,i)=>({...space(String(i).padStart(2,'0')), repository:'project:'+(i<6?'one':'two')}))
  const {boards}=workbenches(spaces,[])
  const {forest}=buildForest(spaces,[])
  const group='workbench:project:two'
  const first=layoutWorkbenches(forest,new Map(),1,new Set(),boards)
  assert.equal(first.find(row=>row.key==='more:roots').remaining,6)
  assert.equal(first.find(row=>row.key==='more:workbench:project:one').remaining,1)
  const masked=new Map([[group,0]])
  const hidden=layoutWorkbenches(forest,masked,2,new Set(),boards)
  assert.equal(hidden.find(row=>row.key===group).group.open,false)
  assert.equal(hidden.filter(row=>row.parent===group).length,0)
  const located=layoutWorkbenches(forest,masked,1,new Set(['space:11']),boards)
  assert.equal(located.find(row=>row.key==='space:11').parent,group)
  assert.equal(located.find(row=>row.key==='more:'+group).remaining,5)
  assert.equal(located.filter(row=>row.group).length,2)
  assert.equal(located.some(row=>row.key==='more:roots'),false)
  assert.equal(new Set(located.map(row=>row.key)).size,located.length)
  assert.equal(masked.get(group),0)
})
