import test from 'node:test'
import assert from 'node:assert/strict'
import { recommendAgent } from '../src/agentLibrary.ts'
import { skillScenarios } from '../src/skillFixtures.ts'
import {
  createRehearsal, receivingHosts, exampleReceiver, reviewCompatibility, checkExampleHandoff,
} from '../src/libraryReview.ts'

const current=()=>true
const accept=lab=>lab.confirm(lab.read(),'improved','accept',current)
const restore=lab=>lab.confirm(lab.read(),'improved','restore',current)

test('review needs the exact current selection and affirmative confirmation',async()=>{
  const lab=createRehearsal('Atlas')
  const baseline=lab.read()
  assert.equal(await lab.confirm(baseline,'improved','accept',()=>false),false)
  assert.equal(await lab.confirm({...baseline},'improved','accept',current),false)
  assert.equal(await restore(lab),false)
  for(const scenario of skillScenarios.filter(s=>s!=='improved')){
    assert.equal(await lab.confirm(baseline,scenario,'accept',current),false,scenario)
    assert.equal(lab.read(),baseline)
  }
  assert.equal(recommendAgent(lab.library('same')).action,'reuse')
  assert.equal(await accept(lab),true)
  assert.equal(await accept(lab),false)
  assert.equal(lab.read().version,2)
})

test('a changed selection, dismissal, freeze or reset during verification invalidates the old review',async()=>{
  for(const action of ['dismiss','freeze','clear','navigate']){
    const lab=createRehearsal('Atlas')
    const reviewed=lab.read()
    let visible=true
    const pending=lab.confirm(reviewed,'improved','accept',()=>visible)
    if(action==='navigate')visible=false
    else lab[action]()
    assert.equal(await pending,false,action)
    assert.equal(lab.read().version,1)
    if(action==='dismiss'||action==='freeze'){
      assert.equal(await accept(lab),false)
      if(action==='dismiss')lab.reopen()
      else lab.freeze()
    }
    if(action!=='navigate')assert.equal(await lab.confirm(reviewed,'improved','accept',current),false)
    assert.equal(await accept(lab),true)
  }
})

test('only one concurrent confirmation wins, freeze blocks restore and rollback recovers the original revision',async()=>{
  const lab=createRehearsal('Beacon')
  const events=[]
  const unsubscribe=lab.subscribe(()=>events.push(lab.read().version))
  const initial=lab.library('same')
  assert.deepEqual(await Promise.all([accept(lab),accept(lab)]),[true,false])
  assert.deepEqual(events,[2])
  const revised=lab.library('same')
  assert.equal(revised.request.skills[0].version,'2')
  assert.equal(revised.sessions[0].skills[0].version,'1')
  assert.equal(revised.sessions[0].roleVersion,'1')
  assert.deepEqual(revised.roles[0].history,[])
  assert.deepEqual(revised.roles[1],initial.roles[1])
  const {choice}=recommendAgent(revised)
  assert.equal(choice.action,'fresh')
  assert.equal(choice.stats,null)
  assert.equal(choice.session,null)
  assert.equal(recommendAgent(lab.library('missing')).action,'blocked')
  const old=lab.read()
  lab.freeze()
  assert.equal(await restore(lab),false)
  lab.freeze()
  assert.equal(await lab.confirm(old,'improved','restore',current),false)
  assert.equal(await restore(lab),true)
  assert.deepEqual(lab.library('same'),initial)
  assert.match(lab.read().message,/digest matches/)
  unsubscribe()
  const count=events.length
  assert.equal(await accept(lab),true)
  lab.clear()
  assert.deepEqual(lab.library('same'),initial)
  assert.equal(events.length,count)
})

test('an accepted sample stays local to its project and rehearsal',async()=>{
  const atlas=createRehearsal('Atlas'),beacon=createRehearsal('Beacon')
  assert.equal(await beacon.confirm(atlas.read(),'improved','accept',current),false)
  assert.equal(await accept(atlas),true)
  assert.equal(beacon.read().version,1)
  assert.equal(createRehearsal('Atlas').read().version,1)
  const other=exampleReceiver('Claude','Beacon')
  assert.equal(reviewCompatibility('Atlas',atlas.read(),other).procedure,null)
  assert.equal(reviewCompatibility('Beacon',atlas.read(),other).procedure,null)
})

test('each host independently checks account, approved copy, permission and available MCP tools',async()=>{
  const lab=createRehearsal('Atlas')
  assert.equal(reviewCompatibility('Atlas',lab.read(),exampleReceiver('Hermes','Atlas')).procedure,null)
  assert.equal(await accept(lab),true)
  assert.deepEqual([...receivingHosts].sort(),['Claude','Codex','Hermes'])
  for(const host of receivingHosts){
    const target=exampleReceiver(host,'Atlas')
    const check=patch=>reviewCompatibility('Atlas',lab.read(),{...target,...patch})
    const result=check({})
    assert.deepEqual(result.procedure,{id:'check-handoff',version:2,check:'verify-required-tools'})
    assert.equal(checkExampleHandoff(result,['issues'],['issues','docs']),'ready')
    assert.equal(checkExampleHandoff(result,['issues','docs'],['issues']),'missing')
    for(const patch of [{verified:false},{allowed:false},{account:'other'},{workspace:'Beacon'},
      {digest:null},{digest:'stale'},{tools:[]},{permissions:[]},{host:'Other',account:'sandbox-Atlas-Other'}]){
      const denied=check(patch)
      assert.equal(denied.procedure,null)
      assert.equal(checkExampleHandoff(denied,['issues'],['issues']),'unverified')
    }
  }
})

test('fabricated snapshots, stale approvals and invalid confirmation actions are rejected',async()=>{
  const lab=createRehearsal('Atlas')
  const target=exampleReceiver('Claude','Atlas')
  const procedure=state=>reviewCompatibility('Atlas',state,target).procedure
  assert.equal(procedure({...lab.read(),version:2}),null)
  assert.equal(await accept(lab),true)
  const approved=lab.read()
  assert.equal(Object.isFrozen(approved),true)
  assert.equal(procedure({...approved}),null)
  assert.ok(procedure(approved))
  assert.equal(await lab.confirm(approved,'improved','other',current),false)
  assert.equal(lab.read(),approved)
  assert.equal(await restore(lab),true)
  assert.equal(procedure(approved),null)
  assert.equal(await accept(lab),true)
  const reset=lab.read()
  lab.clear()
  assert.equal(procedure(reset),null)
})

test('editing or forgetting a scoped preference never changes the skill',()=>{
  const lab=createRehearsal('Atlas'),other=createRehearsal('Beacon')
  const initial=lab.library('same')
  lab.prefer('  Confirm receiver tools.  ')
  assert.equal(lab.read().preference,'Confirm receiver tools.')
  assert.ok(!other.read().preference)
  lab.forgetPreference()
  assert.equal(lab.read().preference,'')
  assert.equal(lab.read().forgotten,true)
  assert.deepEqual(lab.library('same'),initial)
})
