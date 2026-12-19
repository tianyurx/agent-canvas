import {layout,teamLimit,validateTeam,type Team} from './agentTeam.ts'
import {family,maxBytes,parseTeam,pathOf,type TeamDocument} from '../templates/tools/team.mjs'

export {categories,family,maxBytes,pathOf,type TeamDocument} from '../templates/tools/team.mjs'
export const importedKey='canvas.team-imports.v1'
export const officialIds=['google-equity','feedback-triage','pricing-study','release-check','short-video','store-listing','opus-astra','dual-review','equity-lab','opening-review'] as const
export type Edition={doc:TeamDocument;builtIn:boolean}
export type Publication=Pick<TeamDocument,'publisher'|'name'|'version'|'language'|'category'|'description'|'goal'>

export function editable(doc:TeamDocument){
  const parts=doc.parts
  // The original file never supplies a route, a layout or consent.
  return validateTeam({name:doc.title,parts,positions:layout(parts),priority:null,
    targets:parts.map(()=>null),reviewSharing:true})
}

export function readDocument(raw:string){
  if(typeof raw!=='string'||raw.length>maxBytes)throw Error('32 KiB')
  const doc=parseTeam(raw)
  editable(doc) // also applies validatePieces and the desktop graph checks
  return doc
}

export async function readTeamFile(file:File){
  if(file.size>maxBytes)throw Error('32 KiB')
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
  return readDocument(raw)
}

export function builtIns(files:Record<string,string>,language:TeamDocument['language']):TeamDocument[]{
  return officialIds.map(id=>{
    // A revision is a new file with a higher number. The newest one is the built-in.
    const stem='../templates/teams/canvas/'+id+'/v',end='.'+language+'.json'
    const version=Math.max(...Object.keys(files).filter(k=>k.startsWith(stem)&&k.endsWith(end)).map(k=>Number(k.slice(stem.length,-end.length))).filter(n=>Number.isSafeInteger(n)))
    const path='teams/canvas/'+id+'/v'+version+'.'+language+'.json'
    const item=readDocument(files['../templates/'+path])
    if(pathOf(item)!==path)throw Error('Example identity mismatch')
    return item
  })
}

export function documentText(doc:TeamDocument){
  const pretty=JSON.stringify(doc,null,2)+'\n'
  if(new TextEncoder().encode(pretty).length<=maxBytes)return pretty
  // When an existing compact import is just below the limit keep it portable.
  const compact=JSON.stringify(doc)
  if(new TextEncoder().encode(compact).length>maxBytes)throw Error('32 KiB')
  return compact
}

// Store reviewed files separately from mutable local teams. Identity includes
// language and version. A repeated title or a claimed publisher confers no trust.
export function readImports(data:unknown):TeamDocument[]{
  if(data===undefined)return []
  if(!Array.isArray(data)||data.length>teamLimit)throw Error('Library')
  return checkEditions(Array.from(data,readDocument))
}
function checkEditions(rows:TeamDocument[]){
  if(new Set(rows.map(pathOf)).size!==rows.length)throw Error('Conflict')
  const groups=new Map<string,string>()
  for(const doc of rows){
    const key=family(doc)+'@'+doc.version
    if(groups.has(key)&&groups.get(key)!==doc.category)throw Error('Category mismatch')
    groups.set(key,doc.category)
  }
  return rows
}
export function updateImports(data:unknown,doc:TeamDocument,remove=false){
  const rows=readImports(data)
  const i=rows.findIndex(row=>pathOf(row)===pathOf(doc))
  const raw=documentText(doc)
  if(remove){
    if(i<0||documentText(rows[i])!==raw)throw Error('Changed')
    rows.splice(i,1)
  }else{
    if(i!==-1||rows.length>=teamLimit)throw Error('Conflict')
    rows.unshift(readDocument(raw))
  }
  return checkEditions(rows).map(documentText)
}

export function exportDocument(draft:Team,fields:Publication):TeamDocument{
  if(fields.publisher==='canvas')throw Error('Reserved publisher')
  const {parts,name:title}=validateTeam(draft)
  // Local plans may have nonconsecutive IDs. Renumber both ends together.
  const ids=new Map(parts.map((p,i)=>[p.id,'p'+(i+1)]))
  const line=(text:string)=>text.replace(/[\r\n\t]+/g,' ').trim()
  const doc:TeamDocument={
    format:'canvas.team.v1',publisher:fields.publisher,name:fields.name,version:fields.version,
    language:fields.language,category:fields.category,title,description:fields.description,goal:fields.goal,
    permissions:[],parts:parts.map(p=>({id:ids.get(p.id)!,title:p.title,kind:p.kind,
      instruction:line(p.instruction),acceptance:line(p.acceptance),after:p.after.map(id=>ids.get(id)!)}))
  }
  return readDocument(documentText(doc))
}
