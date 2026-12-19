import {expect,test,type Page} from '@playwright/test'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {chat} from './support/mcpClient'

// The real program serves the built page. Only the chat is simulated: this file plays Codex or
// Claude Code over the real protocol. Run `npm run build` first. No model is called.
const binary=process.env.CANVAS_MCP_BINARY??''
test.skip(!binary,'Set CANVAS_MCP_BINARY')
let home='',client:any
test.beforeEach(async()=>{
  process.env.CANVAS_WEB_DIST=resolve('dist')
  home=mkdtempSync(join(tmpdir(),'canvas-web-'));const c=await chat(binary,home)
  // A refusal is an answer here.
  client={close:c.close,call:(n:string,a:object)=>c.call(n,a).catch((e:Error)=>({error:e.message}))}
})
test.afterEach(()=>{client.close();rmSync(home,{recursive:true,force:true})})
const language=(p:Page,zh:boolean)=>p.addInitScript(zh=>{
  localStorage.setItem('canvas.auto-setup.v1','off')
  localStorage.setItem('canvas.profile.v1',JSON.stringify({enabled:true,assignments:0,hidden:0,data:{v:1,language:zh?'zh':'en',priority:'balanced',axis:'topic',byTask:{}}}))
},zh)
const studio=(p:Page)=>p.locator('.wf-dialog')
const node=(p:Page,name:string)=>studio(p).locator('.react-flow__node',{hasText:name})
const brief='Synthetic question: do always-on labels help novices read charts? Sample A n=40, 72% against 64%.'

for(const zh of [true,false])test(`a daily report run in a chat shows the figures Canvas calculated · ${zh?'zh':'en'}`,async({page:p})=>{
  await language(p,zh)
  const run=await client.call('canvas_workflow_run_here',{id:'shop-daily',language:zh?'zh-CN':'en',requestId:'d1',inputs:{
    sales:'date,shop,sku,orders,sales,ads,currency\n2026-12-15,Demo,A,25,1000,100,USD\n2026-12-15,Demo,B,20,1000,200,USD',
    costs:'date,shop,sku,cost,currency\n2026-12-15,Demo,A,950,USD'}})
  // The server calculates the figures when the run starts, so no page has to be open.
  expect(run.state).toBe('running')
  expect(run.figures).toContain('-50.00 | USD')
  await p.goto(run.page.url)
  const figures=studio(p).locator('.wf-run .wf-figures')
  await expect(figures).toContainText('-50.00 USD')
  await expect(figures).toContainText(zh?'缺少成本':'cost missing')
  expect((await client.call('canvas_workflow_status',{id:'shop-daily',runId:run.runId,receipt:run.receipt})).figures).toBe(run.figures)
  // A run without calculated figures shows no table.
  const plain=await client.call('canvas_workflow_run_here',{id:'release-check',requestId:'r1',inputs:{evidence:'Commit b92f. 30 rows in, 29 rows out.'}})
  await p.goto('about:blank');await p.goto(plain.page.url)
  await expect(studio(p).getByRole('region',{name:zh?'实时运行':'Live run'})).toBeVisible()
  await expect(studio(p).locator('.wf-figures')).toHaveCount(0)
})

for(const zh of [true,false])test(`a run handed to a chat says who has it at each stage · ${zh?'zh':'en'}`,async({page:p})=>{
  const l=(en:string,cn:string)=>zh?cn:en
  await language(p,zh)
  await client.call('canvas_template_use',{code:'release-check',language:zh?'zh-CN':'en'})
  await p.goto((await client.call('canvas_workflow_open',{id:'release-check',view:'web'})).page.url)
  await studio(p).getByRole('button',{name:new RegExp(l('^Run and results','^运行与结果'))}).click()
  await studio(p).locator('textarea').first().fill('Commit b92f. 30 rows in, 29 rows out.')
  await studio(p).getByRole('button',{name:l('Run in a chat','在聊天里运行')}).click()
  const line=studio(p).locator('.wf-run summary').first()
  // Nobody has it yet, so nothing is "done by" anyone.
  await expect(line).toContainText(l('waiting for a chat','等待聊天接手'))
  await expect(line).not.toContainText(l('done by','执行：'))
  const ask=await studio(p).locator('.wf-live .wf-copy pre').textContent()
  const runId=/(?:runId|runId 是) ([\w-]+)/.exec(ask!)![1]
  const run=await client.call('canvas_workflow_run_here',{id:'release-check',runId})
  await expect(line).toContainText(l('in progress in ','执行中：'))
  const say=(role:string)=>client.call('canvas_workflow_report',{id:'release-check',runId,receipt:run.receipt,role,state:'done',result:'ok'})
  for(const role of ['p1','p2','p3','p4'])await say(role)
  await expect(line).toContainText(l('done by ','执行：'))
})

for(const zh of [true,false])test(`a code said in the chat runs there and the page follows every step · ${zh?'zh':'en'}`,async({page:p})=>{
  const l=(en:string,cn:string)=>zh?cn:en,errors:string[]=[]
  // WebKit reports a resize that waits for the next frame as an error. It is not one.
  p.on('pageerror',e=>{if(e.message!=='ResizeObserver loop completed with undelivered notifications.')errors.push(e.message)})
  await language(p,zh)
  const found=await client.call('canvas_template_search',{query:'research'})
  expect(found.templates.map((t:any)=>t.code)).toEqual(expect.arrayContaining(['research-brief','research-lab']))
  expect((await client.call('canvas_workflow_run_here',{id:'reserch-brif',requestId:'x1',inputs:{}})).error).toMatch(/Do not guess.*research-brief/)
  expect((await client.call('canvas_workflow_run_here',{id:'research-brief',language:zh?'zh-CN':'en',requestId:'x2',inputs:{}})).error).toMatch(/material/i)
  // The refused call saved no copy, and reading the code says which tools take a template.
  expect((await client.call('canvas_workflow_get',{id:'research-brief'})).error).toMatch(/is a template.*canvas_template_use.*canvas_workflow_run_here/)
  const run=await client.call('canvas_workflow_run_here',{id:'research-brief',language:zh?'zh-CN':'en',requestId:'r1',inputs:{material:brief}})
  expect(run.state).toBe('running')
  expect(run.next.map((r:any)=>r.role)).toEqual(['p1','p3'])
  expect(run.next[0].material[0].text).toBe(brief)
  await p.goto(run.page.url)
  expect(p.url()).not.toContain('k=')
  await expect(studio(p).getByRole('textbox',{name:l('Workflow name','工作流名称')})).toHaveValue(l('Research brief','研究简报'))
  await expect(studio(p).getByRole('region',{name:l('Live run','实时运行')})).toBeVisible()
  const say=(role:string,state:string,more={})=>client.call('canvas_workflow_report',{id:'research-brief',runId:run.runId,receipt:run.receipt,role,state,...more})
  expect((await say('p4','working',{thinking:'early'})).error).toMatch(/not next/)
  expect((await client.call('canvas_workflow_report',{id:'research-brief',runId:run.runId,receipt:'guess',role:'p1',state:'working',thinking:'x'})).error).toMatch(/Only the chat/)
  await say('p1','working',{thinking:'Compared the sample sizes first.'})
  if(process.env.SHOTS&&zh){await expect(studio(p).locator('.wf-step')).toContainText('Compared');await p.screenshot({path:process.env.SHOTS+'/live.png'})}
  await expect(studio(p).locator('.react-flow__node.wf-is-running')).toHaveCount(1)
  await expect(studio(p).locator('.wf-step')).toContainText('Compared the sample sizes first.')
  await expect(studio(p).locator('.wf-step')).toContainText(l('not its full internal reasoning','不是完整的内部思考'))
  const after=await say('p1','done',{result:'Evidence table A'})
  expect(after.next.map((r:any)=>r.role).sort()).toEqual(['p2','p3'])
  expect(after.next.find((r:any)=>r.role==='p2').received[0].text).toBe('Evidence table A')
  for(const r of ['p2','p3','p4']){await say(r,'working',{thinking:'Reason '+r});await say(r,'done',{result:'Result '+r})}
  await expect(studio(p).locator('.react-flow__node.wf-is-replied')).toHaveCount(4)
  await expect(studio(p).locator('.wf-step pre')).toHaveText('Result p4')
  // Earlier steps stay readable.
  await studio(p).locator('.wf-live .react-flow__node').nth(0).click()
  await expect(studio(p).locator('.wf-step pre')).toHaveText(/Evidence table A|Result p3/)
  await p.reload()
  await expect(studio(p).locator('.wf-step pre')).toHaveText('Result p4')
  await studio(p).getByRole('button',{name:l('Accept','通过')}).click()
  await expect(studio(p).locator('.wf-step')).toContainText(l('accepted','已通过'))
  expect((await say('p4','done',{result:'late'})).error).toMatch(/already ended/)
  expect(errors).toEqual([])
})

test('the person can stop a run and later reports are refused',async({page:p})=>{
  await language(p,false)
  const run=await client.call('canvas_workflow_run_here',{id:'research-brief',requestId:'r1',inputs:{material:brief}})
  await p.goto(run.page.url)
  await studio(p).getByRole('button',{name:'Stop',exact:true}).click()
  await expect(studio(p).locator('.react-flow__node.wf-is-stopped')).toHaveCount(4)
  expect((await client.call('canvas_workflow_report',{id:run.id,runId:run.runId,receipt:run.receipt,role:'p1',state:'done',result:'x'})).error).toMatch(/stopped this run/)
})

test('library, a run prepared on the page, chat edits on the graph and undo',async({page:p})=>{
  await language(p,true)
  await p.goto((await client.call('canvas_workflow_save',{id:'mine',baseRevision:0,workflow:{title:'我的流程',language:'zh-CN',goal:'写一句话。',
    roles:[{id:'a',title:'起草',instruction:'写一句话。',kind:'writing',acceptance:'一句话'}]}}),(await client.call('canvas_workflow_open',{id:'mine',view:'web'})).page.url))
  await studio(p).getByRole('button',{name:'模板库'}).click()
  await expect(studio(p).locator('.wf-library button')).toHaveCount(23)
  if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/library.png'})
  await studio(p).getByLabel('搜索').fill('superpowers')
  await studio(p).locator('.wf-library button').click()
  await expect(studio(p).locator('.wf-import:visible')).toContainText('用 Agent Canvas 跑 super-dev')
  await expect(studio(p).locator('.wf-import:visible')).toContainText('MIT')
  await studio(p).getByRole('button',{name:'保存为我的副本'}).click()
  await expect(studio(p).locator('.wf-title code')).toHaveText('super-dev')
  // Settings by hand.
  await studio(p).getByLabel('模型',{exact:true}).fill('gpt-5.5')
  await studio(p).getByLabel('推理强度').selectOption('high')
  await studio(p).getByRole('button',{name:'保存修改'}).click()
  await expect(studio(p).locator('.wf-title')).toContainText('第 2 版')
  // Run from the page: the person hands it to a chat.
  await studio(p).getByRole('button',{name:/^运行与结果/}).click()
  await studio(p).getByPlaceholder('Describe this job').fill('合成任务')
  await studio(p).getByRole('button',{name:'在聊天里运行'}).click()
  const ask=await studio(p).locator('.wf-live .wf-copy pre').textContent()
  const runId=/runId 是 ([\w-]+)/.exec(ask!)![1]
  const run=await client.call('canvas_workflow_run_here',{id:'super-dev',runId})
  expect(run.next[0].settings.model).toBe('gpt-5.5')
  expect((await client.call('canvas_workflow_run_here',{id:'super-dev',runId})).error).toMatch(/not waiting/)
  await client.call('canvas_workflow_report',{id:'super-dev',runId,receipt:run.receipt,role:'ceo',state:'done',result:'Plan',model:'other-model',applied:['effort']})
  await expect(studio(p).locator('.wf-applied')).toContainText('未生效，实际用的是 other-model')
  await expect(studio(p).locator('.wf-applied [data-on]')).toContainText('推理强度')
  await client.call('canvas_workflow_report',{id:'super-dev',runId,receipt:run.receipt,role:'lead-engineer',state:'failed',result:'Synthetic failure'})
  await expect(studio(p).locator('.react-flow__node.wf-is-notSent')).toHaveCount(2)
  // The chat edits the workflow. The graph marks it and the person takes it back.
  const {workflow,revision}=await client.call('canvas_workflow_get',{id:'super-dev'})
  workflow.roles=workflow.roles.filter((r:any)=>r.id!=='release-engineer')
  expect((await client.call('canvas_workflow_save',{id:'super-dev',baseRevision:revision,workflow})).error).toMatch(/must name at least one existing role/)
  workflow.inputs[0].roles=workflow.roles.map((r:any)=>r.id)
  workflow.roles[1].setup={model:'gpt-5.5',effort:'low',tools:['browser'],memory:'记住公制单位'}
  workflow.roles.push({id:'translator',title:'翻译',instruction:'译成中文。',kind:'writing',after:['code-reviewer'],acceptance:'忠实'})
  expect((await client.call('canvas_workflow_save',{id:'super-dev',baseRevision:revision,note:'加翻译',workflow})).revision).toBe(3)
  await studio(p).getByRole('button',{name:'流程',exact:true}).click()
  const changes=studio(p).getByRole('region',{name:'改动对比'})
  await expect(changes.locator('.react-flow__node.wf-added')).toHaveText(/翻译/)
  await expect(changes.locator('.react-flow__node.wf-removed')).toHaveText(/Release Engineer/)
  await expect(changes.locator('.react-flow__node.wf-changed')).toHaveCount(1)
  await expect(changes).toContainText('记住公制单位')
  if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/changes.png'})
  await studio(p).getByRole('button',{name:'撤销这次修改'}).click()
  await expect(studio(p).locator('.wf-title')).toContainText('第 4 版')
  await expect(node(p,'Release Engineer').first()).toBeVisible()
  expect((await client.call('canvas_workflow_get',{id:'super-dev'})).workflow.roles).toHaveLength(4)
})

test('the server calculates the figures before the chat starts, with no page open',async({page:p})=>{
  await language(p,false)
  const sales='date,shop,sku,orders,sales,ads,currency,cost\n2026-12-15,Shop A,SKU-1,20,1000,200,USD,400'
  const run=await client.call('canvas_workflow_run_here',{id:'shop-daily',requestId:'d1',inputs:{sales}})
  expect(run.state).toBe('running');expect(run.next).toHaveLength(1)
  expect(run.figures).toContain('| SKU-1 | 20 | 1000.00 | 200.00 | 10.00 | 400.00 | 400.00 | USD |')
  // Another chat cannot read them, and a figures value in the request never replaces them.
  const own=await client.call('canvas_workflow_run_here',{id:'shop-daily',requestId:'d2',inputs:{sales,figures:'[commerce.daily.v1]\nmine'}})
  expect(own.figures).toBe(run.figures)
  expect((await client.call('canvas_workflow_status',{id:run.id,runId:run.runId})).figures).toBeUndefined()
})

test('the local page refuses other sites, missing keys and commands outside its list',async({request,page:p})=>{
  const run=await client.call('canvas_workflow_run_here',{id:'research-brief',requestId:'r1',inputs:{material:brief}})
  const url=new URL(run.page.url),key=new URLSearchParams(url.hash.slice(1)).get('k')!,origin=url.origin
  const post=(name:string,headers:Record<string,string>,data:unknown={})=>request.post(`${origin}/api/${name}`,{headers,data:JSON.stringify(data)})
  expect((await post('workflow_library',{Origin:origin},{stamp:''})).status()).toBe(403)
  expect((await post('workflow_library',{Origin:'https://example.com','X-Canvas-Key':key},{stamp:''})).status()).toBe(403)
  expect((await post('workflow_library',{'X-Canvas-Key':key},{stamp:''})).status()).toBe(403)
  expect((await request.get(origin+'/',{headers:{Host:'evil.example'}})).status()).toBe(403)
  expect((await post('workflow_library',{Origin:origin,'X-Canvas-Key':key},{stamp:''})).status()).toBe(200)
  for(const name of ['runtime_turn','agent_file_save','agent_files','open_artifact','detail','usage_samples'])
    expect((await post(name,{Origin:origin,'X-Canvas-Key':key},{id:'x',ids:[],request:{}})).status(),name).toBe(400)
  expect((await request.get(origin+'/../Cargo.toml')).status()).toBe(404)
  expect(await (await post('snapshot',{Origin:origin,'X-Canvas-Key':key},{history:true,local:true})).json()).toMatchObject({agents:[],spaces:[]})
  const index=await request.get(origin+'/');expect(index.headers()['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(readFileSync(join(home,'Workflows','.web-key'),'utf8')).toContain(key)
  // Closing the chat says so on the page.
  await language(p,false);await p.goto(run.page.url);await expect(studio(p)).toBeVisible();client.close()
  await expect(studio(p).locator('.web-bar')).toContainText('is closed')
})

test('clients stay apart: one chat and one page per client, and nothing crosses over',async({page:p,context,request})=>{
  await language(p,true)
  const secret='甲客户机密材料 SYNTHETIC-A'
  expect((await client.call('canvas_client_use',{name:'甲公司'})).error).toMatch(/Do not guess/)
  await client.call('canvas_client_use',{name:'甲公司',create:true})
  const a=await client.call('canvas_workflow_run_here',{id:'research-brief',language:'zh-CN',requestId:'r1',inputs:{material:secret}})
  await client.call('canvas_workflow_report',{id:a.id,runId:a.runId,receipt:a.receipt,role:'p1',state:'done',result:secret+' 结果'})
  expect((await client.call('canvas_client_use',{name:'乙公司',create:true})).error).toMatch(/start a new chat/)
  expect((await client.call('canvas_workflow_run',{id:a.id,revision:1,requestId:'m1',inputs:{material:'x'}})).error).toMatch(/run_here/)
  const open=async(name?:string)=>{const c=await chat(binary,home);const call=(n:string,v:object={})=>c.call(n,v).catch((e:Error)=>({error:e.message}));if(name)await call('canvas_client_use',{name,create:true});return {call,close:c.close}}
  const second=await open('乙公司'),own=await open()
  for(const other of [second,own]){
    // Same template code, same run ID and even the right receipt reach nothing of the first client.
    const seen=[await other.call('canvas_workflow_list'),await other.call('canvas_workflow_status',{id:a.id,runId:a.runId,receipt:a.receipt}),
      await other.call('canvas_workflow_report',{id:a.id,runId:a.runId,receipt:a.receipt,role:'p2',state:'done',result:'x'})]
    expect(seen[0].workflows).toEqual([]);expect(seen[1].error).toBeTruthy();expect(seen[2].error).toBeTruthy()
    expect(JSON.stringify(seen)).not.toContain('SYNTHETIC-A')
  }
  expect(JSON.stringify(await second.call('canvas_client_use',{}))).not.toContain('甲公司')
  expect(JSON.stringify(await second.call('canvas_client_use',{name:'甲公司'}))).not.toContain('甲公司')
  const b=await second.call('canvas_workflow_run_here',{id:'research-brief',language:'zh-CN',requestId:'r1',inputs:{material:'乙材料'}})
  const [ua,ub]=[new URL(a.page.url),new URL(b.page.url)],key=(u:URL)=>new URLSearchParams(u.hash.slice(1)).get('k')!
  expect(ua.origin).not.toBe(ub.origin);expect(key(ua)).not.toBe(key(ub))
  const post=(u:URL,k:string,name:string,data:object)=>request.post(u.origin+'/api/'+name,{headers:{Origin:u.origin,'X-Canvas-Key':k},data:JSON.stringify(data)})
  expect((await post(ua,key(ub),'workflow_library',{stamp:''})).status()).toBe(403)
  // Naming another client in the request changes nothing, and a client page never shows local chats.
  expect(await (await post(ub,key(ub),'workflow_library',{stamp:'',client:'甲公司'})).text()).not.toContain('SYNTHETIC-A')
  for(const name of ['web_sessions','web_open_app'])expect((await post(ub,key(ub),name,{allow:true,id:a.id})).status()).toBe(400)
  await p.goto(a.page.url)
  await expect(studio(p).locator('.wf-client')).toContainText('甲公司')
  await expect(studio(p).locator('.wf-step').or(studio(p).locator('.wf-live')).first()).toBeVisible()
  await expect(studio(p).getByText('在画布上显示我的本机会话')).toHaveCount(0)
  const q=await context.newPage();await language(q,true);await q.goto(b.page.url)
  await expect(studio(q).locator('.wf-client')).toContainText('乙公司')
  await expect(studio(q).locator('.wf-live')).toBeVisible()
  expect(await q.locator('body').innerText()).not.toMatch(/甲公司|SYNTHETIC-A/)
  second.close();own.close()
})

test('reviewed codes and titles resolve without running or overwriting edits',async()=>{
  const all=JSON.parse(readFileSync('templates/workflows/catalog.json','utf8'))
  for(const t of all){
    for(const query of [t.code,...t.title]){
      const found=await client.call('canvas_template_search',{query})
      expect(found.matched,query).toBe(true)
      expect(found.templates.map((x:any)=>x.code),query).toEqual([t.code])
    }
  }
  const both=await client.call('canvas_template_search',{query:'release-check or shop-daily'})
  expect(both.matched).toBe(false)
  expect((await client.call('canvas_workflow_list',{})).workflows).toEqual([])
  for(const t of all.filter((x:any)=>x.url.includes('#canvas/')||x.code==='shop-daily')){
    const saved=await client.call('canvas_template_use',{code:t.code,language:'zh-CN'})
    expect(saved.workflow?.title,JSON.stringify(saved.error)).toBe(t.title[1])
    expect((await client.call('canvas_workflow_preview',{workflow:saved.workflow})).check.readyToRun).toBe(true)
    expect((await client.call('canvas_workflow_status',{id:t.code})).error).toMatch(/not been run/)
  }
  const id='release-check'
  const saved=await client.call('canvas_workflow_get',{id})
  await client.call('canvas_workflow_save',{id,baseRevision:1,workflow:{...saved.workflow,title:'My local copy'}})
  expect((await client.call('canvas_template_use',{code:id,language:'en'})).workflow.title).toBe('My local copy')
})

for(const id of ['release-check','shop-daily'])test('explicit four-role chat rehearsal · '+id,async({page:p})=>{
  await language(p,false)
  const daily=id==='shop-daily'
  const inputs=daily?{sales:'date,shop,sku,orders,sales,ads,currency,cost\n2026-12-15,Demo,A,25,1000,100,USD,950\n2026-12-15,Demo,B,20,1000,200,USD,550\n2026-12-15,Demo,C,10,500,90,USD,'}
    :{evidence:'Synthetic v2, tied timestamps. Expected 30, final ID 30. Observed 29, final ID 29. No versioned test output.'}
  expect((await client.call('canvas_workflow_run_here',{id,requestId:'empty',inputs:{}})).error).toMatch(/required input/)
  const run=await client.call('canvas_workflow_run_here',{id,requestId:'trial',inputs})
  const ref={id,runId:run.runId,receipt:run.receipt}
  await p.goto(run.page.url)
  const todo=async()=>(await client.call('canvas_workflow_status',ref)).todo
  await expect.poll(async()=>(await todo()).length).toBe(1)
  const seen=new Set<string>()
  for(let i=0;i<4;i++){
    const [r]=await todo()
    if(!daily&&r.role==='p4')expect(r.acceptance).toMatch(/Without test evidence the conclusion is not ready/)
    if(!daily){
      expect(r.goal).toMatch(/only from the text the person supplies.*The person decides/)
      expect(r.goal).not.toMatch(/CSV/)
      expect(r.material[0].text).toContain('Observed 29')
    }else if(i>0){
      const text=r.material.map((m:any)=>m.text).join(' ')
      for(const n of ['-50.00','250.00','unknown | unknown'])expect(text).toContain(n)
    }
    seen.add(r.role)
    for(const step of [{state:'working',thinking:'Reviewing synthetic input'},{state:'done',result:daily?'Synthetic daily check':'Synthetic hold for evidence'}]){
      expect((await client.call('canvas_workflow_report',{...ref,role:r.role,...step})).error).toBeUndefined()
    }
  }
  expect(seen.size).toBe(4)
  await expect(studio(p).locator('.react-flow__node.wf-is-replied')).toHaveCount(4)
})
