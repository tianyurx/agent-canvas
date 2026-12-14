import test from 'node:test'
import assert from 'node:assert/strict'
import { journalKey, makeJournal, projectStamp, projectStep, validSource } from '../src/forwardJournal.ts'
import { projectRounds } from '../src/projectNext.ts'
import { makeRuntime } from '../src/runtime.ts'

const id=n=>String(n).repeat(32)
const source='agent:project:'+id(1)+':p1'
const stamp={round:id(2),role:'work',size:3,after:[]}
function storage(){
  let data=null
  return {getItem:()=>data,removeItem:()=>{data=null},setItem:(_,value)=>{data=value}}
}
function send(journal,n,state='Stopped',origin=source,project=stamp){
  const event={token:id(n),source:origin,target:'agent:managed:'+id(n),harness:'claude',at:90}
  journal.record({...event,state:'Queued',project})
  journal.record({...event,state:'Submitted',project:{...stamp,round:id(9)}})
  if(state!=='Submitted')journal.record({...event,state})
  return journal.read().records[0]
}

test('only exact step IDs and valid ordinal dependencies can enter round metadata',()=>{
  for(const key of [source+':p2',source+'\n',source+'0',source.slice(0,-1)+'5','agent:test',source.toUpperCase()]){
    assert.equal(projectStep(key),undefined)
    assert.equal(projectStamp(key,stamp),undefined)
  }
  const third=source.slice(0,-1)+'3'
  for(const patch of [{round:'sensitive'},{round:stamp.round+'\n'},{role:'planner'},{size:2},{size:5},
    {size:3.5},{role:'admin'},{after:[2,2]},{after:['1']},{after:[0]},{after:[3]},{after:Array(1)}]){
    assert.equal(projectStamp(third,{...stamp,...patch}),undefined)
  }
  const disk=storage(),j=makeJournal(disk)
  const withExtras={...stamp,after:[2,1],account:'sensitive',text:'sensitive'}
  send(j,1,'Replied',source)
  j.setEnabled(true)
  const r=send(j,2,'Replied',third,withExtras)
  withExtras.after.length=0
  assert.deepEqual(r.project,{...stamp,after:[1,2]})
  assert(Object.isFrozen(r.project)&&Object.isFrozen(r.project.after))
  assert(!disk.getItem().includes('sensitive'))
  assert.deepEqual(makeJournal(disk).read().records,[r])
  assert.equal(j.canCheckProject(r),false)
  j.setEnabled(false)
  assert.equal(disk.getItem(),null)
})

test('an older writer can keep, prune or erase project history without a second store',()=>{
  const values=new Map()
  const disk={
    getItem:k=>values.get(k)??null, setItem:(k,v)=>values.set(k,v), removeItem:k=>values.delete(k),
  }
  const j=makeJournal(disk)
  j.setEnabled(true)
  const planner=send(j,1,'Replied',source,{round:id(9),role:'planner',size:1,after:[]})
  const worker=send(j,2,'Stopped',source.slice(0,-1)+'3',{...stamp,after:[1,2]})
  const data=JSON.parse(values.get(journalKey))
  const prefix=source.slice(0,-2)
  assert.deepEqual([...values.keys()],[journalKey])
  assert(data.records.every(r=>r.source.startsWith(prefix)&&!('project' in r)))
  assert.equal(data.records[0].source,worker.source+':round1:'+id(2)+':work:3:after12')
  assert.equal(data.records[1].source,planner.source+':round1:'+id(9)+':planner:1:after0')
  // Model the old serializer's field allowlist, including a forget in the old UI.
  const legacy=rows=>disk.setItem(journalKey,JSON.stringify({version:1,records:rows.map(
    ({token,source,target,harness,steps})=>({token,source,target,harness,steps}))}))
  legacy(data.records)
  const restored=makeJournal(disk)
  assert.deepEqual(restored.read().records,[worker,planner])
  assert.equal(restored.canCheckProject(restored.read().records[0]),true)
  assert.equal(restored.canCheckProject(worker),false)
  assert.equal(validSource(data.records[0].source),false)
  send(restored,3,'Stopped',data.records[0].source)
  assert.deepEqual(restored.read().records,[worker,planner])
  legacy(data.records.slice(1))
  assert.deepEqual(makeJournal(disk).read().records,[planner])
  disk.removeItem(journalKey)
  assert.equal(makeJournal(disk).read().enabled,false)
  assert.equal(values.size,0)
})

test('all legal prerequisite subsets survive a storage cycle and a second read is stable',()=>{
  const disk=storage(), j=makeJournal(disk)
  j.setEnabled(true)
  let n=0
  for(let size=1;size<=4;size++)for(let slot=1;slot<=size;slot++){
    for(let mask=0;mask<2**(slot-1);mask++){
      const after=Array.from({length:slot-1},(_,i)=>i+1).filter(i=>mask&(1<<(i-1)))
      const token=(++n).toString(16).padStart(32,'0')
      const event={token,target:'agent:managed:'+token,source:source.slice(0,-1)+slot,at:100,harness:'codex'}
      j.record({...event,state:'Queued',project:{role:'work',round:token,size,after}})
      j.record({...event,state:'Stopped'})
    }
  }
  assert.equal(j.read().records.length,26)
  const original=disk.getItem()
  assert.deepEqual(makeJournal(disk).read().records,j.read().records)
  assert.equal(disk.getItem(),original)
})

test('migrate separate stamps in place and retain interrupted attempts when a suffix is damaged',()=>{
  const disk=storage(),j=makeJournal(null)
  const r=send(j,1,'Submitted')
  const write=entry=>disk.setItem(journalKey,JSON.stringify({version:1,records:[entry]}))
  write(r)
  const migrated=makeJournal(disk).read().records[0]
  assert.deepEqual(migrated.project,r.project)
  assert.equal(migrated.steps.at(-1).state,'Unconfirmed')
  const saved=JSON.parse(disk.getItem()).records[0]
  assert.equal(saved.source,source+':round1:'+stamp.round+':work:3:after0')
  assert(!('project' in saved))
  const invalid=['',':garbage',':'+id(9)+':work:2:after1',':'+id(9)+':planner:2:after0',
    ':'+id(9)+':work:1:after0:extra',':'+id(9)+':work:1:after0\n']
  for(const row of [{...saved,project:stamp},...invalid.map(x=>({...saved,source:source+':round1'+x}))]){
    write(row)
    const next=makeJournal(disk)
    const [attempt]=next.read().records
    assert.equal(attempt.project,undefined)
    assert.equal(attempt.source,source)
    assert.equal(attempt.steps.at(-1).state,'Unconfirmed')
    assert.equal(next.canCheckProject(attempt),true)
    assert.doesNotMatch(disk.getItem(),/round1|garbage|extra/)
  }
})

test('rounds do not cross project boundaries, coalesce conflicting slots or infer missing dependencies',()=>{
  const j=makeJournal(null)
  const first=send(j,1,'Replied')
  const legacy=send(j,2,'Replied',source,null)
  const third=send(j,3,'Replied',source.slice(0,-1)+'3',{...stamp,after:[1,2]})
  const planner=send(j,4,'Replied',source,{...stamp,round:stamp.round.slice(0,-1)+'a',role:'planner',size:1})
  send(j,5,'Replied',source.replace(id(1),id(8)))
  send(j,6,'Replied',source+':p2')
  const groups=()=>projectRounds(j.read().records,id(1))
  assert.deepEqual(groups().map(g=>g.records),[[planner],[first,third],[legacy]])
  assert.equal(groups()[2].stamp,undefined)
  const conflict=send(j,7,'Replied',source)
  assert.equal(groups()[0].stamp,undefined)
  j.forget(conflict.token)
  assert.deepEqual(groups()[1].stamp,{round:stamp.round,role:'work',size:3})
  const other=send(j,8,'Replied',source.slice(0,-1)+'2',{...stamp,size:4})
  assert.equal(groups()[0].stamp,undefined)
  j.forget(other.token)
  j.forget(first.token)
  assert.deepEqual(groups()[1].records,[third])
})

test('forged or malformed metadata cannot turn an uncertain receipt into authorization',()=>{
  const disk=storage(),j=makeJournal(disk)
  j.setEnabled(true)
  const r=send(j,1,'Submitted')
  const foreign=send(j,2,'Stopped','agent:other')
  disk.setItem('',JSON.stringify({version:1,records:[{...r,checked:true,project:{...stamp,after:[3],prompt:'sensitive'}},foreign]}))
  const reload=makeJournal(disk)
  const [lost,external]=reload.read().records
  assert.equal(lost.project,undefined)
  assert.equal(lost.steps.at(-1).state,'Unconfirmed')
  assert.equal(lost.recovered,true)
  assert.equal(reload.canCheckProject(lost),true)
  assert.equal(reload.canCheckProject({...lost}),false)
  assert.equal(reload.canCheckProject(external),false)
  assert.equal(j.canCheckProject(lost),false)
  assert.doesNotMatch(disk.getItem(),/sensitive|checked/)
  reload.forget(lost.token)
  assert.equal(reload.canCheckProject(lost),false)
})

test('only all restored attempts for this exact slot allow a new worker, never a prior target or a live stop',async()=>{
  const disk=storage(),j=makeJournal(disk)
  j.setEnabled(true)
  send(j,1,'Submitted')
  send(j,2,'Stopped',source,null)
  const reload=makeJournal(disk)
  const entries=reload.read().records
  const calls=[]
  const runtime=makeRuntime({turn:async r=>{calls.push(r);throw {delivery:'stopped',message:'Stopped locally'}},stop:async()=>{}},reload)
  const harness={id:'claude',name:'Claude Code',installed:true,supported:true,model:'optional'}
  const setup={harness:'claude',model:'sonnet',title:'New worker'}
  const plan={prompt:'Fresh task',record:{task:'review',selected:'claude',preferred:'claude',reason:'primary',priority:'balanced'},
    route:{model:'sonnet',effort:'medium',level:'standard',reason:'Fixture'},basis:'Routing policy'}
  const start=(checked,reuse)=>runtime.runPlanned(setup,harness,plan,source,reuse,{stamp:{...stamp,round:id(7)},checked})
  assert.throws(()=>start([entries[0]]),/Verify delivery/)
  assert.throws(()=>start(entries.map(r=>({...r}))),/Verify delivery/)
  assert.throws(()=>start(entries,{id:'managed:'+id(1),at:1}),/new agent/)
  assert.equal(calls.length,0)
  const job=start(entries)
  assert.equal((await job.done).state,'stopped')
  assert.equal(calls[0].token,job.token)
  assert.deepEqual(calls[0].history,[])
  for(const key of ['checked','project','stamp','round'])assert(!Object.hasOwn(calls[0],key))
  const live=reload.read().records[0]
  assert(!reload.canCheckProject(live))
  assert.throws(()=>start([live,...entries]),/Verify prior delivery/)
  reload.clear()
  assert.throws(()=>start([]),/Verify prior delivery/)
  assert.equal(calls.length,1)
})
