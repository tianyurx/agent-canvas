import {test,expect,type Locator,type Page} from '@playwright/test'
const panel=(p:Page)=>p.locator('.ct-panel')
const hit=(x:Locator)=>test.info().project.name==='webkit'?x.tap():x.click()
const button=(p:Page,name:string)=>panel(p).getByRole('button',{name,exact:true})
const ask=async(p:Page,q:string)=>{
  const input=p.getByLabel('Message Canvas')
  await input.fill(q);await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(panel(p)).toBeVisible();await expect(panel(p).locator('fieldset:disabled')).toHaveCount(0)
}
const shoot=(p:Page,file:string)=>p.locator('.sc-dialog').screenshot({path:test.info().outputPath(file+'.png')})
async function open(p:Page,zh=false,task=false){
  await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
  await p.addInitScript(({zh,task})=>{
    Object.defineProperty(navigator,'language',{value:zh?'zh-CN':'en-US'})
    localStorage.setItem('canvas.auto-setup.v1','off')
    if(task)localStorage.setItem('canvas.main-tasks.v1',JSON.stringify([{id:'a'.repeat(32),name:'Sample',refs:[],goal:'Synthetic goal'}]))
    const w=window as any
    w.turns=[];w.isTauri=true;w.codex='a'.repeat(64)
    w.__TAURI_INTERNALS__={async invoke(name:string,args:any){
      if(name==='extension_inventory')return {items:[
        {host:'codex',name:'imagegen',kind:'skill',state:'present'},
        {host:'claude',name:'imagegen',kind:'skill',state:'disabled'}],sources:[{host:'codex',status:'ok'},{host:'claude',status:'ok'}]}
      if(name==='schedule_inventory')return {tasks:[],sources:[]}
      if(name==='snapshot')return {spaces:[],agents:[],scanned:Date.now(),relations:[],warning:null}
      if(name==='runtime_detect')return ['codex']
      if(name==='connector_status')return {state:'signed-in',at:Date.now(),identity:w.codex,method:'account'}
      if(name==='task_record')return 'f'.repeat(40)
      if(name==='codex_routing_info')return {identity:w.codex,models:[{id:'test-model',default:true,efforts:['low','medium','high']}],
        windows:[{usedPercent:12,durationMins:300,resetsAt:Math.floor(Date.now()/1000)+4800}]}
      if(name==='runtime_turn'){
        w.turns.push(args.request)
        return {text:'Draft '+w.turns.length+' · no execution evidence',model:args.request.model,effort:null,input:2,output:4,cached:0,costUsd:null,cacheWrite:null}
      }
      throw Error('Unexpected IPC '+name)
    }}
  },{zh,task})
  await p.goto('/')
  if(task)await hit(p.getByRole('button',{name:'Open task Sample'}))
  await hit(p.locator('.canvas-chat-link'))
}
const turns=(p:Page)=>p.evaluate(()=>(window as any).turns)
for(const zh of [true,false])test('direct conversation to team and local reuse '+(zh?'zh':'en'),async({page:p})=>{
  const l=(a:string,b:string)=>zh?b:a
  await open(p,zh)
  await ask(p,l('Check a coupon with Opus and Astra','帮我验证优惠券门槛，用 Opus 规划、Astra 交叉检查'))
  await expect(panel(p).locator('h3')).toContainText('Opus')
  await ask(p,l('Add two agents per group, compare after pseudocode','每组再配两名执行者，测试组等伪代码，设计组可以先做'))
  await expect(panel(p)).toContainText(l('10 agents · 3 levels · 2 waits','10 人 · 3 层 · 2 条等待'))
  await expect(panel(p)).toContainText(l('14 planned calls','14 次计划调用'))
  await shoot(p,zh?'tree-zh':'tree-en')
  await hit(button(p,'Collapse p3'))
  await expect(button(p,'a3 → a6')).toBeVisible()
  await hit(button(p,'a3 → a6'))
  await hit(button(p,l('Execution order','执行顺序')))
  await expect(panel(p).locator('ol li')).toHaveCount(14)
  await ask(p,l('Save as “Checkout”','把这套保存为“结账验收”'))
  await expect(panel(p).locator('[role=status]')).toContainText('v1')
  await ask(p,l('Save as “Checkout”','把这套保存为“结账验收”'))
  await expect(panel(p).locator('[role=status]')).toContainText('v1')
  await p.reload();await hit(p.locator('.canvas-chat-link'))
  await ask(p,l('Use the last team, compare 100 minus 10','用上次那套，检查满 100 减 10'))
  await expect(panel(p).locator('h3')).toContainText(l('Checkout','结账验收'))
  await expect(panel(p).locator('textarea').first()).toHaveValue(l('compare 100 minus 10','检查满 100 减 10'))
  await expect(panel(p)).toContainText(l('10 agents','10 人'))
  expect(await turns(p)).toEqual([])
})
test('negative and help turns stay read-only, new graph remains editable on a small screen',async({page:p})=>{
  await p.setViewportSize({width:420,height:770})
  await open(p)
  await ask(p,'How do I create a template?')
  await ask(p,'Create a team for a museum catalog')
  await expect(panel(p).locator('h3')).toContainText('Custom team')
  await ask(p,'Don’t save this template, preview only')
  await hit(button(p,'＋ Child'))
  await expect(panel(p)).toContainText('4 agents')
  await hit(button(p,'Undo edit'))
  await expect(panel(p)).toContainText('3 agents')
  await hit(button(p,'Library'))
  await expect(panel(p).getByRole('button',{name:/Built in/})).toHaveCount(10)
  expect(await panel(p).evaluate(x=>x.scrollWidth<=x.clientWidth+1)).toBe(true)
  expect(await turns(p)).toEqual([])
})
test('explicit project draft opt-in and off',async({page:p})=>{
  await open(p,false,true)
  await ask(p,'Check a coupon with Opus')
  await hit(panel(p).getByLabel(/Auto-save/))
  await ask(p,'Add two agents per group')
  await expect(panel(p).locator('[role=status]')).toContainText('Draft saved')
  await hit(panel(p).getByLabel(/Auto-save/))
  await hit(button(p,'Library'))
  await expect(panel(p).getByRole('button',{name:/Team draft/})).toHaveCount(1)
  expect(await turns(p)).toEqual([])
})
async function plan(p:Page){
  await hit(button(p,'Check routes'))
  const selectors=panel(p).locator('.ct-run select')
  await expect(selectors.first()).toBeVisible()
  for(const box of await selectors.all())await box.selectOption({index:1})
  await hit(panel(p).locator('.ct-run input[type=checkbox]'))
}
for(const changed of [false,true])test('read-only staged dispatch · account change '+changed,async({page:p})=>{
  await open(p,false,true)
  await ask(p,'Check a coupon with Opus and Astra')
  await plan(p)
  await hit(button(p,'Cancel'))
  expect(await turns(p)).toEqual([])
  await hit(button(p,'Pause'));await hit(button(p,'Resume'))
  for(let i=0;i<4;i++){
    await plan(p)
    if(changed)await p.evaluate(()=>{(window as any).codex='b'.repeat(64)})
    await button(p,'Confirm wave').evaluate((el:HTMLButtonElement)=>{el.click();el.click()})
    await expect(button(p,'Collect receipts')).toBeVisible()
    await hit(button(p,'Collect receipts'))
    if(changed){expect(await turns(p)).toEqual([]);return}
    await expect(button(p,'Collect receipts')).toHaveCount(0)
  }
  await expect(panel(p)).toContainText('Drafts received')
  const calls=await turns(p)
  expect(calls).toHaveLength(5)
  expect(calls.at(-1).prompt).toContain('Draft 4')
  expect(calls.at(-1).prompt).toContain('missing test evidence')
})
test('ten people complete fourteen individually receipted simulated calls',async({page:p})=>{
  await open(p,false,true)
  await ask(p,'Check a coupon with Opus and Astra')
  await ask(p,'Add two agents per group, compare after pseudocode')
  for(let i=0;i<14;i++){
    await plan(p)
    const before=(await turns(p)).length
    await hit(button(p,'Confirm wave'))
    await hit(button(p,'Collect receipts'))
    await expect(button(p,'Collect receipts')).toHaveCount(0)
    const n=(await turns(p)).length
    expect(n-before).toBeGreaterThan(0)
    expect(n-before).toBeLessThanOrEqual(2)
    if(n===14)break
  }
  const calls=await turns(p)
  expect(calls.length).toBe(14)
  expect(calls.at(-1).prompt).toContain('p1.review')
  expect(calls.at(-1).prompt).toContain('p4.review')
  const compare=calls.find((x:any)=>x.prompt.includes('a6.work'))
  expect(compare.prompt).toContain('a3.work')
  expect(compare.prompt).toContain('a5.work')
  await expect(panel(p)).toContainText('Drafts received')
  await shoot(p,'receipts')
})
test('two windows save different versions under one name, one retry, one undo',async({page:p,context})=>{
  const other=await context.newPage()
  await Promise.all([open(p),open(other)])
  await ask(p,'Check a coupon with Opus')
  await ask(other,'Check a coupon with Opus')
  await ask(other,'Add two agents per group')
  await Promise.all([ask(p,'Save as Pilot'),ask(other,'Save as Pilot')])
  await ask(p,'Save as Pilot')
  await hit(button(p,'Library'))
  await expect(panel(p).getByRole('button',{name:/Pilot v/})).toHaveCount(2)
  await hit(panel(other).getByRole('button',{name:/Undo save/}))
  await hit(button(p,'Library'))
  await expect(panel(p).getByRole('button',{name:/Pilot v/})).toHaveCount(1)
})
for(const zh of [false,true])test('default matching, role changes, per-task disable and manual skills '+zh,async({page:p})=>{
  const l=(en:string,cn:string)=>zh?cn:en
  await open(p,zh,true)
  await ask(p,l('Design a travel poster','设计一张旅游海报'))
  const area=panel(p).locator('.ct-skills')
  await expect(area).toContainText(l('Found','已发现'))
  await area.getByLabel(l('Inspect host','查看宿主')).selectOption('claude')
  await expect(area).toContainText(l('Disabled in host','宿主已关闭'))
  await ask(p,l('Build a web game, draw assets, test the Start button on mobile','帮我做一款网页小游戏，画好素材，测一下手机上的开始按钮'))
  const pick=(x:string)=>area.getByLabel(l('Skill for ','技能 · ')+x)
  await expect(pick('p1')).toHaveValue('game-studio')
  await expect(area).toContainText('web-game-foundations')
  await expect(pick('p3')).toHaveValue('imagegen')
  await expect(pick('p4')).toHaveValue('playwright')
  await area.scrollIntoViewIfNeeded()
  await shoot(p,zh?'roles-zh':'roles-en')
  await pick('p3').selectOption('screenshot')
  await expect(pick('p3')).toHaveValue('screenshot')
  await hit(area.locator('.ct-skill').filter({has:p.getByLabel(l('Skill for ','技能 · ')+'p3')}).getByRole('button',{name:l('Remember for this role','记住角色偏好')}))
  await expect(area).toContainText(l('Clear preference','移除偏好')+' · screenshot')
  await ask(p,l('Save as “Studio”','把这套保存为“游戏小组”'))
  await expect(panel(p).locator('[role=status]')).toContainText('v1')
  expect(await turns(p)).toEqual([])
  await p.reload();await hit(p.getByRole('button',{name:'Open task Sample'}));await hit(p.locator('.canvas-chat-link'))
  await ask(p,l('Use the last team, new idea','用上次那套，换一个想法'))
  await expect(pick('p3')).toHaveValue('screenshot')
  await hit(area.getByRole('button',{name:/Clear preference|移除偏好/}))
  await expect(pick('p3')).toHaveValue('imagegen')
  await pick('p3').selectOption('')
  await expect(pick('p4')).toHaveValue('playwright')
  await hit(area.getByLabel(l('Disable for this task','此项目禁用')))
  await hit(area.locator('summary'))
  await expect(pick('p4')).toHaveValue('')
  await hit(area.getByLabel(l('Smart skill matching','智能技能匹配')))
  await pick('p2').selectOption('playwright')
  await expect(pick('p2')).toHaveValue('playwright')
  expect(await turns(p)).toEqual([])
})
