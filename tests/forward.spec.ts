import { test, expect } from '@playwright/test'
test('forward is opt-in and keeps source drafts separate from a new managed node', async ({ page }) => {
  await page.goto('/')
  await page.locator('#draft-text').fill('Do not share the current draft')
  await page.getByRole('button', { name: 'Forward', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Forward draft' })
  const message = modal.getByLabel('Message draft')
  await expect(message).toHaveValue('')
  await modal.getByRole('button', { name: 'Include latest reply' }).click()
  await expect(message).not.toHaveValue(/Do not share/)
  await message.fill('Review the changes')
  await modal.getByText('Preview', { exact: true }).click()
  await expect(modal.getByLabel('Draft preview')).toHaveText('Review the changes')
  await modal.getByRole('button', { name: 'Open draft' }).click()
  await page.getByRole('button',{name:'Create managed agent'}).click()
  await expect(page.getByLabel('Managed agent message')).toHaveValue('Review the changes')
  await expect(page.getByText('Not started',{exact:true})).toBeVisible()
  await expect(page.locator('.inspector .event')).toHaveCount(0)
  await page.getByRole('button',{name:'Start',exact:true}).click()
  await expect(page.getByText('Demo reply · Review the changes',{exact:true})).toBeVisible()
  await page.getByText('Interactions · 1', {exact:true}).click()
  await page.locator('.link-item[data-kind="forward"]').click()
  await expect(page.getByLabel('Forward history')).toContainText('Replied')
})

test('native detection does not launch a client and sends only the user-approved payload', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any
    // Isolate manual actions from the recurring startup inventory.
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    w.isTauri = true
    w.ops = []
    w.__TAURI_INTERNALS__ = { invoke: async (name:string,args:any) => {
      if(name==='workflow_library')return null // Canvas reads only its own folder here.
      if (name === 'pending_questions') return []
      if (name === 'snapshot') return { agents:[], spaces:[], relations:[], scanned:1, warning:null }
      w.ops.push({ name, args })
      if (name === 'runtime_detect') return ['codex']
      if (name === 'runtime_turn') return 'Confirmed mock reply'
      throw Error('Unexpected IPC')
    }}
  })
  await page.goto('/')
  await page.getByRole('button',{name:'Settings'}).click()
  await page.getByRole('button',{name:'Create managed agent'}).click()
  await expect(page.getByLabel('Managed agent message')).toBeVisible()
  expect(await page.evaluate(() => (window as any).ops.map((x:any)=>x.name))).toEqual(['runtime_detect'])
  await page.getByLabel('Managed agent message').fill('Approved')
  await page.getByRole('button',{name:'Start',exact:true}).click()
  await expect(page.getByText('Confirmed mock reply',{exact:true})).toBeVisible()
  const ops = await page.evaluate(() => (window as any).ops)
  expect(ops.map((x:any)=>x.name)).toEqual(['runtime_detect','runtime_turn'])
  expect(ops[1].args.request).toMatchObject({prompt:'Approved',harness:'codex',history:[]})
})
