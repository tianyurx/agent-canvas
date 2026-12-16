import test from 'node:test'
import assert from 'node:assert/strict'
import {parseLayout,assignProject,assignSpace,dissolve,move,sidebarBuckets,sidebarChildren,workspaceStatus} from '../src/sidebarLayout.ts'
import {buildForest} from '../src/layout.ts'
import { workbenches } from '../src/workbenches.ts'

const repo='project:111111'
const ws=(id,repository=repo)=>({id,source:'Conductor',name:id,branch:'main',project:'Same name',repository})
const a=ws('one'),b=ws('two'),c=ws('one more','project:222222'),local={name:'Local',source:'codex',id:'local:codex'}
const spaces=[a,b,c,local]
const group='custom:'+'a'.repeat(32),alt='custom:'+'b'.repeat(32)
const state={...parseLayout(null),groups:[{id:group,name:'One'},{id:alt,name:'Two'}]}
const view=(s,items=spaces)=>sidebarBuckets(items,workbenches(items,[]).boards,s).buckets
const items=(buckets,id)=>buckets.find(b=>b.id===id)?.spaces.map(s=>s.id)

const session=(id,parent=null,space=a.id)=>({id,space,parent,sid:id,title:id,provider:'claude',updated:1,status:'idle'})

test('the sidebar lists every direct session and traverses deep open paths without recursion',()=>{
  const siblings=Array.from({length:1200},(_,i)=>session('item'+i))
  const chain=Array.from({length:1500},(_,i)=>session('next'+i,i?'next'+(i-1):'item0'))
  const {forest:[root],parents}=buildForest([a],[...siblings,...chain])
  assert.deepEqual(sidebarChildren(root,new Set()),[])
  const first=sidebarChildren(root,new Set([root.key]))
  assert.equal(first.length,siblings.length)
  assert.deepEqual(first.map(row=>row.branch.key),root.children.map(branch=>branch.key))
  assert.ok(first.every(row=>row.depth===1))
  const open=new Set([root.key,...parents.keys()])
  const all=sidebarChildren(root,open)
  assert.equal(all.length,siblings.length+chain.length)
  assert.equal(all.find(row=>row.branch.key==='agent:next1499').depth,1501)
  open.delete('agent:next0')
  assert.equal(sidebarChildren(root,open).length,siblings.length+1)
})

test('sidebar repairs missing and cyclic links exactly like the canvas and separates workspaces',()=>{
  const {forest,parents}=buildForest([a,b],[session('one','two'),session('two','one'),
    session('orphan','missing'),session('foreign','two',b.id),session('one')])
  const open=new Set([...parents.keys(),...forest.map(r=>r.key)])
  const rows=id=>sidebarChildren(forest.find(r=>r.space.id===id),open)
  assert.deepEqual(rows(a.id).map(r=>r.branch.agent.id).sort(),['one','orphan','two'])
  assert.equal(rows(a.id).find(r=>r.branch.agent.id==='orphan').depth,1)
  assert.deepEqual(rows(b.id).map(r=>[r.branch.agent.id,r.depth]),[['foreign',1]])
})

test('identical labels do not merge projects, default assignments include new workspaces and allow individual exceptions',()=>{
  const assigned=assignProject(state,repo,group)
  const more=[...spaces,ws('third')]
  assert.deepEqual(items(view(assigned,more),group),['one','two','third'])
  assert.deepEqual(items(view(assigned),c.repository),['one more'])
  const split=assignSpace(assignSpace(assigned,b,''),a,alt)
  assert.deepEqual(items(view(split),alt),['one'])
  assert.deepEqual(items(view(split),repo),['two'])
  assert.deepEqual(items(view(assignProject(split,repo,alt)),alt),['one','two'])
  assert.deepEqual(items(view(assignProject(split,repo,'')),repo),['one','two'])
  assert.deepEqual(items(view(dissolve(assigned,group)),repo),['one','two'])
  assert.deepEqual(items(view(assigned),'auto:Other workspaces'),['local:codex'])
})
test('hidden and stale references cannot capture replacements or lose ordering on refresh',()=>{
  const s=assignSpace(state,a,group)
  assert.deepEqual(items(view(s,[ws('one','project:333333')]),group),[])
  assert.deepEqual(items(view(s,[{...a,created:123}]),group),[])
  assert.deepEqual(items(view(s,[{...a,name:'new name'}]),group),['one'])
  assert.deepEqual(move(['a','hidden','b'],['a','b','c'],'c','a'),['c','hidden','a','b'])
  assert.deepEqual(move([],['a','b'],'gone','a'),[])
  assert.deepEqual(parseLayout(JSON.stringify(s)),s)
  assert.throws(()=>parseLayout(JSON.stringify({...s,order:['a','a']})))
  assert.throws(()=>parseLayout(JSON.stringify({...s,placements:{invalid:'missing'}})))
})
test('flat list works without custom groups and attention signals keep quiet distinct from done',()=>{
  assert.deepEqual(items(view({...parseLayout(null),flat:true}),'flat'),spaces.map(s=>s.id))
  const status=workspaceStatus(['working','waiting','error','waiting','quiet','other'].map(status=>({space:'a',status}))).get('a')
  assert.equal(status.get('waiting'),2)
  assert.equal(status.get('working'),1)
  assert.equal(status.get('quiet'),1)
  assert.equal(status.get('error'),1)
  assert.equal(status.get('done'),undefined)
  assert.equal(status.get('unknown'),1)
})
