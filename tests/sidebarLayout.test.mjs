import test from 'node:test'
import assert from 'node:assert/strict'
import {parseLayout,assignProject,assignSpace,dissolve,move,sidebarBuckets,workspaceStatus} from '../src/sidebarLayout.ts'
import { workbenches } from '../src/workbenches.ts'

const repo='project:111111'
const ws=(id,repository=repo)=>({id,source:'Conductor',name:id,branch:'main',project:'Same name',repository})
const a=ws('one'),b=ws('two'),c=ws('one more','project:222222'),local={name:'Local',source:'codex',id:'local:codex'}
const spaces=[a,b,c,local]
const group='custom:'+'a'.repeat(32),alt='custom:'+'b'.repeat(32)
const state={...parseLayout(null),groups:[{id:group,name:'One'},{id:alt,name:'Two'}]}
const view=(s,items=spaces)=>sidebarBuckets(items,workbenches(items,[]).boards,s).buckets
const items=(buckets,id)=>buckets.find(b=>b.id===id)?.spaces.map(s=>s.id)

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
