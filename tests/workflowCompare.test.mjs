import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {advise,attempts,createNotes,emptyNotes,exportRows,summarize} from '../src/workflowCompare.ts'

const workflow=JSON.parse(readFileSync(new URL('./fixtures/workflows.json',import.meta.url))).base
const revision={id:'w',revision:1,savedAt:1,by:'canvas',note:'',workflow}
const role=(provider,costUsd,rating='')=>({id:'reader',title:'Reader',state:'replied',text:'Private reply',provider,model:'m',effort:'',seconds:60,input:1,output:1,costUsd,estimate:false,rating})
let n=0
const run=(provider,job,costUsd,result='accepted',more={})=>({id:'run-'+ ++n,workflow:'w',revision:1,requestedAt:Date.UTC(2026,11,1+n,12),updatedAt:1,by:'canvas',
  state:result==='accepted'?'done':result==='failed'?'interrupted':'review',inputs:{evidence:'Secret '+job},share:false,task:'t',note:'',
  roles:[role(provider,costUsd,result==='pending'||result==='failed'?'':result)],...more})
const rows=(runs,notes=emptyNotes(),history=[])=>attempts(revision,history,runs,notes)
const first=[run('claude','1',3),run('claude','2',3),run('claude','3',3)]
const second=[run('codex','1',1),run('codex','2',1,'rework'),run('codex','3',2,'failed')]

test('cost per accepted result includes rework and failures',()=>{
  const one=summarize(rows([run('claude','1',1,'rework'),run('claude','1',2),run('claude','2',3)]))[0]
  assert.deepEqual([one.due,one.accepted,one.tries,one.known,one.perAccepted],[2,2,3,6,3])
})
test('the cheaper attempt loses when fewer results pass',()=>{
  const r=rows([...first,...second]),[a,b]=summarize(r),tip=advise(r)
  assert.deepEqual([a.known,a.accepted,a.perAccepted],[9,3,3])
  assert.deepEqual([b.known,b.accepted,b.perAccepted,b.rework,b.failed],[4,1,4,1,1])
  assert.equal(tip.kind,'better')
  assert.equal(tip.pick.name,'Claude Code m')
  assert.equal(tip.cheaperPerTry,true)
  assert.equal(tip.lowerRate,false)
})
test('an unknown cost removes the ranking but keeps what is known',()=>{
  const r=rows([...first,second[0],second[1],run('codex','3',null,'failed')])
  assert.equal(advise(r).kind,'cost-gap')
  const b=summarize(r)[1]
  assert.deepEqual([b.known,b.gaps,b.perAccepted,b.perTry],[2,1,null,null])
})
test('nothing accepted shows zero and the spend',()=>{
  const bad=['1','2','3'].map(j=>run('codex',j,1,'rework')),s=summarize(rows(bad))[0]
  assert.deepEqual([s.accepted,s.known,s.perAccepted],[0,3,null])
  assert.equal(advise(rows([...bad,...['1','2','3'].map(j=>run('claude',j,1,'rework'))])).kind,'no-accepted')
  assert.equal(advise(rows([...bad,...first])).pick.name,'Claude Code m')
})
test('small or unequal samples give facts, not advice',()=>{
  assert.equal(advise(rows(first)).kind,'none')
  assert.equal(advise(rows([...first,second[0]])).kind,'few')
  assert.equal(advise(rows([...first,...['1','2','9'].map(j=>run('codex',j,1))])).kind,'different-work')
  assert.equal(advise(rows([...first,...['1','2','3'].map(j=>run('codex',j,3))])).kind,'tie')
})
test('unjudged, cancelled and other methods stay out',()=>{
  const changed={...revision,revision:2,workflow:{...workflow,goal:'Another goal'}}
  const renamed={...revision,revision:3,workflow:{...workflow,title:'New name',description:'x'}}
  const r=rows([first[0],run('claude','4',5,'pending'),run('claude','5',5,'failed',{roles:[]}),run('claude','6',5,'accepted',{revision:2}),
    run('claude','7',5,'accepted',{revision:3}),run('claude','8',5,'accepted',{state:'declined'})],emptyNotes(),[changed,renamed])
  const s=summarize(r)[0]
  assert.deepEqual([s.tries,s.pending,s.known],[2,1,8])
})
test('a local model costs nothing and its time is kept apart from people',()=>{
  const r=run('ollama','1',null),s=summarize(rows([r],{...emptyNotes(),people:{[r.id]:12}}))[0]
  assert.deepEqual([s.known,s.gaps,s.perAccepted,s.seconds,s.people],[0,0,0,60,12])
  assert.equal(summarize(rows([r,first[0]],{...emptyNotes(),people:{}}))[0].people,null)
})
const manual={id:'m1',day:'2026-12-15',tool:'Claude Code (native)'.replace(/[()]/g,''),job:'Day 15',outcome:'accepted',costUsd:null,minutes:30,people:20}
test('the export leaves out material, replies and accounts',()=>{
  const r=rows([...first,...second],{...emptyNotes(),manual:[manual]}),csv=exportRows(r,'S-01')
  assert.doesNotMatch(csv,/Secret|Private|evidence|account|\/Users/)
  const lines=csv.trim().split('\n')
  assert.equal(lines.length,8)
  assert.match(csv,/S-01,2026-12-15,Claude Code native,entered by hand,m1,\d,accepted,,no,1,30,20/)
  for(const bad of ['','Jane Doe','a@b.c','=1'])assert.throws(()=>exportRows(r,bad),bad)
})
test('hand entries are checked and survive a restart',()=>{
  const m=new Map(),disk={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)},notes=createNotes(()=>disk)
  notes.change('w',n=>({...n,seller:'S-01',manual:[manual]}))
  assert.deepEqual(createNotes(()=>disk).read().get('w').manual,[manual])
  for(const bad of [{costUsd:-1},{tool:'=cmd'},{day:'soon'},{people:NaN},{extra:1}])
    assert.throws(()=>notes.change('w',n=>({...n,manual:[{...manual,...bad}]})),JSON.stringify(bad))
  notes.remove('w');assert.equal(createNotes(()=>disk).read().size,0)
})
test('measured tokens are averaged per attempt and never guessed',()=>{
  const row=(id,tokens)=>({id,at:1,plan:'p',planName:'p',origin:'canvas',job:id,outcome:'accepted',costUsd:0,estimated:false,gaps:1,seconds:null,people:null,tokens})
  assert.equal(summarize([row('a',100),row('b',300)])[0].tokens,200)
  assert.equal(summarize([row('a',100),row('b',null)])[0].tokens,null)
  assert.equal(summarize([row('a',100)])[0].perAccepted,null)
})
