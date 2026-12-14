import { test } from 'node:test'
import assert from 'node:assert/strict'
import { begin, makeBook, parseBooks, scopeStatus, transition, addSchedules, outstanding } from '../src/playbooks.ts'
import { analyse } from '../src/schedules.ts'
const now=+new Date(2026,11,14,7,59)
const recipe={goal:'Prepare a report',timing:{cadence:'daily',day:1,time:'08:00'},criteria:'Include sources',model:'fixture:1'}
const book=()=>makeBook(recipe,[],now)
test('one claim per due time, no catch-up billing or overlapping runs',()=>{
 const b=book()
 assert.equal(begin(b,now),b)
 const first=begin(b,b.next)
 assert.equal(first.runs[0].state,'running')
 assert.equal(begin(first,b.next),first)
 assert.equal(begin(first,now,true),first)
 const again=begin(first,first.next)
 assert.equal(again.runs.length,1)
 assert.ok(again.next>first.next)
 const late=begin(b,b.next+300000)
 assert.equal(late.runs[0].state,'due')
 const zoneChange=begin({...b,zone:'other'},b.next)
 assert.equal(zoneChange.runs[0].state,'due')
 const paused={...b,next:null}; assert.equal(begin(paused,b.next),paused)
})
test('one explicit decision per matching run and no approval inheritance',()=>{
 let b=book()
 for(let i=0;i<8;i++){
   b=begin(b,b.next)
   const run=b.runs[0].id
   assert.throws(()=>transition(b,run,'accepted',now))
   assert.throws(()=>transition(b,'other','ready',now,'some evidence'))
   assert.throws(()=>transition(b,run,'ready',now,''))
   assert.throws(()=>transition(b,run,'ready',now,'x'.repeat(6001)))
   b=transition(b,run,'ready',now,'private answer')
   assert.deepEqual(scopeStatus(b.runs[0]),{process:'reported_complete',review:'pending'})
   b=transition(b,run,i===3?'changes_requested':'accepted',now)
   assert.throws(()=>transition(b,run,'accepted',now))
   assert.equal(b.rejected,i>=3)
   assert.equal(outstanding(b.runs[0]),false)
 }
 assert.equal(b.runs.length,6)
 assert.equal(b.approvals,7)
 assert.equal(parseBooks(JSON.stringify([b]))[0].runs[1].result,'')
 assert.equal(book().approvals,0)
})
test('a reminder is not a completed task, failed jobs never count as approvals',()=>{
 const b=begin({...book(),model:''},now,true)
 const id=b.runs[0].id
 assert.equal(b.runs[0].state,'due')
 assert.equal(scopeStatus(transition(b,id,'skipped',now).runs[0]),null)
 assert.throws(()=>transition(b,id,'ready',now,'invented'))
 const task=transition(b,id,'task',now)
 assert.equal(scopeStatus(task.runs[0]).process,'in_progress')
 assert.equal(transition(task,id,'ready',now,'done').runs[0].review,'pending')
 const active=begin(book(),now,true)
 const failed=transition(active,active.runs[0].id,'failed',now)
 assert.equal(failed.approvals,0)
 assert.throws(()=>transition(failed,active.runs[0].id,'accepted',now))
})
test('reject duplicate templates and unsafe persisted records, compare recurring times',()=>{
 const b=book()
 assert.throws(()=>makeBook({...recipe,goal:'  Prepare    a REPORT '},[b],now))
 const second=makeBook({...recipe,goal:'Separate report'},[b],now)
 const inventory=addSchedules({sources:[],tasks:[]},[b,second])
 assert.equal(analyse(inventory.tasks,now).clashes.length,1)
 for(const wrong of [{model:'tag:cloud'},{model:'--flag'},{next:0},{approvals:-1},{timing:{...recipe.timing,time:'13:67'}}])
   assert.throws(()=>parseBooks(JSON.stringify([{...b,...wrong}])))
 assert.throws(()=>parseBooks(JSON.stringify([b,b])))
})
