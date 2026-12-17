import {compare,noSetup,type Role,type Workflow} from './workflowDraft.ts'

// Everything that differs between two versions, for the graph and for the list beside it.
export type Mark='added'|'removed'|'changed'
export type Line={role:string;title:string;field:string;before:string;after:string}
export function difference(a:Workflow,b:Workflow,view:'after'|'reportsTo'='after'){
  const roles:Record<string,Mark>={}
  const parents=(r:Role)=>view==='after'?r.after:r.reportsTo===null?[]:[r.reportsTo]
  const links=(w:Workflow)=>new Set(w.roles.flatMap(r=>parents(r).map(p=>p+'>'+r.id)))
  const was=links(a),is=links(b),lines:Line[]=[]
  const name=(w:Workflow,id:string)=>w.roles.find(r=>r.id===id)?.title??id
  const shown=(w:Workflow,f:string,v:unknown)=>f==='after'?(v as string[]).map(id=>name(w,id)).join(', '):f==='reportsTo'?v===null?'':name(w,v as string)
    :f==='inputs'?(v as Workflow['inputs']).map(i=>`${i.label} → ${i.roles.map(id=>name(w,id)).join(', ')}`).join('\n')
    :Array.isArray(v)?v.join('\n'):v===null||v===undefined?'':typeof v==='object'?Object.values(v).join(' '):String(v)
  const line=(role:string,title:string,field:string,x:unknown,y:unknown)=>lines.push({role,title,field,before:shown(a,field,x),after:shown(b,field,y)})
  for(const f of compare({...a,roles:[]},{...b,roles:[]})[0]?.fields??[])line('','',f,a[f as keyof Workflow],b[f as keyof Workflow])
  for(const r of b.roles){
    const old=a.roles.find(x=>x.id===r.id)
    if(!old){roles[r.id]='added';line(r.id,r.title,'added','',r.instruction);continue}
    const fields=compare({...a,roles:[old]},{...a,roles:[r]})[0]?.fields??[]
    if(fields.length)roles[r.id]='changed'
    for(const f of fields){
      if(f!=='setup'){line(r.id,r.title,f,old[f as keyof Role],r[f as keyof Role]);continue}
      const x=old.setup??noSetup,y=r.setup??noSetup
      for(const k of ['provider','model','effort','tools','memory'] as const)if(String(x[k])!==String(y[k]))line(r.id,r.title,k,x[k],y[k])
    }
  }
  for(const r of a.roles)if(!b.roles.some(x=>x.id===r.id)){roles[r.id]='removed';line(r.id,r.title,'removed',r.instruction,'')}
  return {roles,lines,links:new Set([...is].filter(x=>!was.has(x))),lost:[...was].filter(x=>!is.has(x)).map(x=>x.split('>') as [string,string])}
}
