import { expect, test, type Page } from '@playwright/test'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const ask=async(p:Page,goal:string)=>{
  const box=p.getByLabel('Message Canvas')
  await box.fill(goal);await box.press('Enter')
}
const panel=(p:Page)=>p.locator('.pb-page')
test.use({timezoneId:'America/Los_Angeles'})

test('Chinese morning report becomes a reminder only after confirmation, pauses and rejoins the inventory',async({page:p})=>{
  await p.setViewportSize({width:390,height:844})
  await p.goto('/#chat-zh')
  await ask(p,'每天早上分析美股市场，整理新闻、技术指标，然后生成报告。')
  await expect(panel(p)).toContainText('未指定具体时间')
  await expect(p.getByLabel('Frequency')).toHaveValue('daily')
  await expect(p.getByLabel('Local time')).toHaveValue('08:00')
  await expect(p.getByLabel('Playbook goal')).toHaveValue('分析美股市场，整理新闻、技术指标，然后生成报告。')
  expect(await panel(p).evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true)
  await p.getByLabel('Local time').fill('09:00')
  await expect(panel(p)).toContainText('相近排期')
  await button(p,'设定提醒').click()
  await button(p,'暂停').click()
  await expect(panel(p)).toContainText('已暂停')
  await button(p,'恢复').click()
  await button(p,'使用模板').click()
  await button(p,'设定提醒').click()
  await expect(panel(p)).toContainText('已存在相同排期')
  await button(p,'取消').click()
  await button(p,'Close schedules').click()
  await button(p,'Schedules').click()
  await p.locator('.sc-tabs button').filter({hasText:'Active'}).click()
  await p.locator('.sc-line').filter({hasText:'分析美股市场'}).click()
  await button(p,'Manage playbook').click()
  await expect(panel(p)).toContainText('09:00')
  await button(p,'Edit time').click()
  await p.getByLabel('Local time').fill('09:15')
  await button(p,'Save time').click()
  await expect(panel(p)).toContainText('09:15')
})

test('the morning market report reminder opens one task, completion requires review and templates reset approval',async({page:p})=>{
  await p.clock.setFixedTime(new Date('2026-12-14T15:59:40Z'))
  await p.goto('/#chat')
  const goal='analyze the US stock market, summarize the news and technical indicators, then write a report.'
  await ask(p,'Every morning, '+goal)
  await expect(p.getByLabel('Playbook goal')).toHaveValue(goal)
  await expect(p.getByLabel('Frequency')).toHaveValue('daily')
  await expect(p.getByLabel('Local time')).toHaveValue('08:00')
  await expect(panel(p)).toContainText('Suggested time')
  await expect(panel(p)).toContainText('Notify me in Canvas')
  await p.getByLabel('Local time').fill('09:00')
  await expect(panel(p)).toContainText('Within five minutes this week')
  await p.getByLabel('Local time').fill('08:00')
  await expect(panel(p).locator('.pb-warn')).toHaveCount(0)
  await panel(p).getByText('Advanced',{exact:true}).click()
  const criteria='Check the date and sources. Flag missing data.'
  await p.getByLabel('Acceptance criteria').fill(criteria)
  await button(p,'Schedule reminder').click()
  await expect(button(p,'Start now')).toBeVisible()
  await button(p,'Close schedules').click()
  await p.clock.setFixedTime(new Date('2026-12-14T16:00:05Z'))
  await p.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await expect(button(p,'Agent updates')).toHaveText('1')
  await button(p,'Agent updates').click()
  await p.locator('.update-item').filter({hasText:'Playbook due'}).click()
  await button(p,'Create task').click()
  await button(p,'Edit task').click()
  await p.getByLabel('Task status').selectOption('done')
  await button(p,'Save task').click()
  await expect(button(p,'Repeat task')).toBeVisible()
  await button(p,'Agent updates').click()
  await p.locator('.update-item').filter({hasText:'Review result'}).click()
  await expect(panel(p)).toContainText('Marked complete in Tasks')
  await expect(panel(p)).toContainText(criteria)
  await expect(panel(p).locator('.pb-run strong')).toHaveText('Ready for review')
  await button(p,'Accept result').click()
  await expect(panel(p).locator('.pb-run strong')).toHaveText('Accepted')
  await button(p,'Use as template').click()
  await expect(p.getByLabel('Playbook goal')).toHaveValue(goal)
  await expect(button(p,'Schedule reminder')).toBeVisible()
})

test('offline advanced options simulate local output and scoped MCP without sharing data',async({page:p})=>{
  await p.goto('/#playbooks')
  await panel(p).getByText('Advanced',{exact:true}).click()
  await button(p,'Find local Ollama models').click()
  await p.getByLabel('Run mode').selectOption('demo-local')
  await button(p,'Enable automatic drafts').click()
  await button(p,'Draft now').click()
  await expect(panel(p)).toContainText('Simulated local draft')
  await panel(p).getByText('Advanced · History and sharing',{exact:true}).click()
  await expect(panel(p).locator('code')).toHaveText('{"process":"reported_complete","review":"pending"}')
  await button(p,'Share status via MCP').click()
  await expect(panel(p)).toContainText('Simulated MCP share')
  await button(p,'Request changes').click()
  await expect(panel(p).locator('code')).toHaveText('{"process":"reported_complete","review":"changes_requested"}')
  await button(p,'Revoke access').click()
  await expect(button(p,'Share status via MCP')).toBeVisible()
  await expect(button(p,'Accept result')).toHaveCount(0)
})

test('one automatic local turn after a durable claim, status-only updates on explicit consent',async({page:p})=>{
  await p.addInitScript(()=>{
    Object.defineProperty(navigator,'userAgent',{value:'Macintosh'})
    const calls:string[]=[],alerts:unknown[]=[],shares:unknown[]=[]
    let data='[]',n=0
    Object.assign(window,{isTauri:true,calls,alerts,shares,__TAURI_INTERNALS__:{async invoke(name:string,a:any){
      if(name==='snapshot')return {spaces:[],relations:[],agents:[],scanned:1,warning:null}
      if(name==='playbook_read')return {tip:null,data}
      if(name==='schedule_inventory')return {tasks:[],sources:[]}
      if(name==='ollama_models')return ['demo-local','test:cloud']
      if(name==='playbook_save'){
        data=a.data;calls.push(JSON.parse(data)[0].runs[0]?.state??'scheduled')
        return String(++n).padStart(40,'0')
      }
      if(name==='runtime_turn'){
        calls.push(a.request.parseIntent?'intent:'+a.request.harness:a.request.harness)
        if(a.request.history.length||a.request.model!=='demo-local')throw Error()
        return {model:'demo-local',text:'private test output'}
      }
      if(name==='playbook_share'){
        shares.push(a)
        return a.action==='revoke'?null:{id:'fixture',path:'example',expiresAt:Date.now()+3600000}
      }
      if(name==='alert_test')return 'receipt'
      if(name==='alert_enable')return
      if(name==='alert_send'){alerts.push(a);return true}
      throw Error('Fixture excludes '+name)
    }}})
  })
  await p.clock.setFixedTime(new Date('2026-12-14T15:59:40Z'))
  await p.goto('/')
  await button(p,'Settings').click()
  const search=p.getByRole('dialog',{name:'Connections'}).getByRole('searchbox')
  await search.fill('telegram');await search.press('Enter')
  await p.locator('.push-alerts summary').click()
  await p.getByLabel('Bot token').fill('demo')
  await p.getByLabel('Private chat ID').fill('111')
  await button(p,'Send test to Telegram').click()
  for(const name of ['Playbook reminders','Playbook results ready for review','Playbook results you accept'])await p.getByLabel(name).check()
  await button(p,'Received · Enable Telegram').click()
  await expect(p.locator('.push-alerts')).toContainText('Telegram · On')
  await p.keyboard.press('Escape')
  await button(p,'Canvas chat').click()
  await ask(p,'Every morning draft a private brief')
  await panel(p).getByText('Advanced',{exact:true}).click()
  await button(p,'Find local Ollama models').click()
  await p.getByLabel('Run mode').selectOption('demo-local')
  await expect(p.getByLabel('Run mode').locator('option')).toHaveCount(2)
  await button(p,'Enable automatic drafts').click()
  await expect(button(p,'Draft now')).toBeVisible()
  await p.clock.setFixedTime(new Date('2026-12-14T16:01:00Z'))
  await p.evaluate(()=>{for(let i=0;i<5;i++)window.dispatchEvent(new Event('focus'))})
  await expect(panel(p)).toContainText('private test output')
  await panel(p).getByText('Advanced · History and sharing',{exact:true}).click()
  await button(p,'Share status via MCP').click()
  await button(p,'Accept result').click()
  await button(p,'Revoke access').click()
  const get=(k:string)=>p.evaluate(key=>Reflect.get(window,key),k)
  expect(await get('calls')).toEqual(['intent:ollama','scheduled','running','ollama','ready','ready'])
  expect(await get('alerts')).toEqual(['due','ready','accepted'].map(event=>({ticket:'receipt',event})))
  expect(await get('shares')).toEqual([
    {action:'create',id:null,status:{process:'reported_complete',review:'pending'}},
    {action:'update',id:'fixture',status:{process:'reported_complete',review:'accepted'}},
    {action:'revoke',id:'fixture',status:null}
  ])
})

test('Git stays idle until first use, then restores one outstanding reminder after relaunch without a model',async({page:p})=>{
  await p.addInitScript(()=>{
    Object.defineProperty(navigator,'userAgent',{value:'Macintosh'})
    const events:string[]=[]
    Object.assign(window,{isTauri:true,events,__TAURI_INTERNALS__:{async invoke(name:string,a:any){
      if(name==='snapshot')return {spaces:[],relations:[],agents:[],scanned:1,warning:null}
      if(name==='schedule_inventory')return {tasks:[],sources:[]}
      if(name==='playbook_read'){
        events.push(name)
        return {tip:localStorage.getItem('tip'),data:localStorage.getItem('doc')??'[]'}
      }
      if(name==='playbook_save'){
        events.push(name)
        if(localStorage.getItem('tip')!==a.tip)throw Error('stale')
        localStorage.setItem('doc',a.data)
        const tip=String(Number(a.tip)+1).padStart(40,'0')
        localStorage.setItem('tip',tip)
        return tip
      }
      if(name==='runtime_turn')events.push(name)
      throw Error('Unsupported fixture method')
    }}})
  })
  await p.clock.setFixedTime(new Date('2026-12-14T15:59:40Z'))
  await p.goto('/')
  const calls=()=>p.evaluate(()=>Reflect.get(window,'events'))
  await button(p,'Canvas chat').click()
  expect(await calls()).toEqual([])
  await ask(p,'Every morning write a private brief')
  await button(p,'Schedule reminder').click()
  await expect(button(p,'Start now')).toBeVisible()
  expect(await calls()).toEqual(['playbook_read','playbook_save'])
  // Leave the first document before advancing the clock. A page becoming
  // hidden also checks its schedules and would otherwise claim the reminder.
  await p.goto('about:blank')
  await p.clock.setFixedTime(new Date('2026-12-16T17:00:00Z'))
  await p.goto('/')
  await expect(button(p,'Agent updates')).toHaveText('1')
  expect(await calls()).toEqual(['playbook_read','playbook_save'])
  await p.reload()
  await button(p,'Schedules').click()
  await button(p,'Playbooks · 1').click()
  await expect(button(p,'Create task')).toBeVisible()
  expect(await calls()).toEqual(['playbook_read'])
  await p.evaluate(()=>localStorage.setItem('tip','external'))
  await button(p,'Pause').click()
  await expect(panel(p)).toContainText('Playbook saves paused')
  expect(await p.evaluate(()=>JSON.parse(localStorage.getItem('doc')!)[0].next)).toBeGreaterThan(0)
})
