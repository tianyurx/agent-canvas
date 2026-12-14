import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { addDays, addMonths, differenceInCalendarDays, eachDayOfInterval, format, startOfDay, startOfMonth } from 'date-fns'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { calendarDays, calendarWindows, type CalendarStart } from './calendarStarts'
import { horizon, isSystem, projectWindow, type Clash, type Projection, type Schedule } from './schedules'
import './scheduleCalendar.css'

type Props={
  rows:Projection[]; visible:Projection[]; now:number; margin:number; clashes:Clash[]
  label:(task:Schedule)=>string; filters:ReactNode; open:(id:string)=>void; review:(clash:Clash)=>void
}
const time=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const count=(n:number)=>n===1?'1 start':n+' starts'
const hourLabel=(h:number)=>String(h).padStart(2,'0')+':00'
const key=(a:string,b:string)=>JSON.stringify([a,b].sort())

export function ScheduleCalendar({rows,visible,now,margin,clashes,label,filters,open,review}:Props) {
  const today=+startOfDay(now), last=+addMonths(startOfMonth(now),2)
  const [month,setMonth]=useState(false)
  const [day,select]=useState(today)
  const [hour,focus]=useState<number|null>(null)
  const [limit,show]=useState(60)
  const weekStart=+addDays(today,Math.floor(differenceInCalendarDays(day,today)/7)*7)
  const start=month?+startOfMonth(day):weekStart
  const until=month?+addMonths(start,1):Math.min(last,+addDays(start,7))
  const dates=eachDayOfInterval({start,end:until-1})
  const from=Math.max(start,today)
  const range=month?format(day,'MMMM yyyy'):format(start,'MMM d')+' – '+format(until-1,'MMM d, yyyy')
  const indices=useMemo(()=>calendarWindows(now,from,until),[now,from,until])
  // Reuse the reviewed projection. Yield between future weeks and cancel
  // immediately when the user switches pages or refreshes the inventory.
  const [forecast,setForecast]=useState<{indices:number[];rows:Projection[];data:Projection[][]}>()
  useEffect(()=>{
    if(indices.length===1 && indices[0]===now)return
    const tasks=rows.map(r=>r.task)
    const data:Projection[][]=[]
    let timer=window.setTimeout(next,0)
    function next(){
      const at=indices[data.length]
      data.push(at===now?rows:projectWindow(tasks,at).rows)
      if(data.length<indices.length)timer=window.setTimeout(next,0)
      else setForecast({indices,rows,data})
    }
    return ()=>window.clearTimeout(timer)
  },[indices,rows,now])
  const windows=useMemo(()=>indices.length===1 && indices[0]===now?[rows]:
    forecast?.indices===indices && forecast.rows===rows?forecast.data:null,[indices,rows,forecast,now])
  const days=useMemo(()=>calendarDays(windows??[],new Set(visible.map(r=>r.task.id)),from,until,margin),
    [windows,visible,from,until,margin])
  const pairs=useMemo(()=>new Map(clashes.filter(c=>c.first).map(c=>[key(c.left.task.id,c.right.task.id),c])),[clashes])
  const hours=[...new Set([...days.values()].flatMap(d=>[...d.hours.keys()]))].sort((a,b)=>a-b)
  const selected=days.get(day)
  const agenda=(hour===null?selected?.events:selected?.hours.get(hour))??[]
  const laterLimited=windows?.some(window=>window!==rows && window.some(r=>r.issue && r.times.length>0))
  const choose=(date:number,h:number|null=null)=>{select(date); focus(h); show(60)}
  const step=(delta:number)=>choose(Math.max(today,month?+addMonths(start,delta):+addDays(start,delta*7)))
  const weekday=['Mon','Tue','Wed','Thu','Fri','Sat','Sun']
  const title=(date:Date)=>format(date,'EEEE, MMM d')
  function slot(date:Date,h:number) {
    const events=days.get(+date)?.hours.get(h)
    if(!events)return <span key={+date} className="cal-empty-cell"/>
    const nearby=events.some(e=>e.peer)
    const state=nearby?'near':events.every(e=>isSystem(e.task.source))?'system':'normal'
    const summary=events.length===1?time.format(events[0].at)+' '+events[0].task.name:count(events.length)
    return <button key={+date} className={'cal-slot '+state} aria-pressed={day===+date && hour===h}
      aria-label={title(date)+' '+hourLabel(h)+' · '+summary+(nearby?' · Nearby starts':'')}
      title={summary} onClick={()=>choose(+date,h)}>
      <strong>{events.length===1?time.format(events[0].at):count(events.length)}</strong>
      <span>{nearby?'Nearby starts':events[0].task.name}</span>
    </button>
  }
  function entry({at,task,peer}:CalendarStart) {
    const pair=peer && at<now+horizon && peer.at<now+horizon && pairs.get(key(task.id,peer.task.id))
    return <li key={JSON.stringify([task.id,at])} className={peer?'near':isSystem(task.source)?'system':'normal'}>
      <button className="cal-task" onClick={()=>open(task.id)}>
        <time dateTime={new Date(at).toISOString()} title={new Date(at).toString()}>{time.format(at)}</time>
        <span><strong>{task.name}</strong><small>{label(task)} · {task.kind}</small></span><ChevronRight size={15}/>
      </button>
      {peer && (pair?<button className="cal-peer" onClick={()=>review(pair)}>Review with {peer.task.name} · {time.format(peer.at)}</button>
        :<span className="cal-peer">Near {peer.task.name} · {time.format(peer.at)}</span>)}
    </li>
  }
  return <section className="sc-calendar" aria-label="Schedule calendar">
    <div className="cal-main">
      <div className="cal-nav">
        <div>{['Week','Month'].map(view=><button key={view} aria-pressed={month===(view==='Month')}
          onClick={()=>{setMonth(view==='Month');choose(day)}}>{view}</button>)}</div>
        <button onClick={()=>choose(today)}>Today</button>
        <h3 aria-live="polite">{range}</h3>
        <button aria-label={month?'Previous month':'Previous week'} disabled={start<=today} onClick={()=>step(-1)}><ChevronLeft size={16}/></button>
        <button aria-label={month?'Next month':'Next week'} disabled={until>=last} onClick={()=>step(1)}><ChevronRight size={16}/></button>
      </div>
      <div className="cal-legend"><span className="normal">Agent</span><span className="system">Local system</span><span className="near">Nearby starts</span>
        <small>{laterLimited?'Some future estimates are partial':month?'Upcoming starts per day':'Hours with starts'}</small>
      </div>
      <div className="cal-scroll" key={String(month)+start} aria-busy={!windows}>
        {!windows?<div className="sc-empty">Estimating starts…</div>:month?
          <div className="cal-month">
            {weekday.map(d=><strong key={d}>{d}</strong>)}
            {dates.map((date,i)=>{
              const d=days.get(+date)
              return <button key={+date} disabled={+date<today} aria-pressed={day===+date}
                style={i===0?{gridColumnStart:(date.getDay()+6)%7+1}:undefined}
                className={d?.nearby?'near':d?.events.every(e=>isSystem(e.task.source))?'system':'normal'}
                aria-label={title(date)+' · '+count(d?.events.length??0)+(d?.nearby?' · '+d.nearby+' nearby':'')} onClick={()=>choose(+date)}>
                <b>{date.getDate()}</b>
                {d && <><span>{count(d.events.length)}</span><small>{d.nearby?d.nearby+' nearby':' '}</small></>}
              </button>
            })}
          </div>:
          <div className="cal-week">
            <div className="cal-week-row cal-week-header"><span>Local</span>
              {dates.map(date=><button key={+date} aria-pressed={day===+date} aria-label={title(date)} onClick={()=>choose(+date)}>
                <b>{+date===today?'Today':format(date,'EEE')} {date.getDate()}</b><small>{count(days.get(+date)?.events.length??0)}</small>
              </button>)}
            </div>
            {hours.map(h=><div key={h} className="cal-week-row"><time>{hourLabel(h)}</time>{dates.map(date=>slot(date,h))}</div>)}
            {!hours.length && <div className="sc-empty">No matching starts in this week.</div>}
          </div>}
      </div>
    </div>
    <aside className="cal-agenda" aria-label="Start times">
      {filters}
      <div className="cal-summary"><h3>{format(day,'EEE, MMM d')}{hour!==null?' · '+hourLabel(hour):''}</h3>
        {hour===null?<small>{windows?count(agenda.length):''}</small>:<button onClick={()=>choose(day)}>Full day</button>}
      </div>
      <ul key={day+'-'+hour} aria-live="polite">
        {agenda.slice(0,limit).map(entry)}
        {agenda.length>limit && <li><button className="toolbar-button" onClick={()=>show(n=>n+60)}>More starts</button></li>}
        {windows && !agenda.length && <li className="sc-empty">No known starts for this selection.</li>}
      </ul>
      <p>Nearby times include other sources, even when filtered. Timing alone cannot confirm duplicate work.</p>
    </aside>
  </section>
}
