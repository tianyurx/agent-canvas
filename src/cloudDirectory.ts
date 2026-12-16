import type {Agent} from './types.ts'

export type Source='claude'|'code'|'codex'|'managed'
export type Feed='managed'|'codex'
export type CloudRow={source:Source;id:string;title:string;project:string;projectId:string;parent:string;status:string;updated:string;session?:string}
export type Listing={rows:CloudRow[];more:boolean}
export const importsKey='canvas.cloud-bookmarks.v1'
export const discoveryKey='canvas.cloud-discovery.v1'
export const sourceName={claude:'Claude',code:'Claude Code',codex:'Codex',managed:'Claude Managed Agents'}
const keyFor=(row:CloudRow,id:string)=>row.source+'/'+(row.session&&row.session!==id?row.session+'/':'')+id
export const cloudKey=(r:CloudRow)=>keyFor(r,r.id)
export const parentKey=(r:CloudRow)=>keyFor(r,r.parent)
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const ids={claude:uuid,code:/^(?:session|cse)_[\w-]{1,114}$/,codex:/^task_[\w-]{1,120}$/,managed:/^sesn_[\w-]{1,120}$/}
export const queueableCodeId=(id:string)=>/^(?:session|cse)_[a-zA-Z0-9]{18,64}$/.test(id)
const invalid=():never=>{throw Error('invalid')}
const clean=(s:unknown)=>typeof s==='string'?s.replace(/[\p{Cc}\p{Cf}]/gu,' ').trim().slice(0,180):''
const safe=(s:unknown)=>{
  const label=clean(s)
  return /(?:secret|password|token|api[-_ ]?key)\s*[:=]|bearer\s|sk-[\w-]{10,}|ghp_/i.test(label)?'':label
}
const record=(value:unknown):Record<string,unknown>=>{
  if(!value||typeof value!=='object'||Array.isArray(value))return invalid()
  return value as Record<string,unknown>
}

function project(source:Source,raw:unknown):CloudRow{
  const r=record(raw)
  if(typeof r.id!=='string'||!ids[source].test(r.id))return invalid()
  const id=source==='claude'?r.id.toLowerCase():r.id
  const parent=r.parent??''
  if(typeof parent!=='string'||(parent&&!ids[source].test(parent)))return invalid()
  return {source,id,parent:source==='claude'?parent.toLowerCase():parent,title:safe(r.title),project:safe(r.project),
    projectId:safe(r.projectId),status:safe(r.status),updated:clean(r.updated)}
}

// Rebuild the URL from a known provider and identifier, even for saved imports.
export function original(r:CloudRow){
  if(!ids[r.source].test(r.id))return ''
  if(r.source==='codex')return 'https://chatgpt.com/codex/cloud/tasks/'+r.id
  if(r.source==='managed')return ''
  return 'https://claude.ai/'+(r.source==='code'?'code/':'chat/')+r.id
}
export function bookmark(link:string,title='',folder='',parent?:CloudRow){
  const input=link.trim()
  const canonical=queueableCodeId(input)?'https://claude.ai/code/'+input:
    input.startsWith('https://claude.ai/code/')?input.split('?')[0]:input
  const match=/^https:\/\/(claude\.ai\/(?:chat|code)|chatgpt\.com\/(?:codex\/(?:cloud\/)?tasks|remote))\/([\w-]+)\/?$/.exec(canonical)
  if(!match)return invalid()
  const source=match[1]==='claude.ai/chat'?'claude':match[1]==='claude.ai/code'?'code':'codex'
  if(parent&&parent.source!==source)return invalid()
  const row=project(source,{id:match[2],title,project:parent?.project??folder,projectId:parent?.projectId,parent:parent?.id})
  if(row.id===row.parent)return invalid()
  return row
}

function hierarchy(rows:CloudRow[]){
  const lookup=new Map(rows.map(r=>[cloudKey(r),r]))
  if(lookup.size!==rows.length||rows.length>2500)return invalid()
  for(const item of rows){
    let cursor:CloudRow|undefined=item
    const seen=new Set<string>()
    while(cursor){
      if(seen.size>=32||seen.has(cursor.id))return invalid()
      seen.add(cursor.id)
      cursor=cursor.parent?lookup.get(parentKey(cursor)):undefined
      if(cursor?.projectId&&item.projectId&&cursor.projectId!==item.projectId)return invalid()
    }
  }
  return rows
}

export function restore(raw:string|null){
  const list:unknown=JSON.parse(raw??'[]')
  if(!Array.isArray(list))return invalid()
  return hierarchy(list.map(item=>{
    const r=record(item)
    if(r.source!=='claude'&&r.source!=='code'&&r.source!=='codex')return invalid()
    return project(r.source,{...r,status:'',updated:''})
  }))
}

// Parse local exports as untrusted data. Never retain messages, URLs, accounts,
// permissions or delivery capabilities. The file picker may include projects.json.
export function readExport(files:{name:string;data:unknown}[]){
  const projects=new Map<string,string>()
  const result:CloudRow[]=[]
  for(const {name,data} of files){
    if(name.toLowerCase()!=='projects.json')continue
    if(!Array.isArray(data))return invalid()
    for(const item of data){
      const row=record(item)
      const id=clean(row.uuid??row.id)
      if(!id||projects.has(id))return invalid()
      projects.set(id,safe(row.name))
    }
  }
  for(const {name,data} of files){
    if(name.toLowerCase()==='projects.json')continue
    const tasks=Array.isArray(data)?undefined:record(data).tasks
    const entries=tasks??data
    if(!Array.isArray(entries)||entries.length>2500)return invalid()
    for(const item of entries){
      const row=record(item)
      const nested=row.project&&typeof row.project==='object'?record(row.project):{}
      const projectId=clean(row.project_uuid??row.project_id??nested.uuid??nested.id??row.environment_id)
      result.push(project(tasks?'codex':'claude',{
        id:tasks?row.id:row.uuid,title:row.name??row.title,projectId,
        project:projects.get(projectId)??nested.name??row.project_name??row.environment_label??row.project,
        parent:row.parent_conversation_uuid??row.parent_thread_id??row.parent_uuid,
      }))
    }
  }
  return hierarchy(result)
}

export function groupUnassigned(rows:CloudRow[],folder:string){
  const name=safe(folder)
  return rows.map(row=>row.project||row.projectId||!name?row:{...row,project:name})
}

export function mergeImports(prior:CloudRow[],incoming:CloudRow[]){
  const existing=new Map(prior.map(row=>[cloudKey(row),row]))
  for(const row of incoming){
    if(row.source==='managed')return invalid()
    if(!existing.has(cloudKey(row)))existing.set(cloudKey(row),row)
  }
  return hierarchy([...existing.values()])
}

export function listing(source:Feed,raw:unknown):Listing{
  const v=record(raw)
  if(!Array.isArray(v.rows)||v.rows.length>100||typeof v.more!=='boolean')return invalid()
  const rows=hierarchy(v.rows.map(row=>project(source,row)))
  return {rows,more:v.more}
}

// In the Managed Agents API, a session represents its primary thread.
// Keep exactly one card for it and reparent its direct children to the session.
export function childThreads(session:CloudRow,raw:unknown):Listing{
  const v=record(raw)
  if(session.source!=='managed'||!Array.isArray(v.rows)||v.rows.length>100||typeof v.more!=='boolean')return invalid()
  const entries=v.rows.map(record)
  const roots=entries.filter(row=>row.parent==='')
  if((roots.length!==1&&entries.length&&!v.more)||roots.length>1)return invalid()
  const rows:CloudRow[]=[]
  const ids=new Set<string>()
  for(const row of entries){
    if(typeof row.id!=='string'||!/^sthr_[\w-]{1,120}$/.test(row.id)||ids.has(row.id)||typeof row.parent!=='string')return invalid()
    ids.add(row.id)
    if(!row.parent)continue
    if(!/^sthr_[\w-]{1,120}$/.test(row.parent))return invalid()
    rows.push({...session,session:session.id,id:row.id,parent:row.parent===roots[0]?.id?session.id:row.parent,
      title:safe(row.title),status:safe(row.status),updated:clean(row.updated)})
  }
  if(!v.more&&rows.some(r=>r.parent!==session.id&&!ids.has(r.parent)))return invalid()
  return {rows:hierarchy(rows),more:v.more}
}

export function localIndex(agents:Agent[]){
  const map=new Map<string,Agent|null>()
  for(const a of agents){
    if(!a.sid||a.id.startsWith('managed:'))continue
    const provider=a.provider.toLowerCase()
    const source=provider==='codex'?'codex':provider==='claude'||provider==='claude code'?(uuid.test(a.sid)?'claude':'code'):''
    if(!source||!ids[source].test(a.sid))continue
    const key=source+'/'+(source==='claude'?a.sid.toLowerCase():a.sid)
    map.set(key,map.has(key)?null:a)
  }
  return map
}

export function cloudTree(items:CloudRow[],query:string){
  const all=new Map(items.map(r=>[cloudKey(r),r]))
  const q=query.trim().toLowerCase()
  const shown=new Set<string>()
  for(const row of items){
    if(q&&![row.title,row.project,row.projectId,row.id,sourceName[row.source]].join(' ').toLowerCase().includes(q))continue
    let item:CloudRow|undefined=row
    while(item&&!shown.has(cloudKey(item))){
      shown.add(cloudKey(item))
      item=all.get(parentKey(item))
    }
  }
  const folders=new Map<string,CloudRow[]>()
  const children=new Map<string,CloudRow[]>()
  for(const [key,row] of all){
    if(!shown.has(key))continue
    const parent=parentKey(row)
    const nested=!!row.parent&&all.has(parent)
    const group=nested?parent:JSON.stringify([row.source,row.projectId||row.project])
    const map=nested?children:folders
    const groupRows=map.get(group)??[]
    groupRows.push(row)
    map.set(group,groupRows)
  }
  return {folders,children,shown}
}
