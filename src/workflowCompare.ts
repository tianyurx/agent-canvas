import {providerNames} from './taskKinds.ts'
import {methodKey} from './workflowPortable.ts'
import {runValues,type Revision,type WorkflowRun} from './workflowStore.ts'

// Compares ways of running the same method. One due result may take several attempts.
// Every attempt counts towards its cost. Nothing here changes an executor.
export type Outcome='accepted'|'rework'|'failed'|'pending'
export type Attempt={
  id:string;at:number;plan:string;planName:string;origin:'canvas'|'manual';job:string;outcome:Outcome
  costUsd:number|null;estimated:boolean;gaps:number;seconds:number|null;people:number|null
  // Tokens the programs reported. Null when any role is missing them. Never turned into money.
  tokens?:number|null
}
// Entered by hand. Machine records are never edited.
export type Manual={id:string;day:string;tool:string;job:string;outcome:Outcome;costUsd:number|null;minutes:number|null;people:number|null}
export type Notes={seller:string;people:Record<string,number>;manual:Manual[]}
export const emptyNotes=():Notes=>({seller:'',people:{},manual:[]})

const day=(at:number)=>{const d=new Date(at);return [d.getFullYear(),d.getMonth()+1,d.getDate()].map((n,i)=>String(n).padStart(i?2:4,'0')).join('-')}
const micro=(n:number)=>Math.round(n*1e6)
export function outcome(r:WorkflowRun):Outcome|null{
  if(r.state==='done')return 'accepted'
  if(r.roles.some(x=>x.rating==='rework'))return 'rework'
  if(r.state==='review')return 'pending'
  // Stopped before any role answered: nothing was delivered and nothing was spent.
  if(r.state==='stopped'||r.state==='interrupted')return r.roles.some(x=>x.text||x.seconds!==null||x.costUsd!==null)?'failed':null
  return null
}
const planOf=(r:WorkflowRun)=>r.roles.map(x=>[(providerNames as Record<string,string>)[x.provider]??x.provider,x.model].filter(Boolean).join(' ')||'—')
export function attempts(revision:Revision,history:Revision[],runs:WorkflowRun[],notes:Notes):Attempt[]{
  const key=methodKey(revision.workflow),same=new Set([revision,...history].filter(r=>methodKey(r.workflow)===key).map(r=>r.revision))
  const out:Attempt[]=[]
  for(const r of runs){
    const result=outcome(r)
    if(!result||!same.has(r.revision))continue
    const names=planOf(r),ran=r.roles.filter(x=>x.text||x.seconds!==null||x.costUsd!==null)
    // A model on this computer has no bill. Its running time is still shown.
    const known=ran.map(x=>x.costUsd??(x.provider==='ollama'?0:null))
    const times=ran.flatMap(x=>x.seconds===null?[]:[x.seconds])
    out.push({id:r.id,at:r.requestedAt,plan:names.join('|'),planName:[...new Set(names)].join(' + '),origin:'canvas',
      job:JSON.stringify(Object.entries(runValues(r)).sort(([a],[b])=>a<b?-1:1)),outcome:result,
      costUsd:known.reduce<number>((n,c)=>n+micro(c??0),0)/1e6,estimated:ran.some(x=>x.estimate),gaps:known.filter(c=>c===null).length,
      seconds:times.length?times.reduce((a,b)=>a+b,0):null,people:notes.people[r.id]??null,
      tokens:ran.length&&ran.every(x=>x.input!=null&&x.output!=null)?ran.reduce((n,x)=>n+x.input!+x.output!,0):null})
  }
  for(const m of notes.manual)out.push({id:m.id,at:+new Date(m.day+'T12:00:00'),plan:'manual:'+m.tool,planName:m.tool,origin:'manual',job:'manual:'+m.job,
    outcome:m.outcome,costUsd:m.costUsd??0,estimated:false,gaps:m.costUsd===null?1:0,seconds:m.minutes===null?null:m.minutes*60,people:m.people})
  return out
}
export type PlanStats={plan:string;name:string;origin:'canvas'|'manual';due:number;accepted:number;tries:number;rework:number;failed:number;pending:number
  known:number;gaps:number;estimated:boolean;perAccepted:number|null;perTry:number|null;rate:number;seconds:number|null;people:number|null;tokens:number|null}
export function summarize(rows:Attempt[]):PlanStats[]{
  const plans=new Map<string,Attempt[]>()
  for(const r of rows)plans.set(r.plan,[...plans.get(r.plan)??[],r])
  return [...plans].map(([plan,all])=>{
    // A result nobody has judged yet is neither good nor bad. Its cost waits with it.
    const judged=all.filter(r=>r.outcome!=='pending')
    const due=new Set(judged.map(r=>r.job)).size,accepted=new Set(judged.filter(r=>r.outcome==='accepted').map(r=>r.job)).size
    const known=judged.reduce((n,r)=>n+micro(r.costUsd??0),0)/1e6,gaps=judged.reduce((n,r)=>n+r.gaps,0)
    const timed=judged.flatMap(r=>r.seconds===null?[]:[r.seconds]),people=judged.flatMap(r=>r.people===null?[]:[r.people])
    return {plan,name:all[0].planName,origin:all[0].origin,due,accepted,tries:judged.length,rework:judged.filter(r=>r.outcome==='rework').length,
      failed:judged.filter(r=>r.outcome==='failed').length,pending:all.length-judged.length,known,gaps,estimated:judged.some(r=>r.estimated),
      perAccepted:accepted&&!gaps?known/accepted:null,perTry:judged.length&&!gaps?known/judged.length:null,rate:due?accepted/due:0,
      seconds:timed.length?timed.reduce((a,b)=>a+b,0)/timed.length:null,people:people.length===judged.length&&people.length?people.reduce((a,b)=>a+b,0):null,
      tokens:judged.length&&judged.every(r=>r.tokens!=null)?Math.round(judged.reduce((n,r)=>n+r.tokens!,0)/judged.length):null}
  })
}
export const enough=3
export type Advice={kind:'none'|'few'|'cost-gap'|'no-accepted'|'different-work'|'tie'|'better';pick?:PlanStats;other?:PlanStats;cheaperPerTry?:boolean;lowerRate?:boolean}
export function advise(rows:Attempt[]):Advice{
  const all=summarize(rows).filter(p=>p.tries)
  if(all.length<2)return {kind:'none'}
  const ready=all.filter(p=>p.due>=enough)
  if(ready.length<2)return {kind:'few'}
  if(ready.some(p=>p.gaps))return {kind:'cost-gap'}
  const ranked=ready.filter(p=>p.accepted).sort((a,b)=>a.perAccepted!-b.perAccepted!||b.rate-a.rate)
  if(!ranked.length)return {kind:'no-accepted'}
  const pick=ranked[0],other=ranked[1]??ready.find(p=>p!==pick)!
  const jobs=(p:PlanStats)=>[...new Set(rows.filter(r=>r.plan===p.plan&&r.outcome!=='pending').map(r=>r.job))].sort().join('\n')
  // Easy days for one plan and hard days for another would not be a fair comparison.
  if(jobs(pick)!==jobs(other))return {kind:'different-work',pick,other}
  if(other.perAccepted!==null&&micro(pick.perAccepted!)===micro(other.perAccepted)&&pick.rate===other.rate)return {kind:'tie',pick,other}
  return {kind:'better',pick,other,cheaperPerTry:other.perTry!<pick.perTry!,lowerRate:pick.rate<other.rate}
}

export const sellerCode=(s:string)=>/^[A-Za-z0-9][A-Za-z0-9-]{0,15}$/.test(s)
const toolName=(s:string)=>/^[\p{L}\p{N}][\p{L}\p{N} ._+-]{0,39}$/u.test(s)
const amount=(n:unknown,max:number)=>n===null||typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=max
export const validManual=(m:Manual)=>!!m&&Object.keys(m).sort().join()==='costUsd,day,id,job,minutes,outcome,people,tool'&&
  typeof m.id==='string'&&/^[a-z0-9-]{1,48}$/.test(m.id)&&/^\d{4}-\d{2}-\d{2}$/.test(m.day)&&!isNaN(+new Date(m.day+'T12:00:00'))&&
  toolName(m.tool)&&toolName(m.job)&&['accepted','rework','failed','pending'].includes(m.outcome)&&amount(m.costUsd,1e5)&&amount(m.minutes,1440)&&amount(m.people,1440)
// Only codes, dates, plan names, outcomes and amounts. No material, replies, accounts or paths.
export function exportRows(rows:Attempt[],seller:string){
  if(!sellerCode(seller))throw Error('Invalid seller code')
  const jobs=[...new Set(rows.map(r=>r.job))]
  const cell=(v:string|number|null)=>v===null?'':/^[=+\-@]/.test(String(v))?"'"+v:/[",\n]/.test(String(v))?'"'+String(v).replaceAll('"','""')+'"':String(v)
  return [['seller','date','plan','source','run','result_no','outcome','known_cost_usd','cost_estimated','missing_costs','machine_minutes','people_minutes'],
    ...[...rows].sort((a,b)=>a.at-b.at).map(r=>[seller,day(r.at),r.planName,r.origin==='manual'?'entered by hand':'Agent Canvas',r.id,jobs.indexOf(r.job)+1,r.outcome,
      r.costUsd===null||r.gaps&&!r.costUsd?null:r.costUsd,r.estimated?'yes':'no',r.gaps,r.seconds===null?null:Math.round(r.seconds/6)/10,r.people])]
    .map(x=>x.map(cell).join(',')).join('\n')+'\n'
}

const key='canvas.workflow-notes.v1'
export function createNotes(storage:()=>Pick<Storage,'getItem'|'setItem'>){
  const listeners=new Set<()=>void>()
  let state=new Map<string,Notes>()
  function load(){
    state=new Map()
    try{
      for(const [id,n] of Object.entries(JSON.parse(storage().getItem(key)??'{}') as Record<string,Notes>))
        state.set(id,{seller:typeof n.seller==='string'&&sellerCode(n.seller)?n.seller:'',
          people:Object.fromEntries(Object.entries(n.people??{}).filter(([,v])=>typeof v==='number'&&amount(v,1440))),
          manual:Array.isArray(n.manual)?n.manual.filter(validManual).slice(0,500):[]})
    }catch{state=new Map()}
  }
  load()
  return {
    read:()=>state,
    subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}},
    change(id:string,fn:(n:Notes)=>Notes){
      load()
      const next=fn(state.get(id)??emptyNotes())
      if(!next.manual.every(validManual)||next.manual.length>500||!Object.values(next.people).every(v=>amount(v,1440))||next.seller&&!sellerCode(next.seller))throw Error('Invalid entry')
      const all=new Map(state).set(id,next)
      storage().setItem(key,JSON.stringify(Object.fromEntries(all)))
      state=all;listeners.forEach(f=>f())
    },
    remove(id:string){
      load()
      const all=new Map(state);all.delete(id)
      storage().setItem(key,JSON.stringify(Object.fromEntries(all)))
      state=all;listeners.forEach(f=>f())
    },
  }
}
