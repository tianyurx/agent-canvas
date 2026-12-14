import { makeSkillFixture, type SkillProject } from './skillFixtures.ts'
import type { SkillTarget } from './skillEvaluation.ts'

// Read-only comparison. Each pair shares one immutable case and acceptance protocol.
// Times are non-overlapping wall-clock intervals, spend includes every worker.
type Conditions = Omit<SkillTarget,'runId'> & {
  source:'sample'|'observed'; model:string; effort:string; tools:string; checks:string
}
type Measurement = {seconds:number|null; costUsd:number|null}
const phases=['planning','transfer','execution','conflicts','retries','review'] as const
type Run = {
  conditions:Conditions; confirmedUse:boolean; accepted:boolean|null
  phases:Record<typeof phases[number],Measurement>
}
export type CollaborationInput = {
  conditions:Conditions; budgetUsd:number|null; overlappingWrites:boolean; tracking:boolean
  pairs:{caseId:string;serial:Run;parallel:Run}[]
  feedback:{caseId:string;conditions:Conditions;confirmedUse:boolean;confirmed:boolean;correction:string}[]
}
export type TrialSummary = Measurement & {rated:number; accepted:number}
export type CollaborationReview = {
  decision:'parallel'|'serial'|'undecided'; reason:string; parallel:TrialSummary; serial:TrialSummary
  suggestion:string|null; corrections:number
}

const fields=['source','workspace','provider','account','role','roleVersion','skill','revision',
  'baselineSha256','model','effort','tools','checks'] as const
const measured=(n:number|null):n is number=>n!==null && Number.isFinite(n) && n>=0
function totals(runs:Run[],key:keyof Measurement) {
  return runs.map(run=>{
    const values=phases.map(phase=>run.phases[phase]?.[key])
    if(!values.every(measured))return null
    const total=values.reduce((a,b)=>a+b,0)
    return measured(total)?total:null
  })
}
function median(values:(number|null)[]) {
  if(!values.length || !values.every(measured))return null
  values.sort((a,b)=>a-b)
  return (values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2
}
function summarize(runs:Run[]):TrialSummary {
  return {rated:runs.length,accepted:runs.filter(run=>run.accepted).length,
    seconds:median(totals(runs,'seconds')),costUsd:median(totals(runs,'costUsd'))}
}

export function reviewCollaboration(input:CollaborationInput):CollaborationReview {
  const {conditions:c,budgetUsd}=input
  const matches=(other:Conditions)=>input.tracking && fields.every(k=>!!c[k]?.trim() && c[k]===other[k])
  const comparable=(run:Run)=>matches(run.conditions) && run.confirmedUse && typeof run.accepted==='boolean'
  const seen=new Set<string>()
  const pairs=input.pairs.filter(pair=>{
    if(!pair.caseId.trim() || seen.has(pair.caseId) || !comparable(pair.serial) || !comparable(pair.parallel))return false
    seen.add(pair.caseId)
    return true
  })
  const corrections=new Set(input.feedback.filter(row=>row.caseId.trim() && matches(row.conditions)
    && row.confirmedUse && row.confirmed && row.correction==='check-receiver-tools').map(row=>row.caseId)).size
  const suggestion=corrections>=2?'Check required MCP tools on the receiving agent before each handoff in '+c.workspace+'.':null
  const serial=summarize(pairs.map(p=>p.serial)),parallel=summarize(pairs.map(p=>p.parallel))
  const result=(decision:CollaborationReview['decision'],reason:string)=>
    ({decision,reason,parallel,serial,suggestion,corrections})
  if(!input.tracking)return result('undecided','Tracking is off.')
  if(pairs.length<3)return result('undecided','Need three distinct matched cases with confirmed results.')
  // Apply limits to every observed case. A median cannot establish an upper bound.
  function eligible(mode:'serial'|'parallel') {
    if(mode==='parallel' && input.overlappingWrites)return false
    if(!pairs.every(p=>p[mode].accepted))return false
    return budgetUsd===null || (measured(budgetUsd) && totals(pairs.map(p=>p[mode]),'costUsd')
      .every(cost=>measured(cost) && cost<=budgetUsd))
  }
  const single=eligible('serial'),multi=eligible('parallel')
  if(!single && !multi)return result('undecided','Neither option passes every acceptance, write and budget check.')
  if(input.overlappingWrites)return result('serial','Overlapping writes require serial work.')
  if(!multi || !single)return result(single?'serial':'parallel','Only this option passed every acceptance and budget check.')
  if(serial.seconds===null || parallel.seconds===null)return result('undecided','Timing is incomplete.')
  if(serial.seconds===parallel.seconds)return result('undecided','Both modes took the same median time.')
  return result(serial.seconds<parallel.seconds?'serial':'parallel','Lower median elapsed time including coordination, retries and review.')
}

export function demoCollaboration(project:SkillProject='Atlas'):CollaborationInput {
  const {runId,...target}=makeSkillFixture(project).target
  const conditions:Conditions={...target,source:'sample',model:'sample-model',effort:'medium',
    tools:'sample-tools-1',checks:'handoff-1'}
  const sample=(seconds:number,costUsd:number)=>({seconds,costUsd})
  function run(parallel:boolean,offset:number):Run {
    return {conditions:{...conditions},confirmedUse:true,accepted:true,phases:{
      planning:sample(parallel?4:2,.01),transfer:sample(parallel?3:1,.01),
      execution:sample((parallel?18:33)+offset,parallel?.09:.06),conflicts:sample(0,0),
      retries:sample(0,0),review:sample(5,.01),
    }}
  }
  return {conditions,tracking:true,budgetUsd:.15,overlappingWrites:false,
    pairs:[0,2,4].map(n=>({caseId:'paired-'+n,serial:run(false,n),parallel:run(true,n)})),
    feedback:[1,2].map(n=>({caseId:'prior-'+n,conditions:{...conditions},confirmed:true,confirmedUse:true,
      correction:'check-receiver-tools'})),
  }
}
