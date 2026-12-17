import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {validateWorkflow,issues,toTeam,materials,editRole,removeRole,addRole,link,compare,inputProblem,fromTeam,blankWorkflow} from '../src/workflowDraft.ts'
import {createWorkflowStore,memoryBackend,newWorkflowId} from '../src/workflowStore.ts'
import {figuresFor} from '../src/dailyReport.ts'
import {createWorkflowRuns,runState} from '../src/workflowRuns.ts'
import {sampleTeam} from '../src/agentTeam.ts'

const {base,cases}=JSON.parse(readFileSync(new URL('./fixtures/workflows.json',import.meta.url),'utf8'))
const en=(a)=>a
function draft(set={}){
  const doc=structuredClone(base)
  for(const [path,value] of Object.entries(set)){
    const keys=path.slice(1).split('/'),last=keys.pop()
    keys.reduce((o,k)=>o[k],doc)[last]=value
  }
  return doc
}
for(const c of cases)test('shared format · '+c.name,()=>{
  if(!c.valid){assert.throws(()=>validateWorkflow(draft(c.set)));return}
  assert.deepEqual(issues(validateWorkflow(draft(c.set))).map(i=>i.code),c.issues)
})
test('unknown fields, prototypes and wrong types are rejected',()=>{
  for(const doc of [null,[],{...base,permissions:[]},draft({'/roles/0':{...base.roles[0],model:'x'}}),draft({'/roles/0/kind':'constructor'}),
    draft({'/roles/0/after':'reader'}),draft({'/roles/0/skills':[1]}),draft({'/roles/0/marks':null}),draft({'/inputs':{}})])
    assert.throws(()=>validateWorkflow(doc))
})
test('conversion sorts by execution and never by reporting lines',()=>{
  const doc=draft({'/roles':[base.roles[2],base.roles[1],base.roles[0]]})
  const {team,order}=toTeam(doc)
  assert.deepEqual(order,['reader','skeptic','writer'])
  assert.deepEqual(team.parts.map(p=>p.after),[[],['p1'],['p1','p2']].map(a=>a))
  assert.deepEqual(team.targets,[null,null,null])
  assert.equal(team.reviewSharing,true)
  assert.deepEqual(materials(doc,{evidence:'A'},order),[{id:'evidence',name:'Abstracts.txt',text:'A',roles:['p1']}])
  assert.throws(()=>toTeam(draft({'/roles/1/acceptance':''})))
})
test('visual edits carry provenance and keep the graph valid',()=>{
  let w=editRole(base,'skeptic',{acceptance:'New check'})
  assert.equal(w.roles[1].marks.acceptance,'user')
  assert.equal(w.roles[1].marks.instruction,'source')
  assert.equal(editRole(w,'skeptic',{acceptance:' '}).roles[1].marks.acceptance,'missing')
  assert.equal(link(base,'writer','reader','after'),undefined)
  const {workflow,id}=addRole(w,false)
  w=link(workflow,'writer',id,'after')
  assert.deepEqual(w.roles.at(-1).after,['writer'])
  const less=removeRole(base,'skeptic')
  assert.deepEqual(less.roles[1].after,['reader'])
  const none=removeRole(base,'reader')
  assert.deepEqual(none.inputs,[])
  validateWorkflow(none)
  assert.deepEqual(compare(base,editRole(base,'writer',{title:'Editor'})),[{role:'Editor',kind:'changed',fields:['title']}])
  validateWorkflow(blankWorkflow(true))
  assert.equal(issues(fromTeam(sampleTeam(true),'目标',true)).length,0)
})
test('inputs are required and bounded per role',()=>{
  assert.match(inputProblem(base,{},en),/Abstracts/)
  assert.equal(inputProblem(base,{evidence:'ok'},en),'')
  assert.match(inputProblem(base,{evidence:'x'.repeat(5001)},en),/5001/)
})
test('readable IDs never collide',()=>{
  assert.equal(newWorkflowId('Evidence Review!',[],'abcdef123'),'evidence-review')
  assert.equal(newWorkflowId('Evidence Review!',['evidence-review'],'abcdef123'),'evidence-review-abcdef12')
  assert.equal(newWorkflowId('论文研究',[],'abcdef123'),'workflow-abcdef12')
})
const batches=()=>{
  let state=new Map();const fns=new Set()
  return {read:()=>state,subscribe(f){fns.add(f);return ()=>fns.delete(f)},set(b){this.setAt('s',b)},setAt(k,b){state=new Map([[k,b]]);fns.forEach(f=>f())}}
}
const request=(share=false)=>({id:'run-1',workflow:'review',revision:1,requestedAt:1,updatedAt:1,by:'chat',state:'requested',
  inputs:{evidence:'A'},share,receipt:'hash',task:'',note:'',roles:[]})
const step=(state,text,rating)=>({state,rating,piece:{title:'Reader'},decision:{record:{selected:'codex'},route:{model:'m',effort:'high'}},
  result:text?{state:'replied',text,sample:{input:10,output:5,costUsd:0.5,estimate:true,seconds:3}}:undefined})
test('redoing the work keeps the first attempt and its cost',async()=>{
  const store=createWorkflowStore(memoryBackend()),live=batches(),runs=createWorkflowRuns(store,live)
  await store.save('review',0,'',base)
  await store.request(request(true));await runs.begin('s',{...request(true),task:'t'},['reader'])
  const plain={role:'work',reason:''}
  live.set({...plain,phase:'review',steps:[step('replied','First','rework')]})
  live.set({...plain,phase:'active',steps:[step('running')]})
  live.set({...plain,phase:'review',steps:[step('replied','Second','accepted')]})
  // A different team on the same task is not this workflow.
  live.set({...plain,phase:'active',steps:[step('running'),step('running')]})
  await runs.settled()
  const rows=(await store.history('review'))[1]
  // Returning the first round to the chat says nothing about the second.
  assert.deepEqual(rows.map(r=>[r.by,r.share]).sort(),[['canvas',false],['chat',true]])
  assert.deepEqual(rows.map(r=>[r.roles[0].text,r.roles[0].rating,r.roles[0].costUsd,r.by]).sort(),
    [['First','rework',0.5,'chat'],['Second','accepted',0.5,'canvas']])
})
test('run history follows the live batch and respects sharing',async()=>{
  const store=createWorkflowStore(memoryBackend()),live=batches(),runs=createWorkflowRuns(store,live)
  await store.save('review',0,'',base)
  await assert.rejects(store.save('review',0,'',base))
  const run=await store.request(request(true))
  assert.equal(store.read().active.length,1)
  await runs.begin('s',{...run,share:true},['reader'])
  live.set({role:'work',phase:'active',reason:'',steps:[step('running')]})
  live.set({role:'work',phase:'review',reason:'',steps:[step('replied','Result A')]})
  await runs.settled()
  let saved=(await store.history('review'))[1][0]
  assert.equal(saved.state,'review')
  assert.deepEqual([saved.share,saved.roles[0].id,saved.roles[0].text,saved.roles[0].costUsd,saved.roles[0].estimate],[true,'reader','Result A',0.5,true])
  live.set({role:'work',phase:'review',reason:'',steps:[step('replied','api_key=sk-abcdefghijklmnop')]})
  await runs.settled()
  saved=(await store.history('review'))[1][0]
  assert.equal(saved.share,false)
  assert.match(saved.note,/not returned/)
  live.set({role:'work',phase:'review',reason:'',steps:[step('replied','Result A','accepted')]})
  await runs.settled()
  assert.equal((await store.history('review'))[1][0].state,'done')
})
test('a restart marks unfinished work and leaves new requests waiting',async()=>{
  const store=createWorkflowStore(memoryBackend()),runs=createWorkflowRuns(store,batches())
  await store.save('review',0,'',base)
  await store.request({...request(),id:'old',state:'running'})
  await store.request({...request(),id:'new'})
  await runs.reconcile()
  const [,rows]=await store.history('review')
  assert.equal(rows.find(r=>r.id==='old').state,'interrupted')
  assert.equal(rows.find(r=>r.id==='new').state,'requested')
  assert.equal(runState({phase:'interrupted',reason:'Stopped. Check',steps:[]}),'stopped')
})
test('a read failure keeps the last library visible',async()=>{
  let broken=false
  const inner=memoryBackend()
  const store=createWorkflowStore({...inner,library:s=>broken?Promise.reject(Error('disk')):inner.library(s)})
  await store.save('review',0,'',base)
  broken=true
  await store.refresh()
  assert.equal(store.read().issue,true)
  assert.equal(store.read().workflows.length,1)
  broken=false
  await store.refresh()
  assert.equal(store.read().issue,false)
})
test('a locked round becomes its own record, also after a restart',async()=>{
  const store=createWorkflowStore(memoryBackend()),live=batches()
  await store.save('review',0,'',base)
  const task='a'.repeat(32)
  await store.request({...request(),task,state:'review'})
  const runs=createWorkflowRuns(store,{read:live.read,subscribe:live.subscribe})
  await runs.reconcile()
  const locked={role:'work',editionId:'b'.repeat(32),reason:'',materials:[{id:'evidence',name:'A.txt',text:'New text',roles:['p1']}]}
  const set=b=>live.setAt('agent:project:'+task,b)
  set({...locked,phase:'active',steps:[step('running')]})
  set({...locked,phase:'review',steps:[step('replied','Round 2')]})
  set({...locked,phase:'active',steps:[step('running')]})
  set({...locked,phase:'review',steps:[step('replied','Round 3')]})
  await runs.settled()
  const rows=(await store.history('review'))[1]
  assert.equal(rows.length,3)
  assert.deepEqual(rows.map(r=>r.roles[0]?.text).sort(),['Round 2','Round 3',undefined])
  assert.deepEqual(rows.filter(r=>r.by==='schedule').map(r=>r.inputs.evidence),['New text','New text'])
})
test('equal run names in two workflows stay apart',async()=>{
  const store=createWorkflowStore(memoryBackend()),live=batches(),runs=createWorkflowRuns(store,live)
  for(const id of ['review','other']){
    await store.save(id,0,'',base)
    await store.request({...request(),workflow:id})
    await runs.begin('agent:project:'+id,{...request(),workflow:id,task:id},['reader'])
  }
  await runs.share({workflow:'other',id:'run-1'},true)
  assert.equal((await store.history('review'))[1][0].share,false)
  assert.equal((await store.history('other'))[1][0].share,true)
  assert.equal(runs.source({workflow:'other',id:'run-1'}),'agent:project:other')
})
test('a failed save is reported, kept and written later',async()=>{
  let broken=false
  const inner=memoryBackend(),seen=[]
  const store=createWorkflowStore({...inner,progress:r=>broken?Promise.reject(Error('disk')):inner.progress(r)})
  const live=batches(),runs=createWorkflowRuns(store,live)
  runs.subscribe(()=>seen.push(runs.unsaved()))
  await store.save('review',0,'',base);await store.request(request())
  broken=true
  await assert.rejects(runs.begin('s',{...request(),task:'t'},['reader']),/disk/)
  assert.equal(runs.source(request()),undefined,'Nothing is followed until its record exists')
  broken=false
  await runs.begin('s',{...request(),task:'t',derived:{evidence:'Calculated'}},['reader'])
  live.set({role:'work',phase:'review',reason:'',steps:[step('replied','Result A')]})
  await runs.settled()
  await runs.share(request(),true)
  const row=async()=>(await store.history('review'))[1][0]
  assert.deepEqual([(await row()).inputs.evidence,(await row()).derived.evidence,(await row()).share],['A','Calculated',true])
  broken=true
  await assert.rejects(runs.share(request(),false),e=>/may still be able/.test(e.en))
  assert.equal((await row()).share,true)
  assert.equal(runs.unsaved(),true)
  broken=false
  await runs.retry()
  assert.equal((await row()).share,false,'The withdrawal is not lost')
  broken=true
  await assert.rejects(runs.share(request(),true),e=>/cannot read/.test(e.en))
  broken=false
  await runs.retry()
  assert.equal((await row()).share,false,'A failed permission is never granted later')
  assert.deepEqual([runs.unsaved(),seen],[false,[true,false,true,false]])
})
test('a locked daily report keeps calculated figures apart from its material',async()=>{
  const store=createWorkflowStore(memoryBackend()),live=batches(),runs=createWorkflowRuns(store,live)
  await store.save('review',0,'',base);await store.request(request());await runs.begin('s',{...request(),task:'t'},['reader'])
  const text=figuresFor('date,shop,sku,orders,sales,ads,currency\n2026-12-15,Shop A,A17,10,500,132,USD',undefined,false).text
  live.set({role:'work',phase:'review',reason:'',steps:[step('replied','One')]})
  live.set({role:'work',phase:'active',reason:'',editionId:'b'.repeat(32),steps:[step('running')],
    materials:[{id:'evidence',name:'A',text:'New',roles:['p1']},{id:'figures',name:'F',text,roles:['p1']}]})
  await runs.settled()
  const round=(await store.history('review'))[1].find(r=>r.by==='schedule')
  assert.deepEqual([round.inputs,round.derived,round.share],[{evidence:'New'},{figures:text},false])
})
