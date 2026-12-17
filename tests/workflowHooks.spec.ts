import {expect,test} from '@playwright/test'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {chat} from './support/mcpClient'

// Simulated Codex and Claude Code hook input, sent to the real program. No chat runs.
const binary=process.env.CANVAS_MCP_BINARY??''
test.skip(!binary,'Set CANVAS_MCP_BINARY')
let home='',client:any
test.beforeEach(async()=>{process.env.CANVAS_WEB_DIST=resolve('dist');home=mkdtempSync(join(tmpdir(),'canvas-hooks-'));client=await chat(binary,home)})
test.afterEach(()=>{client.close();rmSync(home,{recursive:true,force:true})})
const hook=(host:string,input:object|string)=>{
  const r=spawnSync(binary,['hook',host,'--home',home],{input:typeof input==='string'?input:JSON.stringify(input),encoding:'utf8'})
  // A hook may never fail, speak or steer the chat.
  expect([r.status,r.stdout,r.stderr]).toEqual([0,'',''])
}
const all=()=>readdirSync(home,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>readFileSync(join(f.parentPath,f.name),'utf8')).join('\n')
const recorded=()=>readdirSync(home,{recursive:true}).filter(f=>String(f).endsWith('.activity')).length
const start=async()=>(await client.call('canvas_workflow_run_here',{id:'research-brief',requestId:'r1',language:'en',inputs:{question:'Synthetic',sources:'Synthetic'}}).catch(async()=>{
  const inputs=(await client.call('canvas_workflow_get',{id:'research-brief'})).workflow.inputs
  return client.call('canvas_workflow_run_here',{id:'research-brief',requestId:'r2',language:'en',inputs:Object.fromEntries(inputs.map((i:any)=>[i.id,'Synthetic']))})
}))

test('a chat run shows tools, model and tokens recorded by Codex, and nothing private is kept',async({page:p})=>{
  await client.call('canvas_template_use',{code:'research-brief',language:'en'})
  const run=await start(),role=run.next[0].role,base={session_id:'s1',turn_id:'t',cwd:'/PRIVATE',transcript_path:null,model:'model-a'}
  const report=async(state:string,extra={})=>{
    const input={id:run.id,runId:run.runId,receipt:run.receipt,role,state,...extra}
    const reply=await client.call('canvas_workflow_report',input)
    hook('codex',{...base,hook_event_name:'PostToolUse',tool_name:'mcp__agent-canvas__canvas_workflow_report',tool_use_id:'1',tool_input:input,tool_response:{}})
    return reply
  }
  const tool=(name:string,session='s1',agent={})=>hook('codex',{...base,session_id:session,...agent,hook_event_name:'PostToolUse',tool_name:name,tool_use_id:'2',tool_input:{command:'PRIVATE COMMAND'},tool_response:'PRIVATE OUTPUT'})
  const model=(input:number,output:number)=>hook('codex',{...base,hook_event_name:'PostModelRequest',status:'completed',token_usage:{input_tokens:input,cached_input_tokens:10,output_tokens:output,reasoning_output_tokens:1,total_tokens:input+output}})
  // Before the chat proves the run is its own, nothing is recorded.
  tool('Bash');model(1,1)
  expect(recorded()).toBe(0)
  // A made-up receipt binds nothing.
  hook('codex',{...base,hook_event_name:'PostToolUse',tool_name:'mcp__agent-canvas__canvas_workflow_report',tool_input:{id:run.id,runId:run.runId,receipt:'wrong',role},tool_response:{}})
  tool('Bash');expect(recorded()).toBe(0)

  await report('working',{thinking:'Synthetic plan',model:'claimed-model'})
  tool('Bash');tool('Bash');tool('mcp__docs__search');model(100,20);model(200,30)
  tool('Bash','other-session')
  tool('Read','s1',{agent_id:'helper',agent_type:'worker'})
  hook('codex','not json');hook('codex',{hook_event_name:'Stop'})
  const {url}=(await client.call('canvas_workflow_open',{id:run.id,view:'web'})).page
  await p.addInitScript(()=>localStorage.setItem('canvas.profile.v1',JSON.stringify({enabled:true,assignments:0,hidden:0,data:{v:1,language:'en',priority:'balanced',axis:'topic',byTask:{}}})))
  await p.goto(url)
  const studio=p.locator('.wf-dialog'),box=studio.locator('.wf-measured')
  await studio.getByRole('button',{name:/Run and results/}).click()
  await expect(box).toContainText('Recorded by Codex')
  await expect(box).toContainText('Tool calls 3')
  await expect(box).toContainText('Bash × 2, docs · search × 1')
  await expect(box).toContainText('Tokens: 300 in, 20 of them cached, 50 out, 2 requests')
  hook('codex',{...base,hook_event_name:'Interrupt'})
  await expect(studio.getByRole('alert')).toContainText('was interrupted',{timeout:9000})
  model(1,1)
  await expect(studio.getByRole('alert')).toHaveCount(0,{timeout:9000})
  await report('done',{result:'Synthetic result',model:'claimed-model'})
  const {roles}=JSON.parse(readFileSync(join(home,'Workflows',run.id,'runs',run.runId+'.json'),'utf8'))
  const row=roles.find((r:any)=>r.id===role)
  expect([row.input,row.output,row.model]).toEqual([301,51,'model-a'])
  expect(all()).not.toContain('PRIVATE')
  expect(all()).not.toContain(run.receipt)
  // After the person stops the run, nothing more is recorded.
  await studio.getByRole('button',{name:'Stop',exact:true}).click()
  await expect(studio.getByRole('button',{name:'Stop',exact:true})).toHaveCount(0)
  const before=all();tool('Bash');expect(all()).toBe(before)
})
test('Claude Code gives tool calls and failures, and missing tokens are said plainly',async({page:p})=>{
  await client.call('canvas_template_use',{code:'research-brief',language:'zh'})
  const run=await start(),input={id:run.id,runId:run.runId,receipt:run.receipt,role:run.next[0].role,state:'working',thinking:'模拟'}
  await client.call('canvas_workflow_report',input)
  const base={session_id:'c1',cwd:'/x',transcript_path:'/x',permission_mode:'default'}
  hook('claude',{...base,hook_event_name:'PostToolUse',tool_name:'mcp__plugin_agent-canvas_agent-canvas__canvas_workflow_report',tool_input:input,tool_response:{}})
  hook('claude',{...base,hook_event_name:'PostToolUse',tool_name:'WebSearch',tool_input:{},tool_response:{}})
  hook('claude',{...base,hook_event_name:'PostToolUseFailure',tool_name:'Bash',tool_input:{},error:'x'})
  hook('claude',{...base,hook_event_name:'Stop'})
  const {url}=(await client.call('canvas_workflow_open',{id:run.id,view:'web'})).page
  await p.addInitScript(()=>localStorage.setItem('canvas.profile.v1',JSON.stringify({enabled:true,assignments:0,hidden:0,data:{v:1,language:'zh',priority:'balanced',axis:'topic',byTask:{}}})))
  await p.goto(url)
  const studio=p.locator('.wf-dialog')
  await studio.getByRole('button',{name:/运行与结果/}).click()
  await expect(studio.locator('.wf-measured')).toContainText('Claude Code 的实际记录')
  await expect(studio.locator('.wf-measured')).toContainText('工具调用 2，失败 1 次')
  await expect(studio.locator('.wf-measured')).toContainText('没有向 hooks 提供')
  await expect(studio.getByRole('alert')).toContainText('没做完就结束了这一轮')
})
