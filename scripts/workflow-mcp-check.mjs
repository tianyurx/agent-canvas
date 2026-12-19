// Protocol check against the built binary, with synthetic data and no models.
// node scripts/workflow-mcp-check.mjs <binary>
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {createInterface} from 'node:readline'

const binary=resolve(process.argv[2]??'')
const home=mkdtempSync(join(tmpdir(),'canvas-mcp-'))
export function connect(){
  const child=spawn(binary,['mcp','--home',home],{stdio:['pipe','pipe','inherit']})
  const waiting=new Map()
  let next=1
  createInterface({input:child.stdout}).on('line',line=>{
    // Any stray output on stdout would break real clients.
    const reply=JSON.parse(line)
    waiting.get(reply.id)?.(reply)
  })
  const send=o=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...o})+'\n')
  const request=(method,params={})=>new Promise((ok,fail)=>{
    const id=next++
    const timer=setTimeout(()=>fail(Error('No reply to '+method)),10_000)
    waiting.set(id,r=>{clearTimeout(timer);ok(r)})
    send({id,method,params})
  })
  const call=async(name,args={})=>{
    const r=await request('tools/call',{name,arguments:args})
    if(r.error)return {error:r.error.message}
    return r.result.isError?{error:r.result.content[0].text}:r.result.structuredContent
  }
  return {child,send,request,call}
}
try{
  const c=connect()
  const hello=await c.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'canvas-check',version:'1'}})
  assert.equal(hello.result.serverInfo.name,'agent-canvas')
  assert.match(hello.result.instructions,/canvas_workflow_preview/)
  c.send({method:'notifications/initialized'})
  const {tools}=(await c.request('tools/list')).result
  assert.deepEqual(tools.map(t=>t.name).sort(),['canvas_client_use',...['online','search','use'].map(n=>'canvas_template_'+n),...['get','list','open','preview','report','run','run_here','save','status'].map(n=>'canvas_workflow_'+n)])
  for(const t of tools){
    assert.equal(t.inputSchema.type,'object',t.name)
    assert.equal(t.annotations.openWorldHint,t.name==='canvas_template_online',t.name)
  }
  const {base}=JSON.parse(readFileSync(new URL('../tests/fixtures/workflows.json',import.meta.url)))
  const workflow={title:base.title,language:base.language,goal:base.goal,inputs:base.inputs,gaps:base.gaps,
    schedule:{cadence:'weekly',day:1,time:'09:00'},
    roles:base.roles.map(({marks,...r},i)=>({...r,inferred:i===1?['acceptance']:[]}))}
  const preview=await c.call('canvas_workflow_preview',{workflow})
  assert.equal(preview.check.readyToRun,true)
  assert.deepEqual(preview.check.order,[['Evidence reader'],['Skeptic'],['Brief writer']])
  assert.deepEqual(readdirSync(home),[],'Preview must not write')
  // People describe the task, often in a sentence without spaces.
  const search=async query=>{const r=await c.call('canvas_template_search',{query});return [r.matched,r.templates.map(t=>t.code)]}
  assert.deepEqual(await search('帮我找三篇论文的研究空白'),[true,['research-brief']])
  assert.deepEqual(await search('广告费涨了，哪款商品还值得投'),[true,['shop-daily']])
  assert.deepEqual(await search('backtest a trading rule'),[true,['us-stock']])
  assert.deepEqual((await search('shop-daily')),[true,['shop-daily']])
  assert.deepEqual(await search('短视频开头两秒留不住人'),[true,['opening-review']])
  assert.equal((await c.call('canvas_template_search',{})).templates.length,23)
  for(const [code,queries] of Object.entries({
    'release-check':['开发者验收','帮我检查测试报告和提交号是否一致','CSV最后一行','release acceptance','check the last CSV row','check whether this release can ship','帮我看看这次发布能不能上线'],
    'shop-daily':['跨境电商日报','帮我算每单广告费','daily shop report'],
    'code-review':['代码审核','code review'],'store-listing':['电商商品上新','product listing']
  }))for(const query of queries)assert.deepEqual(await search(query),[true,[code]],query)
  assert.equal((await search('release-chek'))[0],false)
  const daily=(await c.call('canvas_template_search',{query:'shop-daily'})).templates[0]
  assert.deepEqual(daily.rules,['commerce.daily.v1'])
  assert.deepEqual(daily.inputs.map(i=>i.id),['sales','costs'])
  // Five roles run in a chat. Only a run started in the Canvas app stops at four.
  const extra=i=>({...workflow.roles[0],id:'x'+i,title:'Reviewer '+i,instruction:'Check part '+i+' of the brief.',after:[]})
  const five=await c.call('canvas_workflow_preview',{workflow:{...workflow,roles:[...workflow.roles,extra(1),extra(2)]}})
  assert.deepEqual([five.check.readyToRun,five.check.readyInCanvasApp],[true,false])
  assert.deepEqual(five.check.canvasAppIssues.map(i=>i.code),['too-many-roles'])
  assert.match(five.check.canvasAppIssues[0].message,/chat can still run all 5/)
  const many=await c.call('canvas_workflow_preview',{workflow:{...workflow,roles:[...workflow.roles,...[1,2,3,4,5,6,7,8,9,10].map(extra)]}})
  assert.deepEqual([many.check.readyToRun,many.check.issues[0].code],[false,'too-many-roles'])
  const saved=await c.call('canvas_workflow_save',{id:'evidence-review',baseRevision:0,workflow})
  assert.equal(saved.revision,1)
  assert.equal((await c.call('canvas_workflow_save',{id:'evidence-review',baseRevision:0,workflow})).changed,false)
  assert.match((await c.call('canvas_workflow_save',{id:'evidence-review',baseRevision:0,workflow:{...workflow,title:'Other'}})).error,/already exists/)
  assert.match((await c.call('canvas_workflow_save',{id:'evidence-review',baseRevision:1,workflow:{...workflow,permissions:['all']}})).error,/unknown field/)
  // A second client revises the latest document, as a new chat would.
  const other=connect()
  await other.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'second',version:'1'}})
  other.send({method:'notifications/initialized'})
  const read=await other.call('canvas_workflow_get',{id:'evidence-review'})
  assert.deepEqual(read.workflow.roles[1].inferred,['acceptance'])
  read.workflow.roles[2].acceptance='Ends with three open questions.'
  assert.equal((await other.call('canvas_workflow_save',{id:'evidence-review',baseRevision:1,note:'Add open questions',workflow:read.workflow})).revision,2)
  assert.match((await c.call('canvas_workflow_save',{id:'evidence-review',baseRevision:1,workflow:{...workflow,title:'Stale'}})).error,/changed after/)
  const doc=JSON.parse(readFileSync(join(home,'Workflows/evidence-review/r2.json'))).workflow
  assert.equal(doc.roles[2].marks.acceptance,'user')
  assert.equal(doc.roles[2].marks.instruction,'source')
  assert.equal(doc.roles[1].marks.acceptance,'inferred')
  assert.match((await c.call('canvas_workflow_run',{id:'evidence-review',revision:2,requestId:'first'})).error,/required input/)
  const run={id:'evidence-review',revision:2,requestId:'first',inputs:{evidence:'Abstract A (synthetic): 12 of 40.'}}
  const asked=await c.call('canvas_workflow_run',run)
  assert.deepEqual([asked.state,asked.started,asked.created],['requested',false,true])
  const again=await other.call('canvas_workflow_run',run)
  assert.deepEqual([again.created,again.receipt],[false,null])
  assert.ok(asked.receipt)
  // Stand in for the desktop window, which alone records progress.
  const file=join(home,'Workflows/evidence-review/runs/first.json')
  const record=JSON.parse(readFileSync(file))
  record.state='review'
  record.roles=[{id:'reader',title:'Evidence reader',state:'replied',text:'SYNTHETIC RESULT'}]
  writeFileSync(file,JSON.stringify(record))
  const hidden=await c.call('canvas_workflow_status',{id:'evidence-review'})
  assert.equal(hidden.state,'review')
  assert.doesNotMatch(JSON.stringify(hidden),/SYNTHETIC RESULT/)
  assert.ok(!readFileSync(file,'utf8').includes(asked.receipt),'The library keeps only a hash')
  writeFileSync(file,JSON.stringify({...record,share:true,note:'SYNTHETIC NOTE'}))
  const mine={id:'evidence-review',runId:'first',receipt:asked.receipt}
  for(const args of [{id:mine.id},{id:mine.id,runId:'first'},{...mine,receipt:'wrong'}]){
    const seen=await other.call('canvas_workflow_status',args)
    assert.equal(seen.resultsShared,false)
    assert.doesNotMatch(JSON.stringify(seen),/SYNTHETIC/)
  }
  assert.equal((await c.call('canvas_workflow_status',mine)).roles[0].result,'SYNTHETIC RESULT')
  writeFileSync(file,JSON.stringify(record))
  assert.equal((await c.call('canvas_workflow_status',mine)).resultsShared,false)
  assert.equal((await c.call('canvas_workflow_list')).workflows.length,1)
  other.child.stdin.end()
  const code=await new Promise(done=>{c.child.on('close',done);c.child.stdin.end()})
  assert.equal(code,0,'Server exits when the chat closes')
  console.log('Workflow MCP check passed. 13 tools, 2 clients, synthetic results.')
}finally{rmSync(home,{recursive:true,force:true})}
