import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sampleTeam} from '../src/agentTeam.ts'
import {lockTeam,changeLock,readLocks,withGuidance,matchesLock,dueState,following,cleanRound} from '../src/teamReplay.ts'

const parts=sampleTeam(false).parts
const plan={
  role:'work',source:'agent:project:'+'a'.repeat(32),objective:'Fixed inputs',preference:null,reviewSharing:true,
  taskRevision:'revision',scope:'private-scope',steps:parts.map((piece,i)=>({
    piece,prompt:'Fixed role '+i,roleNode:'temporary-node-'+i,reported:'claude-sonnet-4',
    decision:{record:{selected:'claude'},route:{model:'sonnet',effort:'medium'},account:{label:'personal-account'}},
    state:'replied',runner:'origin',receipt:'receipt-abc',result:{text:'no-copy'}
  }))
}
const notes={context:'All roles see these units.',roles:parts.map((_,i)=>i?
  {skill:'',method:''}:{skill:'define-goal',method:'Fix the dates'})}
async function entry(){return {edition:await lockTeam(plan,'My fixed team',structuredClone(notes)),schedule:null}}

test('local locked edition includes pins and user guidance only, without live state or authorization',async()=>{
  const {edition:e}=await entry()
  const raw=JSON.stringify(e)
  assert.doesNotMatch(raw,/personal-account|private-scope|temporary-node|receipt-abc|no-copy|revision/)
  assert.equal(e.reported[0],'claude-sonnet-4')
  const initial=withGuidance(e.base[0],e.guidance,0)
  assert.match(initial,/define-goal.*\n.*\nFix the dates/)
  assert.doesNotMatch(withGuidance(e.base[1],e.guidance,1),/define-goal|Fix the dates/)
  const fresh={...plan,steps:plan.steps.map((s,i)=>({...s,basePrompt:s.prompt,prompt:withGuidance(s.prompt,e.guidance,i)}))}
  assert.ok(matchesLock(e,fresh))
  const copy=await lockTeam(fresh,'Another version',e.guidance)
  assert.equal(withGuidance(copy.base[0],copy.guidance,0),initial)
  assert.notEqual(copy.id,e.id)
  for(const mutate of [
    p=>p.steps[0].decision.route.effort='high',p=>p.steps[1].decision.route.model='opus',
    p=>p.steps[0].prompt+=' drift',p=>p.source+='2',p=>p.steps[1].piece.after=[],
    p=>p.reviewSharing=false,p=>p.objective='Changed'
  ]){
    const next=structuredClone(fresh);mutate(next);assert.equal(matchesLock(e,next),false)
  }
})
test('same name can be locked twice, versions are immutable and stale changes cannot overwrite later ones',async()=>{
  const a=await entry(),b=await entry()
  const rows=changeLock([a],undefined,b)
  assert.equal(rows.length,2)
  const next={...b,schedule:{timing:{cadence:'daily',day:1,time:'09:00'},zone:'UTC',last:0}}
  const updated=changeLock(rows,b,next)
  assert.throws(()=>changeLock(updated,b))
  assert.throws(()=>changeLock(rows,a,{...a,edition:{...a.edition,objective:'different'}}))
  assert.deepEqual(changeLock(updated,next),[a])
  assert.throws(()=>readLocks([a,a]))
})
test('reject secrets, model fallback, unrecognized skill, unsafe times, injected authority and cycles',async()=>{
  const a=await entry()
  for(const mutate of [
    r=>r.edition.guidance.context='Bearer dummy_token_example',
    r=>r.edition.team.targets[0]=null,r=>r.edition.guidance.roles[0].skill='other',
    r=>r.schedule={timing:{cadence:'daily',time:'25:12',day:1},last:0,zone:'UTC'},
    r=>r.approved=true,r=>r.edition.team.parts[0].after=['p2'],r=>r.edition.base[1]='',
    r=>r.edition.guidance.roles[0].method='x'.repeat(601)
  ]){
    const next=structuredClone(a);mutate(next);assert.throws(()=>readLocks([next]))
  }
})
test('local rule skips late dates, duplicates and timezone changes and respects weekdays and weekly',()=>{
  const t=(day,hour=9,min=0)=>new Date(2026,11,day,hour,min).getTime()
  const s={timing:{cadence:'daily',time:'09:00',day:1},zone:'UTC',last:0}
  assert.equal(following(s,t(18)),t(19))
  assert.equal(dueState(s,t(19),t(19,8),'UTC'),'wait')
  assert.equal(dueState(s,t(19),t(19),'UTC'),'run')
  assert.equal(dueState(s,t(19),t(19,9,5),'UTC'),'skip')
  assert.equal(dueState(s,t(19),t(19),'America/New_York'),'hold')
  s.last=t(19)
  assert.equal(dueState(s,t(19),t(19),'UTC'),'hold')
  s.last=t(18);s.timing.cadence='weekdays'
  assert.equal(following(s,t(18)),t(21))
  s.timing.cadence='weekly'
  assert.equal(following(s,t(21)),t(28))
})
test('only confirmed completed results may precede a repeat',()=>{
  assert.ok(cleanRound())
  const run={...plan,phase:'review',reports:new Map()}
  assert.ok(cleanRound(run))
  for(const phase of ['paused','checking','sharing','active','interrupted'])assert.ok(!cleanRound({...run,phase}))
  assert.ok(!cleanRound({...run,plannerReview:true}))
  assert.ok(!cleanRound({...run,steps:[{state:'replied',rating:'rework'}]}))
})
test('reviewed text can be locked and replaced, pictures and altered prompts cannot',async()=>{
  const {materialText,replaceMaterials,lockedPrompt}=await import('../src/teamReplay.ts')
  const first=parts[0].id,materials=[{id:'papers',name:'Papers.txt',text:'Synthetic A\nSynthetic B',roles:[first]}]
  const filed={...plan,materials,steps:plan.steps.map((s,i)=>i?s:{...s,basePrompt:s.prompt,attachmentIds:['papers'],prompt:s.prompt+materialText(materials,first)})}
  await assert.rejects(lockTeam({...filed,materials:undefined},'No text',structuredClone(notes)))
  await assert.rejects(lockTeam({...filed,steps:filed.steps.map(s=>({...s,images:s.attachmentIds?[{}]:undefined}))},'Picture',structuredClone(notes)))
  await assert.rejects(lockTeam({...filed,materials:[{...materials[0],text:'Never reviewed'}]},'Changed',structuredClone(notes)))
  const e=await lockTeam(filed,'With papers',structuredClone(notes),false)
  assert.equal(e.team.reviewSharing,false)
  const fresh={...plan,reviewSharing:false,steps:plan.steps.map((s,i)=>({...s,prompt:lockedPrompt(e,i)}))}
  assert.ok(matchesLock(e,fresh))
  const next=replaceMaterials(e,{papers:'Synthetic C'})
  assert.notEqual(next.id,e.id)
  assert.equal(e.materials[0].text,'Synthetic A\nSynthetic B')
  assert.equal(matchesLock(next,fresh),false)
  for(const text of ['',' ','x'.repeat(5401),'password=hunter2hunter2'])assert.throws(()=>replaceMaterials(e,{papers:text}),text)
  assert.throws(()=>readLocks([{schedule:null,edition:{...e,materials:[{...e.materials[0],roles:['p9']}]}}]))
})
