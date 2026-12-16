import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {readFileSync} from 'node:fs'
import {readDocument,editable} from '../src/teamDocument.ts'
import {canShare,createProjectRuns,planProject,returning} from '../src/projectRun.ts'
import {accountVerified,confirmedAttempt,modelMatches,plannerTeam,unsafeTransfer} from '../src/plannerReview.ts'

const source='agent:project:'+'a'.repeat(32)
const doc=lang=>readDocument(readFileSync('templates/teams/canvas/opus-astra/v1.'+lang+'.json','utf8'))
const now=Date.now()
const ctx={profile:{v:1,language:'en',axis:'topic',priority:'balanced',byTask:{}},now,rows:[],catalog:null,
  availability:{checkedAt:now,installed:['ollama'],tags:['qwen3-coder:30b'],auth:{}},priority:'local'}
const build=(lang='en')=>{
  const {goal,parts}=doc(lang)
  return planProject(source,goal,parts,'work',{...ctx,targets:parts.map(()=>({provider:'ollama',model:'qwen3-coder:30b',effort:''}))})
}
function fixture(verify=async()=>true){
  const runs=createProjectRuns(),jobs=[],plan=build()
  runs.launch(plan,{verify,start(step,req,slot,back){
    let resolve
    const done=new Promise(f=>resolve=f)
    const id='managed:'+slot.split(':').at(-1)
    const token=String(jobs.length+1).padStart(32,'0')
    const reply=(text,state='replied')=>resolve({state,text})
    jobs.push({req,slot,back,reply})
    return {id,token,done,stop:()=>reply('','stopped')}
  }})
  return {jobs,runs,get:()=>runs.read().get(source),control:runs.control(source)}
}
for(const lang of ['en','zh-CN'])test('planner team defaults to four unpinned roles and mandatory review · '+lang,()=>{
  const team=editable(doc(lang)),plan=build(lang)
  assert.deepEqual(team.targets,[null,null,null,null])
  assert.deepEqual(team.parts.map(p=>p.after),[[],['p1'],['p1'],['p1']])
  assert.ok(plannerTeam(team.parts))
  assert.equal(plan.plannerReview,true)
  assert.equal(plan.reviewSharing,true)
  for(const s of plan.steps)assert.match(s.prompt,/Do not run tools/)
  assert.match(plan.steps[0].prompt,/goal, constraints, three deliverables and an acceptance checklist/)
  for(const p of team.parts)assert.ok(plan.steps[0].prompt.includes(p.acceptance))
  for(const patch of [{reviewSharing:false},{steps:plan.steps.map(s=>({...s,reuse:{id:'old'}}))},
    {steps:plan.steps.map(s=>({...s,prompt:'DB_PASSWORD=DEMO'}))}]){
    assert.throws(()=>createProjectRuns().launch({...plan,...patch},{}))
  }
})
test('receipts match the whole attempt, not a short ID, a title, or another turn',()=>{
  const stamp={round:'d'.repeat(32),role:'work',size:4,after:[1]}
  const a={source:source+':p2',target:'agent:managed:'+'c'.repeat(32),token:'b'.repeat(32),harness:'codex',stamp}
  const r={...a,project:stamp,steps:['Queued','Submitted','Replied'].map(state=>({at:now,state}))}
  assert.ok(confirmedAttempt([r],a))
  for(const rows of [[],[r,r],...[{source:source+':p3'},{harness:'claude'},{target:a.target+'0'},{recovered:true},
    {token:a.token.slice(0,31)+'0'},{steps:r.steps.slice(0,2)},{project:{...stamp,after:[]}},{project:{...stamp,round:'e'.repeat(32)}}].map(p=>[{...r,...p}])])
    assert.equal(confirmedAttempt(rows,a),false)
})
test('accounts, model version conflicts and common private fields',()=>{
  const step=build().steps[0]
  assert.ok(accountVerified(step))
  step.decision.record.selected='claude'
  assert.equal(accountVerified(step),false)
  step.decision.account={method:'subscription',harness:'claude',identity:'c'.repeat(64)}
  assert.ok(accountVerified(step))
  step.decision.account.identity=undefined
  assert.equal(accountVerified(step),false)
  assert.ok(modelMatches('claude','opus','claude-opus-5-5'))
  assert.equal(modelMatches('claude','opus','claude-sonnet-4'),false)
  assert.equal(modelMatches('codex','sim-a','sim-b'),false)
  for(const value of ['DB_PASSWORD=DEMO','access_token=DEMO','/Users/example/a','Bearer demo_token','\u202E'])assert.ok(unsafeTransfer(value))
  assert.equal(unsafeTransfer('Check token_count and discount: $5'),false)
})
test('approval releases two plus one, excludes replaced text, rechecks reports and never resends',async()=>{
  const {jobs,get,control,runs}=fixture()
  await tick()
  jobs[0].reply('DB_PASSWORD=DEMO')
  await tick()
  const stale=get()
  assert.equal(canShare(stale),false)
  control.share(stale)
  assert.equal(jobs.length,1)
  control.summarize(stale,0,'Reviewed plan')
  const ok=get()
  control.share(stale)
  await tick()
  assert.equal(jobs.length,1)
  control.share(ok);control.share(ok)
  await tick()
  assert.equal(jobs.length,3)
  jobs[2].reply('worker three')
  await tick()
  assert.equal(jobs.length,3)
  jobs[1].reply('worker two')
  await tick()
  assert.equal(jobs.length,4)
  for(const j of jobs.slice(1)){
    assert.match(j.req.prompt,/Reviewed plan/)
    assert.doesNotMatch(j.req.prompt,/DEMO|worker three/)
  }
  jobs[3].reply('access_token=DEMO')
  await tick()
  assert.ok(returning(get()))
  assert.equal(canShare(get()),false)
  control.summarize(get(),3,'Predictions only')
  const shared=get()
  const bad={error:'No report'}
  runs.report(source,3,shared.steps[3].result,undefined,bad)
  control.share(shared)
  assert.equal(canShare(get()),false)
  runs.report(source,3,shared.steps[3].result,bad,undefined)
  const last=get()
  assert.equal(canShare(last),true)
  control.share(last);control.share(last)
  await tick()
  assert.equal(jobs.length,5)
  const back=jobs[4]
  assert.equal(back.slot,jobs[0].slot)
  assert.ok(back.back)
  assert.equal(last.transfers[0].prompt,back.req.prompt)
  assert.match(back.req.prompt,/Reviewed plan[\s\S]*worker two[\s\S]*worker three[\s\S]*Predictions only/)
  assert.doesNotMatch(back.req.prompt,/DEMO/)
  assert.match(back.req.prompt,/test outcome as unverified/)
  back.reply('Needs evidence')
  await tick()
  assert.equal(get().assessment.result.text,'Needs evidence')
  assert.equal(get().phase,'review')
  assert.equal(get().steps.length,4)
  control.share(last)
  await tick()
  assert.equal(jobs.length,5)
})
for(const mode of ['stop','pause','stale','missing','failed'])test('no unattended return after '+mode,async()=>{
  let release
  const {jobs,get,control}=fixture(async(_,back)=>!back||new Promise(r=>release=r))
  await tick()
  jobs[0].reply('Plan')
  await tick()
  control.share(get())
  await tick()
  jobs[2].reply('Draft')
  jobs[1].reply(mode==='missing'?' ':'Answer',mode==='failed'?'notSent':'replied')
  await tick()
  if(['missing','failed'].includes(mode)){
    assert.equal(get().phase,'interrupted')
    assert.equal(jobs.length,3)
    assert.equal(get().steps[3].state,'held')
    return
  }
  jobs[3].reply('Tests proposed')
  await tick()
  const last=get()
  control.share(last)
  if(mode==='stop')control.stop()
  if(mode==='pause')control.pause()
  release(mode!=='stale')
  await tick()
  if(mode==='pause'){
    assert.equal(get().phase,'paused')
    control.resume()
    control.share(last)
    assert.ok(returning(get()))
  }else assert.equal(get().phase,'interrupted')
  assert.equal(jobs.length,4)
})
