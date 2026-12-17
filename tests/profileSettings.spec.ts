import { test, expect, type Page, type Locator } from '@playwright/test'

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true })
const row = (page: Page, name: string) => page.getByRole('group', { name, exact: true })

async function show(page: Page) {
  await page.setViewportSize({width:970,height:640})
  await page.goto('/')
  await button(page,'Settings').click()
  await button(page,'Accounts & usage').click()
  await button(page,'Account profiles').click()
}

async function add(page: Page, provider: string, label: string) {
  await page.getByLabel('Profile provider').selectOption(provider)
  const name = page.getByLabel('Profile label')
  await name.fill(label)
  await name.press('Enter')
}

test('local labels, explicit sign-in, profile-specific windows, Auto consent and confirmed removal', async ({page}) => {
  await show(page)
  const primary = row(page,'Codex · Default')
  const work = row(page,'Codex · Work')
  await expect(primary).toContainText('Not checked')
  await expect(page.locator('.profile-list')).toContainText('No subscription')
  await button(page,'Refresh Codex Default').click()
  await expect(primary).toContainText('76% left')
  await add(page,'codex','Work')
  await expect(work).toContainText('Not checked')
  await add(page,'codex','work')
  await expect(page.locator('.profile-list [role="alert"]')).toContainText('distinct label')
  await expect(work).toHaveCount(1)
  await add(page,'claude','Work')
  await button(page,'Refresh profiles').click()
  await expect(row(page,'Claude Code · Work')).toContainText('Signed out')
  const auto = work.getByLabel('Allow in Auto')
  await expect(auto).toBeDisabled()
  await button(work,'Review sign-in').click()
  await button(work,'Continue to sign-in').click()
  await expect(work).toContainText('84% left')
  await expect(work).toContainText('71% left')
  await expect(primary).toContainText('76% left')
  await expect(auto).not.toBeChecked()
  await auto.check()
  await button(page,'New agent').click()
  await button(page,'Accounts & usage').click()
  await button(page,'Account profiles').click()
  await expect(auto).toBeChecked()
  await button(work,'Forget').click()
  await expect(work).toContainText('login stays on this device')
  await button(work,'Go back').click()
  await expect(auto).toBeChecked()
  await button(work,'Forget').click()
  await button(work,'Forget label').click()
  await expect(work).toHaveCount(0)
  await expect(row(page,'Claude Code · Work')).toHaveCount(1)
  await expect(primary).toContainText('76% left')
})

test('native profile probes and cancellation target exactly one reviewed profile and never echo provider diagnostics', async ({page}) => {
  await page.addInitScript(() => {
    const host = window as any
    localStorage.setItem('canvas.auto-setup.v1','off')
    host.isTauri = true
    host.events = []
    host.__TAURI_INTERNALS__ = { invoke: async (name: string, args: any) => {
      if(name==='workflow_library')return null // Canvas reads only its own folder here.
      if (name === 'pending_questions') return []
      if (name === 'snapshot') return { agents:[], spaces:[], relations:[], scanned:1, warning:null }
      if (name === 'runtime_detect') return ['codex','claude']
      host.events.push({name,args})
      if (name === 'account_check') return {state:'signed-out',method:'unknown',info:null}
      if (name === 'account_login') return new Promise((_,reject) => {host.stop = reject})
      if (name === 'account_cancel') return host.stop('private provider diagnostic')
      throw Error('Unexpected command')
    } }
  })
  const events = () => page.evaluate(() => (window as any).events)
  await show(page)
  await add(page,'claude','Studio')
  expect(await events()).toEqual([])
  const studio = row(page,'Claude Code · Studio')
  await button(page,'Refresh Claude Code Studio').click()
  await button(studio,'Review sign-in').click()
  const check = (await events())[0]
  expect(await events()).toHaveLength(1)
  expect(check).toEqual({name:'account_check',args:{harness:'claude',profile:expect.stringMatching(/^[a-f0-9]{32}$/)}})
  await button(studio,'Continue to sign-in').click()
  await button(studio,'Cancel profile sign-in').click()
  await expect(studio).toContainText('cancellation requested')
  await expect(page.locator('body')).not.toContainText('private provider diagnostic')
  await button(page,'Refresh Claude Code Studio').click()
  await button(studio,'Review sign-in').click()
  await button(studio,'Continue to sign-in').click()
  await expect(button(studio,'Cancel profile sign-in')).toBeVisible()
  await button(page,'Close connections').click()
  const sequence = ['account_check','account_login','account_cancel']
  await expect.poll(events).toEqual([...sequence,...sequence].map(name => ({name,args:check.args})))
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('canvas.provider-profiles.v1')!))
  expect(saved).toEqual([{...check.args,label:'Studio',auto:false}])
})

test('a spent or expired window and a paid API method cannot be enabled for Auto', async ({page}) => {
  await page.addInitScript(() => {
    const host = window as any
    localStorage.setItem('canvas.auto-setup.v1','off')
    host.isTauri = true
    host.__TAURI_INTERNALS__ = { invoke: async (name: string, args: any) => {
      if(name==='workflow_library')return null // Canvas reads only its own folder here.
      if (name === 'pending_questions') return []
      if (name === 'snapshot') return { agents:[], spaces:[], relations:[], scanned:1, warning:null }
      if (name === 'runtime_detect') return ['codex','claude']
      if (name === 'account_check') return args.harness === 'claude'
        ? {state:'signed-in',method:'api-key',info:null}
        : {state:'signed-in',method:'account',info:{
          models:[{id:'gpt-5.4',default:true,efforts:['low','medium']}],
          windows:[{usedPercent:host.expired ? 1 : 100,durationMins:300,
            resetsAt:host.expired ? Math.floor(Date.now()/1000)-30 : null}],
        }}
      throw Error('Unexpected command')
    } }
  })
  await show(page)
  await add(page,'codex','Work')
  await add(page,'claude','API')
  const work = row(page,'Codex · Work')
  const paid = row(page,'Claude Code · API')
  await button(page,'Refresh profiles').click()
  await expect(work).toContainText('0% left')
  await expect(work.getByLabel('Allow in Auto')).toBeDisabled()
  await expect(paid).toContainText('API key')
  await expect(paid.getByLabel('Allow in Auto')).toBeDisabled()
  await page.evaluate(() => { (window as any).expired = true })
  await button(page,'Refresh Codex Work').click()
  await expect(work).toContainText('Limits stale')
  await expect(work).not.toContainText('99% left')
  await expect(work.getByLabel('Allow in Auto')).toBeDisabled()
})
