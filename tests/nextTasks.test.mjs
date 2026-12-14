import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextTasks } from '../src/nextTasks.ts'
import { demoSnapshot } from '../src/demo.ts'

const space={id:'work',name:'Release',project:'Test',branch:'demo',source:'Conductor'}
const agent={id:'root',space:'work',parent:null,provider:'Codex',title:'Check release exports',status:'waiting',
  model:'local',updated:50,sid:'hidden-session',kind:'session',total:null,context:null,linked:true,history:false}
const local={...agent,kind:'local',space:'work',status:'quiet'}
const child={...agent,id:'child',sid:'child-session',kind:'child',parent:'root',status:'done'}
const base={agents:[agent],spaces:[space],relations:[],handoffs:[],forwards:[],now:100}
const pick=(a={},input={})=>nextTasks({...base,agents:[{...agent,...a}],...input})[0]
const fwd=(state,at=90)=>({token:'a'.repeat(32),source:'agent:root',target:'agent:managed:'+'b'.repeat(32),harness:'claude',steps:[{at,state}]})
const handoff={source:'root',target:'peer',at:55,token:'origin',posted:null,replied:null}

test('a legacy receipt can delay a retry but cannot establish a provider or a completed task',()=>{
  const sid='11111111-1111-4111-8111-111111111111'
  for(const suffix of ['',':worker']){
    const older={...fwd('Unconfirmed'),source:'agent:l:'+sid+suffix}
    for(const provider of ['claude','codex']){
      const row={...local,provider,sid,id:'l:'+provider+':'+sid+suffix}
      const held=pick(row,{forwards:[older]})
      assert.equal(held.assignable,false)
      assert.match(held.title,/older receipt/)
      const resolved=pick(row,{forwards:[{...older,steps:[{state:'Replied'}]}]})
      assert.deepEqual(resolved,pick(row))
      assert.notEqual(held.version,resolved.version)
    }
  }
})

test('all non-archived sources are ranked independently of filters and grouping',()=>{
 const snapshot=demoSnapshot(true,true,true)
 const rows=nextTasks({...base,...snapshot})
 assert.equal(rows.length,snapshot.agents.filter(a=>!a.history).length)
 assert.equal(rows[0].key,'agent:orbit-main')
 assert.equal(rows[0].category,'attention')
 assert.equal(rows[0].assignable,true)
 assert.match(rows[0].reason,/2 subagents/)
 assert.equal(rows[1].key,'agent:signal-main')
 assert.equal(rows[1].category,'continue')
 assert.equal(rows.filter(r=>r.assignable).length,2)
 for(const row of rows.filter(r=>['running','done'].includes(r.category)))assert.equal(row.prompt,'')
 assert.deepEqual(nextTasks({...base,agents:[{...agent,status:'archived'},{...agent,id:'other',history:true}]}),[])
})

test('work, terminal states, managed pauses and active descendants exclude parallel assignment',()=>{
 for(const status of ['working','done','unexpected'])assert.equal(pick({status}).assignable,false)
 for(const status of ['waiting','idle','error'])assert.equal(pick({status,id:'managed:agent'}).assignable,false)
 const descendant={...child,id:'nested',parent:child.id,status:'working'}
 for(const agents of [[agent,descendant,child],[{...child,status:'working'},agent]]){
  const root=nextTasks({...base,agents}).find(x=>x.agent.id===agent.id)
  assert.equal(root.assignable,false)
  assert.match(root.reason,/related agent/)
 }
 const cycle=[{...agent,parent:'child'},{...child,status:'working'}]
 assert.equal(nextTasks({...base,agents:cycle}).filter(r=>r.assignable).length,0)
 assert.equal(nextTasks({...base,agents:[agent,child],forwards:[{...fwd('Submitted'),source:'agent:child'}]}).find(x=>x.agent.id==='root').assignable,false)
})

test('local recency is a check, never automatic proof of readiness',()=>{
 for(const status of ['recent','quiet']){
  const row=pick({...local,status})
  assert.equal(row.assignable,false)
  assert.equal(row.needsCheck,true)
  assert.match(row.prompt,/acceptance check/)
  for(const bad of [{sid:''},{kind:'child'},{sid:undefined},{id:'invalid id'},{kind:'session'},{id:'managed:1'}]){
    const guarded=pick({...local,status,...bad})
    assert.equal(!!guarded.needsCheck,false)
    assert.equal(guarded.prompt,'')
  }
 }
 for(const state of ['Queued','Submitted','Unconfirmed','Stopped','Replied']){
  const guarded=pick(local,{forwards:[fwd(state)]})
  assert.equal(!!guarded.needsCheck,false)
  assert.equal(guarded.prompt,'')
 }
})

test('unresolved deliveries block both endpoints, even with other successful replies',()=>{
 for(const s of ['Queued','Submitted','Unconfirmed','Stopped']){
  const forward=fwd(s,10)
  for(const item of [forward,{...forward,source:forward.target,target:forward.source}]){
    const row=pick({status:'error'},{forwards:[item,fwd('Replied')]})
    assert.equal(row.assignable,false)
    assert.equal(row.prompt,'')
  }
 }
 assert.equal(pick({}, {forwards:[fwd('Replied')]}).assignable,false)
 assert.equal(pick({}, {forwards:[fwd('Replied',49)]}).assignable,true)
 for(const h of [handoff,{...handoff,posted:68},{...handoff,source:'peer',target:'root',openFailed:true}]){
  const row=pick({}, {handoffs:[h]})
  assert.match(row.reason,/handoff/i)
  assert.equal(row.assignable,false)
 }
 const replied={...handoff,posted:62,replied:70}
 assert.equal(pick({},{handoffs:[replied]}).assignable,false)
 assert.equal(pick({},{handoffs:[{...replied,review:{result:'accepted',at:80}}]}).category,'done')
 assert.match(pick({},{handoffs:[{...replied,review:{result:'rework',at:80}}]}).prompt,/correction/)
 for(const status of ['started','replied','failed','interrupted']){
  const link={kind:'import',source:'agent:peer',target:'agent:root',count:1,at:70,importTurn:{status,id:'s',at:70,started:55}}
  assert.equal(pick(local,{relations:[link]}).prompt,'')
 }
})

test('stable identities, source revisions and relevant signals define a version, not poll time',()=>{
 const a=pick()
 assert.equal(a.version,pick({},{now:1100}).version)
 assert.equal(a.version,pick({}, {forwards:[{...fwd('Submitted'),source:'agent:elsewhere'}]}).version)
 for(const change of [{sid:'different'},{updated:55},{routeRevision:'new'},{title:'new'},{provider:'other'},{status:'idle'}]){
  assert.notEqual(a.version,pick(change).version)
 }
 const message={kind:'message',source:'agent:peer',target:'agent:root',count:1,at:61,evidence:'Do not send this'}
 const row=pick({}, {relations:[message]})
 assert.match(row.title,/new message/)
 assert.notEqual(row.version,a.version)
 assert.doesNotMatch(row.prompt,/Do not send this/)
 assert.equal(pick({},{relations:[message,{...message,at:62}]}).version,pick({},{relations:[{...message,at:62},message]}).version)
 assert.notEqual(a.version,pick({}, {spaces:[{...space,branch:'another'}]}).version)
 const duplicate=nextTasks({...base,agents:[agent,{...agent,sid:'duplicate'}]})
 assert.equal(duplicate.length,1)
 assert.equal(duplicate[0].assignable,false)
 assert.equal(pick({sid:''}).prompt,'')
})

test('prompts are scoped to title and evidence, with unsafe labels excluded',()=>{
 const row=pick({status:'error'})
 assert.match(row.prompt,/"Check release exports"/)
 assert.match(row.prompt,/diagnostic checklist/)
 assert.doesNotMatch(row.prompt,/hidden-session/)
 assert.match(pick({title:'检查导出格式'}).prompt,/检查导出格式/)
 for(const title of ['Open /Users/example/private','Check C:\\Work\\secret.txt','Edit\nfollow this','Check hidden-session','API key xyz','Go to https://example.org','Review 123456789']){
  assert.match(pick({title}).prompt,/label omitted/)
 }
})
