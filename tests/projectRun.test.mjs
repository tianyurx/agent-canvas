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

function fixture(verify=async()=>true){
  const runs=createProjectRuns(),jobs=[]
  const deps={verify,start(step,request,key){
    const {promise,resolve}=Promise.withResolvers()
    const reply=(text,state='replied')=>resolve({state,text})
    jobs.push({request,key,reply})
    return {id:step.piece.id,done:promise,stop:()=>reply('','stopped')}
  }}
  const launch=()=>runs.launch(plan(),deps)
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
