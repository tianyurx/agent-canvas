import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveKey, readArchive, saveArchive, resolveSelection, queueState } from '../src/batchActions.ts'
import { nameKey } from '../src/nodeNames.ts'
import { makeRuntime, asAgent } from '../src/runtime.ts'
import { combinedBrief } from '../src/handoffContext.ts'
import { handoffText } from '../src/handoffBrief.ts'

const a={id:'one',sid:'chat',provider:'codex',space:'project',title:'Private title',kind:'local',parent:null}
const b={...a,id:'two',provider:'claude',space:'design'}
const keys=[a,b].map(nameKey)

test('local archive merges stable identities, survives rename and restores only chosen keys',()=>{
  const storage=new Map()
  const api={getItem:key=>storage.get(key)??null,setItem:(k,v)=>storage.set(k,v)}
  saveArchive(api,[keys[0]],true)
  saveArchive(api,keys,true)
  const raw=storage.get(archiveKey)
  assert.ok(!raw.includes(a.title))
  assert.deepEqual([...readArchive(raw)],keys)
  assert.ok(readArchive(raw).has(nameKey({...a,title:'Renamed'})))
  assert.ok(!readArchive(raw).has(nameKey({...a,space:'different'})))
  assert.deepEqual([...saveArchive(api,[keys[1]],false)],[keys[0]])
  storage.set(archiveKey,'[false]')
  assert.throws(()=>saveArchive(api,keys,true))
  assert.equal(storage.get(archiveKey),'[false]')
  assert.throws(()=>saveArchive({getItem:()=>null,setItem(){throw Error('quota')}},keys,true),/quota/)
})

test('selection rejects missing, ambiguous, replaced and reparented agents and external queue controls',()=>{
  assert.deepEqual(resolveSelection([a,b],[b,a]),[a,b])
  for(const agents of [[],[a,a],[{...a,space:b.space}],[{...a,sid:'new'}],[{...a,parent:'p'}],[{...a,kind:'child'}]]){
    assert.deepEqual(resolveSelection([a],agents),[undefined])
  }
  assert.equal(queueState(undefined,[],true),'missing')
  assert.equal(queueState(a,[{id:a.id}],true),'external')
  const managed={...a,sid:'managed:x',id:'managed:x'}
  const paused={id:managed.id,paused:true}
  assert.equal(queueState(managed,[paused],true),'unchanged')
  for(const patch of [{error:'failed'},{stopping:true},{note:{outcome:'running'}}]){
    assert.equal(queueState(managed,[{...paused,...patch}],false),'held')
  }
})

const setup={harness:'codex',title:'Same',model:''}
const harness={id:'codex',name:'Codex',installed:true,model:'optional',supported:true}
const tick=()=>new Promise(resolve=>setImmediate(resolve))
function fixture(guard){
  const calls=[],stops=[]
  const run=makeRuntime({
    turn:req=>new Promise((resolve,reject)=>calls.push({req,resolve,reject})),
    stop:async id=>{stops.push(id)}
  },undefined,undefined,undefined,guard)
  return {calls,stops,run,add:()=>run.create(setup,harness)}
}

test('pause leaves each active turn alone and holds only the next turn until resumed',async()=>{
  const {run,add,calls,stops}=fixture()
  const ids=[add(),add()]
  for(const id of ids){
    run.act(id,'send','first')
    run.act(id,'send','queued')
    const row=run.read().find(row=>row.id===id)
    assert.equal(queueState(asAgent(row),run.read(),true),'ready')
    run.act(id,'pause')
  }
  assert.equal(calls.length,2)
  assert.deepEqual(stops,[])
  for(const row of run.read())assert.equal(asAgent(row).status,'working')
  for(const call of calls)call.resolve('first reply')
  await tick()
  assert.equal(calls.length,2)
  for(const row of run.read()){
    assert.equal(row.queued,1)
    assert.equal(queueState(asAgent(row),run.read(),false),'ready')
    run.act(row.id,'resume')
  }
  assert.deepEqual(calls.slice(2).map(c=>c.req.prompt),['queued','queued'])
  for(const call of calls.slice(2))call.resolve('done')
  await tick()
})

test('combined assignment enforces every source policy before dispatch and reserves both until one receipt',async()=>{
  let deny=true
  const guard={refsFor:k=>[k],routeProblem:refs=>deny&&refs.includes('agent:two')?'Second blocked':''}
  const {run,add,calls}=fixture(guard)
  const id=add(),at=run.read()[0].at
  const send=others=>run.assign(id,'combined','agent:one',at,false,others)
  assert.throws(()=>send(['agent:one']))
  assert.throws(()=>send(['agent:'+id]))
  assert.throws(()=>send(['agent:two']),/Second blocked/)
  assert.throws(()=>run.createChat(setup,harness,'combined','agent:one',['agent:two']),/Second blocked/)
  assert.equal(run.read().length,1)
  assert.equal(run.read()[0].projects,undefined)
  assert.equal(run.journal.read().records.length,0)
  assert.equal(calls.length,0)
  deny=false
  send(['agent:two'])
  assert.equal(calls.length,1)
  assert.equal(calls[0].req.prompt,'combined')
  assert.deepEqual(new Set(run.read()[0].projects),new Set(['agent:one','agent:two']))
  for(const key of ['agent:one','agent:two'])assert.match(run.assignmentIssue(key),/pending/)
  calls[0].resolve('acknowledged')
  await tick()
  assert.equal(run.journal.read().records.length,1)
  assert.equal(run.journal.read().records[0].steps.at(-1).state,'Replied')
  for(const key of ['agent:one','agent:two'])assert.ok(!run.assignmentIssue(key))
})

test('uncertain delivery also blocks the other source and does not retry',async()=>{
  const {run,calls}=fixture()
  run.createChat(setup,harness,'combined','agent:one',['agent:two'])
  calls[0].reject(Error('no receipt'))
  await tick()
  assert.ok(run.assignmentIssue('agent:two'))
  assert.throws(()=>run.createChat(setup,harness,'retry','agent:two'))
  assert.equal(calls.length,1)
})

test('many-to-one briefly quotes each source within the message limit, preserving complete paths only',async()=>{
  const rows=Array.from({length:12},(_,i)=>({agent:{...a,id:String(i)},space:{name:'Project'}}))
  const somePath='/work/plan.md',tooLong='/secret/'+ 'a'.repeat(800)+'.pdf'
  const read=async()=>({body:'Goal\n'.repeat(900),latest:'Reply\n'.repeat(800),files:[{path:somePath},{path:tooLong}],
    selected:[somePath,tooLong],count:2,earlier:['unreviewed'],partial:false,fileLimit:false,shortened:false})
  for(const zh of [false,true]){
    const draft=await combinedBrief(rows,read,zh)
    assert.equal(draft.count,24)
    assert.ok(draft.shortened)
    assert.deepEqual(draft.earlier,[])
    assert.ok(draft.body.includes(somePath))
    assert.ok(!draft.body.includes('/secret/'))
    assert.ok(!draft.latest.includes(somePath))
    for(const body of [draft.body,draft.latest]){
      const message=handoffText(rows[0],body,'Next',zh,rows.length)
      assert.ok(message.length<8000)
      assert.ok(message.includes('A12 · Private title'))
    }
  }
  await assert.rejects(combinedBrief(rows,async row=>{if(row===rows[1])throw Error('Unavailable');return read()},false),/A2 .*Unavailable/)
  let reads=0
  await assert.rejects(combinedBrief(Array(500).fill(rows[0]),async()=>{reads++;return read()},false),/fewer/)
  assert.equal(reads,0)
})
