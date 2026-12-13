import { test, expect, type Page } from '@playwright/test'

const key = 'canvas.conductor.handoff-preferences.v1'
const review = 'I reviewed the destination and want to import the full transcript'
const remember = 'Remember my approval for this Codex home on this device'
const chatId = 's:42345678-0000-4000-8000-000000000000'

async function openComposer(page: Page) {
  await page.getByRole('button', { name: 'Hand off', exact: true }).click()
  return page.getByRole('dialog', { name: 'Draft handoff' })
}

async function mockNative(page: Page) {
  await page.addInitScript(({ chatId }) => {
    const bridge = window as typeof window & {
      isTauri: boolean; importRequests: Record<string, unknown>[]
      __TAURI_INTERNALS__: { invoke: (command: string, args: Record<string, unknown>) => Promise<unknown> }
    }
    bridge.isTauri = true
    bridge.importRequests = []
    bridge.__TAURI_INTERNALS__ = {
      async invoke(command, args) {
        if (command === 'snapshot') return {
          agents: [{ id: chatId, space: 'ws', provider: 'claude', kind: 'session', title: 'Preference source',
            status: 'idle', updated: 1, history: false, parent: null, model: '', linked: true, context: null, total: null, sid: '' }],
          spaces: [{id: 'ws', name: 'fixture', project: 'Preferences', branch: 'main', source: 'conductor'}],
          scanned: Date.now(), relations: [], warning: null,
        }
        if (command === 'detail') return { events: [], before: null, source: 'fixture', output: null, warning: null }
        const home = sessionStorage.getItem('import-test-home') ?? '/fixture/codex-home'
        if (command === 'codex_import_preview') return {workspace: '/fixture/workspace', home, bytes: 2048, revision: home + '-rev'}
        if (command === 'codex_import') {
          bridge.importRequests.push(args)
          if (args.id !== chatId || args.revision !== home + '-rev') throw new Error('Destination review is stale')
          if (sessionStorage.getItem('fail-import')) throw new Error('Could not import')
          return 'e834c61d-a8eb-4450-b273-b3e1671c614b'
        }
        throw new Error('Unexpected command ' + command)
      },
    }
  }, { chatId })
  await page.goto('/')
}

async function showNativeComposer(page: Page) {
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: 'Preference source' }).click()
  return openComposer(page)
}

test('first-run preferences are optional and demo defaults live only for the current page', async ({ page }) => {
  await page.setViewportSize({ width: 970, height: 640 })
  await page.goto('/')
  const modal = await openComposer(page)
  await expect(modal.getByRole('button', { name: 'Simulate handoff' })).toBeInViewport()
  await expect(modal.getByLabel('Handoff brief')).not.toHaveValue(/Recent excerpt/)
  const firstRun = modal.getByRole('button', { name: 'Use recommended defaults' })
  await firstRun.click()
  await expect(firstRun).toHaveCount(0)
  await modal.getByRole('button', { name: 'Handoff preferences', exact: true }).click()
  await modal.getByLabel('Default route').selectOption('same')
  await modal.getByRole('checkbox', { name: 'Include recent excerpt in new handoff briefs' }).check()
  await modal.getByRole('button', { name: 'Save preferences' }).click()
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click()
  await openComposer(page)
  await expect(firstRun).toHaveCount(0)
  await expect(modal.getByRole('button', { name: 'Same chat', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await modal.getByRole('button', { name: 'Another chat', exact: true }).click()
  await expect(modal.getByLabel('Handoff brief')).toHaveValue(/Recent excerpt/)
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBeNull()
  await page.reload()
  await openComposer(page)
  await expect(firstRun).toBeVisible()
  await expect(modal.getByLabel('Handoff brief')).not.toHaveValue(/Recent excerpt/)
})

test('only Claudes use the Codex CLI default and default route changes keep other drafts', async ({ page }) => {
  await page.goto('/')
  const modal = await openComposer(page)
  await modal.getByRole('button', { name: 'Customize', exact: true }).click()
  await modal.getByLabel('Default route').selectOption('import')
  await modal.getByRole('button', { name: 'Save preferences' }).click()
  await expect(modal.getByRole('button', { name: 'Codex CLI', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(modal.getByRole('button', { name: 'Simulate import' })).toBeDisabled()
  await modal.getByRole('button', { name: 'Another chat', exact: true }).click()
  await modal.getByLabel('Next action').fill('Draft remains in this dialog')
  await modal.getByRole('button', { name: 'Codex CLI', exact: true }).click()
  await modal.getByRole('button', { name: 'Another chat', exact: true }).click()
  await expect(modal.getByLabel('Next action')).toHaveValue('Draft remains in this dialog')
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.locator('.sidebar .space-button').filter({ hasText: 'orbit' }).click()
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: 'Design release exports' }).click()
  await openComposer(page)
  await expect(modal.getByRole('button', { name: 'Another chat', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(modal.getByRole('button', { name: 'Codex CLI', exact: true })).toHaveCount(0)
})

test('native home approval persists only after a successful import and can be revoked', async ({ page }) => {
  await mockNative(page)
  const modal = await showNativeComposer(page)
  await modal.getByRole('button', { name: 'Customize', exact: true }).click()
  await modal.getByLabel('Default route').selectOption('import')
  await modal.getByRole('button', { name: 'Save preferences' }).click()
  const submit = modal.getByRole('button', { name: 'Import into Codex' })
  await expect(submit).toBeDisabled()
  await modal.getByRole('checkbox', { name: review }).check()
  await modal.getByRole('checkbox', { name: remember }).check()
  await page.evaluate(() => sessionStorage.setItem('fail-import', 'yes'))
  await submit.click()
  await expect(modal.getByRole('alert')).toHaveText('Could not import')
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).approvedHome, key)).toBe('')
  await page.evaluate(() => sessionStorage.removeItem('fail-import'))
  await modal.getByRole('button', { name: 'Review import again' }).click()
  await modal.getByRole('checkbox', { name: review }).check()
  await modal.getByRole('checkbox', { name: remember }).check()
  await submit.click()
  await expect(modal.getByRole('status')).toContainText('Codex session imported')
  const stored = await page.evaluate((key) => localStorage.getItem(key), key)
  expect(stored).toContain('/fixture/codex-home')
  expect(stored).not.toContain(chatId)
  expect(stored).not.toContain('Preference source')

  await page.reload()
  await showNativeComposer(page)
  await expect(modal.getByText('Saved approval for this Codex home.')).toBeVisible()
  await expect(submit).toBeEnabled()
  expect(await page.evaluate(() => (window as any).importRequests)).toEqual([])
  await page.evaluate(() => sessionStorage.setItem('import-test-home', '/other/codex-home'))
  await modal.getByRole('button', { name: 'Another chat', exact: true }).click()
  await modal.getByRole('button', { name: 'Codex CLI', exact: true }).click()
  await expect(modal.getByRole('checkbox', { name: review })).not.toBeChecked()
  await expect(submit).toBeDisabled()

  await page.evaluate(() => sessionStorage.removeItem('import-test-home'))
  await modal.getByRole('button', { name: 'Another chat', exact: true }).click()
  await modal.getByRole('button', { name: 'Codex CLI', exact: true }).click()
  await expect(submit).toBeEnabled()
  await modal.getByRole('button', { name: 'Forget saved import approval' }).click()
  await expect(modal.getByRole('checkbox', { name: review })).not.toBeChecked()
  await expect(submit).toBeDisabled()
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).approvedHome, key)).toBe('')
})
