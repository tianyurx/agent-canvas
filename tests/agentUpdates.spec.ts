import { expect, test, type Page } from '@playwright/test'

type WindowTest = Window & {
  active: boolean
  alertCalls: unknown[]
  finish: ((value: string) => void)[]
  fail: ((value: unknown) => void)[]
}
const button=(page: Page,name:string)=>page.getByRole('button',{name,exact:true})
const bell=(page:Page)=>button(page,'Agent updates')
const panel=(page:Page)=>page.getByRole('dialog',{name:'Agent updates'})
const banner=(page:Page)=>page.locator('.artifact-notice .toolbar-button')
async function fixture(page: Page, reject=false) {
  await page.addInitScript(reject=>{
    const state = window as unknown as WindowTest
    state.active=true
    state.finish=[]
    state.fail=[]
    state.alertCalls=[]
    Object.defineProperty(document,'hasFocus',{value:()=>state.active})
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      metadata:{currentWindow:{label:'main'}},
      async invoke(name:string,args:unknown) {
        if (name==='snapshot') return {agents:[],spaces:[],relations:[],scanned:1,warning:null}
        if (name==='runtime_detect') return ['muse','antigravity']
        if (name==='runtime_turn') return new Promise<string>((ok,no)=>{state.finish.push(ok);state.fail.push(no)})
        if (name==='plugin:window|request_user_attention') {
          state.alertCalls.push(args)
          if (reject) throw Error('private failure details')
          return
        }
        throw Error('Unexpected IPC')
      }
    }})
  },reject)
  await page.setViewportSize({width:970,height:640})
  await page.goto('/')
}
async function start(page:Page, provider='muse') {
  await button(page,'Settings').click()
  await page.getByLabel('Harness',{exact:true}).selectOption(provider)
  await page.locator('.runtime-advanced summary').click()
  await page.getByLabel('Agent title').fill('Example private title')
  await button(page,'Create managed agent').click()
  await page.getByLabel('Managed agent message').fill('private prompt')
  await button(page,'Start').click()
}
async function choose(page:Page,mode:string) {
  await bell(page).click()
  await panel(page).getByLabel('Alerts').selectOption(mode)
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
}
async function focus(page:Page,active:boolean) {
  await page.evaluate(value=>{
    ;(window as unknown as WindowTest).active=value
    window.dispatchEvent(new Event(value?'focus':'blur'))
  },active)
}
const calls=(page:Page)=>page.evaluate(()=>(window as unknown as WindowTest).alertCalls)

test('quiet mode retains same-title replies, routes to the right identity and persists only the mode',async({page})=>{
  await fixture(page)
  await choose(page,'quiet')
  await start(page)
  await start(page,'antigravity')
  await button(page,'Handoffs').click()
  await page.evaluate(()=>{
    const w=window as unknown as WindowTest
    w.finish[0]('first private output')
    w.finish[1]('second private output')
  })
  await expect(bell(page)).toHaveText('2')
  await expect(banner(page)).toHaveCount(0)
  await bell(page).click()
  await expect(panel(page)).not.toContainText('private output')
  const items=panel(page).locator('.update-item')
  await expect(items).toHaveCount(2)
  await items.filter({hasText:'Antigravity'}).click()
  await expect(page.locator('.inspector .event-assistant')).toContainText('second private output')
  await expect(bell(page)).toHaveText('1')
  await bell(page).click()
  await button(page,'Mark all read').click()
  await expect(panel(page)).toContainText('caught up')
  await expect(page.locator('.inspector .event-assistant')).toContainText('second private output')
  expect(await calls(page)).toEqual([])
  await page.reload()
  await bell(page).click()
  await expect(panel(page).getByLabel('Alerts')).toHaveValue('quiet')
  await expect(panel(page)).not.toContainText('private title')
})

test('one informational request per unfocused interval, with no text, and a reset on return',async({page})=>{
  await fixture(page)
  await choose(page,'attention')
  await start(page)
  await start(page,'antigravity')
  await focus(page,false)
  await page.evaluate(()=>(window as unknown as WindowTest).finish[1]('sensitive selected reply'))
  await expect(bell(page)).toHaveText('1')
  await page.evaluate(()=>(window as unknown as WindowTest).fail[0]({message:'sensitive failure',delivery:'unknown'}))
  await expect(bell(page)).toHaveText('2')
  const signal={label:'main',value:{type:'Informational'}}
  await expect.poll(()=>calls(page)).toEqual([signal])
  await focus(page,true)
  await expect(bell(page)).toHaveText('1')
  await expect.poll(()=>calls(page)).toEqual([signal,{label:'main',value:null}])
  await expect(banner(page)).toContainText('Needs attention')
  await start(page)
  await focus(page,false)
  await page.evaluate(()=>(window as unknown as WindowTest).finish[2]('private message'))
  await expect.poll(()=>calls(page)).toEqual([signal,{label:'main',value:null},signal])
})

test('denied window signal retains the unread update and conceals raw errors',async({page})=>{
  await fixture(page,true)
  await choose(page,'attention')
  await start(page)
  await button(page,'Handoffs').click()
  await focus(page,false)
  await page.evaluate(()=>(window as unknown as WindowTest).finish[0]('private reply'))
  await expect(bell(page)).toHaveText('1')
  await focus(page,true)
  await bell(page).click()
  await expect(panel(page)).toContainText('could not be confirmed')
  await expect(panel(page)).not.toContainText('private failure details')
  await expect(panel(page).locator('.update-item')).toHaveCount(1)
})

test('default mode keeps covered replies, coalesces queued turns, and avoids desktop calls',async({page})=>{
  await fixture(page)
  await start(page)
  await page.getByLabel('Managed agent message').fill('private queued task')
  await button(page,'Queue').click()
  await button(page,'Settings').click()
  await page.evaluate(()=>(window as unknown as WindowTest).finish[0]('first reply'))
  await expect(bell(page)).toHaveText('1')
  await expect.poll(()=>page.evaluate(()=>(window as unknown as WindowTest).finish.length)).toBe(2)
  await focus(page,false)
  await page.evaluate(()=>(window as unknown as WindowTest).finish[1]('second reply'))
  await expect(page.locator('.inspector .event-assistant')).toHaveCount(2)
  await expect(bell(page)).toHaveText('1')
  await focus(page,true)
  await page.keyboard.press('Escape')
  await expect(bell(page)).toHaveText('')
  expect(await calls(page)).toEqual([])
})

test('offline preview exposes only in-app and quiet, with no saved preference',async({page})=>{
  await page.goto('/')
  await bell(page).click()
  await expect(panel(page).locator('option')).toHaveCount(2)
  await panel(page).getByLabel('Alerts').selectOption('quiet')
  await page.keyboard.press('Escape')
  expect(await page.evaluate(()=>localStorage.getItem('uac.managedUpdates.v1'))).toBeNull()
  await page.reload()
  await bell(page).click()
  await expect(panel(page).getByLabel('Alerts')).toHaveValue('in-app')
})
