import test from 'node:test'
import assert from 'node:assert/strict'
import { project, analyse, compare, minute, horizon, demoInventory, shiftRule, safeShift, suggestShift } from '../src/schedules.ts'

const start=+new Date(2026,11,7,8)
const stamp=(d,h,m=0)=>+new Date(2026,11,d,h,m)
function task(id,rule,ruleType='cron',extras={}){
  return {id,name:id,source:ruleType==='cron'?'claude':'codex',ruleType,rule,state:'active',anchor:stamp(6,7),...extras}
}

test('daily RRULE and local cron align across providers, independent of matching text',()=>{
  const a=task('a','RRULE:FREQ=DAILY;BYHOUR=21;BYMINUTE=0;BYSECOND=0','rrule')
  const b=task('b','0 21 * * *')
  const c=task('c','0 21 * * *','cron',{state:'paused'})
  const d={...c,id:'d',state:'unknown'}
  const {rows,clashes}=analyse([a,b,c,d],start)
  assert.equal(clashes.length,1)
  assert.equal(clashes[0].match,null)
  assert.equal(clashes[0].exact,7)
  assert.equal(rows[0].next,stamp(7,21))
  assert.equal(rows[2].times.length,0)
  assert.equal(rows[3].times.length,0)
  assert.equal(compare(rows[0],project(b,start,15),5),null)
  assert.equal(compare(rows[0],project(b,start,15),15).count,7)
})

test('one row per pair, with independent evidence even when start times differ',()=>{
  const a=task('a','15 12 * * *','cron',{contentKey:'x',scope:'ws'})
  const b={...a,id:'b',rule:'45 13 * * *'}
  const c=task('c','0 14 * * *','cron',{name:'Daily-build'})
  const d={...c,id:'d',name:'daily build'}
  const {clashes}=analyse([a,b,c,d],start,0)
  assert.equal(clashes.length,2)
  assert.equal(clashes[0].match,'body')
  assert.equal(clashes[0].first,null)
  assert.equal(clashes[0].shared,true)
  assert.equal(clashes[1].match,'name')
  assert.equal(clashes[1].exact,7)
  assert.equal(clashes[1].shared,false)
})

test('a weekday-only rule and a weekly schedule collide Monday and Wednesday',()=>{
  const a=task('weekdays','0 10 * * MON-FRI')
  const b=task('week','FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=10;BYMINUTE=5','rrule')
  assert.equal(analyse([a,b],start,5).clashes[0].count,2)
  assert.equal(analyse([a,b],start,4).clashes.length,0)
  assert.equal(project({...b,rule:b.rule+';COUNT=1'},start).times.length,1)
})

test('explicit cron zones, one-offs and intervals use the same instant window',()=>{
  const utc=Date.UTC(2026,11,7,16)
  const daily=task('la','0 9 * * *','cron',{timeZone:'America/Los_Angeles'})
  const once=task('once',String(utc+60*minute),'once')
  const timer=task('timer',String(12*60*minute),'interval',{anchor:utc+60*minute})
  assert.equal(analyse([daily,once,timer],utc,0).clashes.length,3)
  assert.equal(project(timer,utc).times.length,14)
  assert.equal(project({...once,rule:String(utc+horizon)},utc).next,null)
  assert.equal(project({...once,rule:String(utc-1)},utc).next,null)
  assert.equal(project({...once,rule:String(utc)},utc).next,utc)
  assert.equal(project(daily,Date.UTC(2026,2,8,12)).next,Date.UTC(2026,2,8,16))
})

test('never treat malformed, unsupported or undated patterns as a clear schedule',()=>{
  for(const spec of ['FREQ=SECONDLY','FREQ=DAILY;BYMONTHDAY=31;BYMONTH=2','FREQ=MINUTELY;INTERVAL=0',
      'FREQ=HOURLY;BYHOUR=22;BYSECOND=50','FREQ=DAILY;BYHOUR=29','FREQ=WEEKLY;BYDAY=XX','FREQ=DAILY;COUNT=0',
      'FREQ=DAILY;INTERVAL=7;BYDAY=WE','FREQ=DAILY;BYHOUR=0;BYHOUR=3']){
    assert.ok(project(task('bad',spec,'rrule'),start).issue,spec)
  }
  assert.ok(project(task('bad','FREQ=HOURLY;INTERVAL=2','rrule',{anchor:null}),start).issue)
  assert.ok(project(task('bad','*/5 * * * * ; test'),start).issue)
  assert.ok(project(task('bad','3','interval'),start).issue)
  assert.ok(project(task('bad','','unknown'),start).issue)
  assert.ok(project(task('bad','* * * * *'),start).issue)
  const many=analyse(Array.from({length:132},(_,i)=>task('t'+i,'0 8 * * *')),start)
  assert.equal(many.rows.filter(r=>r.issue).length,4)
})

test('trial only compares active items and can find a new conflict after a shift',()=>{
  const all=demoInventory(start).tasks
  const moved=project(all[1],start,15)
  const extra=project(task('new','15 9 * * *'),start)
  assert.equal(compare(moved,extra,0).exact,7)
  assert.equal(compare(moved,project(all[1],start),60),null)
  assert.equal(analyse(all,start).clashes.length,2)
  assert.equal(analyse(all,start,0).clashes.length,1)
})

test('recommend a local wall time only after checking the whole week and all sources',()=>{
  const a=task('a','FREQ=DAILY;BYHOUR=21;BYMINUTE=0;BYSECOND=0','rrule')
  const b=task('b','0 21 * * *')
  const later=task('later','19 21 * * SUN')
  const pair=analyse([a,b],start).rows
  assert.equal(suggestShift(pair[0],pair,start,5),15)
  assert.equal(safeShift(pair[0],pair,start,5,15).next,stamp(7,21,15))
  const {rows}=analyse([a,b,later],start)
  assert.equal(safeShift(rows[0],rows,start,5,15),null)
  assert.equal(suggestShift(rows[0],rows,start,5),30)
  assert.equal(suggestShift(rows[0],rows,start,30),60)
  const unknown=analyse([a,b,task('unknown','bad')],start).rows
  assert.equal(suggestShift(unknown[0],unknown,start,5),null)
  const late=stamp(7,21,3)
  const after=analyse([a,b],late).rows
  assert.equal(suggestShift(after[0],after,late,5),null)
})

test('wall time edits preserve rule format and selected days, with no day rollover',()=>{
  const rule='RRULE:FREQ=WEEKLY;BYDAY=MO,WE;BYMINUTE=55;BYHOUR=07;BYSECOND=00;INTERVAL=1'
  assert.equal(shiftRule(task('a',rule,'rrule'),10).rule,rule.replace('55','05').replace('07','08'))
  assert.equal(shiftRule(task('a','00  07 * * MON-FRI'),5).rule,'05  07 * * MON-FRI')
  for(const t of [task('a','50 23 * * 1-5'),task('b','0 21 * * *','cron',{timeZone:'UTC'}),
    task('c','10,30 9 * * *'), task('d',rule+';COUNT=2','rrule'),
    task('e','FREQ=DAILY;BYHOUR=8,9;BYMINUTE=30','rrule'),task('f','0 3 * * *','cron',{state:'paused'})]){
    assert.equal(shiftRule(t,15),null)
  }
  assert.equal(shiftRule(task('a','0 21 * * *'),42),null)
})

test('one LaunchAgent merges overlapping calendar entries before evaluation',()=>{
  const calendar=task('local','0 9 * * *','cron',{source:'launchd',
    rules:['30 17 * * 1-5','0 9 * * *','0 9 * * MON','0 9 * * *']})
  const p=project(calendar,start)
  assert.equal(p.issue,'')
  assert.equal(p.next,stamp(7,9))
  assert.equal(p.times.length,12)
  assert.deepEqual(p.times.slice(0,3),[stamp(7,9),stamp(7,17,30),stamp(8,9)])
  assert.equal(compare(p,p,5),null)
  assert.equal(project({...calendar,state:'paused'},start).next,null)
  assert.equal(project({...calendar,state:'unknown'},start).next,null)
  assert.equal(project({...calendar,rules:['0 9 * * *','bad']},start).next,null)
  assert.equal(project({...calendar,rules:Array(257).fill('0 9 * * *')},start).next,null)
  assert.equal(shiftRule(calendar,15),null)
  const extra=project({...calendar,intervalMs:240000},start)
  assert.ok(extra.issue)
  assert.deepEqual(extra.times,p.times)
})

test('agent and system pairs lead review, but only the agent can shift',()=>{
  const {rows,clashes}=analyse(demoInventory(start,true).tasks,start)
  assert.equal(clashes[0].left.task.source,'codex')
  assert.equal(clashes[0].right.task.source,'launchd')
  assert.equal(clashes[0].count,7)
  assert.ok(clashes.some(c=>c.left.task.source==='launchd'&&c.right.task.source==='crontab'))
  assert.equal(suggestShift(rows[0],rows,start,5),30)
  assert.equal(suggestShift(clashes[0].right,rows,start,5),null)
  const gap=rows.find(r=>r.task.ruleType==='interval')
  assert.match(gap.issue,/No fixed start/)
  assert.equal(gap.next,null)
})

test('reported system starts stay bounded and never imply a repeat',()=>{
  const windows=task('win','','upcoming',{source:'windows',starts:[stamp(8,9),stamp(8,9),stamp(6,9)]})
  const timer=task('sync','','upcoming',{source:'systemd',starts:[stamp(7,9)]})
  const {clashes,rows}=analyse([windows,timer,task('worker','0 9 * * *')],start)
  assert.equal(clashes.length,2)
  assert.deepEqual(rows[0].times,[stamp(8,9)])
  assert.deepEqual(rows[1].times,[stamp(7,9)])
  assert.match(rows[0].issue,/Only reported/)
  for(const starts of [[],[Number.NaN],['bad'],[0],[-1],[stamp(20,1)]]){
    assert.equal(project({...windows,starts},start).next,null)
  }
})

test('unanchored system intervals do not crowd out known starts or block an agent',()=>{
  const many=Array.from({length:150},(_,i)=>task('it'+i,'300000','interval',{source:'launchd',anchor:null}))
  const {clashes,rows}=analyse([...many,task('backup','0 14 * * *','cron',{source:'crontab'}),task('agent','0 14 * * *')],start)
  assert.equal(clashes.length,1)
  assert.equal(clashes[0].count,7)
  assert.equal(suggestShift(rows.at(-1),rows,start,5),15)
})
