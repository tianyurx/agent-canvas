import { layout, type Point } from './agentTeam.ts'
import { sameAccount } from './accountRoutes.ts'
import { validatePieces, type Piece } from './projectSplit.ts'
import { newIdentifier } from './identifier.ts'
import type { Decision } from './taskPlanner.ts'
import type { Runner } from './runtime.ts'
import { providerNames } from './taskKinds.ts'

// Canvas roles are window-local. The group and node IDs never come from a template.
export type TemplateRole={
  group:string; source:string; slot:string; title:string; instruction:string; acceptance:string
  after:string[]; order:number; position:Point; assigned?:boolean
}
export type RolePlan={group:string;source:string;task:string;steps:{piece:Piece;decision:Decision|null}[]}
export function roleMatches(row:Runner,decision:Decision){
  return row.harness===decision.record.selected && row.model===decision.route.model &&
    row.route?.effort===decision.route.effort && sameAccount(row.account,decision.account)
}

export function roleRows(plan:RolePlan,existing:Runner[]){
  const {group,source,task,steps}=plan
  const parts=validatePieces(steps.map(s=>s.piece))
  if(!/^agent:project:[0-9a-f]{32}$/.test(source)||!group||parts.some((p,i)=>
    p.id!=='p'+(i+1)||p.id!==steps[i].piece.id))throw Error('Check the team order.')
  const positions=layout(parts,1,1)
  const prior=existing.filter(r=>r.role?.group===group)
  if(prior.some(r=>r.role?.source!==source||r.role.assigned))throw Error('Check this team.')
  const ids=parts.map((_,i)=>prior.find(r=>r.role?.order===i)?.id??'managed:'+newIdentifier())
  if(new Set(ids).size!==ids.length||existing.length-prior.length+parts.length>32)throw Error('Check team capacity.')
  return parts.map((p,i)=>{
    const d=steps[i].decision
    const role:TemplateRole={group,source,slot:source+':'+p.id,title:p.title,order:i,position:positions[i],
      instruction:p.instruction,acceptance:p.acceptance,after:p.after.map(id=>ids[parts.findIndex(s=>s.id===id)])}
    return {id:ids[i],role,title:(p.title+' · '+task).slice(0,90),
      name:d?providerNames[d.record.selected]:'Canvas',harness:d?.record.selected??'',model:d?.route.model??'',
      route:d?.route,account:d?.account,auto:!!d&&d.record.selected!=='ollama'}
  })
}
