import {expect, test, type Page} from '@playwright/test'

const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const hub=(p:Page)=>p.getByRole('dialog',{name:'Connections'})
const box=(p:Page)=>p.locator('.push-alerts')
const sent=(p:Page)=>p.evaluate(()=>Reflect.get(window,'sent'))
async function general(p:Page){
  await btn(p,'Settings').click()
  const search=hub(p).getByRole('searchbox')
  await search.fill('telegram')
  await search.press('Enter')
  await expect(box(p)).toBeVisible()
  if(!await box(p).evaluate(node=>node.hasAttribute('open')))await box(p).locator('summary').click()
}
async function fixture(p:Page, fail=''){
  await p.addInitScript(fail=>{
    const question={id:'initial',node:'private',harness:'codex',expiresAt:Date.now()+90000,
      prompt:{title:'Private prompt',permission:true,detail:'Private code',
        fields:[{question:'Allow?',multi:false,free:false,options:[
          {label:'Allow once',description:'Example',grant:true},{label:'Decline',description:'Example',grant:false}]}]}}
    const sent:unknown[]=[]
    Object.assign(window,{isTauri:true,question,sent,tests:0,__TAURI_INTERNALS__:{
      async invoke(name:string,args:any){
        if(name==='snapshot')return {agents:[],spaces:[],relations:[],scanned:1,warning:null}
        if(name==='runtime_detect')return ['muse']
        if(name==='runtime_turn'){
          if(fail==='turn')throw Error('Private run failure')
          return 'Private response'
        }
        if(name==='pending_questions')return [{...question}]
        if(name==='alert_test'){
          Reflect.set(window,'tests',Reflect.get(window,'tests')+1)
          if(fail==='test'||!args.destination.secret)throw Error('private-token')
          return 'opaque'
        }
        if(name==='alert_enable'){Reflect.set(window,'enabled',args);return}
        if(name==='alert_disconnect')return
        if(name==='alert_send'){sent.push(args);if(fail==='send')throw Error('Private details');return true}
        throw Error('Unexpected call')
      }
    }})
  },fail)
  await p.setViewportSize({width:970,height:640})
  await p.goto('/')
  await expect(btn(p,'Questions')).toBeVisible()
  await general(p)
}
async function pair(p:Page){
  await p.getByLabel('Bot token').fill('private-token')
  await p.getByLabel('Private chat ID').fill('12345')
  await btn(p,'Send test to Telegram').click()
}
async function question(p:Page,id:string){
  await p.evaluate(id=>{
    Reflect.get(window,'question').id=id
    window.dispatchEvent(new Event('canvas-questions-changed'))
  },id)
}

test('opt in after receipt only, no historical replay, deduplicated questions, disconnect and no stored credentials',async({page:p})=>{
  await fixture(p)
  expect(await sent(p)).toEqual([])
  await pair(p)
  await expect(btn(p,'Received · Enable Telegram')).toBeVisible()
  expect(await p.evaluate(()=>Reflect.get(window,'enabled'))).toBeUndefined()
  await p.getByLabel('Questions and approvals').uncheck()
  await p.getByLabel('Runs needing attention').uncheck()
  await expect(btn(p,'Received · Enable Telegram')).toBeDisabled()
  await p.getByLabel('Questions and approvals').check()
  await btn(p,'Received · Enable Telegram').click()
  await expect(box(p)).toContainText('Telegram · On')
  expect(await p.evaluate(()=>Reflect.get(window,'enabled'))).toEqual({ticket:'opaque',events:['question']})
  await btn(p,'Close connections').click()
  await question(p,'next')
  await expect.poll(()=>sent(p)).toEqual([{ticket:'opaque',event:'question'}])
  await question(p,'initial')
  await question(p,'next')
  await general(p)
  await btn(p,'Disconnect').click()
  await expect(p.getByLabel('Bot token')).toHaveValue('')
  await question(p,'later')
  await btn(p,'Close connections').click()
  await btn(p,'Questions').click()
  await expect(p.getByRole('dialog',{name:'Questions'})).toContainText('Private prompt')
  expect(await sent(p)).toEqual([{ticket:'opaque',event:'question'}])
  expect(await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).not.toMatch(/private-token|12345|opaque/)
  await p.reload()
  await general(p)
  await expect(box(p)).toContainText('Off')
})

test('playbook reminders, results and acceptance are independent opt-ins for each destination',async({page:p})=>{
  await fixture(p)
  await pair(p)
  const due=box(p).getByLabel('Playbook reminders')
  const ready=box(p).getByLabel('Playbook results ready for review')
  const accepted=box(p).getByLabel('Playbook results you accept')
  await expect(due).not.toBeChecked()
  await expect(ready).not.toBeChecked()
  await expect(accepted).not.toBeChecked()
  await due.check()
  await expect(box(p)).toContainText('Check Canvas to see if it ran')
  await ready.check()
  await expect(accepted).not.toBeChecked()
  await accepted.check()
  await btn(p,'Received · Enable Telegram').click()
  await expect(box(p)).toContainText('Telegram · On')
  expect(await p.evaluate(()=>Reflect.get(window,'enabled'))).toEqual({
    ticket:'opaque',events:['question','error','due','ready','accepted']
  })
  await expect(due).toBeDisabled()
  await expect(ready).toBeDisabled()
  await expect(accepted).toBeDisabled()
  await btn(p,'Disconnect').click()
  await expect(box(p)).toContainText('Off')
  await box(p).locator('summary').click()
  await p.getByLabel('Send alerts to').selectOption('discord')
  await p.getByLabel('Discord webhook URL').fill('private-token')
  await btn(p,'Send test to Discord').click()
  await expect(due).not.toBeChecked()
  await expect(ready).not.toBeChecked()
  await expect(accepted).not.toBeChecked()
  await accepted.check()
  await btn(p,'Received · Enable Discord').click()
  await expect(box(p)).toContainText('Discord · On')
  expect(await p.evaluate(()=>Reflect.get(window,'enabled'))).toEqual({
    ticket:'opaque',events:['question','error','accepted']
  })
  expect(await sent(p)).toEqual([])
})

for(const outcome of ['reply','turn'])test('managed event sends only the selected status · '+outcome,async({page:p})=>{
  await fixture(p,outcome)
  await pair(p)
  await p.getByLabel('New replies').check()
  await btn(p,'Received · Enable Telegram').click()
  await expect(box(p)).toContainText('Telegram · On')
  await btn(p,'New agent').click()
  await p.getByLabel('Harness',{exact:true}).selectOption('muse')
  await btn(p,'Create managed agent').click()
  await p.getByLabel('Managed agent message').fill('Private input')
  await btn(p,'Start').click()
  await expect.poll(()=>sent(p)).toEqual([{ticket:'opaque',event:outcome==='reply'?'reply':'error'}])
})

test('ambiguous delivery pauses the route and preserves the local inbox',async({page:p})=>{
  await fixture(p,'send')
  await pair(p)
  await btn(p,'Received · Enable Telegram').click()
  await expect(box(p)).toContainText('Telegram · On')
  await question(p,'new')
  await expect(box(p)).toContainText('Delivery unconfirmed')
  await expect(box(p)).not.toContainText('Private details')
  await question(p,'again')
  await btn(p,'Close connections').click()
  await expect(btn(p,'Questions')).toBeVisible()
  expect(await sent(p)).toHaveLength(1)
})

test('failed Discord test clears secrets, hides errors and does not enable',async({page:p})=>{
  await fixture(p,'test')
  await p.getByLabel('Send alerts to').selectOption('discord')
  await expect(p.getByLabel('Private chat ID')).toHaveCount(0)
  await p.getByLabel('Discord webhook URL').fill('private-token')
  await btn(p,'Send test to Discord').click()
  await expect(box(p)).toContainText('Test unconfirmed')
  await expect(box(p)).not.toContainText('private-token')
  await expect(p.getByLabel('Discord webhook URL')).toHaveValue('')
  await expect(btn(p,'Received · Enable Discord')).toHaveCount(0)
  expect(await sent(p)).toEqual([])
})

test('web preview never solicits credentials or contacts the provider',async({page:p})=>{
  const external:string[]=[]
  await p.route(/(discord\.com|api\.telegram\.org)/,route=>{external.push(route.request().url());return route.abort()})
  await p.goto('/')
  await general(p)
  await expect(box(p).locator('input[type=password]')).toHaveCount(0)
  await p.getByLabel('Send alerts to').selectOption('discord')
  await btn(p,'Simulate test').click()
  await btn(p,'Simulate enabling Discord').click()
  await expect(box(p)).toContainText('Enabled for this session')
  await btn(p,'Disconnect').click()
  expect(external).toEqual([])
})
