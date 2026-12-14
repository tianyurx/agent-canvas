import assert from 'node:assert/strict'
import test from 'node:test'
import { demoSnapshot } from '../src/demo.ts'
import { nextTasks } from '../src/nextTasks.ts'
import { guardProjectSessions, projectWorkers, projectNext, projectReceipts, projectSource } from '../src/projectNext.ts'
import { validSource } from '../src/forwardJournal.ts'
import { workbenches } from '../src/workbenches.ts'

const id=n=>String(n).repeat(32)
const artifact='artifact:'+id(8)
const standalone={id:id(1),name:'Export',goal:'',refs:[]}
const ref={repository:'github:source',branch:'Release'}
const task={...standalone,id:id(2),goal:'Deliver a sample CSV',refs:[ref]}
const space={...ref,id:'one',source:'Conductor',project:'Export',name:'Export'}
const agent={id:'root',sid:'s',space:'one',parent:null,status:'idle',kind:'session',provider:'Codex',
  updated:1,title:'Export',model:'demo',history:false,linked:true}
const child={...agent,id:'child',sid:'ss',parent:'root',status:'working',kind:'child'}
const source=projectSource(task.id)
const receipt=(state,key=source+':first')=>({source:key,token:id(3),target:'agent:managed:'+id(4),
  harness:'claude',steps:[{state,at:2}]})
function input({tasks=[task],spaces=[space],agents=[agent],records=[],handoffs=[],artifacts=[],relations=[]}={}){
  return {tasks,rows:nextTasks({spaces,agents,handoffs,relations,forwards:records,now:100}),
    boards:workbenches(spaces,tasks).boards,records,artifacts:new Set(artifacts)}
}
const pick=options=>projectNext(input(options))[0]

test('all saved projects, including branchless ones, have stable identity and action-first order',()=>{
  const other={...standalone,id:id(7),goal:'Another title match'}
  const done={...other,id:id(5),done:true}
  const tasks=[other,done,task,standalone]
  const result=projectNext(input({tasks,agents:[{...agent,status:'waiting'}]}))
  assert.deepEqual(result.map(r=>r.task.id),[standalone.id,other.id,task.id,done.id])
  assert.deepEqual(result.map(r=>r.category),['continue','continue','attention','done'])
  assert.deepEqual(result.map(r=>r.assignable),[true,true,false,false])
  assert.deepEqual(result[0].related,[])
  assert.deepEqual(result[2].related,['agent:root'])
  assert.equal(result[2].source,'agent:project:'+task.id)
  assert(validSource(result[2].source+':first'))
  assert.deepEqual(projectNext(input({tasks:[...tasks].reverse(),agents:[{...agent,status:'waiting'}]})),result)
  assert.equal(pick({tasks:[standalone],spaces:[],agents:[]}).assignable,true)
  assert.equal(pick({tasks:[task],agents:[]}).assignable,true)
  assert.equal(pick({tasks:[{...task,goal:undefined}]}).assignable,true)
  assert.deepEqual(projectNext(input({tasks:[]})),[])
})

test('only exact repository and case-sensitive branch pairs identify context',()=>{
  for(const patch of [{branch:'release'},{repository:'github:other'},{source:'local'}]){
    const wrong={...space,...patch,id:'two'}
    const item=pick({spaces:[space,wrong],agents:[agent,{...agent,id:'another',sid:'new',space:'two',status:'working'}]})
    assert.equal(item.assignable,true)
    assert.deepEqual(item.related,['agent:root'])
    assert.equal(pick({spaces:[wrong],agents:[]}).assignable,false)
  }
  const shared={...task,id:id(3)}
  for(const row of projectNext(input({tasks:[task,shared]}))){
    assert.equal(row.assignable,false)
    assert.match(row.title,/shared/)
    assert.deepEqual(row.related,[])
  }
  const otherBranch={...ref,branch:'stable'}
  const overlap=input({tasks:[task,{...shared,refs:[otherBranch]}],spaces:[space,{...space,...otherBranch}],agents:[]})
  assert(projectNext(overlap).every(r=>!r.assignable&&!r.related.length))
  const together=[{...standalone,outputs:[artifact]},{...task,outputs:[artifact]}]
  assert(projectNext(input({tasks:together,artifacts:[artifact]})).every(r=>r.assignable))
  assert(projectNext(input({tasks:together})).every(r=>!r.assignable))
  const workspace2={...space,id:'two'}
  const other={...agent,id:'peer',space:'two',sid:'other',status:'working'}
  assert.equal(pick({spaces:[space,workspace2],agents:[agent,other]}).assignable,false)
})

test('stale links and duplicate or malformed identities prevent suggestion',()=>{
  for(const row of [pick({tasks:[task,task]}),pick({tasks:[{...task,id:'bad'}]}),pick({agents:[agent,{...agent,sid:'duplicate'}]}),
    pick({agents:[{...agent,sid:''}]}),pick({tasks:[{...task,refs:[ref,ref]}]})]){
    assert.equal(row.assignable,false)
  }
  const base=input()
  assert.equal(projectNext({...base,boards:new Map()})[0].assignable,false)
  for(const edit of [{id:id(4)},{name:'Changed'},{refs:[]},{kind:'repository'},{members:new Set()},{missing:1}]){
    const boards=new Map([[task.id,{...base.boards.get(task.id),...edit}]])
    assert.equal(projectNext({...base,boards})[0].assignable,false)
  }
  assert.equal(projectNext({...base,rows:[...base.rows,...base.rows]})[0].assignable,false)
})

test('branch activity is a caution signal and never permission to run on a session',()=>{
  for(const status of ['working','error','waiting','done','unknown']){
    assert.equal(pick({agents:[{...agent,status}]}).assignable,false)
  }
  for(const status of ['quiet','recent']){
    const item=pick({agents:[{...agent,kind:'local',status}]})
    assert.equal(item.assignable,false)
    assert.match(item.title,/inactivity/)
  }
  assert.equal(pick({agents:[agent,child]}).category,'running')
  const grandchild={...child,id:'grandchild',sid:'sss',parent:'child',space:'other'}
  assert.equal(pick({spaces:[space,{...space,id:'other',branch:'Other'}],agents:[
    grandchild,{...child,status:'done'},agent,
  ]}).assignable,false)
  assert.equal(pick({handoffs:[{token:id(7),source:'root',target:'other',posted:2,replied:null,at:1}]}).assignable,false)
  assert.equal(pick({relations:[{kind:'import',source:'agent:other',target:'agent:root',at:2,count:1,
    importTurn:{id:'turn',status:'started',at:2,started:2}}]}).assignable,false)
})

test('project receipt namespace is exact, uncertain attempts trump replies and even a reply still needs acceptance',()=>{
  const others=[receipt('Submitted',source+'0'),receipt('Unconfirmed',projectSource(standalone.id)+':first')]
  assert.deepEqual(projectReceipts(others,source),[])
  assert.equal(pick({records:others}).assignable,true)
  for(const state of ['Queued','Submitted','Unconfirmed','Stopped','Replied']){
    for(const key of [source,source+':first',source+':group:second']){
      const row=pick({records:[receipt(state,key),...others]})
      assert.equal(row.assignable,false)
      assert.equal(row.category,state==='Replied'?'attention':['Queued','Submitted'].includes(state)?'running':'review')
    }
  }
  assert.equal(pick({records:[receipt('Replied'),receipt('Unconfirmed',source+':second')]}).category,'review')
  for(const state of ['Not sent','Canceled','Cleared'])assert.equal(pick({records:[receipt(state)]}).assignable,true)
  const base=input()
  for(const row of [receipt('Submitted','agent:root'),{...receipt('Stopped','agent:another'),target:'agent:root'}]){
    assert.equal(projectNext({...base,records:[row]})[0].assignable,false)
  }
})

test('revision follows saved inputs, related evidence and output availability only',()=>{
  const base=pick().version
  assert.equal(pick({records:[receipt('Queued','agent:other')]}).version,base)
  assert.equal(projectNext(input({artifacts:[artifact],tasks:[task,standalone]})).find(r=>r.task.id===task.id).version,base)
  for(const edit of [{name:'New'},{goal:'Different goal'},{outputs:[artifact]},{done:true}]){
    assert.notEqual(pick({tasks:[{...task,...edit}]}).version,base)
  }
  const tasks=[{...task,outputs:[artifact]}]
  assert.notEqual(pick({tasks}).version,pick({tasks,artifacts:[artifact]}).version)
  assert.notEqual(pick({agents:[{...agent,updated:9}]}).version,base)
  assert.notEqual(pick({records:[receipt('Not sent')]}).version,base)
  const records=[receipt('Replied'),receipt('Unconfirmed',source+':other')]
  assert.equal(pick({records}).version,pick({records:[...records].reverse()}).version)
})

test('the demo snapshot holds active branches and suggests the idle branch',()=>{
  const {agents,spaces,relations}=demoSnapshot(true,true,true)
  const tasks=spaces.filter(s=>s.repository).map((s,i)=>({...task,id:id(i+1),refs:[{branch:s.branch,repository:s.repository}]}))
  const result=projectNext(input({tasks,spaces,agents,relations}))
  assert.deepEqual(result.map(row=>[row.task.refs[0].branch,row.assignable]),[
    ['main',true],['feat/export',false],['feat/session-graph',false],
  ])
})

test('project workers follow the most recent assignment and session holds are scoped to explicit links',()=>{
  const work=receipt('Replied')
  const next=receipt('Submitted',projectSource(standalone.id)+':p1')
  assert.deepEqual([...projectWorkers(task.id,[work])],[work.target])
  assert.deepEqual([...projectWorkers(task.id,[next,work])],[])
  assert.deepEqual([...projectWorkers(standalone.id,[next,work])],[work.target])
  assert.deepEqual([...projectWorkers(task.id,[receipt('Replied','agent:elsewhere'),work])],[])
  const view=input(), list=projectNext(view)
  assert.equal(view.rows[0].assignable,true)
  const [held]=guardProjectSessions(view.rows,list,new Set([source]))
  assert.equal(held.prompt,'')
  assert.equal(held.assignable,false)
  assert.notEqual(held.version,view.rows[0].version)
  assert.equal(guardProjectSessions(view.rows,list,new Set([next.source]))[0],view.rows[0])
})

test('incomplete discovery holds linked branches while an independent brief remains available',()=>{
  const result=projectNext({...input({tasks:[task,standalone]}),incomplete:true})
  assert.deepEqual(result.map(r=>[r.task.id,r.assignable]),[[standalone.id,true],[task.id,false]])
  assert.equal(result[1].title,'Check discovery')
})
