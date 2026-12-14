import {test,expect,type Page} from '@playwright/test'
import {createHash} from 'node:crypto'

const host='https://canvas-fixture.supabase.co'
const account=(page:Page)=>page.getByRole('region',{name:'Canvas account'})
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const click=(page:Page,name:string)=>button(page,name).click()
const hint=(page:Page)=>page.getByLabel('Preference sync',{exact:true})

async function fixture(page:Page,enabled=true){
  const calls:{path:string;body:any}[]=[]
  await page.addInitScript(()=>Object.assign(window,{
    isTauri:true, signIns:[],cancels:[],
    __TAURI_INTERNALS__:{async invoke(command:string,args:any){
      const context=window as any
      if(command==='snapshot')return {agents:[],spaces:[],relations:[],scanned:1,warning:null}
      if(command==='runtime_detect')return []
      if(command==='canvas_google_sign_in'){
        context.signIns.push(args)
        return new Promise(resolve=>{context.reply=resolve})
      }
      if(command==='canvas_google_cancel'){context.cancels.push(args.attempt);return true}
      throw Error('Unsupported IPC')
    }}
  }))
  await page.route('**/src/profileCloud.ts*',async route=>{
    const response=await route.fetch()
    const body=(await response.text())
      .replace('import.meta.env?.VITE_CANVAS_SUPABASE_URL',JSON.stringify(enabled?host:''))
      .replace('import.meta.env?.VITE_CANVAS_SUPABASE_PUBLISHABLE_KEY','"sb_publishable_aaaaaaaaaaaaaaaa"')
      .replace('import.meta.env?.VITE_CANVAS_GOOGLE_LOGIN','"1"')
      .replace('import.meta.env?.VITE_CANVAS_EMAIL_SIGNUP','"1"')
    await route.fulfill({response,body})
  })
  await page.route('https://*.supabase.co/**',async route=>{
    const req=route.request()
    const url=new URL(req.url())
    if(url.origin!==host)return route.abort()
    const body=req.postDataJSON(),path=url.pathname+url.search
    calls.push({path,body})
    if(path==='/auth/v1/verify'||path==='/auth/v1/token?grant_type=pkce'){
      return route.fulfill({json:{access_token:'fake-google-token',refresh_token:'fake-refresh',expires_in:3600,
        user:{email:'test@example.invalid',id:'00112233-4455-4677-8899-aabbccddeeff',email_confirmed_at:'2026-12-13T00:00:00Z',
          app_metadata:{provider:'email',providers:['email','google']}}}})
    }
    if(path==='/rest/v1/rpc/canvas_bug_share'||path==='/rest/v1/rpc/canvas_bug_remove')return route.fulfill({json:true})
    return route.fulfill({json:{}})
  })
  await page.goto('/')
  await expect(button(page,'Settings')).toBeVisible()
  return calls
}
async function settings(page:Page){
  await click(page,'Settings')
  await click(page,'Accounts & usage')
  await account(page).getByRole('button',{name:/Canvas account/}).click()
}
async function personalize(page:Page,priority:string){
  await settings(page)
  const area=account(page)
  await area.getByText('Preferences & local history').click()
  await area.getByLabel('Plan priority').selectOption(priority)
  await click(page,'Close connections')
}

test('first use stays local, saving preferences offers one dismissible invitation without a request',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  const calls=await fixture(page)
  await expect(hint(page)).toHaveCount(0)
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await personalize(page,'speed')
  await expect(hint(page)).toBeVisible()
  expect(await hint(page).evaluate(n=>n.scrollWidth<=n.clientWidth)).toBe(true)
  await click(page,'Dismiss sync suggestion')
  await expect(hint(page)).toHaveCount(0)
  await page.reload()
  await personalize(page,'cost')
  await expect(hint(page)).toHaveCount(0)
  await settings(page)
  await expect(button(page,'Sign in with Google')).toBeVisible()
  expect(calls).toEqual([])
  expect(await page.evaluate(()=>(window as any).signIns)).toEqual([])
})

test('an unconfigured installation never offers a dead login after edits',async({page})=>{
  const calls=await fixture(page,false)
  await personalize(page,'speed')
  await expect(hint(page)).toHaveCount(0)
  await settings(page)
  await expect(account(page)).toContainText('No Canvas account required')
  await expect(button(page,'Send code')).toHaveCount(0)
  await expect(button(page,'Sign in with Google')).toHaveCount(0)
  expect(calls).toEqual([])
})

test('the sync invitation opens registration without submitting an email or enabling uploads',async({page})=>{
  const calls=await fixture(page)
  await personalize(page,'speed')
  await hint(page).getByText('Sync settings').click()
  const area=account(page)
  const register=area.getByLabel('Create a Canvas account')
  await expect(register).not.toBeChecked()
  expect(calls).toEqual([])
  await register.check()
  await area.getByLabel('Canvas email').fill('test@example.invalid')
  await click(page,'Send code')
  await expect(area.getByRole('button',{name:/Resend in/})).toBeDisabled()
  expect(calls).toEqual([{path:'/auth/v1/otp',body:{email:'test@example.invalid',create_user:true}}])
  await area.getByLabel('Email code').fill('567890')
  await area.getByLabel('Email code').press('Enter')
  await expect(area).toContainText('test@example.invalid')
  await expect(area.getByLabel('Sync my preferences')).not.toBeChecked()
  await expect(area.getByLabel('Contribute one report')).not.toBeChecked()
  await click(page,'Keep local only')
  await expect(area).toContainText('Automatic upload · Off')
  expect(calls.map(c=>c.path)).toEqual(['/auth/v1/otp','/auth/v1/verify'])
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toMatch(/example.invalid|567890|fake-google|fake-refresh/)
})

test('Google sign-in can be canceled and only a fresh code unlocks account choices',async({page})=>{
  const calls=await fixture(page)
  await settings(page)
  const area=account(page)
  await click(page,'Sign in with Google')
  await expect.poll(()=>page.evaluate(()=>(window as any).signIns.length)).toBe(1)
  const first=await page.evaluate(()=>(window as any).signIns[0])
  await click(page,'Cancel sign-in')
  await expect(area).toContainText('Google sign-in canceled')
  expect(await page.evaluate(()=>(window as any).cancels)).toEqual([first.attempt])
  await page.evaluate(()=>(window as any).reply('00662233-4455-4677-8899-aabbccddeeff'))
  expect(calls).toEqual([])
  await click(page,'Sign in with Google')
  await expect.poll(()=>page.evaluate(()=>(window as any).signIns.length)).toBe(2)
  const second=await page.evaluate(()=>(window as any).signIns[1])
  expect(first.attempt).not.toEqual(second.attempt)
  expect(first.challenge).not.toEqual(second.challenge)
  await page.evaluate(()=>(window as any).reply('009e5066-fc11-4eca-8c8c-6fd82aa263f2'))
  await expect(area).toContainText('test@example.invalid')
  await expect(area.getByLabel('Sync my preferences')).not.toBeChecked()
  await expect(area.getByLabel('Contribute one report')).not.toBeChecked()
  expect(calls.map(c=>c.path)).toEqual(['/auth/v1/token?grant_type=pkce'])
  expect(createHash('sha256').update(calls[0].body.code_verifier).digest('base64url')).toBe(second.challenge)
  const stored=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))
  expect(stored).not.toMatch(/example.invalid|fake-google|fake-refresh|009e5066/)
  expect(stored).not.toContain(calls[0].body.code_verifier)
})

test('offline email preview verifies the sample code and never contacts a provider',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  const requests:string[]=[]
  page.on('request',r=>{if(r.url().startsWith('https:'))requests.push(r.url())})
  await page.goto('/#profile')
  const area=account(page)
  await area.getByLabel('Create a Canvas account').check()
  await click(page,'Send demo code')
  await area.getByLabel('Email code').fill('000000')
  await click(page,'Verify code')
  await expect(area).toContainText('did not match')
  await area.getByLabel('Email code').fill('248613')
  await click(page,'Verify code')
  await expect(area).toContainText('Choose what leaves')
  await expect(area.getByLabel('Sync my preferences')).not.toBeChecked()
  expect(requests).toEqual([])
})

test('a signed-in device reports only after opt-in, even if schedule inventory is unavailable',async({page})=>{
  const calls=await fixture(page)
  const area=account(page)
  await settings(page)
  await area.getByLabel('Canvas email').fill('test@example.invalid')
  await click(page,'Send code')
  await area.getByLabel('Email code').fill('567890')
  await click(page,'Verify code')
  await click(page,'Keep local only')
  const reports=()=>calls.filter(c=>c.path.includes('/rpc/'))
  const ask=async()=>{
    await click(page,'Close connections')
    await click(page,'Canvas chat')
    await expect(page.locator('.chat-alert').first()).toContainText('Could not read local schedules')
    const input=page.getByLabel('Message Canvas')
    await input.fill('Missing Claude Code sessions')
    await input.press('Enter')
    const row=page.locator('.chat-receipt')
    await expect(row).toHaveAttribute('data-outcome','applied')
    return row
  }
  await expect(await ask()).toContainText('Local only')
  expect(reports()).toEqual([])
  await click(page,'Auto repair on')
  await click(page,'Cloud bug reports · Off')
  await area.getByText('Automatic bug reports · Off').click()
  await area.getByLabel('Automatically share future bug reports').check()
  expect(reports()).toEqual([])
  await expect(await ask()).toContainText('Report received')
  expect(reports()).toEqual([{path:'/rest/v1/rpc/canvas_bug_share',
    body:{payload:{v:1,build:expect.stringMatching(/^\d+\.\d+\.\d+$/),issue:'discovery',action:'refresh',outcome:'applied'}}}])
  await click(page,'Auto repair on')
  await click(page,'Cloud bug reports · On')
  await area.getByText('Manage cloud data').click()
  await click(page,'Delete bug report')
  await click(page,'Confirm delete bug report')
  await expect(area).toContainText('Bug report deleted.')
  await expect(await ask()).toContainText('Local only')
  expect(reports().map(c=>c.path)).toEqual(['/rest/v1/rpc/canvas_bug_share','/rest/v1/rpc/canvas_bug_remove'])
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toMatch(/Missing Claude|test@example|fake-google|canvas\.bugs\./)
})
