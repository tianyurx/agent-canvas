import test from 'node:test'
import assert from 'node:assert/strict'
import { planningHints, recentWork, purposeKind } from '../src/workStyle.ts'
import { defaultProfile, createProfileStore } from '../src/profileData.ts'

const style={purpose:'主要做数据分析，私有信息 example',priority:'cost'}
const hints=(text,profile=defaultProfile,task='',manual=null)=>planningHints(text,profile,style,task,manual)
test('memory supplies only a local fallback for unclear work',()=>{
  assert.equal(purposeKind('I write weekly reports'),'writing')
  assert.equal(purposeKind('日常工作主要写周报'),'writing')
  assert.equal(purposeKind('software development'),'code')
  assert.equal(hints('').kind,'general')
  assert.equal(hints('Continue').kind,'analysis')
  assert.equal(hints('继续').fromPurpose,true)
  assert.equal(hints('Fix a bug').kind,'debug')
  assert.equal(hints('Review this patch').fromPurpose,false)
  assert.equal(hints('Continue',defaultProfile,'writing').kind,'writing')
  assert.equal(hints('Continue').priority,'cost')
  assert.equal(hints('Continue',defaultProfile,'','speed').priority,'speed')
  assert.equal(hints('Continue',{...defaultProfile,priority:'speed'}).priority,'speed')
  assert.equal(hints('Continue',{...defaultProfile,byTask:{analysis:'balanced'}}).priority,'balanced')
  assert.equal(planningHints('Continue',defaultProfile).priority,'balanced')
  assert.equal(JSON.stringify(hints('Continue')).includes('example'),false)
})

test('memory cannot weaken a local-only restriction or manufacture permission',()=>{
  for (const profile of [{priority:'local'},{byTask:{general:'local'}},{byTask:{analysis:'local'}}]){
    const plan=hints('Continue',{...defaultProfile,...profile},'','speed')
    assert.equal(plan.priority,'local')
    assert.equal(plan.fromPriority,false)
  }
  assert.equal(hints('Debug this',{...defaultProfile,byTask:{debug:'local'}},'analysis','speed').priority,'local')
  const store=createProfileStore(null,true)
  store.remember('analysis','balanced')
  assert.deepEqual(store.read().data.byTask,{})
  store.remember('analysis','balanced',true)
  assert.equal(hints('Continue',store.read().data).priority,'balanced')
})

test('a new rating or removal updates recent work with no independent history',()=>{
  const row={check:'accepted',outcome:'replied',category:'chat',plan:{priority:'speed',task:'debug'}}
  const ignored=['assistant','forward'].map(category=>({...row,category})).concat(
    {...row,outcome:'stopped'}, {...row,plan:undefined}, {...row,check:null})
  assert.equal(recentWork(ignored),null)
  assert.equal(recentWork([row,row,...ignored]).common,undefined)
  assert.deepEqual(recentWork([row,row,row,...ignored,{...row,check:'rework'}]),
    {rated:4,accepted:3,common:'debug',priority:'speed'})
  const other={...row,plan:{priority:'cost',task:'code'}}
  assert.equal(recentWork([row,other,row,other,row,other]).priority,undefined)
  assert.deepEqual(recentWork([...Array(20).fill(other),...Array(20).fill(row)]),
    {accepted:20,rated:20,common:'code',priority:'cost'})
  assert.equal(recentWork([]),null)
})
