import assert from 'node:assert/strict'
import test from 'node:test'
import {planDevices,planHints} from '../src/devicePlan.ts'
import {dispatchId,validPlan} from '../src/dispatch.ts'

const now = new Date(2026,11,13,12,30).getTime()
const at = (hour,minute)=>new Date(now).setHours(hour,minute,0,0)
const device = (changes={},route={})=>({
  id:dispatchId(),label:'Computer',model:'text:1',state:'idle',priority:5,specialty:'general',
  route:{runtime:'ollama',seconds:46,cents:0,turns:5,quota:null,...route},...changes,
})
const slow = device({specialty:'analysis',observed:56})
const quick = device({specialty:'code',model:'gpt-5-codex'},{
  runtime:'codex',seconds:16,cents:3,turns:2,quota:70,
})
const prompt = '帮我继续开发这个项目，今晚完成，尽量节省费用。'
const plan = (overrides={})=>planDevices({
  title:'',prompt,now,devices:[slow,quick],priority:'balanced',deadline:null,budget:null,...overrides,
})
const targets = result=>result.submission.steps.map(s=>s.target)

test('priority and deadline hints use the controller clock, retain a past cutoff and carry no spending authority',()=>{
  assert.deepEqual(planHints(prompt,now),{deadline:at(23,59),priority:'cost'})
  assert.deepEqual(planHints('Finish tonight as fast as possible',now),{deadline:at(23,59),priority:'speed'})
  assert.deepEqual(planHints('尽快，今晚9点30分之前完成',now),{deadline:at(21,30),priority:'speed'})
  assert.deepEqual(planHints('Finish by 8:30pm tonight, minimize fees',now),{deadline:at(20,30),priority:'cost'})
  assert.deepEqual(planHints('Prioritize speed, finish by 20:45',now),{deadline:at(20,45),priority:'speed'})
  assert.deepEqual(planHints('Translate “Finish tonight, minimize costs”',now),{deadline:null,priority:'balanced'})
  assert.equal(planHints('tonight',at(23,59)+30000).deadline,at(23,59))
  assert.equal(planHints('by 10 am',now).deadline,at(10,0))
  assert.equal(planHints('by 31:60',now).deadline,null)
})

test('project continuation keeps independent work parallel, joins prior results and binds the reviewed destinations',()=>{
  for(const goal of [prompt,'Continue developing this project, finish tonight and save money.']){
    const result=plan({prompt:goal})
    const [a,b,c]=result.submission.steps
    assert.ok(validPlan(result.submission))
    assert.deepEqual([a.kind,b.kind,c.kind],['code','analysis','writing'])
    assert.deepEqual([a.after,b.after,c.after],[[],[],[a.id,b.id]])
    assert.deepEqual(targets(result),[quick.id,slow.id,quick.id])
    assert.deepEqual(result.steps.map(s=>s.start),[0,0,60])
    assert.equal(result.seconds,80)
    assert.equal(result.cents,6)
    assert.match(result.steps[0].reason,/70% quota left/)
    assert.match(result.steps[1].reason,/Observed average/)
    assert.equal(result.submission.title,'Remote project')
    for(const s of result.submission.steps){
      const d=s.target===quick.id?quick:slow
      assert.equal(s.model,d.model)
      assert.equal(s.cents,d.route.cents)
      assert.equal(s.runtime,d.route.runtime)
      assert.ok(s.prompt.includes(goal))
      assert.ok(!s.title.includes(goal))
    }
  }
})

test('cost selection can serialize or buy one faster step to meet a tighter deadline',()=>{
  const cheap=plan({priority:'cost'})
  assert.deepEqual(targets(cheap),[slow.id,slow.id,slow.id])
  assert.deepEqual(cheap.steps.map(s=>s.start),[0,60,120])
  assert.equal(cheap.seconds,180)
  assert.equal(cheap.cents,0)
  const tight=plan({priority:'cost',deadline:now+130000,budget:3})
  assert.deepEqual(targets(tight),[quick.id,slow.id,slow.id])
  assert.equal(tight.cents,3)
  assert.equal(tight.seconds,120)
  assert.throws(()=>plan({deadline:now+130000,budget:0}),/budget and deadline/)
  assert.throws(()=>plan({deadline:now+80000}),/deadline/)
  assert.throws(()=>plan({deadline:now-1}),/future deadline/)
  assert.throws(()=>plan({deadline:now+7*86400000+1}),/seven days/)
  for(const budget of [-1,0.01,Infinity,NaN,400001])assert.throws(()=>plan({budget}),/budget/)
  assert.equal(plan({priority:'speed',budget:0}).cents,0)
  assert.equal(plan({priority:'speed'}).seconds,80)
})

test('remaining per-registration allowance is reserved where it matters, never oversubscribed',()=>{
  const scarce=device({specialty:'code',model:'coder:1'},{turns:1,seconds:6})
  const general=device({specialty:'general'},{turns:2})
  const result=plan({devices:[scarce,general],prompt:'Analyze requirements then implement the change'})
  assert.deepEqual(targets(result),[general.id,scarce.id])
  assert.equal(result.seconds,60)
  assert.deepEqual(result.steps.map(s=>s.start),[0,50])
  assert.equal(scarce.route.turns,1)
  assert.throws(()=>plan({devices:[scarce]}),/Insufficient step allowance/)
  assert.throws(()=>plan({devices:[quick,quick]}),/Refresh/)
  assert.throws(()=>plan({devices:Array.from({length:17},()=>device())}),/Refresh/)
})

test('unavailable registrations, unknown prices, exhausted quota, local-only and a stale pin never widen access',()=>{
  const bad=[
    device({state:'busy'}),device({state:'offline'}),device({state:'revoked'}),device({route:undefined}),
    device({}, {quota:0}),device({}, {turns:0}),device({}, {cents:null}),device({}, {seconds:0}),
  ]
  assert.throws(()=>plan({devices:bad}),/idle/)
  assert.deepEqual(targets(plan({devices:[...bad,slow]})),[slow.id,slow.id,slow.id])
  assert.deepEqual(targets(plan({localOnly:true,priority:'speed'})),[slow.id,slow.id,slow.id])
  assert.throws(()=>plan({target:quick.id,localOnly:true}),/selected device/)
  assert.throws(()=>plan({target:dispatchId()}),/selected device/)
  assert.throws(()=>plan({target:quick.id}),/allowance/)
  const depleted = device({specialty:'code'},{runtime:'codex',quota:2,seconds:1})
  assert.deepEqual(targets(plan({prompt:'Implement a counter',devices:[quick,depleted]})),[quick.id])
  const unknown = device({specialty:'code'},{runtime:'codex',quota:null})
  assert.match(plan({prompt:'Implement a counter',devices:[unknown]}).steps[0].reason,/Quota unknown/)
})

test('manual specialty affects only step one, neutral titles exclude the private goal and branch labels',()=>{
  const ref='\nRepository github.com/private/studio\nBranch feature/secret\nReviewed commit '+'a'.repeat(40)
  const result=plan({prompt:'Implement private feature and write docs then review both'+ref,kind:'analysis'})
  assert.deepEqual(result.submission.steps.map(s=>s.kind),['analysis','writing','code'])
  for (const step of result.submission.steps) {
    assert.doesNotMatch(step.title,/private|secret/)
    assert.ok(step.prompt.includes(ref))
  }
  assert.equal(plan({prompt:'Translate “Do this and then do that”'+ref}).submission.steps.length,1)
  const single=plan({prompt:'x'.repeat(2000),title:' My plan '})
  assert.equal(single.submission.title,'My plan')
  assert.equal(single.submission.steps[0].prompt.length,2000)
  assert.throws(()=>plan({prompt:'Build API and write docs '+'x'.repeat(1880)}),/Shorten/)
  for(const text of [' ', 'x'.repeat(2001), 'bad\0'])assert.throws(()=>plan({prompt:text}),/plain text/)
  assert.throws(()=>plan({title:'Bad\ntitle'}),/title/)
})

test('stable tie breaks after specialty, timing, cost and priority do not depend on response order',()=>{
  const d=device(),e=device(),priority=device({priority:9})
  const routing=devices=>targets(plan({prompt:'Write a guide',devices}))[0]
  assert.equal(routing([e,d]),routing([d,e]))
  assert.equal(routing([e,d,priority]),priority.id)
  const speedy=device({observed:3},{seconds:96}),declared=device({},{seconds:10})
  assert.deepEqual(targets(plan({prompt:'Analyze a report',devices:[speedy,declared],priority:'speed'})),[speedy.id])
  assert.deepEqual(targets(plan({prompt:'Implement a counter',devices:[slow,quick],priority:'speed',target:slow.id})),[slow.id])
})

test('saved project context travels to every worker without adding steps or leaking into history titles',()=>{
  const context='\n\nCanvas project context\nBuild an API for Polaris. Write Polaris docs then verify it.'
  const result=plan({prompt:prompt+context})
  assert.deepEqual(result.submission.steps.map(s=>s.kind),['code','analysis','writing'])
  assert.doesNotMatch(result.submission.title,/Polaris/)
  for(const step of result.submission.steps){
    assert.doesNotMatch(step.title,/Polaris/)
    assert.ok(step.prompt.includes(prompt+context))
  }
  const request='Translate one sentence'
  assert.deepEqual(planHints(request+context+' Finish tonight ASAP.',now),{priority:'balanced',deadline:null})
  const single=plan({prompt:request+context})
  assert.equal(single.submission.steps.length,1)
  assert.equal(single.submission.steps[0].prompt,request+context)
})
