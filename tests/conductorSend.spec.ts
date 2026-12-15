import { expect, test, type Page } from '@playwright/test'

const a='s:aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'
const b='s:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'
const card=(p:Page,id:string)=>p.locator('[data-id="agent:'+id+'"] .canvas-card').first()
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const input=(p:Page)=>p.getByLabel('Instruction draft')
const sent=(p:Page)=>p.evaluate(()=>Reflect.get(window,'requests'))
async function setup(page:Page,mode='posted',opted=true){
  await page.addInitScript(({a,b,mode,opted})=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    if(opted)localStorage.setItem('canvas.conductor.send.v1','on')
    const w='aaaaaaaa-bbbb-4aaa-aaaa-aaaaaaaaaaaa'
    const spaces=[{id:w,name:'Studio',project:'Website',source:'conductor',branch:'release'}]
    const agents=[a,b,'child'].map((id,i)=>({
      id,space:w,parent:i===2?a:null,provider:'Claude',kind:i===2?'child':'session',
      title:i===2?'Review':'Untitled',model:'',sid:id,total:null,context:null,
      status:i===2?'done':mode==='busy'?'working':'idle',updated:Date.now()-1000,linked:true,history:false,
      routeRevision:i===2?undefined:(i?'b':'a').repeat(64)
    }))
    let allowed=mode!=='locked' && mode!=='no-name'
    if(mode==='unverified')agents[0].routeRevision=undefined
    const requests:unknown[]=[]
    Object.assign(window,{requests,allow:()=>{allowed=true},revoke:()=>{allowed=false},agents,isTauri:true,__TAURI_INTERNALS__:{
      async invoke(command:string,args:Record<string,unknown>) {
        if(command==='snapshot') return {agents,spaces,scanned:Date.now(),warning:null,relations:[]}
        if(command==='detail')return {events:mode==='login'&&args.id===a?[
          {kind:'assistant',name:'',at:Date.now(),text:'Not logged in · Please run /login',error:false}
        ]:[],before:null,source:'conductor',warning:null}
        if(command==='pending_questions')return []
        if(command==='plugin:app|name') {
          if(mode==='no-name') throw Error('Unsupported')
          return 'Agent Canvas Test'
        }
        if(command==='conductor_access') {if(args.prompt)requests.push('prompt');return allowed}
        if(command==='handoff') {requests.push(['handoff',args.id,args.text]);return 'Draft copied'}
        if(command==='conductor_send'){
          requests.push([args.id,args.revision,args.text])
          if(mode==='slow')return new Promise(resolve=>Object.assign(window,{finish:()=>resolve({state:'posted'})}))
          if(mode==='offline')throw Error('lost connection')
          if(mode==='blocked')return {state:'blocked',reason:'Existing draft in Conductor.'}
          return {state:mode}
        }
        throw Error('No other native commands')
      }
    }})
  },{a,b,mode,opted})
  await page.goto('/')
  await card(page,a).click()
  await expect(input(page)).toBeVisible()
}
test('a permission request and returning to the app cannot send a draft', async ({page})=>{
  await setup(page,'locked',false)
  await input(page).fill('check this')
  await expect(page.locator('.conductor-help strong')).toHaveText('Agent Canvas Test')
  await expect(page.locator('.conductor-help')).toContainText('enable only')
  await expect(button(page,'Open Conductor to start')).toHaveCount(0)
  await button(page,'Allow Send on Mac').click()
  await expect(button(page,'Check again')).toBeVisible()
  await expect(page.locator('.conductor-help')).toContainText('Enable only Agent Canvas Test')
  await button(page,'Check again').click()
  expect(await sent(page)).toEqual(['prompt'])
  await page.evaluate(()=>{Reflect.get(window,'allow')(); window.dispatchEvent(new Event('focus'))})
  await expect(button(page,'Send')).toBeEnabled()
  expect(await sent(page)).toEqual(['prompt'])
  await button(page,'Direct send').click()
  await button(page,'Use drafts only').click()
  await page.reload()
  await card(page,a).click()
  await expect(button(page,'Open chat in Conductor')).toBeVisible()
  await input(page).fill('check this')
  await expect(button(page,'Send')).toHaveCount(0)
  await button(page,'Copy draft and open Conductor').click()
  expect(await sent(page)).toEqual([['handoff',a,'check this']])
})
test('Send stays in the selected chat and only Open chat requests a manual handoff',async({page})=>{
  await setup(page,'posted',false)
  await button(page,'Direct send').click()
  await expect(page.locator('.conductor-option')).toContainText('in the background')
  await button(page,'Direct send').click()
  await input(page).fill('review')
  await button(page,'Send').click()
  await expect(page.getByText(/Sent · Recorded/)).toBeVisible()
  await expect(input(page)).toHaveValue('')
  expect(await sent(page)).toEqual([[a,'a'.repeat(64),'review']])
  await button(page,'Open chat').click()
  expect(await sent(page)).toEqual([[a,'a'.repeat(64),'review'],['handoff',a,'']])
})
test('explicit send uses exact IDs, holds during IME, Shift+Enter and key repeat',async({page})=>{
  await setup(page)
  const box=input(page)
  await expect(button(page,'Send')).toBeDisabled()
  await box.fill('检查')
  await box.dispatchEvent('keydown',{key:'Enter',isComposing:true})
  await box.dispatchEvent('keydown',{key:'Enter',repeat:true})
  await box.press('Shift+Enter')
  await box.pressSequentially('review')
  expect(await sent(page)).toEqual([])
  await box.press('Enter')
  await expect(page.getByText(/Sent · Recorded/)).toBeVisible()
  expect(await sent(page)).toEqual([[a,'a'.repeat(64),'检查\nreview']])
  await expect(box).toHaveValue('')
})
test('in-flight send survives same-name switches without clearing a different draft',async({page})=>{
  await setup(page,'slow')
  await input(page).fill('one')
  await button(page,'Send').click()
  await expect(input(page)).toHaveAttribute('readonly','')
  await input(page).press('Enter')
  await card(page,b).click()
  await input(page).fill('two')
  await page.evaluate(()=>Reflect.get(window,'finish')())
  await expect(input(page)).toHaveValue('two')
  await card(page,a).click()
  await expect(input(page)).toHaveValue('')
  await expect(page.getByText(/Sent · Recorded/)).toBeVisible()
  expect(await sent(page)).toEqual([[a,'a'.repeat(64),'one']])
})
for(const mode of ['unconfirmed','offline'])test('no resend or draft loss after '+mode,async({page})=>{
  await setup(page,mode)
  await input(page).fill('check once')
  await button(page,'Send').click()
  await expect(page.getByText(/Delivery unconfirmed/)).toBeVisible()
  await input(page).press('Enter')
  await card(page,b).click()
  await card(page,a).click()
  await button(page,'Review in Conductor').click()
  expect(await sent(page)).toEqual([[a,'a'.repeat(64),'check once'],['handoff',a,'']])
  await button(page,'I checked the chat').click()
  await expect(input(page)).toHaveValue('check once')
})
test('existing text in Conductor blocks delivery and preserves the local draft',async({page})=>{
  await setup(page,'blocked')
  await input(page).fill('review again')
  await button(page,'Send').click()
  await expect(page.getByText('Existing draft in Conductor.')).toBeVisible()
  await expect(input(page)).toHaveValue('review again')
  expect(await sent(page)).toHaveLength(1)
})
test('an active chat stays manual, and Message parent opens without sending',async({page})=>{
  await setup(page,'busy')
  await expect(page.getByText('Direct send is available when this chat is idle.')).toBeVisible()
  await expect(button(page,'Send')).toHaveCount(0)
  if(!await card(page,'child').count()) await page.locator('[data-id="agent:'+a+'"] .canvas-card__branch').click()
  await button(page,'Fit visible nodes').click()
  await card(page,'child').click()
  await expect(input(page)).toHaveCount(0)
  await page.locator('.session-compose textarea').fill('Check the child result')
  await button(page,'Message parent').click()
  await expect(input(page)).toHaveValue('Check the child result')
  expect(await sent(page)).toEqual([])
})

test('an authorized Mac defaults to one-click Send without a mode switch or implicit Enter',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  await setup(page,'posted',false)
  const send=button(page,'Send')
  await expect(send).toBeDisabled()
  await input(page).fill('第一行')
  await input(page).press('Enter')
  await input(page).pressSequentially('review')
  await expect(input(page)).toHaveValue('第一行\nreview')
  expect(await sent(page)).toEqual([])
  await expect(send).toBeInViewport()
  await send.click()
  await expect(page.getByText(/Sent · Recorded/)).toBeVisible()
  expect(await sent(page)).toEqual([[a,'a'.repeat(64),'第一行\nreview']])
  await expect(input(page)).toHaveValue('')
})
test('a past login reply is a hint for this chat only, never a send or a global login verdict',async({page})=>{
  await setup(page,'login',false)
  await expect(page.locator('.conductor-login')).toContainText('Last reply requested sign-in')
  await expect(button(page,'Send')).toBeDisabled()
  await input(page).fill('/login')
  await expect(button(page,'Send')).toBeDisabled()
  await expect(page.locator('.conductor-help')).toContainText('slash commands')
  await card(page,b).click()
  await expect(page.locator('.conductor-login')).toHaveCount(0)
  await expect(input(page)).toHaveValue('')
  expect(await sent(page)).toEqual([])
})
test('revocation keeps the draft and a newly granted permission cannot replay it',async({page})=>{
  await setup(page,'posted',false)
  await input(page).fill('only if I click')
  await expect(button(page,'Send')).toBeEnabled()
  await page.evaluate(()=>{Reflect.get(window,'revoke')();window.dispatchEvent(new Event('focus'))})
  await expect(button(page,'Allow Send on Mac')).toBeVisible()
  await input(page).press('Meta+Enter')
  await button(page,'Allow Send on Mac').click()
  await expect(button(page,'Check again')).toBeVisible()
  await page.evaluate(()=>{Reflect.get(window,'allow')();window.dispatchEvent(new Event('focus'))})
  await expect(button(page,'Send')).toBeEnabled()
  await expect(input(page)).toHaveValue('only if I click')
  expect(await sent(page)).toEqual(['prompt'])
  await button(page,'Send').click()
  expect(await sent(page)).toEqual(['prompt',[a,'a'.repeat(64),'only if I click']])
})
test('unknown routing exposes only the explicit manual fallback',async({page})=>{
  await setup(page,'unverified',false)
  await expect(page.locator('.conductor-help')).toContainText('verified chat')
  await input(page).fill('keep in Canvas')
  await expect(button(page,'Copy draft and open Conductor')).toBeVisible()
  await expect(button(page,'Send')).toHaveCount(0)
  expect(await sent(page)).toEqual([])
})
test('Enter is opt-in and cannot queue an instruction while the permission panel is open',async({page})=>{
  await setup(page,'posted',false)
  await input(page).fill('send once')
  await button(page,'Direct send').click()
  await page.getByLabel('Send with Enter').check()
  await input(page).press('Enter')
  expect(await sent(page)).toEqual([])
  await button(page,'Direct send').click()
  await input(page).press('Enter')
  await expect(page.getByText(/Sent · Recorded/)).toBeVisible()
  expect(await sent(page)).toEqual([[a,'a'.repeat(64),'send once']])
})

test('one Mac grant is enough across chats and no draft is replayed',async({page})=>{
  await setup(page,'locked',false)
  await input(page).fill('preserve my draft')
  await button(page,'Allow Send on Mac').click()
  await page.evaluate(()=>{Reflect.get(window,'allow')();window.dispatchEvent(new Event('focus'))})
  await expect(button(page,'Send')).toBeEnabled()
  await card(page,b).click()
  await expect(button(page,'Send')).toBeDisabled()
  await expect(button(page,'Allow Send on Mac')).toHaveCount(0)
  await card(page,a).click()
  await expect(input(page)).toHaveValue('preserve my draft')
  await expect(button(page,'Send')).toBeEnabled()
  expect(await sent(page)).toEqual(['prompt'])
})

test('missing app metadata never guesses a different copy to grant',async({page})=>{
  await setup(page,'no-name',false)
  await expect(page.locator('.conductor-help strong')).toHaveText('this copy of Canvas')
  await expect(button(page,'Allow Send on Mac')).toBeEnabled()
  expect(await sent(page)).toEqual([])
})
