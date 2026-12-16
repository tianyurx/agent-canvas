import test from 'node:test'
import assert from 'node:assert/strict'
import {prepare,defaults,createRun,next,reserve,finish,stats,regression,comparable,checkRules,accepted} from '../src/execution.ts'
import {openBook,openLessons,saveLesson,runLoop} from '../src/executionStore.ts'
import {asTeam,readSkill,skillMarkdown,relevant,promptfooConfig,metricTrace,adkPlan,evaluationCase} from '../src/executionAdapters.ts'
import {goalDraft} from '../src/taskChat.ts'

const pin={client:'ollama',model:'local:v1',effort:'',accountHash:'a'.repeat(64)}
function config(limits={},goal='Draft copy'){
  return {...prepare(goal,{...defaults,...limits}),sourceHash:'b'.repeat(64),worker:{...pin},reviewer:{...pin}}
}
const answer=(text='First proposal',usage={})=>({text,usage:{
  harness:'ollama',model:'local:v1',requestedModel:'local:v1',input:5,output:5,costUsd:.03,...usage}})
const check=(decision='pass',quote='First',reason='Quoted opening is present.')=>JSON.stringify({decision,quote,reason})
function step(r,text,usage){
  const id='turn-'+r.steps.length
  return finish(reserve(r,id,r.created+10*r.steps.length),id,answer(text,usage),r.created+10*r.steps.length+5)
}
function memory(){
  const data=new Map()
  return {data,read:async key=>structuredClone(data.get(key)),
    write:async(key,f)=>data.set(key,structuredClone(f(data.get(key))))}
}
function runner(overrides={}){
  return {guard:async()=>{},signal:new AbortController().signal,current:()=>true,pause:()=>false,
    turn:job=>({done:Promise.resolve(answer(job.role==='worker'?'First proposal':check())),stop(){}}),
    render(){},...overrides}
}
test('direct goals do not steal questions, recurring commands or ordinary chat',()=>{
  assert.equal(goalDraft('帮我设计首页').goal,'帮我设计首页')
  assert.equal(goalDraft('Please build a city guide').name,'Please build a city guide')
  for(const raw of ['Build a report every morning','分析每天的日志','Build this?','What is next','你好'])assert.equal(goalDraft(raw),null)
})
test('freeze plan, expose only matching notes and completed prerequisites to workers',()=>{
  const c=config({must:'final'},'Draft copy then review it')
  c.contexts=[{name:'Guide',text:'restricted phrase',roles:['p1']}]
  let r=createRun(c)
  c.limits.must='tampered'; c.parts[0].acceptance='altered'
  assert.equal(r.config.limits.must,'final')
  assert.match(next(r).job.prompt,/restricted phrase/)
  r=step(r,'First proposal')
  assert.doesNotMatch(next(r).job.prompt,/restricted phrase|altered/)
  assert.equal(next(r).job.role,'reviewer')
  r=step(r,check())
  assert.equal(stats(r).score,50)
  assert.match(next(r).job.prompt,/First proposal/)
  assert.doesNotMatch(next(r).job.prompt,/restricted phrase/)
  r=step(step(r,'First final'),check())
  assert.equal(next(r).state,'accepted')
  assert.equal(accepted(r).length,2)
  assert.equal(stats(r).tokens,40)
})
test('literal failures block approval, repeated failures stop and repairs are bounded',()=>{
  let r=step(createRun(config({must:'green',avoid:'red'})),'red')
  assert.equal(next(r).job.round,1)
  assert.equal(next(step(r,'red')).reason,'repeated')
  r=step(r,'First green')
  assert.equal(next(step(r,check())).state,'accepted')
  assert.equal(stats(r).repairs,1)
  assert.equal(next(step(step(createRun(config({repairs:0})),'First'),check('return'))).reason,'limit')
  assert.throws(()=>checkRules({...defaults,repairs:3}))
  assert.throws(()=>checkRules({...defaults,must:'green',avoid:'ree'}))
})
test('missing, fabricated, stale and ambiguous evidence never advances a run',()=>{
  const r=step(createRun(config()),'First draft')
  for(const data of ['OK',check('pass','not in output'),check('hold'),JSON.stringify({decision:'pass',reason:'fine',quote:'First',tools:true})]){
    assert.equal(next(step(r,data)).reason,'proof')
  }
  for(const model of ['local:v2',null])assert.equal(next(step(r,check(),{model})).reason,'model')
  const busy=reserve(r,'request',Date.now())
  assert.throws(()=>finish(busy,'another',answer()))
  assert.throws(()=>reserve(busy,'duplicate',Date.now()))
  assert.equal(next(finish(busy,'request',answer(check()),busy.created+900000)).reason,'time')
  for(const secret of ['DB_PASSWORD=DEMO','access_token=DEMO','/Users/test/secret']){
    assert.throws(()=>config({},secret))
    assert.equal(step(r,secret).steps.at(-1).response,'')
  }
})
test('budget stops on thresholds and unknown usage, never substitutes estimates',()=>{
  for(const [rules,usage,reason] of [
    [{tokens:10},{},'tokens'],[{tokens:100},{input:null},'tokens'],[{tokens:100},{input:-2},'tokens'],
    [{cents:3},{},'cost'],[{cents:30},{costUsd:null,estimate:.01},'cost'],[{cents:30},{costUsd:-3},'cost'],
    [{calls:1},{},'calls']
  ])assert.equal(next(step(createRun(config(rules)),'First draft',usage)).reason,reason)
  const r=createRun(config({minutes:1}))
  assert.equal(next(r,r.created+60000).reason,'time')
})
test('comparison requires a verified worker change and fixed goal, evidence, rules, effort, source and reviewer',()=>{
  const c=config({repairs:0})
  const a=step(step(createRun(c,100),'First'),check())
  const other={...c,worker:{...pin,model:'local:v2'}}
  const b=step(step(createRun(other,200),'First',{model:'local:v2',requestedModel:'local:v2'}),check('return'))
  assert.ok(comparable(a,b))
  for(const change of [{sourceHash:'d'.repeat(64)},{goal:'Other'},{limits:defaults},{reviewer:other.worker},{worker:{...other.worker,effort:'high'}}]){
    assert.ok(!comparable(a,{...b,config:{...other,...change}}))
  }
  assert.ok(!comparable(a,createRun(other)))
  const failed=step(step(createRun(c,300),'First'),check('return'))
  assert.equal(regression(failed,[failed,b,a]),-100)
  assert.equal(regression(failed,[b]),undefined)
})
test('a persisted reservation survives crashes, concurrent tabs lose before send, corrupt records fail closed',async()=>{
  const io=memory(),calls=[]
  const first=await openBook('owner',io),second=await openBook('owner',io)
  await first.save({rules:defaults,runs:[reserve(createRun(config()),'uncertain',Date.now())]})
  const h=runner({turn:job=>calls.push(job)})
  await assert.rejects(runLoop(second,config(),h),/conflict/)
  await assert.rejects(runLoop(await openBook('owner',io),config(),h),/uncertain/)
  assert.equal(calls.length,0)
  io.data.values().next().value.value.runs[0].config.goal='Changed after reservation'
  await assert.rejects(openBook('owner',io),/storage/)
})
test('pause and resume needs the exact checkpoint, latest route, and new approval guard',async()=>{
  const io=memory(),c=config(),jobs=[]
  let paused=false
  const r=await runLoop(await openBook('a',io),c,runner({
    render:state=>{if(state.steps.length)paused=true},pause:()=>paused}))
  assert.equal(r.steps.length,1)
  const store=await openBook('a',io)
  await assert.rejects(runLoop(store,{...c,sourceHash:'d'.repeat(64)},runner(),r.id),/changed/)
  await assert.rejects(runLoop(store,c,runner({current:()=>false}),r.id),/changed/)
  const done=await runLoop(store,c,runner({guard:async j=>jobs.push(j.role)}),r.id)
  assert.equal(done.id,r.id)
  assert.equal(next(done).state,'accepted')
  assert.deepEqual(jobs,['reviewer'])
})
test('stop before dispatch sends nothing and client failure never retries',async()=>{
  const a=new AbortController(),store=await openBook('x',memory())
  await runLoop(store,config(),runner({signal:a.signal,guard:async()=>a.abort()}))
  assert.equal(store.read().runs.length,0)
  let count=0
  const r=await runLoop(store,config(),runner({turn:()=>{count++;throw Error('offline')}}))
  assert.equal(count,1)
  assert.equal(next(r).reason,'uncertain')
  assert.equal(stats(r).score,0)
})
test('passive skill revisions stay scoped, untrusted features rejected, no route copied to template',async()=>{
  const md='---\nname: copy-guide\ndescription: writing copy\n---\nUse headings.'
  const x=readSkill(md),c=config()
  const io=memory(),one=await openLessons('one',io)
  const v1=saveLesson([],x)
  const v2=saveLesson(v1,{...x,body:'Use short headings.'})
  await one.save(v2)
  assert.equal((await openLessons('one',io)).read()[0].version,2)
  assert.deepEqual((await openLessons('two',io)).read(),[])
  assert.deepEqual(readSkill(skillMarkdown(v1[0])),x)
  assert.deepEqual(relevant(c.parts,x),['p1'])
  for(const raw of [md+' access_token=DEMO',md.replace('name:','allowed-tools: Read\nname:'),md.replace('name:','name: other\nname:'),md.replace('copy-guide','../copy'),md.replace('copy-guide','&x guide').replace('writing copy','*x')])
    assert.throws(()=>readSkill(raw))
  const team=asTeam('Copy',c.parts)
  assert.deepEqual(team.targets,[null])
  assert.equal(team.reviewSharing,false)
})
test('optional exports never acquire network targets, inputs in metric traces or executable references',()=>{
  const c=config({must:'First',avoid:'wrong'},'Draft copy then review it')
  const r=step(createRun(c),'First proposal')
  assert.doesNotMatch(JSON.stringify(metricTrace(r)),/First|Draft copy|local:v1|accountHash|sourceHash/)
  assert.equal(evaluationCase(r,0).sample,'First proposal')
  assert.deepEqual(adkPlan(c.parts).steps[1].after,['p1'])
  for(const s of ['file://secret','{{ secret }}','\${TOKEN}','https://example.org'])assert.throws(()=>promptfooConfig(c,'p2',s))
  assert.deepEqual(promptfooConfig(c,'p2','First').providers,['echo'])
})
