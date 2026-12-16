import test from 'node:test'
import assert from 'node:assert/strict'
import { sampleTeam } from '../src/agentTeam.ts'
import { planProject } from '../src/projectRun.ts'
import { makeRuntime, asAgent, forwardLinks } from '../src/runtime.ts'
import { findManaged } from '../src/managedLibrary.ts'

const source='agent:project:'+'b'.repeat(32)
const now=Date.now()
const harness={id:'ollama',installed:true,supported:true,model:'required',name:'Ollama'}
const config={profile:{v:1,language:'en',axis:'topic',priority:'balanced',byTask:{}},now,rows:[],catalog:null,
  availability:{checkedAt:now,installed:['ollama'],tags:['qwen3-coder:30b'],auth:{}},priority:'local'}
const plan=()=>({...planProject(source,'Synthetic design',sampleTeam(false).parts,'work',config),
  group:'g1',task:'Synthetic'})
function fixture(){
  const requests=[]
  const runtime=makeRuntime({turn:async req=>{requests.push(req);return 'Reply'},stop:async()=>{}})
  const launch=(p,id,scope=source)=>{
    const s=p.steps[0]
    return runtime.runPlanned({title:'Role',harness:'ollama',model:s.decision.route.model},harness,
      {...s.decision,prompt:s.prompt},scope+':p1',undefined,{roleNode:id,checked:[],
        stamp:{round:'c'.repeat(32),role:'work',size:4,after:[]}})
  }
  return {runtime,requests,launch}
}
test('roles are a complete DAG with no false receipts, automatic reuse or duplicate slots',async()=>{
  const {runtime:r,requests,launch}=fixture()
  const p=plan(),ids=r.prepareRoles(p,{})
  assert.deepEqual(ids,r.prepareRoles(p,{}))
  assert.equal(new Set(ids).size,4)
  const rows=r.read().map(asAgent)
  assert.deepEqual(rows.map(a=>a.teamWaits),[[],[ids[0]],[ids[0]],[ids[1],ids[2]]])
  assert.deepEqual(rows.map(a=>a.templatePosition.x),[0,1,1,2])
  assert.deepEqual(forwardLinks(r.read(),false),[])
  assert.equal(findManaged(source+':p1','design',r.read(),[],{}).match,null)
  assert.throws(()=>launch(p,ids[1]))
  assert.throws(()=>launch(p,ids[0],'agent:project:'+'d'.repeat(32)))
  assert.equal(requests.length,0)
  const job=launch(p,ids[0])
  assert.equal(job.id,ids[0])
  assert.equal((await job.done).state,'replied')
  assert.throws(()=>launch(p,ids[0]))
  assert.equal(requests.length,1)
  assert.equal(r.releaseRoles(p.group,{}),false)
})
test('unbound roles stay local and changing a pin cannot overwrite a chat or draft',async()=>{
  const {runtime:r,requests}=fixture(),p=plan()
  const pending={...p,steps:p.steps.map(s=>({...s,decision:null}))}
  const ids=r.prepareRoles(pending,{})
  assert.throws(()=>r.act(ids[0],'send','Not allowed'))
  assert.equal(requests.length,0)
  assert.deepEqual(ids,r.prepareRoles(p,{}))
  const draft={['agent:'+ids[3]]:'Keep this'}
  assert.equal(r.releaseRoles(p.group,draft),false)
  assert.throws(()=>r.prepareRoles(pending,draft))
  assert.equal(r.read().filter(v=>!!v.model).length,4)
  r.act(ids[1],'send','Independent question')
  assert.throws(()=>r.prepareRoles(pending,{}))
  assert.equal(r.releaseRoles(p.group,{}),false)
  assert.equal(requests.length,1)
  assert.deepEqual(requests[0].history,[])
})
test('same-name projects never share nodes, and capacity failures publish nothing',()=>{
  const {runtime:r,requests}=fixture(),p=plan()
  const a=r.prepareRoles(p,{})
  const other={...p,group:'g2',source:'agent:project:'+'e'.repeat(32)}
  const b=r.prepareRoles(other,{})
  assert.equal(new Set([...a,...b]).size,8)
  assert.throws(()=>r.prepareRoles({...p,group:'g2'},{}))
  assert.equal(r.releaseRoles(other.group,{}),true)
  assert.deepEqual(r.read().map(t=>t.id),a)
  for(let i=0;i<25;i++)r.create({title:'Other',harness:harness.id,model:'qwen3:8b'},harness)
  const before=r.read()
  assert.throws(()=>r.prepareRoles(other,{}))
  assert.equal(r.read(),before)
  assert.equal(requests.length,0)
})
