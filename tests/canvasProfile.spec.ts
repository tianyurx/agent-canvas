import { test, expect, type Page } from '@playwright/test'

async function open(page:Page){
  await page.goto('/#profile')
  const panel=page.getByRole('region',{name:'Canvas account'})
  await panel.getByRole('button',{name:'Sign in to demo'}).click()
  return panel
}

test('login keeps both cloud choices independent and off, with a local-only decline',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  const requests:string[]=[]
  page.on('request',request=>{if(request.url().includes('supabase.co'))requests.push(request.url())})
  const panel=await open(page)
  const click=(name:string)=>panel.getByRole('button',{name,exact:true}).click()
  const share=panel.getByRole('checkbox',{name:'Contribute one report'})
  const sync=panel.getByRole('checkbox',{name:'Sync my preferences'})
  await expect(sync).not.toBeChecked()
  await expect(share).not.toBeChecked()
  await expect(panel.getByRole('button',{name:'Continue'})).toBeDisabled()
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await click('Keep local only')
  await expect(panel).toContainText('Automatic upload · Off')
  await click('Review choices')
  await share.check()
  await click('Continue')
  await expect(panel).toContainText('Automatic upload · Off · Report shared')
  await panel.getByText('Manage cloud data').click()
  await click('Delete shared report')
  await click('Confirm delete shared report')
  await expect(panel).toContainText('Shared report deleted')
  await click('Sign out')
  await click('Sign in to demo')
  await expect(sync).not.toBeChecked()
  await expect(share).not.toBeChecked()
  expect(requests).toEqual([])
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('canvas.sync.')))).toEqual([])
})

test('automatic upload survives Settings, detects conflicts and restores only on request',async({page})=>{
  const panel=await open(page)
  const click=(name:string)=>panel.getByRole('button',{name,exact:true}).click()
  await panel.getByRole('checkbox',{name:'Sync my preferences'}).check()
  await click('Continue')
  await expect(panel).toContainText('Preferences synced')
  await panel.getByText('Preferences & local history').click()
  const priority=panel.getByRole('combobox',{name:'Plan priority'})
  await priority.selectOption('speed')
  await expect(panel).toContainText('Changes pending')
  await page.getByRole('button',{name:'New agent',exact:true}).click()
  await page.getByRole('button',{name:'Accounts & usage',exact:true}).click()
  await expect(panel).toContainText('Preferences synced')
  await click('Simulate another device')
  await click('Sync now')
  await expect(panel).toContainText('Choose which preferences to keep')
  await panel.getByText('Preferences & local history').click()
  await expect(priority).toHaveValue('speed')
  await click('Restore cloud preferences')
  await expect(priority).toHaveValue('cost')
  await click('Sign out')
  await click('Sign in to demo')
  await expect(panel).toContainText('Automatic upload · On')
  await expect(panel.getByLabel('Contribute one report')).toHaveCount(0)
  await expect(panel.getByRole('button',{name:'Review choices'})).toBeVisible()
  await click('Stop sync')
  await priority.selectOption('balanced')
  await click('Sign out')
  await click('Sign in to demo')
  await expect(panel).toContainText('Automatic upload · Off')
  await panel.getByRole('checkbox',{name:'Sync my preferences'}).check()
  await click('Continue')
  await click('Replace cloud preferences')
  await panel.getByText('Manage cloud data').click()
  await click('Delete cloud preferences')
  await click('Confirm delete cloud preferences')
  await expect(panel).toContainText('Automatic upload · Off')
  await expect(panel).toContainText('No preferences remain')
  await expect(priority).toHaveValue('balanced')
})

test('native consent is scoped to the verified account and background edits use conditional writes',async({page})=>{
  await page.addInitScript(()=>Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{async invoke(name:string){
    if(name==='snapshot')return {agents:[],spaces:[],relations:[],scanned:1,warning:null}
    if(name==='runtime_detect')return []
    throw Error('Unsupported IPC')
  }}}))
  // Inject the development build configuration only in the isolated test page.
  const host='https://canvas-fixture.supabase.co'
  await page.route('**/src/profileCloud.ts*',async route=>{
    const response=await route.fetch()
    const body=(await response.text())
      .replace('import.meta.env?.VITE_CANVAS_SUPABASE_URL',JSON.stringify(host))
      .replace('import.meta.env?.VITE_CANVAS_SUPABASE_PUBLISHABLE_KEY','"sb_publishable_aaaaaaaaaaaaaaaa"')
    await route.fulfill({response,body})
  })
  const calls:string[]=[]
  const writes:any[]=[]
  let row:any
  await page.route('https://*.supabase.co/**',async route=>{
    const req=route.request()
    const url=new URL(req.url())
    if(url.origin!==host)return route.abort()
    const name=url.pathname.split('/').pop()!
    const body=req.postDataJSON()
    calls.push(name)
    if(name==='verify'){
      const id=body.email.startsWith('a')?'00112233-4455-6677-8899-aabbccddeeff':'10112233-4455-6677-8899-aabbccddeeff'
      return route.fulfill({json:{user:{id,email:body.email},access_token:'fixture-token',expires_in:1200}})
    }
    if(name==='canvas_profile_load')return route.fulfill({json:row?[row]:[]})
    if(name==='canvas_profile_save'){
      writes.push(body)
      row={version:writes.length,data:body.payload}
      return route.fulfill({json:row.version})
    }
    return route.fulfill({json:{}})
  })
  await page.goto('/')
  const panel=page.getByRole('region',{name:'Canvas account'})
  const click=(name:string)=>panel.getByRole('button',{name,exact:true}).click()
  async function settings(){
    await page.getByRole('button',{name:'Settings',exact:true}).click()
    await page.getByRole('button',{name:'Accounts & usage',exact:true}).click()
    await panel.getByRole('button',{name:/Canvas account/}).click()
  }
  async function login(email:string){
    await panel.getByLabel('Canvas email').fill(email)
    await click('Send code')
    await panel.getByLabel('Email code').fill('123456')
    await click('Verify code')
    await expect(panel).toContainText(email)
  }
  await settings()
  await login('a@example.invalid')
  expect(calls).toEqual(['otp','verify'])
  await panel.getByRole('checkbox',{name:'Sync my preferences'}).check()
  await click('Continue')
  await expect(panel).toContainText('Preferences synced')
  await panel.getByText('Preferences & local history').click()
  await panel.getByRole('combobox',{name:'Plan priority'}).selectOption('cost')
  await page.getByRole('button',{name:'Close connections'}).click()
  await expect.poll(()=>writes.length).toBe(2)
  expect(writes[0].expected).toBe(0)
  expect(writes[1]).toEqual({expected:1,payload:{v:1,language:'system',axis:'topic',priority:'cost',byTask:{}}})
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toMatch(/fixture-token|a@example|123456/)
  await page.reload()
  await settings()
  const before=calls.length
  await login('b@example.invalid')
  await expect(panel).toContainText('Automatic upload · Off')
  expect(calls.slice(before)).toEqual(['otp','verify'])
  await click('Sign out')
  await login('a@example.invalid')
  await expect(panel).toContainText('Automatic upload · On')
  await expect(panel).toContainText('Preferences synced')
  expect(calls.at(-1)).toBe('canvas_profile_load')
  await click('Stop sync')
  await expect(panel).toContainText('Automatic upload · Off')
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('canvas.sync.')))).toEqual([])
  // Start with a fresh device and the same hosted row. The user's restore
  // must win over the empty device defaults without sending a new write.
  await click('Sign out')
  await page.evaluate(()=>localStorage.removeItem('canvas.profile.v1'))
  await page.reload()
  await settings()
  const start=calls.length
  await login('a@example.invalid')
  expect(calls.slice(start)).toEqual(['otp','verify'])
  await panel.getByRole('checkbox',{name:'Sync my preferences'}).check()
  await click('Continue')
  await click('Restore cloud preferences')
  await expect(panel).toContainText('Cloud preferences restored')
  await panel.getByText('Preferences & local history').click()
  await expect(panel.getByRole('combobox',{name:'Plan priority'})).toHaveValue('cost')
  expect(writes.length).toBe(2)
  expect(calls).not.toContain('canvas_report_share')
  // A missing report receipt does not grant retries or stop preference sync.
  await click('Review choices')
  await panel.getByRole('checkbox',{name:'Contribute one report'}).check()
  await click('Continue')
  await expect(panel).toContainText('Report delivery unconfirmed')
  await panel.getByRole('combobox',{name:'Plan priority'}).selectOption('speed')
  await expect.poll(()=>writes.length).toBe(3)
  expect(writes[2].payload.priority).toBe('speed')
  expect(calls.filter(name=>name==='canvas_report_share')).toHaveLength(1)
})

for(const [language,question,axis] of [
  ['zh','有哪些任务可以继续？','频率'],
  ['en','What can I continue next?','Frequency'],
] as const){
  test('restored planning priority follows the user from schedule chat to Next up in '+language,async({page})=>{
    const panel=await open(page)
    const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
    await panel.getByLabel('Sync my preferences').check()
    await click('Continue')
    await panel.getByText('Preferences & local history').click()
    await panel.getByLabel('Schedule chat language').selectOption(language)
    await panel.getByLabel('Schedule grouping').selectOption('frequency')
    await expect(panel).toContainText('Preferences synced.')
    await click('Simulate another device')
    await click('Sync now')
    await click('Restore cloud preferences')
    await expect(panel).toContainText('Cloud preferences restored')
    await click('Close connections')
    await click('Canvas chat')
    await expect(page.locator('.chat-axes button[aria-pressed=true]')).toHaveText(axis)
    const input=page.getByLabel('Message Canvas')
    await input.fill(question)
    await input.press('Enter')
    await page.getByRole('button',{name:'Prepare assignment'}).click()
    await expect(page.getByRole('dialog',{name:'Next up'}).getByLabel('Planning priority')).toHaveValue('cost')
  })
}
