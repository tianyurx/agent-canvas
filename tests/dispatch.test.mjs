import assert from 'node:assert/strict'
import test from 'node:test'
import {dispatchId,userDispatch,suggestKind,remoteDraft} from '../src/dispatch.ts'
import {demoDispatch} from '../src/dispatchDemo.ts'
import {createCloud} from '../src/profileCloud.ts'

test('remote review requests distinguish plain chat and never copy instructions to the title',()=>{
  assert.equal(remoteDraft('Do not run remotely: secret'),undefined)
  assert.deepEqual(remoteDraft('Run remotely: debug this\nline'),{title:'',prompt:'debug this\nline'})
  assert.deepEqual(remoteDraft('远程布置任务：分析数据'),{title:'',prompt:'分析数据'})
  assert.equal(suggestKind('review the PR'),'code')
  assert.equal(suggestKind('复现崩溃'),'code')
  assert.equal(suggestKind('Write a launch note'),'writing')
  assert.equal(suggestKind('分析趋势'),'analysis')
  assert.equal(suggestKind(''),'general')
  assert.match(dispatchId(),/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
})

test('controller rejects worker actions, accidental context, oversized jobs and malformed replies',async()=>{
  let n=0
  const rpc=userDispatch(async()=>{n++;return {devices:[],jobs:[],prompt:'unexpected'}})
  const job={id:dispatchId(),title:'Test',prompt:'OK',kind:'code',target:null}
  await assert.rejects(rpc('claim',{id:job.id}))
  await assert.rejects(rpc('submit',{...job,path:'workspace'}))
  await assert.rejects(rpc('submit',{...job,prompt:'x'.repeat(2001)}))
  await assert.rejects(rpc('submit',{...job,target:'all'}))
  await assert.rejects(rpc('status',{id:job.id}))
  assert.equal(n,0)
  await assert.rejects(rpc('status',{}))
  assert.equal(n,1)
  const other=userDispatch(async()=>({devices:[],jobs:[{...job,state:'queued',device:null,created:1,result:null}]}))
  await assert.rejects(other('status',{}))
})

test('synthetic device preview is ephemeral and never sends a second job to a busy device',async()=>{
  let time=100
  const rpc=demoDispatch(()=>time)
  const job={id:dispatchId(),title:'Test',prompt:'Not echoed',kind:'code',target:null}
  const board=await rpc('submit',job)
  assert.equal(board.jobs[0].device,board.devices[0].id)
  assert.equal((await rpc('submit',job)).jobs.length,1)
  const another=await rpc('submit',{...job,id:dispatchId()})
  assert.equal(another.jobs[0].device,board.devices[1].id)
  assert.equal((await rpc('submit',{...job,id:dispatchId()})).jobs[0].state,'queued')
  await assert.rejects(rpc('clear',{}))
  time+=5000
  const later=await rpc('status',{})
  assert.equal(later.jobs[0].state,'running')
  assert.equal(later.jobs[1].state,'completed')
  assert(!JSON.stringify(later).includes(job.prompt))
  assert.equal((await demoDispatch()('status',{})).jobs.length,0)
})

test('expired or absent account has no dispatch access, a sign-out invalidates an in-flight review',async()=>{
  const config={url:'https://fixture.supabase.co',key:'sb_publishable_aaaaaaaaaaaaaaaa'}
  let n=0
  const response=Promise.withResolvers()
  const cloud=createCloud(config,async(url)=>{
    n++
    if(url.endsWith('/verify'))return Response.json({user:{id:dispatchId(),email:'check@example.invalid'},access_token:'test',expires_in:60})
    if(url.includes('/logout'))return Response.json({})
    return response.promise
  })
  await assert.rejects(cloud.dispatch('status',{}))
  assert.equal(n,0)
  await cloud.login('check@example.invalid','123456')
  const read=cloud.dispatch('status',{})
  await cloud.logout()
  response.resolve(Response.json({devices:[],jobs:[]}))
  await assert.rejects(read)
  await assert.rejects(cloud.dispatch('status',{}))
  assert.equal(n,3)
})

test('the phone reconciles the exact group after a lost reply and refuses partial or changed receipts',async()=>{
  const {planDevices}=await import('../src/devicePlan.ts')
  const {planReceived,PlanRejected,validPlan}=await import('../src/dispatch.ts')
  const rpc=demoDispatch()
  const {devices}=await rpc('status',{})
  const {submission:p}=planDevices({title:'Sample',prompt:'Continue developing the project',devices,now:Date.now(),
    deadline:null,budget:null,priority:'speed'})
  assert.equal(p.steps.length,3)
  assert.equal(validPlan(p),true)
  assert.equal(validPlan({...p,budget:0}),false)
  for(const override of [{after:[p.steps[2].id]},{prompt:'x'.repeat(2001)},{apiKey:'not-expected'},{model:''},{target:null}]){
    const bad=structuredClone(p)
    Object.assign(bad.steps[0],override)
    assert.equal(validPlan(bad),false)
    await assert.rejects(rpc('plan',bad),/Invalid remote/)
  }
  const wrong=structuredClone(p)
  wrong.steps[0].model='other-model'
  await assert.rejects(rpc('plan',wrong),PlanRejected)
  assert.equal((await rpc('status',{})).jobs.length,0)
  const drop=userDispatch(async(a,p)=>{await rpc(a,p);throw Error('response lost')})
  await assert.rejects(drop('plan',p),/response lost/)
  const board=await rpc('status',{})
  const replay=await rpc('plan',p)
  assert.equal(planReceived(board,p),true)
  assert.deepEqual(replay.devices.map(d=>d.route?.turns),board.devices.map(d=>d.route?.turns))
  assert.equal(replay.jobs.length,3)
  assert.equal(planReceived(replay,wrong),false)
  assert.equal(planReceived({...board,jobs:board.jobs.slice(1)},p),false)
  const changed=structuredClone(board)
  changed.jobs[0].plan.after=[dispatchId()]
  await assert.rejects(userDispatch(async()=>changed)('status',{}),/Unexpected/)
  const leaked=structuredClone(board)
  leaked.devices[0].route.credentials='unexpected'
  await assert.rejects(userDispatch(async()=>leaked)('status',{}),/Unexpected/)
  assert(!JSON.stringify(board).includes(p.steps[0].prompt))
})

test('single task routing never selects a Codex-only registration even when all local clients are busy',async()=>{
  const rpc=demoDispatch()
  const ext=(await rpc('status',{})).devices.find(d=>d.route?.runtime==='codex')
  const plain=()=>({id:dispatchId(),target:null,title:'Sample',prompt:'Check syntax',kind:'code'})
  await assert.rejects(rpc('submit',{...plain(),target:ext.id}))
  for(let i=0;i<3;i++)await rpc('submit',plain())
  const rows=(await rpc('status',{})).jobs
  assert(!rows.some(j=>j.device===ext.id))
  assert.equal(rows.filter(j=>j.state==='queued').length,1)
})
