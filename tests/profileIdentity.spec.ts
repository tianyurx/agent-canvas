import { expect, test, type Page } from '@playwright/test'

type Provider = 'codex' | 'claude'
type Turn = { account: {profile:string;method:string;identity?:string}; prompt:string; node:string }
const profile = 'a'.repeat(32)
const backup = 'b'.repeat(32)
const original = '1'.repeat(64)
const replacement = '2'.repeat(64)
const button = (p:Page, name:string) => p.getByRole('button',{name,exact:true})
const turns = (p:Page): Promise<Turn[]> => p.evaluate(() => Reflect.get(window,'fixture').turns)
const change = (p:Page, identity:string|null) => p.evaluate(value => {
  Reflect.get(window,'fixture').identity = value
},identity)

// A single provider and constant method, catalog, effort and quota isolate the account signal.
async function setup(p:Page, provider:Provider, backups=false) {
  await p.addInitScript(({provider,profile,backup,backups,original,replacement}) => {
    const fixture = {identity:original as string|null,turns:[] as Turn[],stored:false}
    const method = provider==='codex' ? 'account' : 'subscription'
    const info = {models:[{id:'gpt-5.4',default:true,efforts:['low','medium','high']}],
      windows:[{usedPercent:15,resetsAt:null,durationMins:300}]}
    const marker = () => fixture.identity ? {identity:fixture.identity} : {}
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function(key,value) {
      if ([original,replacement].some(m => String(key).includes(m) || String(value).includes(m))) fixture.stored = true
      write.call(this,key,value)
    }
    localStorage.setItem('canvas.auto-setup.v1','off')
    localStorage.setItem('canvas.provider-profiles.v1',JSON.stringify([
      {harness:provider,profile,label:'Work',auto:false},
      ...(backups?[{harness:provider,profile:backup,label:'Team',auto:false}]:[])
    ]))
    if(backups)localStorage.setItem('canvas.provider-auto.v1',JSON.stringify([
      {harness:provider,profile,tag:'c'.repeat(64)},{harness:provider,profile:backup,tag:'d'.repeat(64)}
    ]))
    Object.assign(window,{isTauri:true,fixture,__TAURI_INTERNALS__:{
      async invoke(name:string,args:{request:Turn;profile?:string}) {
        if(name==='snapshot') return {agents:[],spaces:[],relations:[],scanned:Date.now(),warning:null}
        if(name==='runtime_detect') return [provider]
        if(name==='account_check') return {state:'signed-in',method,info:provider==='codex'?info:null,
          ...(args.profile===backup?{identity:replacement,autoBinding:'d'.repeat(64)}:marker()),
          ...(args.profile===profile&&fixture.identity?{autoBinding:'c'.repeat(64)}:{})}
        if(name==='connector_status') return {state:'signed-in',method,...(provider==='claude'?marker():{})}
        if(name==='codex_routing_info') return {...info,...marker()}
        if(name==='runtime_turn') {
          fixture.turns.push(args.request)
          return {text:'Fixture reply '+fixture.turns.length}
        }
        throw Error('Unsupported fixture request')
      },
    }})
  },{provider,profile,backup,backups,original,replacement})
  await p.goto('/')
  await button(p,'Settings').click()
}

async function privateMarker(p:Page) {
  expect(await p.evaluate(markers => {
    const visibleOrSaved = document.documentElement.outerHTML+JSON.stringify([localStorage,sessionStorage])
    return Reflect.get(window,'fixture').stored || markers.some(m => visibleOrSaved.includes(m))
  },[original,replacement])).toBe(false)
  for (const {account,...body} of await turns(p)) {
    expect(JSON.stringify(body)).not.toContain(original)
    expect(JSON.stringify(body)).not.toContain(replacement)
    expect(account).not.toHaveProperty('label')
  }
}

for (const provider of ['codex','claude'] as const) {
  const method = provider==='codex'?'account':'subscription'
  for (const scenario of ['changed','lost','unchanged'] as const) {
    test(provider+' binds queued work to the reviewed login when identity is '+scenario,async({page:p}) => {
      await setup(p,provider)
      await p.getByLabel('Harness',{exact:true}).selectOption(provider)
      await p.locator('.agent-profile summary').click()
      await p.getByLabel('Agent account').selectOption(profile)
      await button(p,'Check profiles').click()
      await button(p,'Create managed agent').click()
      const input = p.getByLabel('Managed agent message')
      const form = p.getByRole('form',{name:'Canvas-managed agent controls'})
      await input.fill('Review the current patch')
      await button(p,'Start').click()
      await expect(p.getByText('Fixture reply 1',{exact:true})).toBeVisible()
      const [first] = await turns(p)
      await button(p,'Pause queue').click()
      await input.fill('Check the fixtures')
      await input.press('Control+Enter')
      await expect(form.getByRole('status')).toContainText('1 queued')
      await input.fill('Unsubmitted draft')
      await change(p,scenario==='changed'?replacement:scenario==='lost'?null:original)
      await button(p,'Refresh account').click()
      await expect(button(p,'Refresh account')).toBeEnabled()
      await button(p,'Resume queue').click()
      if (scenario==='unchanged') {
        await expect(p.getByText('Fixture reply 2',{exact:true})).toBeVisible()
        expect(await turns(p)).toHaveLength(2)
        const [,second] = await turns(p)
        expect(second.account).toEqual(first.account)
        expect(second.node).toBe(first.node)
        expect(second.prompt).toBe('Check the fixtures')
      } else {
        await expect(form).toContainText(/changed|review|identity|unavailable/i)
        await expect(form.getByRole('status')).toContainText('1 queued')
        await expect(form.locator('button[type=submit]')).toBeDisabled()
        await input.press('Control+Enter')
        expect(await turns(p)).toHaveLength(1)
      }
      expect(first.account).toEqual({profile,method,identity:original})
      await expect(input).toHaveValue('Unsubmitted draft')
      await privateMarker(p)
    })
  }
  test(provider+' default login changes between plan and start and needs a new approval',async({page:p}) => {
    await setup(p,provider)
    await button(p,'Plan a task').click()
    await p.getByLabel('Task to plan').fill('Fix the sorting bug in a local fixture')
    await button(p,'Check available models').click()
    const start = button(p,provider==='codex'?'Start with Codex':'Start with Claude Code')
    await expect(start).toBeEnabled()
    await privateMarker(p)
    await change(p,replacement)
    await start.click()
    await expect(p.getByText(/Availability changed/)).toBeVisible()
    expect(await turns(p)).toHaveLength(0)
    await start.click()
    await expect(p.getByText('Fixture reply 1',{exact:true})).toBeVisible()
    const [request] = await turns(p)
    expect(request.account).toEqual({profile:'default',method,identity:replacement})
    await privateMarker(p)
  })

  test(provider+' continuation skips an alias of the original account and sends only to the independent backup',async({page:p}) => {
    await setup(p,provider,true)
    await button(p,'Plan a task').click()
    await p.getByLabel('Task to plan').fill('Fix the sorting bug in a local fixture')
    await button(p,'Check available models').click()
    const start = button(p,provider==='codex'?'Start with Codex':'Start with Claude Code')
    await start.click()
    await expect(p.getByText('Fixture reply 1',{exact:true})).toBeVisible()
    const draft = 'Check the sort order'
    await p.getByLabel('Managed agent message').fill(draft)
    await button(p,'Continue elsewhere').click()
    await button(p,'Check available models').click()
    const choices = p.getByLabel('Plan account')
    await expect(choices).toContainText('Team')
    await expect(choices).not.toContainText('Work')
    await expect(p.locator('.tp-chosen').last()).toContainText('Team')
    expect(await turns(p)).toHaveLength(1)
    await start.click()
    await expect(p.getByText('Fixture reply 2',{exact:true})).toBeVisible()
    const [first,second] = await turns(p)
    expect(first.account).toEqual({profile:'default',method,identity:original})
    expect(second.account).toEqual({profile:backup,method,identity:replacement})
    expect(second.prompt).toBe(draft)
    expect(second).toHaveProperty('history',[])
    expect(second.node).not.toBe(first.node)
    await privateMarker(p)
  })
}
