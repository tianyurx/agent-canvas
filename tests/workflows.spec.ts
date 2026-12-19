import {test,expect,type Page} from '@playwright/test'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chat} from './support/mcpClient'
import {workflowFiles} from './support/workflowFiles'

// Set CANVAS_MCP_BINARY to the built app binary. Models are simulated, the MCP
// server, its files and the Canvas run engine are real.
const binary=process.env.CANVAS_MCP_BINARY??''
const idea=JSON.parse(readFileSync('tests/fixtures/research-idea.json','utf8'))
const papers='虚构摘要 A（合成样本）：40 人，补充睡眠组回忆正确率 72%，对照组 64%。\n虚构摘要 B（合成样本）：18 人，未发现差异，未报告标准差。\n表 1 缺少对照组人数。'
let home=''
test.beforeEach(()=>{home=mkdtempSync(join(tmpdir(),'canvas-workflows-'))})
test.afterEach(()=>rmSync(home,{recursive:true,force:true}))
const studio=(p:Page)=>p.locator('.wf-dialog')
const turns=(p:Page)=>p.evaluate(()=>(window as any).turns)
async function open(p:Page,zh=true){
  await p.exposeFunction('workflowFiles',workflowFiles(home))
  await p.addInitScript(zh=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    localStorage.setItem('canvas.profile.v1',JSON.stringify({enabled:true,assignments:0,hidden:0,
      data:{v:1,language:zh?'zh':'en',priority:'balanced',axis:'topic',byTask:{}}}))
    const w=window as any
    w.isTauri=true;w.turns=[]
    w.__TAURI_INTERNALS__={async invoke(name:string,args:any){
      if(name.startsWith('workflow_'))return w.workflowFiles(name,args??{})
      if(name==='snapshot')return {spaces:w.spaces??[],agents:structuredClone(w.agents??[]),scanned:Date.now(),relations:[],warning:null}
      if(name==='task_record')return 'f'.repeat(40)
      if(name==='runtime_detect')return w.localModel?['ollama']:w.twoProviders?['claude','ollama']:['claude']
      if(name==='ollama_models')return [w.localModel??"llama3.2:3b"]
      if(name==='connector_status')return {method:'subscription',state:'signed-in',at:Date.now(),identity:'a'.repeat(64)}
      if(name==='runtime_turn'){
        w.turns.push(args.request)
        if(w.localModel)return {cached:0,effort:null,costUsd:null,cacheWrite:null,...await w.localTurn(args.request)}
        return {text:w.reply??'模拟回复 '+w.turns.length,model:args.request.model,input:100,output:30,cached:0,effort:null,costUsd:null,cacheWrite:null}
      }
      throw Error('Unexpected IPC')
    }}
  },zh)
  await p.goto('/')
}
async function confirmMaterial(p:Page){
  const confirmFiles=p.locator('.pp-assignment input[type=checkbox]')
  for(const box of await confirmFiles.all())if(await box.isVisible()&&await box.isEnabled()&&!await box.isChecked()&&
    /附件|材料|核对/.test(await box.locator('..').innerText()))await box.check()
}
async function runTeam(p:Page){
  await expect(p.locator('.pp-assignment > .pp-piece')).toHaveCount(4)
  expect(await turns(p)).toHaveLength(0)
  await p.getByRole('button',{name:'检查模型',exact:true}).click()
}
test('research idea becomes a workflow, runs, returns results and is revised from both sides',async({page:p},info)=>{
  test.skip(!binary,'Needs the built MCP server')
  test.setTimeout(90_000)
  const c=await chat(binary,home)
  const preview=await c.call('preview',{workflow:idea})
  expect(preview.check.order).toEqual([['证据整理','反方质疑'],['简报撰写'],['出处核对']])
  await c.call('save',{id:'sleep-research',baseRevision:0,workflow:idea})
  await open(p)
  const asked=await c.call('run',{id:'sleep-research',revision:1,requestId:'first-run',inputs:{papers}})
  expect(asked.started).toBe(false)
  // The request opens the right workflow without starting anything.
  await expect(studio(p)).toContainText('聊天请求运行第 1 版',{timeout:10_000})
  await p.screenshot({path:info.outputPath('1-request.png')})
  await studio(p).getByRole('button',{name:'流程',exact:true}).click()
  await expect(studio(p).locator('.react-flow__node')).toHaveCount(4)
  await studio(p).locator('.react-flow__node',{hasText:'简报撰写'}).click()
  await expect(studio(p).locator('.wf-role')).toContainText('系统推断')
  await p.screenshot({path:info.outputPath('2-roles.png')})
  await studio(p).getByRole('button',{name:/^运行与结果/}).click()
  expect((await c.call('status',{id:'sleep-research'})).state).toBe('requested')
  await studio(p).getByRole('button',{name:'运行，结果交回聊天'}).click()
  await runTeam(p)
  await p.screenshot({path:info.outputPath('3-review-models.png')})
  expect((await c.call('status',{id:'sleep-research'})).state).toBe('waiting')
  await confirmMaterial(p)
  await p.getByRole('button',{name:'分派 4 项任务',exact:true}).click()
  const share=p.getByRole('button',{name:'确认共享并继续',exact:true})
  for(const n of [2,3]){
    await expect.poll(async()=>(await turns(p)).length).toBe(n)
    await expect(share).toBeEnabled()
    await share.click()
  }
  await expect.poll(async()=>(await turns(p)).length).toBe(4)
  const prompts=(await turns(p)).map((t:any)=>t.prompt??JSON.stringify(t))
  expect(prompts.filter((t:string)=>t.includes('虚构摘要 A'))).toHaveLength(2)
  await expect.poll(async()=>(await c.call('status',{id:'sleep-research'})).state).toBe('review')
  const done=await c.call('status',{id:'sleep-research',runId:'first-run',receipt:asked.receipt})
  expect(done.roles.map((r:any)=>[r.id,r.result])).toEqual([['reader','模拟回复 1'],['skeptic','模拟回复 2'],['writer','模拟回复 3'],['checker','模拟回复 4']])
  // Another chat on this computer sees progress only.
  const other=await chat(binary,home)
  for(const args of [{id:'sleep-research'},{id:'sleep-research',runId:'first-run'},{id:'sleep-research',runId:'first-run',receipt:'guess'}]){
    const seen=await other.call('status',args)
    expect([seen.state,seen.resultsShared]).toEqual(['review',false])
    expect(JSON.stringify(seen)).not.toContain('模拟回复')
  }
  other.close()
  await p.screenshot({path:info.outputPath('4-results.png')})
  await p.locator('.next-dialog header .icon-button').last().click()
  // Visual edit, then a chat revision on top of it.
  await p.getByRole('button',{name:'工作流',exact:true}).first().click()
  await expect(studio(p)).toContainText('模拟回复 4')
  await p.screenshot({path:info.outputPath('5-history.png')})
  // Lock this version with its material, keep the suggested time and run one round.
  await studio(p).getByRole('button',{name:'锁定并定时'}).click()
  const lock=p.locator('.tr-dialog')
  await lock.getByRole('checkbox',{name:/自动交接/}).check()
  await lock.getByRole('button',{name:'保存锁定版本'}).click()
  await expect(lock.getByLabel('重复')).toHaveValue('weekly')
  await expect(lock.getByLabel('开始时间')).toHaveValue('09:00')
  await lock.getByText('每轮使用的材料',{exact:false}).click()
  await expect(lock.locator('textarea')).toHaveValue(papers)
  await p.screenshot({path:info.outputPath('5b-schedule.png')})
  await lock.getByRole('button',{name:'运行一次'}).click()
  await lock.getByRole('button',{name:'核对模型与账号'}).click()
  await lock.getByRole('checkbox',{name:/我已核对/}).check()
  await lock.locator('.tr-approval .pp-primary').click()
  await expect.poll(async()=>(await turns(p)).length,{timeout:15_000}).toBe(8)
  expect((await turns(p)).filter((t:any)=>JSON.stringify(t).includes('虚构摘要 A'))).toHaveLength(4)
  await lock.getByRole('button',{name:'关闭锁定团队'}).click()
  await expect(studio(p).locator('.wf-run').first()).toContainText('锁定版本运行')
  await expect(studio(p).locator('.wf-run')).toHaveCount(2)
  await expect(studio(p).locator('.wf-run').first()).toContainText('模拟回复 8')
  const later=await c.call('status',{id:'sleep-research',receipt:asked.receipt})
  expect([later.runId==='first-run',later.resultsShared]).toEqual([false,false])
  await expect(studio(p).locator('.wf-run').first().getByRole('button',{name:'复制结果'})).toBeVisible()
  await studio(p).getByRole('button',{name:'流程',exact:true}).click()
  await studio(p).locator('.react-flow__node',{hasText:'反方质疑'}).click()
  await studio(p).getByLabel(/^验收条件/).fill('按影响大小排序，最多五条。')
  await studio(p).getByRole('button',{name:'保存修改'}).click()
  await expect(studio(p)).toContainText('已保存为第 2 版')
  const read=await c.call('get',{id:'sleep-research'})
  expect([read.revision,read.lastEditedIn,read.workflow.roles[1].acceptance]).toEqual([2,'canvas','按影响大小排序，最多五条。'])
  read.workflow.roles[2].instruction+='结尾给出下一步要读的论文类型。'
  await c.call('save',{id:'sleep-research',baseRevision:2,note:'简报增加下一步',workflow:read.workflow})
  await expect(studio(p)).toContainText('聊天已更新 · 简报增加下一步',{timeout:10_000})
  await studio(p).getByRole('button',{name:/^版本/}).click()
  await expect(studio(p).locator('.wf-run').first()).toContainText('简报撰写 · 修改了职责')
  await p.screenshot({path:info.outputPath('6-versions.png')})
  await studio(p).getByRole('button',{name:'保存为模板'}).click()
  await expect(studio(p)).toContainText('已存入团队模板：论文证据研究')
  c.close()
})
test('unsaved edits survive a chat update and both versions are kept',async({page:p})=>{
  test.skip(!binary,'Needs the built MCP server')
  const c=await chat(binary,home)
  await c.call('save',{id:'sleep-research',baseRevision:0,workflow:idea})
  await open(p)
  await p.getByRole('button',{name:'工作流',exact:true}).first().click()
  await studio(p).getByLabel('工作流名称').fill('我改的名字')
  await c.call('save',{id:'sleep-research',baseRevision:1,workflow:{...idea,title:'聊天改的名字'}})
  await expect(studio(p).getByRole('alert')).toContainText('第 2 版',{timeout:10_000})
  await expect(studio(p).getByLabel('工作流名称')).toHaveValue('我改的名字')
  await studio(p).getByRole('button',{name:'把我的修改存为下一版'}).click()
  await expect(studio(p)).toContainText('已保存为第 3 版')
  expect((await c.call('get',{id:'sleep-research',revision:2})).workflow.title).toBe('聊天改的名字')
  expect((await c.call('get',{id:'sleep-research'})).workflow.title).toBe('我改的名字')
  // Closing with edits asks first.
  await studio(p).getByLabel('工作流名称').fill('未保存')
  await p.keyboard.press('Escape')
  await expect(studio(p).getByRole('alert')).toContainText('有未保存的修改')
  await studio(p).getByRole('button',{name:'继续编辑'}).click()
  await expect(studio(p).getByLabel('工作流名称')).toHaveValue('未保存')
  c.close()
})
test('a request can be declined and starts nothing',async({page:p})=>{
  test.skip(!binary,'Needs the built MCP server')
  const c=await chat(binary,home)
  await c.call('save',{id:'sleep-research',baseRevision:0,workflow:idea})
  await c.call('run',{id:'sleep-research',revision:1,requestId:'no-thanks',inputs:{papers}})
  await open(p)
  await studio(p).getByRole('button',{name:'拒绝',exact:true}).click()
  await expect.poll(async()=>(await c.call('status',{id:'sleep-research'})).state).toBe('declined')
  expect(await turns(p)).toHaveLength(0)
  c.close()
})
test('English: create, connect roles and block an unfinished run',async({page:p},info)=>{
  await open(p,false)
  await p.getByRole('button',{name:'Workflows',exact:true}).first().click()
  await expect(studio(p)).toContainText('codex mcp add agent-canvas')
  await p.screenshot({path:info.outputPath('connect.png')})
  await studio(p).getByRole('button',{name:'New workflow'}).click()
  await expect(studio(p).getByRole('list',{name:'Before running'})).toContainText('Add an acceptance check')
  await expect(studio(p).getByRole('button',{name:'Save as template'})).toBeDisabled()
  await studio(p).getByRole('button',{name:'Add role'}).click()
  await studio(p).getByLabel(/^Acceptance check/).fill('One page')
  await studio(p).getByRole('checkbox',{name:'First role'}).first().check()
  await expect(studio(p).locator('.react-flow__edge')).toHaveCount(1)
  await studio(p).getByRole('button',{name:'Save changes'}).click()
  await studio(p).getByRole('button',{name:'Run',exact:true}).click()
  await expect(studio(p).getByRole('alert')).toContainText('First role · Add an acceptance check')
  await expect(studio(p).getByRole('button',{name:'Review and run'})).toBeDisabled()
})
// Free, offline and slow. Set CANVAS_LOCAL_MODEL to an installed Ollama model.
test('research workflow with a real local model',async({page:p},info)=>{
  const model=process.env.CANVAS_LOCAL_MODEL??''
  test.skip(!binary||!model,'Needs the built MCP server and a local model')
  test.setTimeout(900_000)
  const c=await chat(binary,home)
  await c.call('save',{id:'sleep-research',baseRevision:0,workflow:idea})
  const asked=await c.call('run',{id:'sleep-research',revision:1,requestId:'local',inputs:{papers}})
  await p.exposeFunction('localTurn',async(request:any)=>{
    const messages=[...(request.history??[]).map((m:any)=>({role:m.role,content:m.text??m.content})),{role:'user',content:request.prompt}]
    const r=await fetch('http://127.0.0.1:11434/api/chat',{method:'POST',body:JSON.stringify({model,messages,stream:false,options:{num_ctx:8192}})})
    const body=await r.json() as any
    return {text:body.message.content,model,input:body.prompt_eval_count??0,output:body.eval_count??0}
  })
  await p.addInitScript(model=>{(window as any).localModel=model},model)
  await open(p)
  await studio(p).getByRole('button',{name:'运行，结果交回聊天'}).click()
  await expect(p.locator('.pp-assignment > .pp-piece')).toHaveCount(4)
  await p.locator('.pp-assignment select').first().selectOption('local')
  await p.getByRole('button',{name:'检查模型',exact:true}).click({timeout:20_000})
  await confirmMaterial(p)
  await p.getByRole('button',{name:'分派 4 项任务',exact:true}).click({timeout:20_000})
  const share=p.getByRole('button',{name:'确认共享并继续',exact:true})
  for(const n of [2,3]){
    await expect.poll(async()=>(await turns(p)).length,{timeout:400_000}).toBe(n)
    await expect(share).toBeEnabled({timeout:400_000})
    await share.click()
  }
  await expect.poll(async()=>(await c.call('status',{id:'sleep-research'})).state,{timeout:400_000}).toBe('review')
  const done=await c.call('status',{id:'sleep-research',runId:'local',receipt:asked.receipt})
  writeFileSync(info.outputPath('results.json'),JSON.stringify(done,null,1))
  for(const r of done.roles)expect(r.result.length).toBeGreaterThan(40)
  await p.locator('.next-dialog header .icon-button').last().click()
  await p.getByRole('button',{name:'工作流',exact:true}).first().click()
  await expect(studio(p).locator('.wf-run').first()).toContainText('已完成')
  await p.screenshot({path:info.outputPath('local-results.png')})
  c.close()
})
test('a colleague opens the file, changes one executor and runs the same method',async({page:p},info)=>{
  test.skip(!binary,'Needs the built MCP server')
  test.setTimeout(60_000)
  const c=await chat(binary,home)
  await c.call('save',{id:'sleep-research',baseRevision:0,workflow:idea})
  await open(p)
  await p.getByRole('button',{name:'工作流',exact:true}).first().click()
  const saved=p.waitForEvent('download')
  await studio(p).getByRole('button',{name:'导出文件'}).click()
  const raw=readFileSync(await (await saved).path(),'utf8')
  expect(JSON.parse(raw).schedule).toBeNull()
  expect(raw).not.toContain('虚构摘要 A')
  // Nothing from a damaged file is saved.
  const file=studio(p).getByLabel('工作流文件')
  await file.setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{"title":1}')})
  await expect(studio(p).getByRole('alert')).toContainText('工作流')
  await file.setInputFiles({name:'x.workflow.json',mimeType:'application/json',buffer:Buffer.from(raw)})
  await expect(studio(p)).toContainText('已作为独立副本打开')
  expect((await c.call('list')).workflows).toHaveLength(2)
  expect(await turns(p)).toHaveLength(0)
  const skeptic=studio(p).getByLabel('执行方：反方质疑')
  await p.evaluate(()=>{(window as any).twoProviders=true})
  await expect(skeptic).toHaveValue('')
  await studio(p).getByRole('button',{name:'检查可用执行方'}).click()
  await skeptic.selectOption({label:await skeptic.locator('option',{hasText:/Ollama/}).first().innerText()})
  await expect(studio(p).locator('.wf-executor',{hasText:'反方质疑'})).toContainText('可用')
  await p.screenshot({path:info.outputPath('7-executors.png')})
  await studio(p).getByRole('button',{name:'运行',exact:true}).click()
  await studio(p).getByPlaceholder('粘贴摘要和出处').fill(papers)
  await studio(p).getByRole('button',{name:'核对并运行'}).click()
  await p.getByRole('button',{name:'检查模型',exact:true}).click()
  await expect(p.locator('.pp-assignment > .pp-piece').nth(1)).toContainText(/Ollama/)
  await expect(p.locator('.pp-assignment > .pp-piece').nth(0)).toContainText('Claude Code')
  await expect(p.locator('.pp-assignment > .pp-piece')).toHaveCount(4)
  expect(await turns(p)).toHaveLength(0)
  c.close()
})
for(const zh of [true,false])test('daily shop report: figures come from Canvas, the cost role moves to another tool · '+(zh?'zh':'en'),async({page:p},info)=>{
  test.setTimeout(90_000)
  const l=(en:string,cn:string)=>zh?cn:en
  await open(p,zh)
  await p.getByRole('button',{name:l('Workflows','工作流'),exact:true}).first().click()
  await p.evaluate(()=>{(window as any).twoProviders=true})
  await studio(p).getByRole('button',{name:l('Add the daily report','添加电商日报')}).click()
  await expect(studio(p).locator('.react-flow__node')).toHaveCount(4)
  await studio(p).getByRole('button',{name:l('Executors','执行方'),exact:true}).click()
  await studio(p).getByRole('button',{name:l('Check what is available','检查可用执行方')}).click()
  const cost=studio(p).getByLabel(l('Executor for Cost analysis','执行方：成本分析'))
  await cost.selectOption({label:await cost.locator('option',{hasText:/Ollama/}).first().innerText()})
  await studio(p).getByRole('button',{name:l('Run','运行'),exact:true}).click()
  const box=(name:string)=>studio(p).locator('.wf-start').getByRole('textbox',{name:new RegExp(name)})
  // The person cannot type the calculated figures.
  await expect(studio(p).locator('.wf-start textarea')).toHaveCount(2)
  const go=studio(p).getByRole('button',{name:l('Review and run','核对并运行')})
  await box(l('Sales and ads table','销售与广告表')).fill('date,shop,sku,orders,sales,ads,currency\n2026-12-15,Shop A,A17,10,500,132')
  await expect(studio(p).getByRole('alert')).toBeVisible()
  await expect(go).toBeDisabled()
  await box(l('Sales and ads table','销售与广告表')).fill('date,shop,sku,orders,sales,ads,currency\n2026-12-15,Shop A,A17,10,500,132,USD')
  const figures=studio(p).locator('.wf-figures')
  await expect(figures).toContainText('13.20')
  await expect(figures).toContainText(l('cost missing','缺少成本'))
  await expect(figures).not.toContainText('368')
  await p.screenshot({path:info.outputPath('8-gap.png')})
  await box(l('Cost table','成本表')).fill('date,shop,sku,cost,currency\n2026-12-15,Shop A,A17,280,USD')
  await expect(figures).toContainText('88.00 USD')
  await p.screenshot({path:info.outputPath('8-figures.png')})
  expect(await turns(p)).toHaveLength(0)
  await go.click()
  await p.getByRole('button',{name:l('Check models','检查模型'),exact:true}).click()
  const rows=p.locator('.pp-assignment > .pp-piece')
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(2)).toContainText('Ollama')
  for(const i of [0,1,3])await expect(rows.nth(i)).toContainText('Claude Code')
  await p.screenshot({path:info.outputPath('8-plan.png')})
  // The ad role forgets the number. The others quote it in their own words.
  await p.evaluate(()=>{const w=window as any;Object.defineProperty(w,'reply',{get:()=>{
    const t=JSON.stringify(w.turns.at(-1));w.seen=(w.seen??[]).concat(t)
    return /Ad analysis|广告分析/.test(t)&&w.seen.length===2?'No change / 没有变化':'Cost $280, contribution 88 USD, 13.20 per order.'}})})
  for(const b of await p.locator('.pp-assignment input[type=checkbox]').all())if(await b.isVisible()&&await b.isEnabled()&&!await b.isChecked())await b.check()
  await p.getByRole('button',{name:l('Assign 4 tasks','分派 4 项任务'),exact:true}).click()
  const share=p.getByRole('button',{name:l('Share replies and continue','确认共享并继续'),exact:true})
  await expect.poll(async()=>(await turns(p)).length).toBe(1)
  await share.click()
  await expect.poll(async()=>(await turns(p)).length).toBe(3)
  await share.click()
  await expect.poll(async()=>(await turns(p)).length).toBe(4)
  const sent=(await turns(p)).map((t:any)=>JSON.stringify(t))
  // Only the first role reads the raw table. The rest receive the calculated figures.
  expect(sent.map((t:string)=>t.includes('orders,sales,ads'))).toEqual([true,false,false,false])
  expect(sent.map((t:string)=>t.includes('88.00'))).toEqual([false,true,true,true])
  await p.locator('.next-dialog header .icon-button').last().click()
  await p.getByRole('button',{name:l('Workflows','工作流'),exact:true}).first().click()
  const quoted=studio(p).locator('.wf-quoted')
  await expect(quoted).toHaveCount(3)
  await expect(quoted.nth(0)).toContainText(l('contribution 88.00 not mentioned','贡献额 88.00 未提到'))
  await expect(quoted.nth(1)).toContainText(l('contribution 88.00 ✓','贡献额 88.00 ✓'))
  await p.screenshot({path:info.outputPath('8-results.png')})
})
for(const zh of [true,false])test('the sidebar names the way into workflows and the template library · '+(zh?'zh':'en'),async({page:p})=>{
  const l=(en:string,cn:string)=>zh?cn:en
  await open(p,zh)
  await p.locator('.sidebar').getByRole('button',{name:l('Workflows','工作流'),exact:true}).click()
  await studio(p).getByRole('button',{name:l('Template library','模板库')}).click()
  await expect(studio(p).getByRole('button',{name:/release-check/})).toBeVisible()
})
// The panel reads the browser's own description of the system, so each case sets one. It
// then runs the same on a Mac, Windows or Linux test machine.
const agents={
  mac:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  windows:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
}
for(const system of ['mac','windows'] as const)for(const zh of [true,false])test(`connecting a chat leads with the plugin on a Mac and with one command elsewhere · ${system} · ${zh?'zh':'en'}`,async({browser},info)=>{
  const l=(en:string,cn:string)=>zh?cn:en
  const context=await browser.newContext({userAgent:agents[system],viewport:{width:1440,height:900},baseURL:info.project.use.baseURL})
  const p=await context.newPage()
  await open(p,zh)
  await p.getByRole('button',{name:l('Workflows','工作流'),exact:true}).first().click()
  await studio(p).getByRole('button',{name:l('Connect a chat','连接聊天')}).click()
  const connect=studio(p).locator('.wf-connect').first()
  // The manual lines appear once the app path is known.
  await expect(connect).toContainText('claude mcp add --scope user agent-canvas')
  const panel=await connect.innerText(),at=(s:string)=>panel.indexOf(s)
  if(system==='mac'){
    await expect(studio(p).locator('.wf-connect-note')).toContainText(l('Use one connection, not both.','两种方式只用一种。'))
    // The plugin comes first for both clients. The manual MCP entry follows, labelled as the fallback.
    for(const c of ['codex plugin add agent-canvas@agent-canvas','claude plugin install agent-canvas@agent-canvas'])expect(at(c)).toBeGreaterThan(-1)
    expect(at('claude plugin install')).toBeLessThan(at(l('Fallback','备用方式')))
    expect(at(l('Fallback','备用方式'))).toBeLessThan(at('codex mcp add agent-canvas'))
    expect(at('codex mcp add agent-canvas')).toBeLessThan(at('claude mcp add --scope user agent-canvas'))
  }else{
    // There is no plugin outside the Mac, so nothing about one is shown.
    expect(at('plugin')).toBe(-1)
    await expect(studio(p).locator('.wf-connect-note')).toHaveCount(0)
    expect(at('codex mcp add agent-canvas')).toBeGreaterThan(-1)
    expect(panel).toContain(l('Run one command in Terminal once','在终端里运行一次对应命令'))
  }
  await context.close()
})
for(const zh of [true,false])test('the daily report button and the template library share the code shop-daily · '+(zh?'zh':'en'),async({page:p})=>{
  const l=(en:string,cn:string)=>zh?cn:en
  await open(p,zh)
  await p.getByRole('button',{name:l('Workflows','工作流'),exact:true}).first().click()
  await studio(p).getByRole('button',{name:l('Add the daily report','添加电商日报')}).click()
  await expect(studio(p).locator('.wf-code')).toHaveText('shop-daily')
  // The library offers the same copy instead of a second one.
  await studio(p).getByRole('button',{name:l('Template library','模板库')}).click()
  await studio(p).getByRole('button',{name:/shop-daily/}).click()
  await expect(studio(p).getByRole('button',{name:l('Open my copy','打开我的副本')})).toBeVisible()
  await expect(studio(p).getByRole('button',{name:l('Save as my copy','保存为我的副本')})).toHaveCount(0)
  // Asking again opens that copy.
  await studio(p).getByRole('button',{name:l('Connect a chat','连接聊天')}).click()
  await studio(p).getByRole('button',{name:l('Open the daily report','打开电商日报')}).click()
  await expect(studio(p).locator('.wf-code')).toHaveText('shop-daily')
  await expect(studio(p).locator('.wf-item')).toHaveCount(1)
})
for(const zh of [true,false])test('a daily report asked for in a chat survives a failed save · '+(zh?'zh':'en'),async({page:p},info)=>{
  test.skip(!binary,'Needs the built MCP server')
  const l=(en:string,cn:string)=>zh?cn:en
  await (workflowFiles(home) as any)('workflow_library',{})
  await (workflowFiles(home) as any)('workflow_save',{id:'daily',base:0,note:'',workflow:JSON.parse(readFileSync(`templates/workflows/daily-report.${zh?'zh-CN':'en'}.json`,'utf8'))})
  const c=await chat(binary,home)
  const inputs={sales:'date,shop,sku,orders,sales,ads,currency\n2026-12-15,Shop A,A17,10,500,132,USD',costs:'date,shop,sku,cost,currency\n2026-12-15,Shop A,A17,280,USD'}
  await open(p,zh)
  await expect(p.getByRole('button',{name:l('Workflows','工作流'),exact:true}).first()).toBeVisible()
  const asked=await c.call('run',{id:'daily',revision:1,requestId:'today',inputs})
  expect(asked.error).toBeUndefined()
  await expect(studio(p).locator('.wf-figures')).toContainText('88.00 USD')
  const go=studio(p).getByRole('button',{name:l('Run and return results to the chat','运行，结果交回聊天')})
  try{
    ;(globalThis as any).diskFull=true
    await go.click()
    await expect(studio(p).locator('.wf-start').getByRole('alert')).toContainText('Cannot use the workflow library')
    await p.screenshot({path:info.outputPath('12-save-failed.png')})
    expect((await c.call('status',{id:'daily'})).state).toBe('requested')
  }finally{(globalThis as any).diskFull=false}
  await go.click()
  await expect(p.getByRole('button',{name:l('Check models','检查模型'),exact:true})).toBeVisible()
  expect((await c.call('status',{id:'daily',runId:'today',receipt:asked.receipt})).state).toBe('waiting')
  const row=JSON.parse(readFileSync(join(home,'Workflows/daily/runs/today.json'),'utf8'))
  expect(row.inputs).toEqual(inputs)
  expect(row.derived.figures).toContain('88.00')
  expect(await turns(p)).toHaveLength(0)
  c.close()
})
for(const zh of [true,false])test('comparison explains a cheaper attempt that costs more per accepted result · '+(zh?'zh':'en'),async({page:p},info)=>{
  const l=(en:string,cn:string)=>zh?cn:en
  const files=workflowFiles(home) as any
  const w=JSON.parse(readFileSync(`templates/workflows/daily-report.${zh?'zh-CN':'en'}.json`,'utf8'))
  await files('workflow_save',{id:'daily',base:0,note:'',workflow:w})
  let n=0
  // Synthetic run records in the shape the app writes.
  const add=async(provider:string,model:string,day:number,costUsd:number|null,result:string)=>{
    const run={id:'run-'+ ++n,workflow:'daily',revision:1,requestedAt:Date.now()-1e6+n,updatedAt:Date.now(),by:'canvas',state:'requested',
      inputs:{sales:'Synthetic day '+day},share:false,task:'',note:'',roles:[]}
    await files('workflow_request',{run})
    await files('workflow_progress',{run:{...run,state:result==='accepted'?'done':'review',roles:w.roles.map((r:any,i:number)=>({id:r.id,title:r.title,state:'replied',
      text:'Private reply',provider,model,effort:'',seconds:30,input:1,output:1,costUsd:costUsd===null?null:i?0:costUsd,estimate:false,rating:result}))}})
  }
  for(const d of [1,2,3])await add('claude','sonnet',d,3,'accepted')
  await add('codex','gpt',1,1,'accepted');await add('codex','gpt',2,1,'rework');await add('codex','gpt',3,2,'rework')
  await open(p,zh)
  await p.getByRole('button',{name:l('Workflows','工作流'),exact:true}).first().click()
  await studio(p).getByRole('button',{name:l('Compare','对比'),exact:true}).click()
  const tip=studio(p).locator('.wf-advice')
  await expect(tip).toContainText(l('Claude Code sonnet costs $3.00 per accepted result. Codex gpt costs $4.00.','Claude Code sonnet 每份合格成果 $3.00，Codex gpt 为 $4.00。'))
  await expect(tip).toContainText(l('cheaper per attempt, but only 1 of 3 passed','单次更便宜，但 3 份里只通过 1 份'))
  await studio(p).getByText(l('Compare with a tool outside Canvas','和 Canvas 之外的工具对比')).click()
  const form=studio(p).locator('.wf-entry')
  await form.getByLabel(l('Date','日期')).fill('2026-12-15')
  await form.getByLabel(l('Tool','工具'),{exact:true}).fill('Claude')
  await form.getByLabel(l('Which result','哪份成果')).fill('Day 1')
  await form.getByRole('button',{name:l('Add','登记')}).click()
  await expect(studio(p).locator('.wf-table')).toContainText(l('1 costs unknown','1 笔费用未知'))
  await p.screenshot({path:info.outputPath('9-compare.png')})
  await studio(p).getByLabel(l('Participant code','参与者代号')).fill('S-01')
  const saved=p.waitForEvent('download')
  await studio(p).getByRole('button',{name:l('Export comparison','导出对照表')}).click()
  const csv=readFileSync(await (await saved).path(),'utf8')
  expect(csv.trim().split('\n')).toHaveLength(8)
  expect(csv).not.toMatch(/Synthetic day|Private reply/)
  expect(await turns(p)).toHaveLength(0)
})
for(const zh of [true,false])test('a template folder and written steps are shown before they are saved · '+(zh?'zh':'en'),async({page:p},info)=>{
  const l=(en:string,cn:string)=>zh?cn:en
  await open(p,zh)
  await p.getByRole('button',{name:l('Workflows','工作流'),exact:true}).first().click()
  const start=()=>studio(p).getByRole('button',{name:l('Import a template or steps','导入模板或教程')}).click()
  await start()
  await studio(p).getByLabel(l('Package folder','模板文件夹')).setInputFiles('tests/fixtures/clawteam-capital')
  const panel=studio(p).locator('.wf-import')
  await expect(panel).toContainText(l('7 roles','7 个角色'))
  await expect(panel.locator('li',{hasText:l('reports to','汇报给')})).toHaveCount(6)
  await expect(panel).toContainText('LICENSE')
  await expect(studio(p).locator('.wf-item')).toHaveCount(0)
  await p.screenshot({path:info.outputPath('10-package.png')})
  await panel.getByRole('button',{name:l('Save as my copy','保存为我的副本')}).click()
  await expect(studio(p).locator('.react-flow__node')).toHaveCount(7)
  await studio(p).getByRole('button',{name:l('Reporting lines','汇报关系')}).click()
  await expect(studio(p).locator('.react-flow__edge')).toHaveCount(6)
  await p.screenshot({path:info.outputPath('10-team.png')})
  await start()
  await panel.locator('textarea').fill(l('1. Collect: gather the tables\n2. Check: find missing dates','1. 收集：整理表格\n2. 核对：找出缺失日期'))
  await panel.getByRole('button',{name:l('Read the steps','识别步骤')}).click()
  await expect(panel).toContainText(l('after Collect','在此之后：收集'))
  await panel.getByRole('button',{name:l('Back','返回')}).click()
  // Going back keeps what was pasted, and cancelling saves nothing.
  await expect(panel.locator('textarea')).not.toHaveValue('')
  await panel.getByRole('button',{name:l('Cancel','取消')}).click()
  await expect(studio(p).locator('.wf-item')).toHaveCount(1)
  expect(await turns(p)).toHaveLength(0)
})
for(const zh of [true,false])test('selected agents become a workflow without their chats or names · '+(zh?'zh':'en'),async({page:p},info)=>{
  const l=(en:string,cn:string)=>zh?cn:en
  await p.addInitScript(()=>{
    const w=window as any
    w.spaces=[{id:'studio',name:'Shop',project:'Desktop',source:'conductor',branch:'main',repository:'project:studio'}]
    w.agents=[['main','Private lead chat',null],['two','Private check chat','main']].map(([id,title,parent],i)=>({id,sid:id,title,parent,space:'studio',
      provider:i?'codex':'claude',linked:true,kind:parent?'child':'session',status:'working',updated:Date.now()-i*1000,history:false,model:'',context:null,total:null}))
  })
  await p.emulateMedia({reducedMotion:'reduce'})
  await open(p,zh)
  const card=(id:string)=>p.locator('.react-flow__node[data-id="agent:'+id+'"]')
  await expect(card('main')).toBeVisible()
  await p.getByRole('button',{name:l('Select agents','多选 Agent'),exact:true}).click()
  for(const id of ['main','two'])await card(id).press('Enter')
  await p.getByRole('button',{name:l('Save as workflow','保存为工作流'),exact:true}).click()
  const panel=studio(p).locator('.wf-import')
  await expect(panel).toContainText('Private lead chat')
  const next=panel.getByRole('button',{name:l('Check the roles','核对角色')})
  await expect(next).toBeDisabled()
  await panel.getByLabel(l('What it does','负责什么')).nth(0).fill(l('Write the report','写日报'))
  await panel.getByLabel(l('What it does','负责什么')).nth(1).fill(l('Check the dates','核对日期'))
  await p.screenshot({path:info.outputPath('11-agents.png')})
  await next.click()
  await expect(panel.locator('li',{hasText:l('reports to','汇报给')})).toHaveCount(1)
  await panel.getByRole('button',{name:l('Save as my copy','保存为我的副本')}).click()
  await expect(studio(p).locator('.react-flow__node')).toHaveCount(2)
  const library=await (workflowFiles(home) as any)('workflow_library',{stamp:''})
  expect(library.workflows).toHaveLength(1)
  expect(JSON.stringify(library)).not.toMatch(/Private|studio|codex|claude/)
  expect(await turns(p)).toHaveLength(0)
})
