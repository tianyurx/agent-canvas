import {checkFiles,materialsFor,type Material,type Recipient} from './attachmentData.ts'
import type {Step} from './projectRun.ts'

export function routes(steps:Step[]):Recipient[]{
  return steps.map(({piece,decision:d})=>({id:piece.id,title:piece.title,provider:d?.record.selected,pending:!d,
    route:d?[d.record.selected,d.route.model,d.account?.label??'Default'].filter(Boolean).join(' · '):'—'}))
}
export function applyFiles(steps:Step[],files:Material[]){
  for(const s of steps){
    const selected=files.filter(m=>m.roles.includes(s.piece.id))
    if(!selected.length)continue
    const {excerpt}=materialsFor(selected,s.piece.id)
    s.basePrompt=s.prompt
    s.prompt+=excerpt
    s.attachmentIds=selected.map(m=>m.id)
  }
}
export function fileProblem(steps:Step[],files:Material[]){
  return checkFiles(files,routes(steps))||(steps.some(s=>s.prompt.length+300*s.piece.after.length>8000)?
    'Shorten the excerpts to leave room for handoffs / 请缩短摘录，为交接预留空间':'')
}
