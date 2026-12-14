import { startOfDay } from 'date-fns'
import { horizon, minute, type Projection, type Schedule } from './schedules.ts'

export type CalendarStart = { at:number; task:Schedule; peer?:CalendarStart }
export type CalendarDay = { events:CalendarStart[]; hours:Map<number, CalendarStart[]>; nearby:number }

// A task may repeat several times inside the margin. Keep the closest
// *other* task in each direction, including across local midnight.
export function calendarDays(windows:Projection[][], visible:Set<string>, from:number, until:number, margin:number) {
  const starts:CalendarStart[]=[]
  const range=margin*minute
  for(const rows of windows) for(const row of rows) {
    for(const at of row.times) if(at>=from-range && at<until+range) starts.push({at,task:row.task})
  }
  starts.sort((a,b)=>a.at-b.at)
  for(const step of [1,-1]) {
    let last:CalendarStart|undefined, other:CalendarStart|undefined
    for(let i=step===1?0:starts.length-1;i>=0 && i<starts.length;i+=step) {
      const current=starts[i]
      if(last?.task.id!==current.task.id) other=last
      if(other && Math.abs(current.at-other.at)<=range &&
        (!current.peer || Math.abs(current.at-current.peer.at)>Math.abs(current.at-other.at))) current.peer=other
      last=current
    }
  }
  const days=new Map<number,CalendarDay>()
  for(const event of starts) {
    if(event.at<from || event.at>=until || !visible.has(event.task.id)) continue
    const date=new Date(event.at), key=+startOfDay(date)
    let day=days.get(key)
    if(!day) { day={events:[],hours:new Map(),nearby:0}; days.set(key,day) }
    day.events.push(event)
    if(event.peer) day.nearby++
    const hour=date.getHours()
    if(!day.hours.has(hour))day.hours.set(hour,[])
    day.hours.get(hour)!.push(event)
  }
  return days
}

// Anchor projections to the existing seven-day review. Date cells use
// local midnights, so a page can cross an extra window at a DST change.
export function calendarWindows(now:number, from:number, until:number) {
  const windows:number[]=[]
  for(let at=now;at<until+60*minute;at+=horizon) if(at+horizon>from-60*minute) windows.push(at)
  return windows
}
