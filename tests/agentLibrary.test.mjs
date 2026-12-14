import test from 'node:test'
import assert from 'node:assert/strict'
import {
  demoLibrary, makeReservationTrial, receiptGuard, reclaimIdle, recommendAgent,
} from '../src/agentLibrary.ts'

test('identical native names in separate projects cannot share a session, approval or outcome',()=>{
  for(const project of ['Atlas','Beacon']){
    const lib=demoLibrary('same',project)
    const [current,foreign]=lib.roles
    assert.equal(current.name,foreign.name)
    lib.roles.reverse()
    current.history.push(...foreign.history)
    const {choice,alternatives}=recommendAgent(lib)
    assert.equal(choice.action,'reuse')
    assert.equal(choice.role.id,current.id)
    assert.equal(choice.role.scope.project,project)
    assert.equal(choice.session.scope.account,current.scope.account)
    assert.equal(choice.instance.status,'idle')
    assert.equal(choice.session.checkpoint.verified,true)
    assert.deepEqual(choice.stats,{rated:4,accepted:3,rework:1,medianSeconds:31.5,costUsd:null})
    assert.deepEqual(alternatives.map(o=>o.action),['fresh'])
    assert.equal(alternatives[0].session,null)
    current.archived=true
    assert.equal(recommendAgent(lib).action,'blocked')
  }
})

test('a clean start keeps only the permitted role, never another task or stale context',()=>{
  for(const [scenario,why] of [['busy',/busy/],['different',/different task/i],['stale',/stale/i]]){
    const {choice,reason}=recommendAgent(demoLibrary(scenario))
    assert.equal(choice.action,'fresh')
    assert.match(reason,why)
    assert.equal(choice.session,null)
    assert.equal(choice.instance,null)
  }
  const lib=demoLibrary()
  assert.equal(recommendAgent(lib,true).action,'fresh')
  for(const key of Object.keys(lib.request.scope)){
    const lib=demoLibrary()
    lib.sessions[0].scope[key]='other'
    assert.equal(recommendAgent(lib).action,'fresh',key)
    lib.roles[0].scope[key]='other'
    assert.equal(recommendAgent(lib).action,'blocked',key)
  }
  for(const mutate of [
    s=>s.authorized=false,s=>s.roleVersion='0',s=>s.checkpoint.verified=false,
    s=>s.skills[0].version='2',s=>s.tools=[],s=>s.effort='high',s=>s.estimateUsd=0.10,
    s=>s.estimateUsd=null,
  ]){
    const lib=demoLibrary()
    mutate(lib.sessions[0])
    assert.equal(recommendAgent(lib).action,'fresh')
  }
})

test('fresh cannot skip access, write, model, version, quota or budget checks',()=>{
  for(const scenario of ['missing','archived'])assert.equal(recommendAgent(demoLibrary(scenario),true).action,'blocked')
  for(const mutate of [
    r=>r.writeConflict=true,r=>r.authorized=false,r=>r.scope.account='',r=>r.budgetUsd=.01,
    r=>r.availableTools=[],r=>r.approvedSkills[0].version='2',r=>r.profiles[0].effort='low',
    r=>r.priority='local',r=>r.capabilities.push('publish'),
    (_,role)=>role.approved=false,(_,role)=>role.skills=[],(_,role)=>role.quotaRemaining=0,
    (_,role)=>role.quotaRemaining=null,(_,role)=>role.tools.push('mcp:write'),
  ]){
    const lib=demoLibrary()
    mutate(lib.request,lib.roles[0])
    for(const fresh of [false,true])assert.equal(recommendAgent(lib,fresh).action,'blocked',String(mutate))
  }
  const lib=demoLibrary()
  lib.roles=[]
  assert.equal(recommendAgent(lib).action,'blocked')
  lib.request.allowCreate=true
  assert.equal(recommendAgent(lib).action,'create')
  lib.request.authorized=false
  assert.equal(recommendAgent(lib).action,'blocked')
})

test('only comparable reviews rank roles, unmeasured latency and spend stay unknown',()=>{
  const lib=demoLibrary('different')
  const [a]=lib.roles
  const b=structuredClone(a)
  b.id='second'
  for(const row of b.history)row.roleId=b.id
  lib.roles.push(b)
  b.history[2].result='accepted'
  b.history.push(...['effort','model','roleVersion','kind','roleId'].map(key=>({...b.history[0],[key]:'other',result:'rejected'})))
  assert.equal(recommendAgent(lib).choice.role.id,b.id)
  b.history[2].result='rejected'
  assert.equal(recommendAgent(lib).choice.role.id,b.id)
  b.history[2].result='rework'
  for(const row of b.history)row.seconds=10
  assert.equal(recommendAgent(lib).choice.role.id,b.id)
  b.history[0].seconds=null
  assert.equal(recommendAgent(lib).alternatives[0].stats.medianSeconds,null)
  lib.request.priority='cost'
  for(const row of b.history)row.costUsd=.02
  for(const row of a.history)row.costUsd=.05
  assert.equal(recommendAgent(lib).choice.role.id,b.id)
  a.history=[]
  b.history=[]
  b.estimateUsd=.06
  assert.equal(recommendAgent(lib).choice.role.id,b.id)
  assert.equal(recommendAgent(lib).choice.stats,null)
})

test('receipt checks run first, even for a fresh request or unavailable route',()=>{
  for(const [scenario,action] of [['running','follow'],['uncertain','verify']]){
    const lib=demoLibrary(scenario)
    lib.request.authorized=false
    lib.roles=[]
    for(const fresh of [true,false])assert.equal(recommendAgent(lib,fresh).action,action)
  }
  const records=(...states)=>states.map(state=>({steps:[{state}]}))
  assert.equal(receiptGuard(records('Queued','Replied')),'follow')
  assert.equal(receiptGuard(records('Submitted','Stopped','Replied')),'verify')
  assert.equal(receiptGuard(records('Unconfirmed','Replied')),'verify')
  assert.equal(receiptGuard([{steps:[]}]),'verify')
  assert.equal(receiptGuard(records('Cleared','Not sent','Replied')) ,null)
})

test('idle release preserves role capabilities, evidence and checkpoint, or marks non-resumable',()=>{
  const lib=demoLibrary()
  const before=structuredClone(lib)
  const released=reclaimIdle(lib)
  assert.deepEqual(lib,before)
  assert.deepEqual(released.roles,before.roles)
  assert.deepEqual(released.sessions,before.sessions)
  assert.equal(released.instances.length,0)
  assert.equal(recommendAgent(released).action,'resume')
  lib.sessions[0].checkpoint.verified=false
  const unsafe=reclaimIdle(lib)
  assert.equal(unsafe.sessions[0].resumable,false)
  assert.equal(unsafe.sessions[0].checkpoint,null)
  assert.equal(recommendAgent(unsafe).action,'fresh')
  for(const scenario of ['busy','uncertain','running','stale'])assert.equal(reclaimIdle(demoLibrary(scenario)).instances.length,1)
  for(const mutate of [i=>i.pinned=true,i=>i.receipt='Stopped',i=>i.completed=false,i=>i.status='unknown']){
    const lib=demoLibrary()
    mutate(lib.instances[0])
    assert.equal(reclaimIdle(lib).instances.length,1)
  }
})

test('two requests for one assignment or one target cannot both submit',async()=>{
  const lib=demoLibrary()
  const {choice}=recommendAgent(lib)
  const another=demoLibrary()
  another.request.assignmentId='parallel'
  const trial=makeReservationTrial()
  const [token,duplicate,conflict]=await Promise.all([lib,lib,another].map(async input=>trial.reserve(input,choice)))
  assert.deepEqual([token,duplicate,conflict],[1,null,null])
  assert.equal(trial.reserve(lib,recommendAgent(lib,true).choice),null)
  assert.equal(trial.receipt(token,'Replied'),false)
  assert.equal(trial.submit(token,lib),true)
  assert.equal(trial.submit(token,lib),false)
  assert.equal(trial.receipt(token,'Unconfirmed'),true)
  assert.equal(trial.reserve(lib,choice),null)
  assert.equal(trial.reserve(another,choice),null)
  const observed={...lib,assignments:trial.snapshot()}
  assert.equal(recommendAgent(observed,true).action,'verify')
  assert.equal(reclaimIdle(observed).instances.length,1)
  assert.equal(trial.receipt(token,'Replied'),true)
  assert.equal(trial.receipt(token,'Not sent'),false)
  assert.equal(trial.reserve(lib,choice),null)
  assert.equal(trial.reserve(another,choice),2)
})

test('host recheck invalidates stale reservations and a confirmed non-send allows retry',()=>{
  const trial=makeReservationTrial()
  const lib=demoLibrary()
  const {choice}=recommendAgent(lib)
  const token=trial.reserve(lib,choice)
  assert.equal(trial.submit(token,demoLibrary('busy')),false)
  assert.equal(trial.snapshot()[0].state,'Cleared')
  const retry=trial.reserve(lib,choice)
  assert.equal(trial.submit(retry,lib),true)
  assert.equal(trial.receipt(retry,'Stopped'),true)
  assert.equal(trial.reserve(lib,choice),null)
  assert.equal(trial.receipt(retry,'Not sent'),true)
  assert.ok(trial.reserve(lib,choice))
})

test('ambiguous sessions and foreign target substitutions cannot obtain a reservation',()=>{
  const lib=demoLibrary()
  const choice=recommendAgent(lib).choice
  const trial=makeReservationTrial()
  const forged=structuredClone(choice)
  forged.session.scope.account='local-b'
  assert.equal(trial.reserve(lib,forged),null)
  lib.sessions.push(structuredClone(lib.sessions[0]))
  assert.equal(recommendAgent(lib).action,'fresh')
  assert.equal(trial.reserve(lib,choice),null)
  assert.deepEqual(trial.snapshot(),[])
})
