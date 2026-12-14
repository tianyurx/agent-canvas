import { Cron } from 'croner'
import * as recurrence from 'rrule'

// rrule exposes its constructors on a CommonJS default in Node and named ESM exports in Vite.
const { RRule } = (Reflect.get(recurrence,'default') ?? recurrence) as typeof recurrence
export type Schedule = {
  id: string; name: string; source: string; profile: string | null; kind: string
  state: 'active' | 'paused' | 'unknown'
  ruleType: 'rrule' | 'cron' | 'once' | 'interval' | 'upcoming' | 'unknown'
  rules?: string[]; starts?: number[]; intervalMs?: number|null
  rule: string; timeZone: string | null; anchor: number | null; lastRun: number | null
  scope: string | null; contentKey: string | null; revision?: string | null; pauseRevision?: string | null
}
export type Inventory = {
  tasks: Schedule[]
  sources: {id:string;label:string;status:'ok'|'missing'|'partial'|'unavailable';count:number}[]
}
export type Projection = { task: Schedule; times: number[]; issue: string; next: number | null }
export type Clash = {
  left: Projection; right: Projection; match:'body'|'name'|null; shared:boolean
  first: [number,number] | null; count:number; exact:number
}
export const isSystem=(source:string)=>['launchd','crontab','systemd','windows'].includes(source)
export const minute=60_000
const day=24*60*minute
export const horizon=7*day
const cap=1100
const unsupported='Check this rule in the source app.'
const capped='Only the first '+cap+' estimated starts were checked.'
function localWall(ms:number) {
  const d=new Date(ms)
  return new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate(),d.getHours(),d.getMinutes(),d.getSeconds()))
}
function instant(d:Date) {
  const local=new Date(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate(),d.getUTCHours(),d.getUTCMinutes(),d.getUTCSeconds())
  if(localWall(+local).getTime()!==+d) throw Error('Time falls in a daylight saving gap.')
  return +local
}
function range(s:string,lo:number,hi:number) {
  return /^\d{1,6}$/.test(s) && +s>=lo && +s<=hi
}

// Bound the supported subset before entering a general recurrence iterator.
// In particular, impossible filters on a sub-daily frequency can otherwise
// make a search for even one occurrence run through thousands of years.
function calendar(task:Schedule,from:number,until:number,accept:(at:number)=>boolean) {
  const rule=task.rule.replace(/^RRULE:/i,'').toUpperCase()
  if(rule.length>400 || !/^[A-Z0-9=;,]+$/.test(rule)) throw Error()
  const opts=new Map<string,string>()
  for(const part of rule.split(';')){
    const [k,v,...rest]=part.split('=')
    if(!v || rest.length || opts.has(k)) throw Error()
    opts.set(k,v)
  }
  const freq=opts.get('FREQ') ?? ''
  const fast=freq==='MINUTELY'||freq==='HOURLY'
  if(!fast && freq!=='DAILY' && freq!=='WEEKLY' && freq!=='MONTHLY') throw Error()
  const interval=Number(opts.get('INTERVAL') ?? 1)
  for(const [k,v] of opts) {
    const list=v.split(',')
    const ok=k==='FREQ' || k==='INTERVAL' && range(v,1,365)
      || k==='COUNT' && range(v,1,10000)
      || k==='UNTIL' && /^\d{8}T\d{6}Z$/.test(v) && !opts.has('COUNT')
      || k==='BYSECOND' && /^0{1,2}$/.test(v)
      || k==='BYDAY' && !fast && list.length<=7 && list.every(x=>/^(MO|TU|WE|TH|FR|SA|SU)$/.test(x))
      || k==='BYMONTHDAY' && freq==='MONTHLY' && list.length<=10 && list.every(x=>range(x,1,28))
      || k==='BYHOUR' && !fast && list.length<=24 && list.every(x=>range(x,0,23))
      || k==='BYMINUTE' && freq!=='MINUTELY' && list.length<=60 && list.every(x=>range(x,0,59))
    if(!ok) throw Error()
  }
  if((!task.anchor && (interval>1 || opts.has('COUNT') || fast || !opts.has('BYHOUR') || !opts.has('BYMINUTE')))
    || (freq==='WEEKLY' && !task.anchor && !opts.has('BYDAY'))
    || (freq==='MONTHLY' && (opts.has('BYDAY') || !opts.has('BYMONTHDAY')))
    || (freq==='DAILY' && interval>1 && opts.has('BYDAY'))
    || (task.timeZone && task.timeZone!==Intl.DateTimeFormat().resolvedOptions().timeZone)) throw Error()
  const anchor=task.anchor ?? from
  if(!Number.isFinite(anchor) || !Number.isFinite(+new Date(anchor))) throw Error()
  const start=localWall(anchor)
  start.setUTCSeconds(0,0)
  if(opts.has('COUNT') && Math.abs(+start-from)>(fast?31:366)*day) throw Error()
  if(!opts.has('COUNT') && +start < +localWall(from)-day) {
    const unit=fast?(freq==='MINUTELY'?minute:60*minute):freq==='DAILY'?day:freq==='WEEKLY'?7*day:0
    if(unit) start.setTime(+start + Math.floor((+localWall(from)-day-+start)/(unit*interval))*unit*interval)
    else if(from-anchor>10*366*day) throw Error()
  }
  const parsed=RRule.parseString(rule)
  if(parsed.until) parsed.until=localWall(+parsed.until)
  const schedule=new RRule({...parsed,dtstart:start},true)
  schedule.between(localWall(from-day/8),localWall(until+day/8),true,d=>accept(instant(d)))
}

export function project(task:Schedule,now:number,shift=0):Projection {
  const result:Projection={task,times:[],issue:'',next:null}
  if(task.state!=='active') return result
  const from=now-shift*minute
  const end=from+horizon
  function accept(at:number) {
    if(!Number.isFinite(at)) throw Error()
    if(at<from) return true
    if(at>=end) return false
    if(result.times.length>=cap) {result.issue=capped;return false}
    const moved=at+shift*minute
    if(result.times.at(-1)!==moved) result.times.push(moved)
    return true
  }
  try {
    if(task.ruleType==='cron'){
      // A launchd calendar can have multiple entries. Advance the earliest
      // matching clocks together so this job contributes one ordered timeline.
      const rules=task.rules?.length?task.rules:[task.rule]
      if(rules.length>256)throw Error()
      const clocks=[...new Set(rules)].map(rule=>{
        if(rule.length>160 || !/^[0-9A-Za-z,*\/ -]+$/.test(rule) || rule.trim().split(/\s+/).length!==5)throw Error()
        const cron=new Cron(rule,{timezone:task.timeZone || undefined,paused:true})
        return {cron,next:cron.nextRun(new Date(from-1))?.getTime()??end}
      })
      let steps=0
      for(;;){
        const first=Math.min(...clocks.map(c=>c.next))
        if(!accept(first))break
        for(const clock of clocks)if(clock.next===first){
          clock.next=clock.cron.nextRun(new Date(first))?.getTime()??end
          steps++
        }
        if(steps>2*cap){result.issue='Only part of this calendar could be compared.';break}
      }
      if(task.intervalMs)result.issue ||= 'Only calendar times are compared. The extra interval has no fixed start.'
    }else if(task.ruleType==='upcoming'){
      if(!task.starts?.length || task.starts.length>2048 ||
        task.starts.some(t=>!Number.isSafeInteger(t) || t<=0 || t>8.64e15))throw Error()
      for(const t of [...new Set(task.starts)].sort((a,b)=>a-b))if(!accept(t))break
      result.issue ||= 'Only reported starts are compared. Later runs may be missing.'
    }else if(task.ruleType==='rrule'){
      calendar(task,from,end,accept)
    }else if(task.ruleType==='once'){
      if(!/^\d{10,15}$/.test(task.rule))throw Error()
      accept(+task.rule)
    }else if(task.ruleType==='interval'){
      const step=Number(task.rule)
      if(!task.anchor && isSystem(task.source)){
        result.issue='No fixed start time. This interval is excluded from timing checks.'
        return result
      }
      if(!task.anchor || !Number.isSafeInteger(step) || step<minute)throw Error()
      const skips=Math.max(0,Math.ceil((from-task.anchor)/step))
      for(let i=0;i<=cap;i++) if(!accept(task.anchor+(skips+i)*step))break
    }else throw Error()
  }catch{
    result.times=[]
    result.issue=unsupported
  }
  result.next=result.times[0]??null
  return result
}

function labelKey(name:string) {
  return name.toLowerCase().normalize('NFKC').replace(/[\s\p{P}]+/gu,'')
}
export function compare(left:Projection,right:Projection,margin:number):Clash|null {
  const a=left.task,b=right.task
  if(a.id===b.id || a.state!=='active'||b.state!=='active')return null
  const sameBody=a.contentKey && a.contentKey===b.contentKey
  const name=labelKey(a.name)
  const match=sameBody?'body':name.length>=3 && name===labelKey(b.name)?'name':null
  const shared=!!a.scope && a.scope===b.scope
  const x=left.times,y=right.times
  let first:[number,number]|null=null, count=0,exact=0,j=0
  // Count at most one nearest match per start of the first task.
  for(const t of x){
    while(j<y.length && y[j]<t)j++
    const other=j>0 && (j===y.length || t-y[j-1]<y[j]-t)?y[j-1]:y[j]
    if(other===undefined || Math.abs(other-t)>minute*margin)continue
    if(other===t)exact++
    first??=[t,other]
    count++
  }
  return match||count?{left,right,match,shared,first,count,exact}:null
}

export function projectWindow(tasks:Schedule[],now:number){
  // Give agent calendars priority, then known system starts. Intervals
  // without an anchor must not consume a limited comparison slot.
  const active=tasks.filter(t=>t.state==='active' && !(isSystem(t.source) && t.ruleType==='interval' && !t.anchor))
    .sort((a,b)=>Number(isSystem(a.source))-Number(isSystem(b.source)))
  const considered=new Set(active.slice(0,128).map(t=>t.id))
  let remaining=24000
  const rows=tasks.map(t=>{
    if(isSystem(t.source) && t.ruleType==='interval' && !t.anchor)return project(t,now)
    if(t.state==='active' && (!considered.has(t.id) || remaining<=0)) {
      return {task:t,times:[],next:null,issue:'Scan limit reached. Check in source.'} as Projection
    }
    const row=project(t,now)
    remaining-=row.times.length
    return row
  })
  const visible=rows.filter(r=>r.task.state==='active' && considered.has(r.task.id))
  return {rows,visible}
}

export function analyse(tasks:Schedule[],now:number,margin=5){
  const {rows,visible}=projectWindow(tasks,now)
  const clashes:Clash[]=[]
  for(let i=0;i<visible.length;i++)for(let j=i+1;j<visible.length;j++){
    const clash=compare(visible[i],visible[j],margin)
    if(clash)clashes.push(clash)
  }
  const rank=(c:Clash)=> (c.match==='body'?8:c.match?4:0)+(c.shared?2:0)+(c.exact?1:0)
  const group=(c:Clash)=>{
    const systemCount=Number(isSystem(c.left.task.source))+Number(isSystem(c.right.task.source))
    return systemCount===1 && c.first ? 0 : systemCount===0 ? 1 : 2
  }
  clashes.sort((a,b)=>group(a)-group(b)||rank(b)-rank(a)||(a.first?.[0]??Infinity)-(b.first?.[0]??Infinity))
  return {rows,clashes}
}
export const offsets=[5,10,15,30,60,90,120]

// Only replace a single local wall time. Preserve the selected days and frequency.
// The host independently validates and edits the original rule, never a UI-supplied rule.
export function shiftRule(task:Schedule, minutes:number):Schedule|null {
  if(isSystem(task.source)||task.state!=='active'||task.timeZone||!offsets.includes(minutes))return null
  const {rule}=task
  const cron=rule.match(/^(\d{1,2})( +)(\d{1,2}) +\* +\* +([0-7A-Z,-]+|\*)$/)
  const weekday=(day:string)=>/^[0-7]$/.test(day)?Number(day):['SUN','MON','TUE','WED','THU','FRI','SAT'].indexOf(day)
  const parts=rule.replace(/^RRULE:/,'').split(';')
  const values=new Map(parts.map(part=>part.split('=') as [string,string]))
  let h:number,m:number
  if(task.ruleType==='cron' && cron){
    if(cron[4]!=='*' && !cron[4].split(',').every(field=>{
      const [a,b,...extra]=field.split('-').map(weekday)
      return extra.length===0 && a>=0 && (b===undefined||b>a)
    }))return null
    h=+cron[3];m=+cron[1]
  }else if(task.ruleType==='rrule' && values.size===parts.length &&
    parts.every(p=>/^(?:FREQ=(?:DAILY|WEEKLY)|INTERVAL=1|BYSECOND=00?|BY(?:HOUR|MINUTE)=\d{1,2}|BYDAY=(?:MO|TU|WE|TH|FR|SA|SU)(?:,(?:MO|TU|WE|TH|FR|SA|SU))*)$/.test(p)) &&
    values.has('FREQ') && (values.get('FREQ')!=='WEEKLY'||values.has('BYDAY'))){
    const days=values.get('BYDAY')?.split(',')??[]
    if(new Set(days).size!==days.length)return null
    h=Number(values.get('BYHOUR'));m=Number(values.get('BYMINUTE'))
  }else return null
  const at=h*60+m+minutes
  if(!Number.isInteger(at)||h>23||m>59||at>=1440)return null
  const hour=String(Math.floor(at/60)).padStart((cron?.[3]??values.get('BYHOUR')!).length,'0')
  const minute=String(at%60).padStart((cron?.[1]??values.get('BYMINUTE')!).length,'0')
  const next=cron ? rule.replace(/^\d+ +\d+/,minute+cron[2]+hour)
    : rule.replace(/BYHOUR=\d+/,'BYHOUR='+hour).replace(/BYMINUTE=\d+/,'BYMINUTE='+minute)
  return {...task,rule:next}
}

// Re-expand the actual new rule. Never suggest introducing an extra start today
// after the original start has passed, or a different offset across a DST gap.
export function safeShift(target:Projection, rows:Projection[], now:number, margin:number, minutes:number) {
  if(target.issue || !target.times.length || rows.some(r=>!isSystem(r.task.source) && (r.issue || r.task.state==='unknown')))return null
  const wall=(d:Date)=>d.getHours()*60+d.getMinutes()
  const start=wall(new Date(target.times[0])),clock=wall(new Date(now))
  if(clock+1>=start && clock<=start+minutes)return null
  const task=shiftRule(target.task,minutes)
  if(!task)return null
  const preview=project(task,now)
  if(preview.issue || !preview.next || preview.times.length!==target.times.length ||
    preview.times.some((at,i)=>at!==target.times[i]+minute*minutes) ||
    rows.some(r=>compare(preview,r,margin)?.first))return null
  return preview
}

export function suggestShift(target:Projection, rows:Projection[], now:number, margin:number) {
  // Favor familiar quarter-hour boundaries, then try shorter gaps if needed.
  return [15,30,60,90,120,10,5].find(n=>safeShift(target,rows,now,margin,n))??null
}

export function demoInventory(now:number,withSystem=false):Inventory {
  const labels=['Codex','Claude Code','Cowork','Antigravity','OpenClaw','Hermes']
  const sources=['codex','claude','cowork','antigravity','openclaw','hermes']
  const tasks:Schedule[]=[]
  function add(source:string,name:string,rule:string,scope:string,contentKey:string,state:Schedule['state']='active') {
    const codex=source==='codex'
    tasks.push({id:'example-'+tasks.length,name,source,state,scope,contentKey,profile:null,
      pauseRevision:state==='active' && (codex||source==='claude'||source==='cowork')?'demo':null,
      revision:state==='active' && (codex||source==='claude'||source==='cowork')?'demo':null,
      kind:codex?'Automation':source==='claude'?'Desktop':'Cron',
      ruleType:codex?'rrule':'cron',rule,anchor:now-14*day,timeZone:null,lastRun:null})
  }
  add('codex','Daily build report','FREQ=DAILY;BYHOUR=9;BYMINUTE=0','atlas','build')
  add('claude','Morning build check','0 9 * * *','atlas','build')
  add('openclaw','Sync release notes','0 14 * * 1-5','orbit','sync')
  add('antigravity','Publish preview','4 14 * * 1-5','orbit','site')
  add('hermes','Review open issues','30 16 * * 2','issues','triage')
  add('cowork','Team digest','0 17 * * 5','team','summary')
  add('codex','Build archive','FREQ=DAILY;BYHOUR=9;BYMINUTE=0','atlas','build','paused')
  if(withSystem){
    sources.push('launchd','crontab')
    labels.push('LaunchAgents','User crontab')
    function local(name:string,rule:string,extra:Partial<Schedule>){
      tasks.push({id:'system-'+tasks.length,name,source:'launchd',kind:'LaunchAgent',state:'active',
        ruleType:'cron',rule,anchor:null,timeZone:null,lastRun:null,contentKey:null,scope:null,profile:null,...extra})
    }
    local('Studio backup','0 9 * * *',{rules:['0 9 * * *','30 17 * * 1-5']})
    local('Refresh local index','900000',{ruleType:'interval'})
    local('Crontab line 2','15 9 * * *',{source:'crontab',kind:'User cron'})
    local('Crontab line 4','30 17 * * 5',{source:'crontab',kind:'User cron'})
  }
  return {tasks,sources:sources.map((id,i)=>({id,label:labels[i],count:tasks.filter(t=>t.source===id).length,status:'ok'}))}
}
