import { test, expect, type Page, type Locator } from '@playwright/test'

const button = (loc: Page | Locator, name: string) => loc.getByRole('button', { name, exact: true })

async function accounts(page: Page) {
  await page.setViewportSize({width:970,height:640})
  await page.goto('/')
  await button(page,'Settings').click()
  await button(page,'Accounts & usage').click()
  return page.getByRole('region',{ name:'Codex account' })
}
async function native(page: Page) {
  await page.addInitScript(() => {
    const w = window as any
    // Isolate manual actions from the recurring startup inventory.
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    w.isTauri = true
    w.calls = []
    w.__TAURI_INTERNALS__ = {invoke: async (name: string, args: any) => {
      if(name==='workflow_library')return null // Canvas reads only its own folder here.
      if (name === 'pending_questions') return []
      if (name === 'snapshot') return { agents:[], spaces:[], relations:[], scanned:1, warning:null }
      w.calls.push({name, args})
      if (name === 'runtime_detect') return ['codex','claude']
      if (name === 'provider_status') return 'signed-out'
      if (name === 'provider_login') return new Promise((resolve,reject) => { w.finish = resolve; w.cancel = reject })
      if (name === 'provider_cancel') return w.cancel('private test token')
      if (name === 'codex_routing_info') return {
        models:[{id:'gpt-5.4',default:true,efforts:['low','medium','high']},{id:'gpt-5.4-mini',default:false,efforts:['low','medium']}],
        windows:[{usedPercent:w.exhausted ? 100 : 75,durationMins:300,resetsAt:null}]}
      if (name === 'runtime_turn') return {text:'Fixture reply',input:1200,output:80,cached:400,cacheWrite:null,costUsd:null,model:null,effort:null}
      throw Error('Unexpected IPC')
    }}
  })
}
const calls = (page:Page) => page.evaluate(() => (window as any).calls)

test('native sign-in is explicit, cancelable and never exposes an auth error payload', async ({ page }) => {
  await native(page)
  const card = await accounts(page)
  await expect(button(card,'Check status')).toBeEnabled()
  expect((await calls(page)).map((x:any)=>x.name)).toEqual(['runtime_detect'])
  await expect(button(card,'Sign in')).toBeDisabled()
  await button(card,'Check status').click()
  await button(card,'Sign in').click()
  await expect(button(card,'Sign in')).toBeDisabled()
  await button(card,'Cancel sign-in').click()
  await expect(card).toContainText('Sign-in remains unconfirmed')
  await expect(page.locator('body')).not.toContainText('private test token')
  await button(card,'Check status').click()
  await button(card,'Sign in').click()
  await expect(button(card,'Cancel sign-in')).toBeVisible()
  await page.evaluate(() => (window as any).finish('signed-in'))
  await expect(card).toContainText('Signed in')
  await expect(button(card,'Sign in')).toBeDisabled()
  const claude = page.getByRole('region',{name:'Claude Code account'})
  await button(claude,'Check status').click()
  await button(claude,'Sign in').click()
  await button(page,'Close connections').click()
  await expect.poll(async () => (await calls(page)).at(-1)).toEqual({name:'provider_cancel',args:{harness:'claude'}})
})

test('explicit catalog read, bilingual preview, requested model, effort, usage and exhausted quota', async ({ page }) => {
  await native(page)
  await accounts(page)
  await button(page,'Read models & limits').click()
  await expect(page.getByText('75% used')).toBeInViewport()
  await button(page,'New agent').click()
  await page.getByLabel('Auto-select model and effort').check()
  await button(page,'Create managed agent').click()
  const input = page.getByLabel('Managed agent message')
  await input.fill('Fix a typo')
  const route = page.locator('.route-choice')
  await expect(route).toContainText('gpt-5.4-mini · low')
  await page.getByLabel('Routing preference').selectOption('standard')
  await expect(route).toContainText('gpt-5.4 · medium')
  await page.getByLabel('Routing preference').selectOption('auto')
  await input.fill('分析鉴权并发死锁与回滚')
  await expect(route).toContainText('gpt-5.4 · high')
  expect((await calls(page)).map((x:any)=>x.name)).toEqual(['runtime_detect','codex_routing_info'])
  await button(page,'Start').click()
  await expect(page.getByText('Fixture reply')).toBeVisible()
  expect((await calls(page)).at(-1).args.request).toMatchObject({harness:'codex',model:'gpt-5.4',effort:'high',prompt:'分析鉴权并发死锁与回滚'})
  await page.locator('.turn-usage summary').click()
  await expect(page.locator('.turn-usage')).toContainText('$0.0033')
  await input.fill('Keep this draft')
  await expect(route).toContainText('Pinned')
  await page.evaluate(() => { (window as any).exhausted = true })
  await button(page,'Settings').click()
  await button(page,'Accounts & usage').click()
  await button(page,'Read models & limits').click()
  await expect(page.getByText('100% used')).toBeVisible()
  await button(page,'Close connections').click()
  await expect(button(page,'Send')).toBeDisabled()
  await expect(input).toHaveValue('Keep this draft')
  await expect(route).toContainText('limit reached')
})

test('offline demo reads only simulated data and keeps the agent setup while changing tabs',async ({ page }) => {
  await accounts(page)
  await button(page,'New agent').click()
  await page.getByLabel('Auto-select model and effort').check()
  await expect(button(page,'Create managed agent')).toBeDisabled()
  await page.locator('.route-link').click()
  await button(page,'Read models & limits').click()
  await expect(page.getByText('24% used')).toBeVisible()
  await button(page,'New agent').click()
  await button(page,'Create managed agent').click()
  await page.getByLabel('Managed agent message').fill('Fix a typo')
  await expect(page.locator('.route-choice')).toContainText('gpt-5.4-mini · low')
  await button(page,'Start').click()
  await expect(page.locator('.turn-usage summary')).toContainText('Simulated usage')
})
