import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'

// A plain stdio client. It speaks to the same binary Codex and Claude Code start.
export async function chat(binary:string,home?:string){
  const child=spawn(binary,home?['mcp','--home',home]:['mcp'],{stdio:['pipe','pipe','inherit']})
  const waiting=new Map<number,(r:any)=>void>()
  let next=1
  createInterface({input:child.stdout}).on('line',line=>{const r=JSON.parse(line);waiting.get(r.id)?.(r)})
  const send=(o:object)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...o})+'\n')
  const request=(method:string,params:object={})=>new Promise<any>(ok=>{const id=next++;waiting.set(id,ok);send({id,method,params})})
  await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'synthetic-chat',version:'1'}})
  send({method:'notifications/initialized'})
  return {
    async call(name:string,args:object={}){
      const r=await request('tools/call',{name:name.startsWith('canvas_')?name:'canvas_workflow_'+name,arguments:args})
      if(r.error||r.result.isError)throw Error(r.error?.message??r.result.content[0].text)
      return r.result.structuredContent
    },
    close(){child.stdin.end()},
  }
}
