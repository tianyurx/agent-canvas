import {test} from 'node:test'
import assert from 'node:assert/strict'
import {captureTeam,readTeams,replaceTeam,sampleTeam,validateTeam} from '../src/agentTeam.ts'
import {planProject} from '../src/projectRun.ts'

const now=Date.now()
const ctx={profile:{v:1,language:'en',axis:'topic',priority:'balanced',byTask:{}},now,rows:[],catalog:null,
  availability:{checkedAt:now,installed:['ollama'],tags:['qwen3-coder:30b'],auth:{}},priority:'local'}
const source='agent:project:'+'b'.repeat(32)
const team=sampleTeam(false)
const make=(goal,options)=>planProject(source,goal,team.parts,'work',{...ctx,...options})

test('save a plan without private run fields and bind a new goal without changing the dependency graph',()=>{
  const plan=make('OLD_BRIEF')
  plan.reviewSharing=true
  Object.assign(plan.steps[0],{result:{text:'PRIVATE_REPLY'},reuse:{id:'OLD_AGENT'}})
  plan.steps[0].decision.account={identity:'ACCOUNT'}
  const t=validateTeam({...captureTeam(plan),name:'Delivery'})
  assert.doesNotMatch(JSON.stringify(t),/OLD_BRIEF|PRIVATE_REPLY|OLD_AGENT|ACCOUNT|agent:project:/)
  assert.deepEqual(t.parts,team.parts)
  assert.equal(t.reviewSharing,true)
  const restored=make('FRESH_GOAL',{targets:t.targets})
  assert.ok(restored.steps.every(s=>s.prompt.includes('FRESH_GOAL')&&s.decision?.record.selected==='ollama'))
  assert.deepEqual(restored.steps[3].piece.after,['p2','p3'])
})
test('missing routes and changed effort do not fall back to an unapproved option',()=>{
  const {targets}=captureTeam(make('First'))
  targets[0]={...targets[0],effort:'high'}
  targets[1]={...targets[1],model:'other'}
  targets[2]={provider:'claude',model:'sonnet',effort:'medium'}
  const {steps}=make('Next',{targets})
  assert.deepEqual(steps.map(s=>!!s.decision),[false,false,false,true])
  assert.throws(()=>make('Next',{targets:targets.slice(1)}))
  assert.throws(()=>make('Next',{targets,single:true}))
})
test('reject corrupt libraries, extra authority, reordered roles, invalid coordinates and cycles',()=>{
  const patch=values=>assert.throws(()=>readTeams([{...team,...values}]))
  patch({scope:'profile'})
  patch({parts:[...team.parts].reverse()})
  patch({positions:[{x:NaN,y:0},...team.positions.slice(1)]})
  patch({targets:[{provider:'codex',model:'model',effort:'high',approval:true},null,null,null]})
  patch({parts:[{...team.parts[0],after:['p4']},...team.parts.slice(1)]})
  patch({parts:[{...team.parts[0],after:['absent']},...team.parts.slice(1)]})
  patch({targets:[]})
  assert.throws(()=>readTeams([team,team]))
})
test('stale changes cannot overwrite or delete another edit, including case-only name collisions',()=>{
  const saved=replaceTeam(undefined,undefined,team)
  const changed={...team,reviewSharing:false}
  const updated=replaceTeam(saved,saved[0],changed)
  assert.throws(()=>replaceTeam(updated,saved[0],undefined))
  assert.throws(()=>replaceTeam(updated,saved[0],team))
  assert.throws(()=>replaceTeam(updated,undefined,{...team,name:team.name.toUpperCase()}))
  assert.deepEqual(replaceTeam(updated,updated[0],undefined),[])
})
