import { test, expect } from '@playwright/test'

test('a reviewed handoff follows the pair across workspaces without changing observed traffic', async ({ page }) => {
  await page.goto('/')
  await page.locator('.sidebar .space-button').filter({hasText: /atlas/i}).click()
  await page.locator('#draft-text').fill('Original private draft')
  await page.getByRole('button', { name: 'Hand off', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Draft handoff' })
  await expect(modal).toBeVisible()
  await expect(modal.getByRole('radio')).toHaveCount(2)
  const submit = modal.getByRole('button', { name: 'Simulate handoff' })
  await expect(submit).toBeDisabled()
  const brief = modal.getByLabel('Handoff brief')
  await expect(brief).not.toHaveValue(/Original private draft|Recent excerpt/)
  await modal.getByLabel('Search target sessions').fill('orbit codex')
  await modal.getByRole('radio', { name: /Design release exports/ }).check()
  await modal.getByLabel('Task goal').fill('Verify the release')
  await modal.getByLabel('Next action').fill('Run the integration tests')
  await modal.getByRole('button', { name: 'Add recent excerpt' }).click()
  await expect(brief).toHaveValue(/Recent excerpt[\s\S]*Make recent tool activity/)
  await modal.getByRole('button', { name: 'Remove excerpt' }).click()
  await expect(brief).not.toHaveValue(/Recent excerpt/)
  await expect(brief).toHaveValue(/Run the integration tests/)
  await submit.click()
  await expect(page.locator('h1')).toHaveText('All workspaces')
  const arrow = page.getByTestId('graph-handoff')
  await expect(arrow).toHaveText('Draft')
  await expect(arrow).toHaveAttribute('data-handoff-target', 'orbit-main')
  await expect(page.locator('.canvas-card--selected')).toHaveCount(2)
  await page.getByRole('button', { name: 'Simulate post' }).click()
  await expect(arrow).toHaveText('Posted')
  await page.getByRole('button', { name: 'Simulate reply' }).click()
  await expect(arrow).toHaveText('Reply')
  await page.getByRole('button', { name: 'All handoffs' }).click()
  await page.locator('.relay-row').click()
  await page.locator('.relay-end').first().click()
  await expect(page.locator('#draft-text')).toHaveValue('Original private draft')
  await page.getByRole('button', { name: 'Show workspace map' }).click()
  await expect(arrow).toHaveCount(0)
  await expect(page.locator('.canvas-counts')).toContainText('4 messages')
  await page.getByRole('button',{name:'Handoffs',exact:true}).click()
  await page.locator('.relay-row').click()
  await page.getByRole('button', { name: 'Remove from history' }).click()
  await page.getByRole('button', { name: 'Remove record' }).click()
  await expect(arrow).toHaveCount(0)
  await expect(page.locator('.relay-row')).toHaveCount(0)
})

test('minimum window excludes invalid routes and preserves the original chat on cancel', async ({page}) => {
  await page.setViewportSize({ width:970, height:640 })
  await page.goto('/')
  await page.locator('.filter-button').click()
  await page.getByLabel('Standalone sessions').check()
  await page.getByLabel('Archived sessions').check()
  await page.keyboard.press('Escape')
  await page.locator('.relay-create').click()
  await expect(page.getByRole('radio')).toHaveCount(2)
  await expect(page.getByRole('button',{name:'Simulate handoff'})).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.summary-title h2')).toHaveText('Build the session canvas')
  await expect(page.getByTestId('graph-handoff')).toHaveCount(0)
})

test('mock native bridge rechecks target, sends a unique suffix and retains no chat text across reload', async ({page}) => {
  // This isolated browser test never calls a real clipboard, native session or agent.
  await page.addInitScript(() => {
    const w = window as any
    w.isTauri = true
    const agents = ['Alpha','Beta'].map((title,i) => ({
      id:'s:12345678-0000-4000-8000-00000000000'+i,space:'ws',provider:'Claude',kind:'session',title,routeRevision:(i?'b':'a').repeat(64),
      status:'idle',updated:1,history:false,parent:null,model:'test',linked:true,context:null,total:null,sid:''
    }))
    w.__TAURI_INTERNALS__ = { invoke: async (cmd:string,args:any) => {
      if (cmd==='snapshot') return {agents,spaces:[{id:'ws',name:'sample',project:'demo',branch:'topic',source:'conductor'}],scanned: Date.now(),relations:[],warning:null}
      if (cmd==='detail') return { events:[], before:null, source:'fixture', output:null, warning:null }
      if (cmd==='prepare_handoff') {
        if (!w.attempt) { w.attempt=true; throw new Error('Target no longer open') }
        w.draft=args
        return {opened:true}
      }
      if (cmd==='handoff_status') return args.items.map((x:any)=>({token:x.token,posted:Date.now(),replied:null}))
      throw new Error('unexpected command: '+cmd)
    }}
  })
  await page.goto('/')
  await page.locator('.canvas-card[data-kind="session"]').filter({hasText:'Alpha'}).click()
  await page.locator('.relay-create').click()
  await page.getByRole('radio',{name:/Beta/}).check()
  await page.getByLabel('Next action').fill('PRIVATE TASK')
  const submit = page.getByRole('button',{name:'Copy and open target'})
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('Target no longer open')
  await expect(page.getByTestId('graph-handoff')).toHaveCount(0)
  await submit.click()
  await expect(page.getByTestId('graph-handoff')).toHaveText('Posted')
  const data = await page.evaluate(()=>(window as any).draft)
  expect(data.sourceRevision).toBe('a'.repeat(64))
  expect(data.targetRevision).toBe('b'.repeat(64))
  expect(data.target).toMatch(/000001$/)
  expect(data.source).not.toBe(data.target)
  expect(data.text).toContain('PRIVATE TASK')
  expect(data.text.endsWith('[UAC:'+data.token+']')).toBeTruthy()
  const saved = await page.evaluate(()=>localStorage.getItem('canvas.conductor.handoffs.v1'))
  expect(saved).toContain(data.token)
  expect(saved).not.toMatch(/PRIVATE TASK|Alpha|Beta/)
  await page.reload()
  await expect(page.getByTestId('graph-handoff')).toHaveText('Posted')
  await page.getByTestId('graph-handoff').click()
  await expect(page.locator('.relay-steps')).toContainText('Posted in target')
  await expect(page.getByRole('button',{name:'Simulate reply'})).toHaveCount(0)
})
