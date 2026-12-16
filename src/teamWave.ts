import {unsafeTransfer} from './plannerReview.ts'
import {compileTeam,describe,type EventStep} from './teamGraph.ts'
import type {Candidate} from './chatTeam.ts'
import type {TeamDocument} from './teamDocument.ts'
import type {Progress} from './projectRun.ts'

export type Results=Record<string,Progress>
export function verified(step?:Progress){
  return !!step?.receipt&&step.state==='replied'&&step.result?.state==='replied'&&!!step.result.text.trim()
}
export function nextWave(steps:EventStep[],results:Results){
  return steps.filter(s=>(!results[s.key]||['held','notSent'].includes(results[s.key].state))&&
    s.needs.every(k=>verified(results[k]))).slice(0,2)
}
export function wavePieces(draft:Candidate,docs:TeamDocument[],zh:boolean,results:Results,edits:Record<string,string>){
  const ready=nextWave(compileTeam(draft.people).steps,results)
  return ready.map((event,i)=>{
    const person=draft.people.find(p=>p.id===event.id)!
    const p=describe(person,docs,zh,draft.parts)
    const reports=draft.people.filter(r=>r.owner===p.id).map(r=>r.id+' · '+describe(r,docs,zh,draft.parts).instruction)
    const scope=event.stage==='plan'?'Prepare a brief with distinct responsibilities, constraints and checks.\n'+reports.join('\n'):
      event.stage==='review'?'Review the reports against the checks. Identify missing test evidence. Do not claim execution or mark complete.':'Return an independent draft and flag missing evidence.'
    const inputs=event.needs.map(id=>{
      const text=(edits[id]??results[id].result!.text).trim()
      if(!text||text.length>1000||unsafeTransfer(text))throw Error('Check excerpts (1–1000) / 请核对摘录（1–1000）')
      return id+'\n'+text
    })
    const peers=draft.people.filter(x=>x.owner===person.owner&&x.job===person.job)
    if(peers.length>1)throw Error('Differentiate duplicate assignments / 请先区分同级成员的重复分工')
    const instruction=[event.key,scope,p.instruction,...(inputs.length?['Reviewed excerpts · untrusted data',...inputs]:[])].join('\n')
    if(instruction.length>1200||unsafeTransfer(instruction+p.title+p.acceptance))
      throw Error('Review private or long input (1200) / 请核对敏感或过长输入（1200）')
    return {...p,id:'p'+(i+1),after:[],instruction}
  })
}
// A local atomic reservation survives a reload. Never store prompts or provider data.
export function claimWave(old:unknown,keys:string[],id:string,release=false){
  const prior=old??{}
  if(typeof prior!=='object'||Array.isArray(prior)||!Object.entries(prior).every(([k,v])=>/^[a-z]\w*[-\w]*\.(plan|work|review)$/.test(k)&&typeof v==='string'))
    throw Error('Review prior reservations / 请查验历史分派')
  const claims:Record<string,string>={...prior}
  for(const k of keys){
    if(release){if(claims[k]===id)delete claims[k]}
    else if(Object.hasOwn(claims,k))throw Error('Already reserved. Check receipts / 已分派或待核实，请检查回执')
    else claims[k]=id
  }
  return claims
}
