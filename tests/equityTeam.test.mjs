import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {equityExample,equityReference} from '../src/equityTeam.ts'
import {readTeams,replaceTeam} from '../src/agentTeam.ts'
import {createProjectRuns,planProject} from '../src/projectRun.ts'

const source='agent:project:'+'c'.repeat(32)
const now=Date.now()
function build(zh,models=['qwen3-coder:30b']){
  const {team,goal}=equityExample(zh)
  const plan=planProject(source,goal,team.parts,'work',{
    profile:{v:1,language:zh?'zh':'en',axis:'topic',priority:'balanced',byTask:{}},now,rows:[],catalog:null,
    availability:{checkedAt:now,installed:['ollama'],tags:models,auth:{}},priority:'local',targets:team.targets
  })
  return {...plan,reviewSharing:team.reviewSharing}
}

for(const zh of [false,true]){
  const lang=zh?'zh':'en'
  test('recompute from visible prior-close flags and matched returns · '+lang,()=>{
    const {inputs}=equityExample(zh)
    const flags=inputs.match(/[01]{20}/)[0]
    const returns=inputs.match(/-?\d+(?:,-?\d+){19}/)[0].split(',').map(Number)
    assert.equal(flags,'10110101011010101001')
    assert.deepEqual(returns,[30,-12,22,46,-25,-8,18,24,-35,12,37,-18,15,6,26,-22,-14,10,5,6])
    const leg=(from,to)=>{
      const days=returns.slice(from,to).filter((_,i)=>flags[i+from]==='1')
      const gross=days.reduce((a,b)=>a+b,0)
      const costs=days.length*2*5
      return [days.length,gross,costs,gross-costs]
    }
    assert.deepEqual(leg(0,14),[8,178,80,98])
    const [count,gross,cost,net]=leg(14,20)
    assert.deepEqual([count,gross,cost,net],[3,18,30,-12])
    const exposure=count/6
    assert.equal(exposure,0.5)
    assert.equal(returns.slice(14).reduce((sum,r)=>sum+exposure*(r-10),0),-24.5)
    assert.equal(net*10000/10000,-12)
    const key=equityReference(zh).join('\n')
    assert.match(key,/178.*80.*98/s)
    assert.match(key,/18.*30.*−12.*−24\.5/s)
    assert.match(key,zh?/拒绝/:/Reject/)
  })
  test('role inputs survive local reuse without the answer or authority · '+lang,()=>{
    const {team,inputs}=equityExample(zh)
    assert.deepEqual(team.targets,[null,null,null,null])
    assert.equal(team.reviewSharing,true)
    assert.equal(team.priority,null)
    assert.deepEqual(team.parts.map(p=>p.after),[[],['p1'],['p1'],['p2','p3']])
    const [copy]=readTeams(replaceTeam(undefined,undefined,team))
    copy.parts[0].title='Changed'
    assert.deepEqual(equityExample(zh).team,team)
    assert.notEqual(copy.parts[0].title,team.parts[0].title)
    assert.ok(build(zh,[]).steps.every(s=>!s.decision))
    for(const s of build(zh).steps){
      assert.ok(s.prompt.includes(inputs))
      assert.doesNotMatch(s.prompt,/24\.5|178 bp|178 基点/)
      assert.equal(s.decision.record.selected,'ollama')
    }
  })
}

test('independent work receives only the reviewed protocol, final review awaits both results and consent',async()=>{
  const runs=createProjectRuns(),jobs=[]
  const read=()=>runs.read().get(source)
  runs.launch(build(false),{verify:async()=>true,start(step,request){
    const {promise,resolve}=Promise.withResolvers()
    jobs.push({id:step.piece.id,text:request.prompt,reply:text=>resolve({state:'replied',text})})
    return {id:step.piece.id,done:promise,stop:()=>resolve({state:'stopped',text:''})}
  }})
  await tick()
  const control=runs.control(source)
  assert.deepEqual(jobs.map(j=>j.id),['p1'])
  jobs[0].reply('PROTOCOL_ORIGINAL')
  await tick()
  assert.equal(read().phase,'sharing')
  assert.equal(jobs.length,1)
  control.summarize(read(),0,'PROTOCOL_APPROVED')
  const first=read()
  control.share(first)
  control.share(first)
  await tick()
  assert.deepEqual(jobs.map(j=>j.id),['p1','p2','p3'])
  for(const job of jobs.slice(1)){
    assert.match(job.text,/PROTOCOL_APPROVED/)
    assert.doesNotMatch(job.text,/PROTOCOL_ORIGINAL|24\.5/)
  }
  jobs[2].reply('AUDIT_OUTPUT')
  await tick()
  assert.equal(jobs.length,3)
  jobs[1].reply('BACKTEST_OUTPUT')
  await tick()
  assert.equal(read().phase,'sharing')
  assert.equal(jobs.length,3)
  control.summarize(read(),1,null)
  const final=read()
  assert.deepEqual(final.transfers.map(t=>t.index),[3])
  control.share(final)
  await tick()
  assert.equal(jobs.length,4)
  assert.equal(jobs[3].text,final.transfers[0].prompt)
  assert.match(jobs[3].text,/reply withheld by reviewer.*AUDIT_OUTPUT/s)
  assert.doesNotMatch(jobs[3].text,/BACKTEST_OUTPUT/)
  jobs[3].reply('Missing report. Hold for human review.')
  await tick()
  assert.equal(read().phase,'review')
})

async function canvasRun({manual=true,check=async()=>true}={}){
  const runs=createProjectRuns(),jobs=[]
  const read=()=>runs.read().get(source)
  const plan=build(false)
  plan.reviewSharing=manual
  plan.steps.forEach(s=>{s.roleNode='role-'+s.piece.id})
  runs.launch(plan,{verify:check,start(step,request){
    const {promise,resolve}=Promise.withResolvers()
    const reply=text=>resolve({state:'replied',text})
    jobs.push({id:step.roleNode,text:request.prompt,reply})
    return {id:step.roleNode,token:'test-'+step.piece.id,done:promise,stop:()=>resolve({state:'stopped',text:''})}
  }})
  await tick()
  return {read,jobs,control:runs.control(source)}
}

test('continuation honors prior redaction and stale approvals never release a later handoff',async()=>{
  const checks=[]
  const {read,jobs,control}=await canvasRun({check:async(_steps,_back,automatic)=>{checks.push(automatic);return true}})
  jobs[0].reply('PRIVATE_ORIGINAL')
  await tick()
  const before=read()
  control.summarize(before,0,'REVIEWED_EXCERPT')
  control.share(before,true)
  await tick()
  assert.equal(jobs.length,1)
  const after=read()
  control.share(after,true)
  control.share(after,true)
  await tick()
  assert.equal(jobs.length,3)
  assert.ok(jobs.slice(1).every(s=>s.text.includes('REVIEWED_EXCERPT')&&!s.text.includes('PRIVATE_ORIGINAL')))
  jobs[1].reply('Backtest')
  jobs[2].reply('Audit')
  await tick()
  assert.deepEqual(checks,[false,true,true])
  assert.equal(jobs.length,4)
  jobs[3].reply('Review')
  await tick()
  assert.equal(read().phase,'review')
  assert.ok(read().steps.every(s=>s.receipt&&!s.rating))
})

test('pausing during preflight consumes approval to run the remaining roles',async()=>{
  const pending=Promise.withResolvers()
  const {read,jobs,control}=await canvasRun({check:async(_s,_r,automatic)=>automatic?pending.promise:true})
  jobs[0].reply('Lead')
  await tick()
  control.share(read(),true)
  control.pause()
  pending.resolve(true)
  await tick()
  assert.equal(read().phase,'paused')
  control.resume()
  await tick()
  assert.equal(read().phase,'sharing')
  assert.equal(jobs.length,1)
  control.stop()
  assert.equal(read().phase,'interrupted')
})

test('sensitive output stops automatic dispatch until reviewed and replaced',async()=>{
  const {read,jobs,control}=await canvasRun({manual:false})
  jobs[0].reply('See /Users/example/private.txt')
  await tick()
  assert.equal(read().phase,'sharing')
  control.share(read(),true)
  control.share(read())
  await tick()
  assert.equal(jobs.length,1)
  control.summarize(read(),0,'Approved')
  control.share(read())
  await tick()
  assert.equal(jobs.length,3)
  for(const job of jobs.slice(1)){
    assert.doesNotMatch(job.text,/private.txt/)
    job.reply('Done')
  }
  await tick()
  assert.equal(read().phase,'sharing')
  control.stop()
})
