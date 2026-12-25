import { expect, test, type Page } from '@playwright/test'

test.use({timezoneId:'America/Los_Angeles'})
const preference = 'canvas.playbook-background.v1'
const button = (p:Page,name:string) => p.getByRole('button',{name,exact:true})
const toggle = (p:Page) => p.getByRole('checkbox',{name:'Keep schedules running after closing the window'})
const saved = (p:Page) => p.evaluate(key => localStorage.getItem(key),preference)
const calls = (p:Page) => p.evaluate(() => Reflect.get(window,'trace'))
const commands = (p:Page) => calls(p).then(t => t.commands)
type Mode = 'mac'|'linux'|'deny'|'unavailable'|'defer'

async function setup(p:Page, mode:Mode='mac') {
  await p.addInitScript(mode => {
    Object.defineProperty(navigator,'userAgent',{value:mode==='linux'?'Linux':'Macintosh'})
    localStorage.setItem('canvas.auto-setup.v1','off')
    const trace = {commands:[] as unknown[],turns:[] as unknown[],alerts:[] as unknown[],order:[] as string[]}
    Object.assign(window,{isTauri:true,trace,__TAURI_INTERNALS__:{
      async invoke(name:string,a:any) {
        if(name==='snapshot') return {spaces:[],relations:[],agents:[],scanned:1,warning:null}
        if(name==='schedule_inventory') return {tasks:[],sources:[]}
        if(name==='playbook_read') return {tip:localStorage.getItem('tip'),data:localStorage.getItem('doc')??'[]'}
        if(name==='playbook_save') {
          if(a.tip!==localStorage.getItem('tip')) throw Error('Stale save')
          const tip=String(Number(a.tip)+1).padStart(40,'0')
          localStorage.setItem('tip',tip)
          localStorage.setItem('doc',a.data)
          trace.order.push(JSON.parse(a.data)[0].runs[0]?.state??'saved')
          return tip
        }
        if(name==='set_playbook_background') {
          trace.commands.push(a)
          if(mode==='defer'&&a.enabled) await new Promise<void>(resolve => Reflect.set(window,'confirmArm',resolve))
          if(mode==='unavailable'&&a.enabled) throw Error('Private bridge details')
          return mode==='deny'?false:a.enabled
        }
        if(name==='ollama_models') return ['demo-local','paid:cloud']
        if(name==='runtime_turn') {
          // Reading the typed schedule is a separate local request, not a scheduled run.
          if(a.request.parseIntent) return {model:'demo-local',text:''}
          trace.order.push('model')
          trace.turns.push(a.request)
          return {model:'demo-local',text:'Private fixture output'}
        }
        if(name==='alert_test') return 'receipt'
        if(name==='alert_enable') return
        if(name==='alert_send') {trace.alerts.push(a);return true}
        throw Error('Unexpected fixture request')
      },
    }})
  },mode)
  await p.clock.setFixedTime(new Date('2026-12-14T15:59:40Z'))
  await p.goto('/')
}

async function create(p:Page,draft=false) {
  await button(p,'Canvas chat').click()
  const box=p.getByLabel('Message Canvas')
  await box.fill('Every day at 08:00 draft a local brief')
  await box.press('Enter')
  await expect(p.getByLabel('Playbook goal')).toHaveValue('draft a local brief')
  await expect(toggle(p)).toHaveCount(0)
  if(draft) {
    await p.locator('.pb-page').getByText('Advanced',{exact:true}).click()
    await button(p,'Find local Ollama models').click()
    await p.getByLabel('Run mode').selectOption('demo-local')
    await button(p,'Enable automatic drafts').click()
  } else await button(p,'Schedule reminder').click()
  await expect(button(p,draft?'Draft now':'Start now')).toBeVisible()
}

async function reopen(p:Page) {
  await button(p,'Schedules').click()
  await button(p,'Playbooks · 1').click()
}

test('one Mac preference follows the last active schedule, persists on relaunch and can be cleared',async({page:p})=>{
  await setup(p)
  await create(p)
  await expect(toggle(p)).not.toBeChecked()
  expect(await saved(p)).toBeNull()
  expect(await commands(p)).toEqual([])
  await toggle(p).check()
  await expect.poll(()=>commands(p)).toEqual([{enabled:true}])
  expect(await saved(p)).toBe('on')
  await p.reload()
  await expect.poll(()=>commands(p)).toEqual([{enabled:true}])
  await reopen(p)
  await expect(toggle(p)).toBeChecked()
  await button(p,'New').click()
  await p.getByLabel('Playbook goal').fill('Second brief')
  await p.getByLabel('Local time').fill('09:30')
  await button(p,'Schedule reminder').click()
  await button(p,'Pause').click()
  await expect(button(p,'Resume')).toBeVisible()
  expect(await commands(p)).toEqual([{enabled:true}])
  await p.getByLabel('Choose playbook').selectOption({index:1})
  await button(p,'Pause').click()
  await expect.poll(()=>commands(p)).toEqual([{enabled:true},{enabled:false}])
  await p.reload()
  await button(p,'Schedules').click()
  await button(p,'Playbooks · 2').click()
  await expect(button(p,'Resume')).toBeVisible()
  expect(await commands(p)).toEqual([])
  await button(p,'Resume').click()
  await expect.poll(()=>commands(p)).toEqual([{enabled:true}])
  await toggle(p).uncheck()
  await expect.poll(()=>commands(p)).toEqual([{enabled:true},{enabled:false}])
  expect(await saved(p)).toBeNull()
  await p.reload()
  await button(p,'Schedules').click()
  await button(p,'Playbooks · 2').click()
  await expect(toggle(p)).not.toBeChecked()
  expect(await commands(p)).toEqual([])
})

for (const mode of ['unavailable','deny'] as const) {
  test('unconfirmed background permission stays off and is not retried on restart · '+mode,async({page:p})=>{
    await setup(p,mode)
    await create(p)
    await toggle(p).click()
    const alert = p.locator('.pb-page [role=alert]').first()
    await expect(alert).toBeVisible()
    await expect(alert).not.toContainText('Private bridge details')
    await expect(toggle(p)).not.toBeChecked()
    expect(await commands(p)).toEqual(mode==='deny'?[{enabled:true}]:[{enabled:true},{enabled:false}])
    expect(await saved(p)).toBeNull()
    await p.reload()
    await reopen(p)
    await expect(toggle(p)).not.toBeChecked()
    expect(await commands(p)).toEqual([])
  })
}

test('a blocked preference write cannot authorize a hidden window',async({page:p})=>{
  await setup(p)
  await create(p)
  await p.evaluate(key=>{
    const write=Storage.prototype.setItem
    Storage.prototype.setItem=function(k,v) {
      if(k===key) throw Error('Blocked storage')
      write.call(this,k,v)
    }
  },preference)
  await toggle(p).click()
  await expect(p.locator('.pb-page [role=alert]').first()).toContainText('Could not save this preference')
  await expect(toggle(p)).not.toBeChecked()
  expect(await commands(p)).toEqual([])
  expect(await saved(p)).toBeNull()
})

test('pausing the last active schedule during a pending enable disarms after acknowledgement',async({page:p})=>{
  await setup(p,'defer')
  await create(p)
  await toggle(p).check()
  await expect(toggle(p)).toBeDisabled()
  await button(p,'Pause').click()
  await expect(button(p,'Resume')).toBeVisible()
  expect(await commands(p)).toEqual([{enabled:true}])
  await p.evaluate(()=>Reflect.get(window,'confirmArm')())
  await expect.poll(()=>commands(p)).toEqual([{enabled:true},{enabled:false}])
  await expect(toggle(p)).toBeChecked()
  await expect(toggle(p)).toBeEnabled()
  expect(await saved(p)).toBe('on')
})

test('a stale Git claim disarms and cannot start a scheduled model or publish alerts',async({page:p})=>{
  await setup(p)
  await alerts(p)
  await create(p,true)
  await toggle(p).check()
  await expect.poll(()=>commands(p)).toEqual([{enabled:true}])
  await p.evaluate(()=>localStorage.setItem('tip','newer'))
  await p.clock.setFixedTime(new Date('2026-12-14T16:00:01Z'))
  await wake(p)
  await expect(p.locator('.pb-page [role=alert]').first()).toContainText(/Playbook saves paused|Check the latest playbook state/)
  await expect.poll(()=>commands(p)).toEqual([{enabled:true},{enabled:false}])
  await wake(p)
  expect(await calls(p)).toMatchObject({turns:[],alerts:[],order:['saved']})
})

test('an unreadable library cannot arm the background runner from an old preference',async({page:p})=>{
  await setup(p)
  await create(p)
  await toggle(p).check()
  await expect.poll(()=>saved(p)).toBe('on')
  await p.evaluate(()=>localStorage.setItem('doc','broken'))
  await p.reload()
  await button(p,'Schedules').click()
  await button(p,'Playbooks').click()
  await expect(p.locator('.pb-page [role=alert]').first()).toContainText('Could not verify saved playbooks')
  expect(await commands(p)).toEqual([])
  expect((await calls(p)).turns).toEqual([])
})

test('the web preview and unsupported native platforms offer no close-to-background control',async({page:p})=>{
  await p.goto('/#playbooks')
  await button(p,'Schedule reminder').click()
  await expect(button(p,'Start now')).toBeVisible()
  await expect(toggle(p)).toHaveCount(0)
  await setup(p,'linux')
  await create(p)
  await expect(toggle(p)).toHaveCount(0)
  expect(await commands(p)).toEqual([])
  expect(await saved(p)).toBeNull()
})

async function alerts(p:Page) {
  await button(p,'Settings').click()
  const search=p.getByRole('dialog',{name:'Connections'}).getByRole('searchbox')
  await search.fill('telegram')
  await search.press('Enter')
  await p.locator('.push-alerts summary').click()
  await p.getByLabel('Bot token').fill('demo')
  await p.getByLabel('Private chat ID').fill('111')
  await button(p,'Send test to Telegram').click()
  for(const label of ['Playbook reminders','Playbook results ready for review']) await p.getByLabel(label).check()
  await button(p,'Received · Enable Telegram').click()
  await expect(p.locator('.push-alerts')).toContainText('Telegram · On')
  await p.keyboard.press('Escape')
}

const wake = (p:Page) => p.evaluate(()=>{
  for(let i=0;i<5;i++) window.dispatchEvent(new Event('canvas-playbook-wake'))
})

for (const draft of [false,true]) {
  test('repeated hidden wakes preserve the approved behavior and status-only alerts · '+(draft?'Ollama':'reminder'),async({page:p})=>{
    await setup(p)
    await alerts(p)
    await create(p,draft)
    await toggle(p).check()
    await expect.poll(()=>commands(p)).toEqual([{enabled:true}])
    await button(p,'Close schedules').click()
    await p.evaluate(()=>{
      Object.defineProperty(document,'hidden',{value:true,configurable:true})
      Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true})
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await p.clock.setFixedTime(new Date('2026-12-14T16:00:01Z'))
    await wake(p)
    const events = draft?['due','ready']:['due']
    await expect.poll(async()=>(await calls(p)).alerts).toEqual(events.map(event=>({event,ticket:'receipt'})))
    await wake(p)
    await expect(button(p,'Agent updates')).toHaveText('1')
    const trace=await calls(p)
    expect(trace.commands).toEqual([{enabled:true}])
    expect(trace.order).toEqual(draft?['saved','running','model','ready']:['saved','due'])
    expect(trace.alerts).toEqual(events.map(event=>({event,ticket:'receipt'})))
    expect(trace.turns).toHaveLength(draft?1:0)
    if(draft) expect(trace.turns[0]).toMatchObject({model:'demo-local',harness:'ollama',history:[],prompt:'draft a local brief'})
  })
}
