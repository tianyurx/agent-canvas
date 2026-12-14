import test from 'node:test'
import assert from 'node:assert/strict'
import { demoCollaboration, reviewCollaboration } from '../src/collaborationReview.ts'

test('paired wall time includes planning, transfer, conflicts, retries and review',()=>{
  const input=demoCollaboration()
  const result=reviewCollaboration(input)
  assert.equal(result.decision,'parallel')
  assert.equal(result.serial.seconds,43)
  assert.equal(result.parallel.seconds,32)
  assert.equal(result.parallel.accepted,3)
  assert.ok(Math.abs(result.parallel.costUsd-.12)<1e-8)
  for(const {parallel} of input.pairs){
    parallel.phases.conflicts.seconds=6
    parallel.phases.retries.seconds=6
  }
  assert.equal(reviewCollaboration(input).decision,'serial')
  input.pairs[0].serial.phases.transfer.seconds=null
  assert.equal(reviewCollaboration(input).decision,'undecided')
})

test('one over-budget, unknown or rejected run prevents selection even with a good median',()=>{
  for(const mutate of [
    run=>run.phases.review.costUsd=null,run=>run.phases.execution.costUsd=.16,
    run=>run.phases.transfer.costUsd=-1,run=>run.accepted=false,
  ]){
    const input=demoCollaboration()
    mutate(input.pairs[0].parallel)
    assert.equal(reviewCollaboration(input).decision,'serial')
    mutate(input.pairs[1].serial)
    assert.equal(reviewCollaboration(input).decision,'undecided')
  }
  const input=demoCollaboration()
  input.overlappingWrites=true
  assert.equal(reviewCollaboration(input).decision,'serial')
  input.pairs[0].serial.phases.transfer.costUsd=null
  assert.equal(reviewCollaboration(input).serial.costUsd,null)
  assert.equal(reviewCollaboration(input).decision,'undecided')
})

test('observations, workspaces, protocols, unconfirmed use and duplicates stay separate',()=>{
  for(const mutate of [
    p=>p.serial.conditions.source='observed',p=>p.serial.conditions.effort='low',
    p=>p.parallel.conditions.checks='other',p=>p.serial.confirmedUse=false,
    p=>p.parallel.accepted=null,p=>p.caseId='paired-2',
  ]){
    const input=demoCollaboration()
    mutate(input.pairs[0])
    input.pairs.push(...demoCollaboration('Beacon').pairs)
    const result=reviewCollaboration(input)
    assert.equal(result.decision,'undecided')
    assert.equal(result.parallel.rated,2)
  }
})

test('suggestions require two distinct confirmed corrections for the exact skill and scope',()=>{
  const input=demoCollaboration('Beacon')
  assert.match(reviewCollaboration(input).suggestion,/MCP tools.*Beacon/)
  for(const mutate of [
    f=>f.conditions.source='observed',f=>f.conditions.baselineSha256='other',f=>f.conditions.account='other',
    f=>f.conditions.revision='2',f=>f.confirmedUse=false,f=>f.confirmed=false,f=>f.correction='other',
  ]){
    const copy=structuredClone(input)
    mutate(copy.feedback[0])
    copy.feedback.push(copy.feedback[1],...demoCollaboration('Atlas').feedback)
    assert.equal(reviewCollaboration(copy).suggestion,null)
    assert.equal(reviewCollaboration(copy).corrections,1)
  }
  input.tracking=false
  const result=reviewCollaboration(input)
  assert.equal(result.corrections,0)
  assert.equal(result.suggestion,null)
  assert.equal(result.parallel.rated,0)
})
