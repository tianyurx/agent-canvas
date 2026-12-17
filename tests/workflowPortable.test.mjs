import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {toTeam,editRole,compare} from '../src/workflowDraft.ts'
import {bind,createExecutors,exportWorkflow,importWorkflow,methodKey,standing} from '../src/workflowPortable.ts'

const base=JSON.parse(readFileSync(new URL('./fixtures/workflows.json',import.meta.url))).base
const codex={provider:'codex',model:'gpt-5.4',effort:'high'},claude={provider:'claude',model:'sonnet',effort:'medium'}
const memory=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)}}

test('a method survives export and import, without its schedule',()=>{
  const w={...base,schedule:{cadence:'daily',day:1,time:'09:00'}}
  const raw=exportWorkflow(w),back=importWorkflow(raw)
  assert.equal(back.schedule,null)
  assert.deepEqual({...back,schedule:w.schedule},w)
  assert.equal(methodKey(back),methodKey(w))
  assert.deepEqual(compare({...w,schedule:null},back),[])
  assert.doesNotMatch(raw,/codex|sonnet|account|provider/)
})
test('an exported time from an older file is not carried over',()=>{
  assert.equal(importWorkflow(JSON.stringify({...base,schedule:{cadence:'daily',day:1,time:'09:00'}})).schedule,null)
})
test('damaged, ambiguous and oversized files are refused',()=>{
  const good=JSON.stringify(base)
  for(const raw of ['','{','a: 1','null','[]',good.slice(0,-1),good.replace('{','{"title":"Shown first",'),
    '['.repeat(5000)+']'.repeat(5000),JSON.stringify({...base,format:'canvas.workflow.v2'}),
    JSON.stringify({...base,token:'x'}),' '.repeat(2_000_001)])assert.throws(()=>importWorkflow(raw),raw.slice(0,40))
  assert.ok(importWorkflow('﻿'+good))
})
test('changing who runs a role leaves every other part of the team alone',()=>{
  const {team,order}=toTeam(base)
  const first=order[0]
  const a=bind(team,order,{[first]:codex}),b=bind(team,order,{[first]:claude})
  assert.deepEqual({...a,targets:0},{...b,targets:0})
  assert.deepEqual(a.parts,team.parts)
  assert.deepEqual([a.targets[0],b.targets[0]],[codex,claude])
  assert.ok(a.targets.slice(1).every(t=>t===null))
  assert.equal(bind(team,order,{gone:codex}).targets.every(t=>t===null),true)
  assert.equal(bind(team,order,undefined),team)
  assert.notEqual(methodKey(editRole(base,first,{instruction:'Something else'})),methodKey(base))
})
test('executor choices stay local to a workflow and reject invalid data',()=>{
  const disk=memory(),one=createExecutors(()=>disk),two=createExecutors(()=>disk)
  one.save('shop-a',{r1:codex})
  two.save('shop-b',{r1:claude})
  assert.deepEqual(Object.fromEntries(createExecutors(()=>disk).read()),{'shop-a':{r1:codex},'shop-b':{r1:claude}})
  for(const bad of [{r1:{...codex,token:'x'}},{r1:{...codex,provider:'nobody'}},{r1:{...codex,model:''}},{'':codex}])
    assert.throws(()=>one.save('shop-a',bad))
  one.save('shop-a',{})
  assert.equal(createExecutors(()=>disk).read().has('shop-a'),false)
  disk.setItem('canvas.workflow-executors.v1','{"shop-a":{"r1":{"provider":"x"}}}')
  assert.deepEqual(createExecutors(()=>disk).read().get('shop-a'),{})
  disk.setItem('canvas.workflow-executors.v1','broken')
  assert.equal(createExecutors(()=>disk).read().size,0)
})
test('a missing executor is reported, not replaced',()=>{
  assert.equal(standing(undefined,undefined),'auto')
  assert.equal(standing(codex,undefined),'unchecked')
  assert.equal(standing(codex,[codex,claude]),'ready')
  assert.equal(standing(codex,[claude]),'unavailable')
})
