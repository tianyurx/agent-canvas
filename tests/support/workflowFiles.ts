// Stands in for src-tauri/src/workflow_store.rs in browser tests. It reads and
// writes the same folder as the real MCP server, so both formats must agree.
import {existsSync,mkdirSync,readdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'

export function workflowFiles(home:string){
  const own=library(home),folder=join(home,'Clients')
  return (name:string,args:any)=>{
    if(name==='workflow_clients')return existsSync(folder)?readdirSync(folder).map(id=>JSON.parse(readFileSync(join(folder,id,'client.json'),'utf8'))):[]
    if(name==='workflow_client_add'){
      const row={id:'c-'+randomUUID().slice(0,8),name:args.name}
      mkdirSync(join(folder,row.id),{recursive:true});writeFileSync(join(folder,row.id,'client.json'),JSON.stringify(row))
      return row
    }
    return args.client?library(join(folder,args.client))(name,args):own(name,args)
  }
}
function library(home:string){
  const root=join(home,'Workflows')
  const json=(p:string)=>JSON.parse(readFileSync(p,'utf8'))
  const put=(p:string,v:unknown)=>{writeFileSync(p,JSON.stringify(v));writeFileSync(join(root,'.changed'),randomUUID())}
  const revisions=(id:string)=>existsSync(join(root,id))?readdirSync(join(root,id)).flatMap(f=>/^r(\d+)\.json$/.exec(f)?.[1]??[])
    .map(Number).sort((a,b)=>b-a).map(n=>json(join(root,id,`r${n}.json`))):[]
  const runs=(id:string)=>{
    const dir=join(root,id,'runs')
    return existsSync(dir)?readdirSync(dir).filter(f=>/^[a-z0-9].*\.json$/.test(f)).map(f=>json(join(dir,f))).sort((a,b)=>b.requestedAt-a.requestedAt):[]
  }
  const runPath=(r:{workflow:string;id:string})=>{mkdirSync(join(root,r.workflow,'runs'),{recursive:true});return join(root,r.workflow,'runs',r.id+'.json')}
  return (name:string,args:any)=>{
    if(name==='workflow_connection')return {app:'/Applications/Agent Canvas.app/Contents/MacOS/universal-agent-canvas',codex:null}
    if(name==='workflow_library'){
      mkdirSync(root,{recursive:true})
      const mark=join(root,'.changed'),stamp=existsSync(mark)?readFileSync(mark,'utf8'):''
      if(stamp&&stamp===args.stamp)return null
      const ids=readdirSync(root).filter(f=>/^[a-z0-9]/.test(f))
      const focusFile=join(root,'.focus'),focus=existsSync(focusFile)?json(focusFile):null
      rmSync(focusFile,{force:true})
      return {stamp,damaged:[],focus,workflows:ids.map(id=>revisions(id)[0]).sort((a,b)=>b.savedAt-a.savedAt),
        active:ids.flatMap(runs).filter(r=>['requested','running','waiting'].includes(r.state))}
    }
    if(name==='workflow_history')return [revisions(args.id),runs(args.id)]
    if(name==='workflow_save'){
      const latest=revisions(args.id)[0]?.revision??0
      if(latest!==args.base)throw Error(args.id+' changed after revision '+args.base+'.')
      const row={id:args.id,revision:latest+1,savedAt:Date.now(),by:'canvas',note:args.note,workflow:args.workflow}
      mkdirSync(join(root,args.id),{recursive:true})
      put(join(root,args.id,`r${row.revision}.json`),row)
      return row
    }
    if(name==='workflow_remove'){mkdirSync(join(root,'.removed'),{recursive:true});renameSync(join(root,args.id),join(root,'.removed',args.id));writeFileSync(join(root,'.changed'),randomUUID());return null}
    if(name==='workflow_request'||name==='workflow_progress'){
      if((globalThis as any).diskFull)throw Error('Cannot use the workflow library on this device.')
      const path=runPath(args.run),old=existsSync(path)?json(path):null
      if(name==='workflow_progress'&&JSON.stringify(old.inputs)!==JSON.stringify(args.run.inputs))throw Error('The run request changed. Reopen the workflow.')
      const receipt=old?.receipt??'',run={...args.run,receipt,share:name==='workflow_progress'&&args.run.share&&args.run.by==='chat'&&!!receipt,updatedAt:Date.now()}
      put(path,run);return run
    }
    if(name==='workflow_control'){
      const path=runPath(args),run=json(path),c=args.control
      if(run.executor!=='chat')throw Error('Canvas dispatches this run. A chat cannot change it.')
      if(c.action==='stop')run.state='stopped'
      else if(c.action==='derive'){run.derived=c.values;run.state='running'}
      put(path,run);return run
    }
    throw Error('Unexpected IPC '+name)
  }
}
