import assert from 'node:assert/strict'
import test from 'node:test'
import {agentHold, costStop, manualAccount, resolveAccount} from '../src/accountRoutes.ts'
import {planTask} from '../src/taskPlanner.ts'
import {makeRuntime} from '../src/runtime.ts'

const now=Date.now()
const paid={harness:'claude',profile:'default',label:'Default',state:'signed-in',at:now,info:null,
  busy:'',method:'api-key',auto:true,note:''}
const work={...paid,label:'Work',profile:'a'.repeat(32),method:'subscription',auto:false}
const availability={auth:{claude:'signed-in'},methods:{claude:'api-key'},checkedAt:now,installed:['claude'],tags:[]}
const plan=data=>planTask({text:'Write a short brief',priority:'balanced',rows:[],availability:data,catalog:null,now})
const harness={id:'claude',name:'Claude Code',installed:true,supported:true,model:'optional'}
const setup={harness:'claude',title:'Draft',model:'sonnet'}

test('missing pools and explicit scopes do not authorize API use or substitute an available profile',()=>{
  assert.equal(plan(availability).blocked.claude,'billing')
  const data={...availability,accounts:[paid,work]}
  assert.equal(plan(data).decision,null)
  assert.equal(plan({...data,scope:'claude:'+work.profile}).decision.account.profile,work.profile)
  const allowed={...work,auto:true}
  assert.equal(plan({...data,accounts:[paid,allowed]}).decision.account.profile,work.profile)
  assert.equal(plan({...data,accounts:[paid,allowed],scope:'claude:default'}).decision,null)
  assert.equal(resolveAccount('claude',{...data,accounts:[allowed,paid],scope:'claude:default'},null,now).problem,'billing')
})

test('the estimated stop uses integer cents and consent stays bound to the exact profile',()=>{
  for(const input of ['0','-1','1e2','0.001','1000.01','NaN','1,20'])assert.equal(costStop(input),undefined)
  assert.equal(costStop('0.01'),1)
  assert.equal(costStop('1000.00'),100000)
  assert.throws(()=>manualAccount(paid,now,'1.03',false))
  assert.throws(()=>manualAccount({...paid,harness:'codex'},now,'1.03',true))
  const pin=manualAccount(paid,now,'1.03',true)
  assert.equal(pin.budgetCents,103)
  assert.equal(agentHold([paid],pin,now),'')
  for(const change of [{busy:'login'},{label:'Different'},{method:'account'},{at:now-300000},{at:now+1}]){
    assert.ok(agentHold([{...paid,...change}],pin,now))
  }
})

test('removing an account while a message is queued preserves the queue without sending to another account',()=>{
  let rows=[work,{...paid,method:'subscription'}]
  const calls=[]
  const runtime=makeRuntime({turn:async req=>{calls.push(req);return 'Reply'}},undefined,undefined,()=>rows)
  const id=runtime.create({...setup,account:manualAccount(work,now,'',false)},harness)
  runtime.act(id,'pause')
  runtime.act(id,'send','Keep this draft')
  rows=rows.slice(1)
  runtime.act(id,'resume')
  const [runner]=runtime.read()
  assert.equal(runner.queued,1)
  assert.ok(runner.paused)
  assert.match(runner.error,/changed|unavailable/)
  assert.equal(calls.length,0)
})

test('project workers cannot be reused across two accounts with the same billing method and model',async()=>{
  const other={...work,profile:'b'.repeat(32),label:'Another'}
  const calls=[]
  const runtime=makeRuntime({turn:async req=>{calls.push(req);return 'Done'}},undefined,undefined,()=>[work,other])
  const start=(row,reuse)=>runtime.runPlanned(setup,harness,{
    prompt:'One approved step',account:manualAccount(row,now,'',false),
    route:{model:'sonnet',effort:'medium',level:'standard',reason:'Fixture'},
    record:{task:'writing',selected:'claude',preferred:'claude',reason:'primary',priority:'balanced'},
    basis:'Routing policy'
  },reuse?'agent:project:100:b':'agent:project:100:a',reuse)
  await start(work).done
  assert.throws(()=>start(other,runtime.read()[0]),/no longer matches/)
  assert.equal(calls.length,1)
})
