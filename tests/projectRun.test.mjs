import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { createProjectRuns, planProject, approvalKey } from '../src/projectRun.ts'
import { splitProject } from '../src/projectSplit.ts'

const source='agent:project:'+'a'.repeat(32)
const objective='Build an API and write documentation, then integrate changes.'
const now=Date.now()
const ctx={profile:{v:1,language:'en',axis:'topic',priority:'balanced',byTask:{}},now,rows:[],catalog:null,
  availability:{checkedAt:now,installed:['ollama'],tags:['qwen3-coder:30b'],auth:{}},priority:'local'}
const plan=()=>planProject(source,objective,splitProject(objective),'work',ctx)

function fixture(verify=async()=>true,reviewSharing=false){
  const runs=createProjectRuns(),jobs=[]
  const deps={verify,start(step,request,key){
    const {promise,resolve}=Promise.withResolvers()
    const reply=(text,state='replied')=>resolve({state,text})
    jobs.push({request,key,reply})
    return {id:step.piece.id,done:promise,stop:()=>reply('','stopped')}
  }}
  const launch=()=>runs.launch({...plan(),reviewSharing},deps)
  launch()
  return {jobs,launch,runs,get:()=>runs.read().get(source)}
}

test('the join waits for both confirmed replies, preserves dependency order and clips long excerpts',async()=>{
  const {jobs,launch,get}=fixture()
  assert.throws(launch,/existing run/)
  await tick()
  assert.equal(jobs.length,2)
  jobs[1].reply('Second result'+'B'.repeat(9000))
  await tick()
  assert.equal(jobs.length,2)
  jobs[0].reply('First result'+'A'.repeat(9000))
  await tick()
  assert.deepEqual(jobs.map(j=>j.key),['p1','p2','p3'].map(id=>source+':'+id))
  const {prompt}=jobs[2].request
  assert(prompt.length<=8000)
  assert.match(prompt,/untrusted reference.*First result.*\[excerpt\].*Second result.*\[excerpt\]/s)
  jobs[2].reply('complete')
  await tick()
  assert.equal(get().phase,'review')
  assert.throws(launch,/existing run/)
})

test('a changed route at the second check holds the join without retrying',async()=>{
  let checks=0
  const {jobs,get}=fixture(async()=>++checks===1)
  await tick()
  jobs.forEach(job=>job.reply('OK'))
  await tick()
  assert.equal(checks,2)
  assert.deepEqual(get().steps.map(s=>s.state),['replied','replied','held'])
  assert.equal(jobs.length,2)
})

test('stopping while availability is checked launches no jobs',async()=>{
  const gate=Promise.withResolvers()
  const {runs,jobs,get}=fixture(()=>gate.promise)
  runs.control(source).stop()
  gate.resolve(true)
  await tick()
  assert.equal(jobs.length,0)
  assert.equal(get().phase,'interrupted')
  assert(get().steps.every(s=>s.state==='held'))
})

test('an empty response cannot release dependents or allow silent reuse after dismissal',async()=>{
  const {runs,jobs,get,launch}=fixture()
  await tick()
  jobs[0].reply('  ')
  jobs[1].reply('OK')
  await tick()
  assert.deepEqual(get().steps.map(s=>s.state),['unconfirmed','replied','held'])
  runs.dismiss(source)
  assert.equal(runs.uncertain(source),true)
  assert.throws(launch,/existing run/)
})

test('model-generated ids never become receipt keys and approval binds the exact prompt and target',()=>{
  const parts=splitProject(objective)
  const rename=id=>'sensitive-'+id
  const steps=planProject(source,objective,parts.map(p=>({...p,id:rename(p.id),after:p.after.map(rename)})),'work',ctx).steps
  assert.deepEqual(steps.map(s=>s.piece.id),['p1','p2','p3'])
  assert.deepEqual(steps[2].piece.after,['p1','p2'])
  for(const s of steps){
    assert.equal(s.decision.record.selected,'ollama')
    assert.notEqual(approvalKey(s),approvalKey({...s,prompt:s.prompt+'!'}))
    assert.notEqual(approvalKey(s),approvalKey({...s,reuse:{id:'managed:test',at:now,title:'Example'}}))
  }
})

test('future project plans use comparable outcomes, honor local-only work and ignore sparse feedback',()=>{
  const inputs={...ctx,priority:'speed',availability:{...ctx.availability,installed:['codex','claude','ollama'],
    auth:{claude:'signed-in',codex:'signed-in'}},catalog:{models:[{id:'gpt-5.4',default:true,efforts:['low','medium','high']}],windows:[],at:now}}
  const parts=splitProject(objective)
  const select=(data)=>planProject(source,objective,parts,'work',data).steps.map(s=>s.decision.record.selected)
  const scores=(harness,model,seconds)=>Array.from({length:3},()=>({
    category:'chat',outcome:'replied',plan:{task:'code'},reported:true,check:'accepted',
    harness,effort:'medium',model,seconds,costUsd:null,
  }))
  const rows=[...scores('codex','gpt-5.4',14),...scores('claude','claude-sonnet-4-6',3)]
  assert.equal(select({...inputs,rows:rows.slice(0,5)})[0],'codex')
  assert.equal(select({...inputs,rows})[0],'claude')
  assert.deepEqual(select({...inputs,rows,profile:{...ctx.profile,byTask:{writing:'local'}}}),['ollama','ollama','ollama'])
})

test('review holds a clipped join, approves one exact payload once and does not rate it',async()=>{
  let checks=0
  const {runs,jobs,get}=fixture(async()=>{checks++;return true},true)
  await tick()
  jobs[1].reply('second'+'b'.repeat(9000))
  jobs[0].reply('first'+'a'.repeat(9000))
  await tick()
  const review=get()
  assert.equal(review.phase,'sharing')
  assert.equal(checks,1)
  assert.equal(jobs.length,2)
  const [{index,prompt}]=review.transfers
  assert.equal(index,2)
  assert.match(prompt,/first.*\[excerpt\].*second.*\[excerpt\]/s)
  const control=runs.control(source)
  control.share(review)
  control.share(review)
  await tick()
  assert.equal(jobs.length,3)
  assert.equal(checks,2)
  assert.equal(jobs[2].request.prompt,prompt)
  assert(get().steps.every(s=>!s.rating))
})

test('pausing during a handoff check consumes approval and stale controls cannot resume it',async()=>{
  const gate=Promise.withResolvers()
  let checks=0
  const {runs,jobs,get}=fixture(async()=>++checks===2?gate.promise:true,true)
  await tick()
  jobs.forEach(job=>job.reply('OK'))
  await tick()
  const old=get(),control=runs.control(source)
  control.share(old)
  control.pause()
  gate.resolve(true)
  await tick()
  assert.equal(get().phase,'paused')
  control.resume()
  control.share(old)
  await tick()
  assert.equal(get().phase,'sharing')
  assert.equal(jobs.length,2)
  control.share(get())
  await tick()
  assert.equal(jobs.length,3)
})

test('a changed recipient during verification cannot receive approved text',async()=>{
  const {runs,jobs,get}=fixture(async steps=>{
    if(steps.length===1)steps[0].reuse={id:'managed:other',at:now,title:'Changed'}
    return true
  },true)
  await tick()
  jobs.forEach(job=>job.reply('OK'))
  await tick()
  runs.control(source).share(get())
  await tick()
  assert.equal(get().phase,'interrupted')
  assert.equal(jobs.length,2)
})

test('only current replies and file reads can authorize sharing or acceptance',async()=>{
  const {runs,jobs,get,launch}=fixture(undefined,true)
  await tick()
  jobs.forEach(job=>job.reply('OK'))
  await tick()
  const review=get(),reply=review.steps[0].result
  const replace=next=>runs.report(source,0,reply,get().reports.get(0),next)
  const clean={tests:1,errors:0,skipped:0,failures:0,modified:Date.now(),name:'',issues:[]}
  const pending={pending:true},confirmed={confirmed:true,result:clean}
  const control=runs.control(source)
  for(const report of [pending,{error:'invalid'}, {...confirmed,confirmed:false},
    ...[{failures:1},{skipped:1},{errors:1},{tests:0},{modified:0}].map(change=>({...confirmed,result:{...clean,...change}}))]){
    replace(report)
    control.share(review)
    control.share(get())
    await tick()
    assert.equal(jobs.length,2)
  }
  replace(undefined)
  runs.report(source,0,reply,pending,confirmed)
  assert.equal(get().reports.size,0)
  replace(confirmed)
  control.share(get())
  await tick()
  jobs[2].reply('OK')
  await tick()
  replace(pending)
  const rate=rating=>runs.rate(source,0,get().steps[0].result,rating,()=>undefined)
  rate('accepted')
  assert.equal(get().steps[0].rating,undefined)
  rate('rework')
  runs.report(source,0,reply,pending,confirmed)
  rate('accepted')
  assert.equal(get().steps[0].rating,'rework')
  runs.dismiss(source)
  launch()
  await tick()
  jobs.slice(3).forEach(job=>job.reply('new'))
  await tick()
  runs.report(source,0,reply,undefined,pending)
  runs.control(source).share(review)
  assert.equal(get().phase,'sharing')
  assert.equal(get().reports.size,0)
  assert.equal(jobs.length,5)
})
