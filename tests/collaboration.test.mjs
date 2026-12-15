import assert from 'node:assert/strict'
import test from 'node:test'
import { collaborationEvents, currentWork } from '../src/collaboration.ts'
import { indexNodes } from '../src/relations.ts'
import { projectNext, projectSource, projectWorkers } from '../src/projectNext.ts'
import { workbenches } from '../src/workbenches.ts'
import { nextTasks } from '../src/nextTasks.ts'

const id = n => String(n).repeat(32)
const spaces = ['a','b'].map(branch=>({id:branch,name:'Same',source:'conductor',repository:'github:demo',branch}))
const agent = (name,status,space='a',extra={})=>({id:name,sid:name,title:'Same',status,updated:50,space,...extra})
const agents = [agent('lead','idle'),agent('agent','working'),agent('old','waiting','a',{history:true}),
  agent('archived','archived'),agent('outside','waiting','b'),agent('managed:'+id(3),'error','b')]
const nodes = indexNodes(spaces,agents)
const workspace = {kind:'workspace',id:'a'}
const link = (kind,at,source='agent:lead',target='agent:agent')=>({kind,at,count:1,source,target})
const data = {nodes,relations:[],handoffs:[],sent:[],journal:[]}
const work = currentWork(workspace,nodes,new Set())
const timeline = (patch,scope=workspace)=>collaborationEvents(scope,currentWork(scope,nodes,new Set()),{...data,...patch})
function taskScope(shared=false,journal=[]) {
  const tasks = ['a',shared?'a':'b'].map((branch,i)=>({id:id(i+1),name:'Same',refs:[{branch,repository:'github:demo'}]}))
  const {boards} = workbenches(spaces,tasks)
  const rows = nextTasks({agents,spaces,relations:[],handoffs:[],forwards:journal,now:100})
  const project = projectNext({tasks,boards,rows,artifacts:new Set(),records:journal}).find(p=>p.task.id===id(1))
  return {kind:'task',project,workers:projectWorkers(id(1),journal)}
}

test('historical wait and cancellation calls never change current status or imply delivery',()=>{
  const relations=[link('wait',1),link('cancel',10),link('request',22),{...link('message',15),count:4}]
  const events=timeline({relations})
  assert.deepEqual(events.map(e=>[e.action,e.at,e.count]),[['request',22,1],['message',15,4],['cancel',10,1],['wait',1,1]])
  assert.equal(events[1].evidence.link,relations[3])
  assert.deepEqual(work.attention,[])
  assert.deepEqual(work.sessions.map(a=>a.id),['agent','lead'])
  assert.deepEqual(currentWork(workspace,nodes,new Set(['lead'])).attention.map(a=>a.id),['lead'])
})

test('task and workspace scope require both endpoints, reject shared branches and never match names',()=>{
  const relations=[link('read',4),link('wait',6,'agent:outside'),link('request',8,'agent:lead','agent:missing'),
    link('create',5,'agent:old'),link('fork',7,'agent:archived')]
  const handoffs=[{source:'outside',target:'lead',at:300}]
  for(const scope of [workspace,taskScope()]){
    assert.deepEqual(timeline({relations,handoffs},scope).map(e=>e.action),['read'])
  }
  assert.deepEqual(timeline({relations},taskScope(true)),[])
  assert.deepEqual(timeline({relations},{...taskScope(),workspace:'b'}),[])
  assert.deepEqual(timeline({relations},{kind:'workspace',id:'missing'}),[])
})

test('project receipts follow exact task and step IDs after a worker is reused',()=>{
  const receipt = (n,slot=':p1')=>({source:projectSource(id(n))+slot,token:id(n),target:'agent:managed:'+id(3),
    harness:'codex',steps:[{state:'Queued',at:2},{state:'Submitted',at:4},{state:'Replied',at:10}]})
  const journal=[receipt(2),receipt(1),receipt(1,':p1:unknown')]
  const scope = taskScope(false,journal)
  const events=timeline({journal},scope)
  assert.deepEqual(events.map(e=>e.action),['Replied','Submitted','Queued'])
  assert.ok(events.every(e=>e.evidence.record===journal[1] && e.evidence.step===1))
  assert.ok(!currentWork(scope,nodes,new Set()).keys.has(journal[1].target))
  assert.deepEqual(timeline({journal},workspace),[])
  assert.deepEqual(timeline({journal},{...scope,workspace:'a'}),[])
  assert.ok(currentWork(taskScope(false,[journal[1]]),nodes,new Set()).keys.has(journal[1].target))
})

test('a handoff draft, observed post, reply and review are distinct original events',()=>{
  const draft={source:'lead',target:'agent',at:2,posted:null,replied:null}
  assert.deepEqual(timeline({handoffs:[draft]}).map(e=>e.action),['draft'])
  const record={...draft,posted:4,replied:16,review:{at:33,result:'rework'}}
  const events=timeline({handoffs:[record]})
  assert.deepEqual(events.map(e=>e.action),['rework','Replied','Posted','draft'])
  assert.ok(events.every(e=>e.evidence.record===record))
})

test('missing time, restored state and bounded history never acquire synthetic timestamps',()=>{
  const sent=[{...link('forward',85),count:8,timeline:[{at:85,state:'Posted'}]}]
  const journal=[{source:'agent:lead',target:'agent:agent',recovered:true,
    steps:[{at:42,state:'Submitted'},{at:42,state:'Unconfirmed'}]}]
  const events=timeline({sent,journal,relations:[link('wait',0),link('create',Infinity),link('forward',42)]})
  assert.deepEqual(events.map(e=>e.at),[85,42,0,0,0,0])
  assert.equal(events.find(e=>e.action==='older').count,7)
  assert.ok(events.find(e=>e.action==='Unconfirmed').evidence.recovered)
})

test('a recorded subagent relationship does not duplicate creation or invent a timestamp',()=>{
  const inventory=indexNodes(spaces,[agents[0],agent('agent','quiet','a',{parent:'lead',kind:'child'})])
  const rows=currentWork(workspace,inventory,new Set())
  const events=relations=>collaborationEvents(workspace,rows,{...data,nodes:inventory,relations})
  assert.deepEqual(events([]).map(e=>[e.action,e.at]),[['child',0]])
  assert.deepEqual(events([link('create',25)]).map(e=>e.action),['create'])
})
