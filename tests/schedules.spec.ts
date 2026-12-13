import { test,expect,type Page } from '@playwright/test'

const schedules=(page:Page)=>page.getByRole('button',{name:'Schedules',exact:true})
const panel=(page:Page)=>page.getByRole('dialog',{name:'Schedules'})
test('review a shared instruction, try a shift, and check a new schedule without executing',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  await page.goto('/')
  await schedules(page).click()
  const dialog=panel(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.sc-line')).toHaveCount(2)
  await expect(dialog.locator('.sc-task')).toHaveCount(2)
  await expect(dialog.locator('.sc-details')).toContainText('normalized instructions match')
  await expect(dialog.locator('.sc-adjust')).toContainText('No nearby starts')
  await dialog.getByLabel('Shift in minutes').selectOption('5')
  await expect(dialog.locator('.sc-adjust')).toContainText('1 other task')
  await dialog.getByRole('button',{name:'Mark reviewed'}).click()
  await expect(dialog.getByText('Undo review')).toBeVisible()
  await dialog.getByLabel('Time overlap window').selectOption('0')
  await expect(dialog.locator('.sc-line')).toHaveCount(1)
  await dialog.getByText('Check a time').click()
  await expect(dialog.locator('.sc-impact button')).toHaveCount(2)
  await dialog.getByLabel('Local start').fill('11:15')
  await expect(dialog.locator('.sc-details')).toContainText('No nearby starts')
  await dialog.getByLabel('Task name').fill('daily build report')
  await expect(dialog.locator('.sc-impact button')).toHaveCount(1)
  await dialog.locator('.sc-impact button').click()
  await expect(dialog.locator('.sc-task')).toContainText('Daily build report')
  await dialog.getByRole('button',{name:/Paused 1/}).click()
  await expect(dialog.locator('.sc-task')).toContainText('Build archive')
  await expect(dialog.locator('.sc-upcoming')).toHaveCount(0)
  expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth)).toBeTruthy()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('native discovery is on demand and a refresh never reuses a stale result after a failure',async({page})=>{
  await page.addInitScript(()=>{
    const requested:string[]=[]
    // Isolate manual actions from the recurring startup inventory.
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    Object.assign(window,{isTauri:true,requested,__TAURI_INTERNALS__:{async invoke(cmd:string){
      if(cmd==='snapshot')return {spaces:[],agents:[],scanned:Date.now(),relations:[],warning:null}
      if(cmd==='schedule_inventory'){
        requested.push(cmd)
        if(requested.length>1)throw Error('secret fixture details')
        const tasks=['codex','claude'].map((source,i)=>({
          id:'s'+i,source,state:'active',kind:'Test',name:'Job '+i,ruleType:i?'cron':'rrule',
          rule:i?'0 21 * * *':'FREQ=DAILY;BYHOUR=21;BYMINUTE=0',profile:null,contentKey:null,scope:null,anchor:null,lastRun:null,
        }))
        return {tasks,sources:[{id:'codex',label:'Codex',status:'ok',count:1},{id:'claude',label:'Claude Code',status:'partial',count:1}]}
      }
      if(cmd==='open_schedule_app'||cmd.startsWith('schedule_'))requested.push(cmd)
      throw new Error('Unsupported test request')
    }}})
  })
  await page.goto('/')
  const calls=()=>page.evaluate(()=>Reflect.get(window,'requested'))
  await expect(schedules(page)).toBeVisible()
  expect(await calls()).toEqual([])
  await schedules(page).click()
  const d=panel(page)
  await expect(d.locator('.sc-banner')).toContainText('Claude Code')
  await expect(d.locator('.sc-line')).toHaveCount(1)
  await expect(d.locator('.sc-details')).toContainText('Timing alone')
  await expect(d.locator('.sc-line')).toContainText('21:00')
  await d.getByText('Mark reviewed').click()
  await d.getByLabel('Shift in minutes').selectOption('30')
  await d.getByText('Check a time').click()
  await d.getByLabel('Local start').fill('21:00')
  await expect(d.locator('.sc-impact button')).toHaveCount(2)
  await d.getByRole('button',{name:'Refresh schedules'}).click()
  await expect(d.getByRole('alert')).toContainText('Could not read')
  await expect(d).not.toContainText('secret fixture')
  await expect(d.locator('.sc-impact button')).toHaveCount(0)
  expect(await calls()).toEqual(['schedule_inventory','schedule_inventory'])
})

test('schedule and filter controls stay separate at toolbar breakpoints',async({page})=>{
  await page.goto('/')
  await expect(schedules(page)).toBeVisible()
  for(const width of [970,1041,1111,1242,1290,1390]){
    await page.setViewportSize({width,height:700})
    const gap=await page.evaluate(()=>{
      const rect=(s:string)=>document.querySelector(s)!.getBoundingClientRect()
      return Math.min(innerWidth-rect('.toolbar-right').right,rect('.toolbar-right').left-rect('.toolbar').right,
        rect('.toolbar').left-rect('.brand').left-170)
    })
    expect(gap,'toolbar gap at '+width).toBeGreaterThanOrEqual(0)
  }
})

test('suggest, manually compare, simulate and undo the recommended change in the sample',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  await page.clock.setFixedTime(new Date(2026,11,7,8))
  await page.goto('/')
  await schedules(page).click()
  const dialog=panel(page)
  await expect(dialog.locator('.sc-adjust')).toContainText('Suggested change')
  await expect(dialog.locator('.sc-confirm')).toContainText('Both tasks will still run')
  await dialog.getByLabel('Shift in minutes').selectOption('5')
  await expect(dialog.locator('.sc-confirm')).toHaveCount(0)
  await dialog.getByText('Use suggested +15 min').click()
  await dialog.getByRole('button',{name:'Simulate 09:00 → 09:15'}).click()
  await expect(dialog.locator('.sc-receipt')).toContainText('Simulated change')
  await expect(dialog.locator('.sc-line').first()).toContainText('No matching start')
  await dialog.getByText('Undo last change').click()
  await expect(dialog.locator('.sc-receipt')).toContainText('Simulation undone')
  await expect(dialog.locator('.sc-confirm')).toBeVisible()
  expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth)).toBeTruthy()
})

test('native time change requires consent, verifies the saved rule and handles stale edits',async({page})=>{
  await page.clock.setFixedTime(new Date(2026,11,7,8))
  await page.addInitScript(()=>{
    const calls:unknown[]=[]
    let stale=false
    const tasks=['codex','claude'].map((source,i)=>({
      id:'s'+i,source,state:'active',kind:'Test',name:'Job '+i,ruleType:i?'cron':'rrule',
      rule:i?'0 21 * * *':'FREQ=DAILY;BYHOUR=21;BYMINUTE=0',profile:null,contentKey:null,scope:null,
      revision:i?null:'current',timeZone:null,anchor:null,lastRun:null,
    }))
    const original={tasks,sources:tasks.map(t=>({id:t.source,label:t.source,status:'ok',count:1}))}
    Object.assign(window,{isTauri:true,calls,__TAURI_INTERNALS__:{async invoke(cmd:string,args:unknown){
      if(cmd==='snapshot')return {spaces:[],agents:[],scanned:Date.now(),relations:[],warning:null}
      if(cmd==='schedule_inventory')return original
      if(cmd==='schedule_apply'){
        calls.push(args)
        if(stale)throw Error('private file contents')
        stale=true
        return {inventory:{...original,tasks:[{...tasks[0],rule:'FREQ=DAILY;BYHOUR=21;BYMINUTE=15'},tasks[1]]},undo:'single-use'}
      }
      if(cmd==='schedule_undo'){calls.push(args);return original}
      throw Error()
    }}})
  })
  await page.goto('/')
  await schedules(page).click()
  const dialog=panel(page)
  const calls=()=>page.evaluate(()=>Reflect.get(window,'calls'))
  const apply=dialog.getByRole('button',{name:'Apply 21:00 → 21:15'})
  await expect(apply).toBeVisible()
  await expect(dialog.getByLabel('Task to shift')).toHaveValue('s0')
  await dialog.getByLabel('Task to shift').selectOption('s1')
  await expect(apply).toHaveCount(0)
  await dialog.getByLabel('Task to shift').selectOption('s0')
  expect(await calls()).toEqual([])
  await apply.evaluate(btn=>{(btn as HTMLButtonElement).click();(btn as HTMLButtonElement).click()})
  await expect(dialog.locator('.sc-receipt')).toContainText('Local file verified')
  expect(await calls()).toEqual([{id:'s0',revision:'current',minutes:15}])
  await expect(dialog.locator('.sc-line')).toHaveCount(0)
  await dialog.getByText('Undo last change').click()
  await expect(dialog.locator('.sc-receipt')).toContainText('Local file restored')
  expect((await calls())[1]).toEqual({token:'single-use'})
  await apply.click()
  await expect(dialog.getByRole('alert')).toContainText('Change unconfirmed')
  await expect(dialog).not.toContainText('private file contents')
  await expect(apply).toHaveCount(0)
  await dialog.getByRole('button',{name:'Refresh schedules'}).click()
  await expect(apply).toBeVisible()
})

test('browse system schedules and open a mixed conflict without editing the system',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  await page.clock.setFixedTime(new Date(2026,11,7,8))
  await page.goto('/#local-schedules')
  await schedules(page).click()
  const d=panel(page)
  await expect(d.locator('.sc-details .sc-kicker').first()).toContainText('Agent + system')
  await expect(d.locator('.sc-confirm')).toContainText('Simulate 09:00 → 09:30')
  await expect(d.getByLabel('Task to shift').locator('option')).toHaveCount(1)
  await expect(d.locator('.sc-banner')).toContainText('Only known starts')
  await d.getByLabel('Schedule source').selectOption('mixed')
  await expect(d.locator('.sc-line')).toHaveCount(2)
  await d.getByRole('button',{name:/Local system 4/}).click()
  await expect(d.locator('.sc-line')).toHaveCount(4)
  await d.locator('.sc-line').filter({hasText:'Refresh local index'}).click()
  await expect(d.locator('.sc-task')).toContainText('Every 15 min')
  await expect(d.locator('.sc-task')).toContainText('No fixed start')
  await expect(d.locator('.sc-updates')).toHaveCount(0)
  await d.getByLabel('Schedule source').selectOption('crontab')
  await expect(d.locator('.sc-line')).toHaveCount(2)
  await expect(d.locator('.sc-task')).toContainText('crontab -l')
  await d.getByLabel('Schedule source').selectOption('launchd')
  await d.locator('.sc-line').filter({hasText:'Studio backup'}).click()
  await d.getByText('2 calendar rules').click()
  await expect(d.locator('.sc-rules code')).toHaveCount(2)
  await d.locator('.sc-impact button').filter({hasText:'Crontab line 4'}).click()
  await expect(d.locator('.sc-adjust')).toHaveCount(0)
  await expect(d.locator('.sc-details')).toContainText('Both schedules belong')
  await d.getByLabel('Schedule source').selectOption('mixed')
  await d.getByRole('button',{name:'Simulate 09:00 → 09:30'}).click()
  await expect(d.locator('.sc-receipt')).toContainText('Codex')
  await d.getByText('Undo last change').click()
  await d.getByText('Check a time').click()
  await expect(d.locator('.sc-impact button')).toHaveCount(3)
  expect(await d.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy()
})

test('unverified system timing leaves reviewed changes available and Finder receives only the launchd ID',async({page})=>{
  await page.clock.setFixedTime(new Date(2026,11,7,8))
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'userAgent',{value:'Macintosh'})
    const requests:unknown[]=[]
    const tasks=['codex','launchd','systemd'].map((source,i)=>({
      source,id:'source-'+i,name:'Fixture '+i,state:'active',profile:null,scope:null,anchor:null,contentKey:null,
      kind:i===2?'Next only':'Test',revision:i===0?'test':null,ruleType:i===0?'rrule':i===1?'cron':'upcoming',
      rule:i===0?'FREQ=DAILY;BYHOUR=9;BYMINUTE=0':i===1?'0 9 * * *':'',starts:i===2?[+new Date(2026,11,7,9,15)]:[],
    }))
    Object.assign(window,{isTauri:true,requests,__TAURI_INTERNALS__:{async invoke(cmd:string,args:unknown){
      if(cmd==='snapshot')return {spaces:[],agents:[],scanned:Date.now(),relations:[],warning:null}
      if(cmd==='schedule_inventory')return {tasks,sources:tasks.map(t=>({id:t.source,label:t.source,status:t.source==='launchd'?'partial':'ok',count:1}))}
      if(cmd==='reveal_schedule'||cmd==='schedule_apply')requests.push([cmd,args])
      throw Error('private source path')
    }}})
  })
  await page.goto('/')
  await schedules(page).click()
  const d=panel(page)
  await expect(d.locator('.sc-confirm')).toContainText('Apply 09:00 → 09:30')
  await expect(d.locator('.sc-banner')).toContainText('Incomplete sources')
  await d.getByText('Show in Finder').click()
  await expect(d.locator('.sc-details')).toContainText('Unable to locate')
  await expect(d).not.toContainText('private source path')
  expect(await page.evaluate(()=>Reflect.get(window,'requests'))).toEqual([['reveal_schedule',{id:'source-1'}]])
  await d.getByText('Local system',{exact:false}).filter({has:page.locator('b')}).click()
  await d.locator('.sc-line').filter({hasText:'Fixture 2'}).click()
  await expect(d.locator('.sc-task')).toContainText('Only reported starts')
})
