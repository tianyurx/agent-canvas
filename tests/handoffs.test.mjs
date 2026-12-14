import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newRecord, restoreHistory, markedDraft, latestExchange, recentExcerpt, maxRecords, applyObservations, canHandoff, pendingRoute, revision } from '../src/handoffs.ts'

const source = 's:12345678-0000-4000-8000-000000000001'
const target = 's:12345678-0000-4000-8000-000000000002'
test('tracking keys are unique, explicit, and enforce the native byte limit', () => {
  const record = newRecord(source, target)
  assert.match(record.token, /^[a-f0-9]{32}$/)
  assert.notEqual(record.token, newRecord(source,target).token)
  const draft = markedDraft('Continue in Codex', record.token)
  assert.equal(draft, 'Continue in Codex\n\n[UAC:' + record.token + ']')
  for (const invalid of ['  ', '中'.repeat(45000), draft]) assert.throws(() => markedDraft(invalid, record.token))
})
test('only unarchived Conductor sessions are eligible', () => {
  const a = {kind:'session',status:'idle',history:false}
  assert.equal(canHandoff(a),true)
  for (const b of [undefined,{...a,history:true},{...a,status:'archived'},{...a,kind:'child'},{...a,kind:'local'}]) assert.equal(canHandoff(b), false)
})
test('excerpt strips earlier tracking IDs, excludes tools and does not attach a stale answer', () => {
  const records = [{kind:'user',text:'old'},{kind:'assistant',text:'old answer'},{kind:'user',text:markedDraft('next', 'a'.repeat(32))},{kind:'tool',text:'private'}]
  assert.equal(recentExcerpt(records),'Request: next')
  assert.equal(recentExcerpt([...records,{kind:'assistant',text:'result'}]), 'Request: next\n\nResponse: result')
  assert.equal(recentExcerpt([{kind:'assistant',text:'unpaired'}]),'')
})
test('one current exchange supplies the same sanitized text to Forward and Hand off', () => {
  const marker = '[UAC:'+'e'.repeat(32)+']'
  const prior = [{kind:'user',at:1,text:'previous'},{kind:'assistant',at:1,text:'private answer'}]
  const request = {kind:'user',at:1,text:'  New task '+marker}
  const pending = [...prior,request,{kind:'result',at:1,text:'tool output'}]
  assert.equal(latestExchange(pending).reply,'')
  const complete = [...pending,{kind:'assistant',at:1,text:'Working'},{kind:'tool',at:1,text:'hidden input'},
    {kind:'assistant',at:1,text:'Ready '+marker},{kind:'result',at:1,text:'hidden result'}]
  assert.deepEqual(latestExchange(complete,'fixture'),{
    source:'fixture',request:'New task',requestAt:1,reply:'Ready',replyAt:1,
  })
  assert.equal(recentExcerpt(complete),'Request: New task\n\nResponse: Ready')
  for (const kind of ['system','assistant']) {
    const failed=[...complete,{kind,at:2,text:'private error',error:true}]
    assert.equal(recentExcerpt(failed),'Request: New task')
    assert.equal(latestExchange(failed).reply,'')
  }
  for(const last of [{...request,error:true},{...request,text:marker},{...request,text:'  '}]){
    assert.equal(latestExchange([...prior,last,{kind:'assistant',at:3,text:'orphan'}]),undefined)
    assert.equal(recentExcerpt([...prior,last]),'')
  }
  assert.equal(latestExchange([{kind:'assistant',at:3,text:'orphan'}]),undefined)
})
test('a forward retains its editable text while handoff summaries keep their Unicode limit', () => {
  const text = '🌱'.repeat(801)
  const events = [{kind:'user',text},{kind:'assistant',text}]
  assert.equal(latestExchange(events).reply,text)
  const summary = '🌱'.repeat(800)+'…'
  assert.equal(recentExcerpt(events),'Request: '+summary+'\n\nResponse: '+summary)
})
test('storage hydration validates both primary IDs, caps history and drops unknown content', () => {
  const row = newRecord(source,target)
  const wire = JSON.stringify([{...row,source:'l:xyz'},{...row,target:source},{...row,token:'!'},null,{...row,draft:'omit'},row])
  assert.deepEqual(restoreHistory(wire),[row])
  assert.equal(restoreHistory(JSON.stringify(Array.from({length:70},()=>newRecord(source,target)))).length,maxRecords)
  assert.throws(()=>restoreHistory('{}'))
})
test('observations require a matching token and post, and stale scans cannot delete or reassign evidence', () => {
  const a = newRecord(source,target)
  const b = newRecord(source,target)
  const rows = [a,b]
  const event = {token:a.token,posted:150,replied:null}
  assert.equal(applyObservations(rows,[{...event,posted:null,replied:500}]),rows)
  const posted = applyObservations(rows,[event])
  assert.equal(posted[0].posted,150)
  assert.equal(posted[1],b)
  assert.equal(applyObservations(posted,[{...event,posted:400,replied:500}]),posted)
  const replied = applyObservations(posted,[{...event,replied:500}])
  assert.equal(replied[0].replied,500)
  assert.equal(applyObservations(replied,[event]),replied)
  assert.deepEqual(applyObservations([],[event]),[])
})
test('route revisions are required in native mode and a separate brief needs a fresh decision after a post', () => {
  const row = newRecord(source,target)
  const next = newRecord(source,target)
  for (const routeRevision of [null, '','f'.repeat(63),'X'.repeat(64), 42]) assert.equal(revision({routeRevision},false),'')
  assert.equal(revision({routeRevision:'f'.repeat(64)},false),'f'.repeat(64))
  assert.equal(revision({id:source},true),source)
  const pending = pendingRoute([row,next], source,target)
  assert.equal(pending.drafts,2)
  assert.equal(pendingRoute([next,row],source,target).key,pending.key)
  const posted = pendingRoute([{...row,posted:1},next],source,target)
  assert.notEqual(posted.key,pending.key)
  assert.equal(posted.posted,1)
  assert.equal(pendingRoute([row],target,source).key,'')
  assert.equal(pendingRoute([{...row,posted:1,replied:2}],source,target).key,'')
})

test('history strips review text and invalid or premature verdicts, preserving only validated flags and times', () => {
  const row = {...newRecord(source,target),openFailed:true}
  const read = obj => restoreHistory(JSON.stringify([obj]))[0]
  assert.deepEqual(read({...row,review:{at:3,result:'accepted'}}),row)
  const done = {...row,posted:1,replied:2}
  for (const review of [null,{},'rework',{result:'accepted',at:0},{result:'message',at:3}]) {
    assert.deepEqual(read({...done,review}),done)
  }
  for (const result of ['rework','accepted']) {
    assert.deepEqual(read({...done,review:{result,at:3,chat:'secret'},targetRevision:'ignored'}),{...done,review:{result,at:3}})
  }
  assert.equal(read({...row,openFailed:'true'}).openFailed,undefined)
})
