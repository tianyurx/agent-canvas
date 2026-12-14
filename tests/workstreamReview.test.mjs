import assert from 'node:assert/strict'
import test from 'node:test'
import { demoSnapshot } from '../src/demo.ts'
import { asksToOrganize, filterStream, focusMembers, initialChoice, workstreamReview } from '../src/workstreamReview.ts'

function data() {
  const s=demoSnapshot(false,false)
  return {...s,allSpaces:s.spaces,handoffs:[],scope:'fixture',tasks:[],allowTasks:true}
}
test('requests review in both languages and does not treat approval, cancellation or a schedule request as grouping',()=>{
  for (const text of ['agent之间关系比较乱 线程比较多','整理协作','优化架构','organise threads','Organize agents','too many workspaces','架构建议'])
    assert.equal(asksToOrganize(text),true,text)
  for (const text of ['yes','整理一下定时任务','不要整理协作','apply groups','pause agents','优化数据库','optimize reagent','organize agent schedules','don’t send messages to agents'])
    assert.equal(asksToOrganize(text),false,text)
})
test('review includes direction, folded leaves and a contact. Selecting one family keeps children and recomputes scope counts',()=>{
  const s=data()
  const [g]=workstreamReview(s).groups
  assert.equal(g.coordinator.id,'atlas-main')
  assert.deepEqual(g.waitsList.map(({from,to})=>[from.id,to.id]),[['signal-main','orbit-main']])
  const c=initialChoice()
  const base={spaces:s.spaces,nodes:s.agents,working:2,waiting:1}
  assert.equal(filterStream(base,undefined),base)
  assert.equal(focusMembers(g,c).size,4)
  assert.equal(focusMembers(g,{...c,all:true}).size,7)
  const filtered=filterStream(base,focusMembers(g,{...c,root:'orbit-main',all:true}))
  assert.equal(filtered.nodes.length,3)
  assert.equal(filtered.waiting,1)
  assert.equal(filtered.working,0)
  assert.deepEqual(filtered.spaces.map(x=>x.id),['orbit'])
})
test('a done leaf with linked work remains eligible, malformed cross-workspace parents cannot hide it',()=>{
  const s=data()
  const review=s=>workstreamReview(s).groups[0]
  for(const kind of ['artifact','forward','wait','message']){
    const relations=[...s.relations,{source:'agent:atlas-review',kind,target:'agent:unseen',count:1}]
    assert.equal(review({...s,relations}).folded.has('atlas-review'),false)
  }
  const h={source:'atlas-review',target:'orbit-csv',posted:null}
  assert.equal(review({...s,handoffs:[h]}).folded.size,1)
  const agents=s.agents.map(a=>a.id==='atlas-review'?{...a,parent:'orbit-main'}:a)
  const disconnected=workstreamReview({...s,agents}).groups.find(g=>g.ids.includes('atlas-review'))
  assert.equal(disconnected.folded.has('atlas-review'),false)
  assert.equal(disconnected.rootsList.some(a=>a.id==='atlas-review'),true)
})
test('review rechecks displayed identities and out-of-scope checkouts while polling noise is harmless',()=>{
  const s=data(),r=workstreamReview(s)
  const checkout={...s.spaces[0],id:'extra'}
  const refreshed=workstreamReview({...s,allSpaces:[...s.spaces,checkout]})
  assert.equal(refreshed.tasks[0].members,4)
  assert.equal(refreshed.layoutRevision,r.layoutRevision)
  assert.notEqual(refreshed.revision,r.revision)
  for (const update of [{title:'renamed'},{sid:'another'},{provider:'other'}])
    assert.notEqual(workstreamReview({...s,agents:[{...s.agents[0],...update},...s.agents.slice(1)]}).revision,r.revision)
  assert.equal(workstreamReview({...s,agents:s.agents.map(a=>({...a,updated:3})).reverse()}).revision,r.revision)
  assert.equal(workstreamReview({...s,allowTasks:false}).tasks.length,0)
  assert.notEqual(workstreamReview({...s,scope:'elsewhere'}).layoutRevision,r.layoutRevision)
})
