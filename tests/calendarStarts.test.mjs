import test from 'node:test'
import assert from 'node:assert/strict'
import { calendarDays, calendarWindows } from '../src/calendarStarts.ts'
import { analyse, demoInventory, horizon, minute, projectWindow } from '../src/schedules.ts'
import { addDays, startOfDay } from 'date-fns'

const now=+new Date(2026,11,14,8), start=+startOfDay(now)
test('single startup per task, filtered peers and no self conflict',()=>{
  const data=demoInventory(now,true)
  const {rows}=analyse(data.tasks,now)
  const ids=new Set(data.tasks.map(t=>t.id))
  const bucket=calendarDays([rows],ids,start,+addDays(start,7),5).get(start)
  assert.equal(bucket.hours.get(9).length,4)
  assert.equal(bucket.nearby,5)
  assert(!bucket.events.find(e=>e.task.state!=='active'))
  const filtered=calendarDays([rows],new Set(['example-0']),start,+addDays(start,7),5).get(start)
  assert.equal(filtered.events.length,1)
  assert.equal(filtered.nearby,1)
  const solo=calendarDays([[{task:{id:'solo'},times:[now,now+minute]}]],new Set(['solo']),start,start+horizon,5)
  assert.equal(solo.get(start).nearby,0)
})
test('matches across midnight and same task bursts, respecting the exact margin',()=>{
  const rows=[{task:{id:'a'},times:[start,start+minute,start+2*minute]},{task:{id:'b'},times:[start-minute]}]
  const days=margin=>calendarDays([rows],new Set(['a']),start,start+horizon,margin).get(start)
  assert.equal(days(3).nearby,3)
  assert.equal(days(2).nearby,2)
  assert.equal(days(0).nearby,0)
})
test('a DST transition and multiple weekly slices preserve local recurring hours',()=>{
  for(const month of [2,9]){
    const first=+new Date(2026,month,1), end=+addDays(first,42)
    const task=demoInventory(first).tasks[1]
    const slices=calendarWindows(first,first,end).map(t=>projectWindow([task],t).rows)
    const days=calendarDays(slices,new Set([task.id]),first,end,5)
    assert.equal(days.size,42)
    for(const d of days.values())assert.deepEqual(d.events.map(e=>new Date(e.at).getHours()),[9])
  }
})
