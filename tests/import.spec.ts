import { test, expect, type Page } from '@playwright/test'

type Request = { command: string; args: Record<string, unknown> }
type Fixture = { requests: Request[]; previewError: string; importError: string; complete?: () => void }

const id = 's:12345678-0000-4000-8000-000000000000'
const session = 'e834c61d-a8eb-4450-b273-b3e1671c614b'
const reviewLabel = 'I reviewed the destination and want to import the full transcript'

async function nativeComposer(page: Page, overrides: { previewError?: string; importError?: string } = {}) {
  await page.addInitScript(({ id, session, overrides }) => {
    const windowBridge = window as typeof window & {
      isTauri: boolean
      importFixture: Fixture
      __TAURI_INTERNALS__: { invoke: (command: string, args: Record<string, unknown>) => Promise<unknown> }
    }
    const fixture: Fixture = { requests: [], previewError: '', importError: '', ...overrides }
    // Import must still require review with background checks disabled.
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    windowBridge.isTauri = true
    windowBridge.importFixture = fixture
    windowBridge.__TAURI_INTERNALS__ = {
      async invoke(command, args) {
        if (command === 'pending_questions') return []
        if (command === 'snapshot') return {
          agents: [{ id, space: 'w1', provider: 'claude', kind: 'session', title: 'Import fixture', status: 'idle',
            updated: 1, history: false, parent: null, model: '', linked: true, context: null, total: null, sid: '' }],
          spaces: [{ id: 'w1', name: 'fixture', project: 'Import', branch: 'main', source: 'conductor' }],
          scanned: Date.now(), relations: [], warning: null,
        }
        if (command === 'detail') return { events: [], before: null, source: 'fixture', output: null, warning: null }
        fixture.requests.push({ command, args })
        if (command === 'codex_import_preview') {
          if (fixture.previewError) throw new Error(fixture.previewError)
          return { workspace: '/fixture/workspace', home: '/fixture/codex-home', bytes: 2048, revision: 'fixture-revision',
            checkout:{branch:null,commit:'8a0f7c2effdf6915aef153e550bde15512bc34d9',index:false} }
        }
        if (command === 'codex_import') {
          if (fixture.importError) throw new Error(fixture.importError)
          return new Promise<string>((resolve) => { fixture.complete = () => resolve(session) })
        }
        throw new Error('Unexpected command ' + command)
      },
    }
  }, { id, session, overrides })
  await page.goto('/')
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: 'Import fixture' }).click()
  await page.getByRole('button', { name: 'Hand off', exact: true }).click()
  return page.getByRole('dialog', { name: 'Draft handoff' })
}

const requests = (page: Page) => page.evaluate(() =>
  (window as typeof window & { importFixture: Fixture }).importFixture.requests)

test('browser import is explicitly simulated for Claude and unavailable for Codex', async ({ page }) => {
  await page.setViewportSize({ width: 970, height: 640 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Hand off', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Draft handoff' })
  await modal.getByRole('button', { name: 'Codex CLI', exact: true }).click()
  await expect(modal).toContainText('Demo mode uses a sample transcript')
  await expect(modal).toContainText('Codex home')
  await expect(modal).toContainText('32,768 bytes')
  const simulate = modal.getByRole('button', { name: 'Simulate import' })
  await expect(simulate).toBeDisabled()
  await modal.getByRole('checkbox', { name: reviewLabel }).check()
  await expect(simulate).toBeInViewport()
  await simulate.click()
  await expect(modal.getByRole('status')).toContainText('Simulated Codex import')
  await expect(modal.getByLabel('Codex resume command')).toContainText('codex resume ')
  await modal.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.getByTestId('graph-handoff')).toHaveCount(0)

  await page.locator('.sidebar .space-button').filter({ hasText: 'orbit' }).click()
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: 'Design release exports' }).click()
  await page.getByRole('button', { name: 'Hand off', exact: true }).click()
  await expect(modal.getByRole('button', { name: 'Codex CLI', exact: true })).toHaveCount(0)
})

test('native import requires explicit review, uses the preview revision and locks while writing', async ({ page }) => {
  const modal = await nativeComposer(page)
  expect(await requests(page)).toEqual([])
  await modal.getByRole('button', { name: 'Codex CLI', exact: true }).click()
  await expect(modal).toContainText('/fixture/workspace')
  await expect(modal).toContainText('/fixture/codex-home')
  await expect(modal.locator('.checkout-details')).toContainText('Detached HEAD · 8a0f7c2effdf · No index')
  await expect(modal).toContainText('Check unstaged changes and untracked files separately')
  await expect(modal).toContainText('2,048 bytes')
  expect(await requests(page)).toEqual([{ command: 'codex_import_preview', args: { id } }])
  const submit = modal.getByRole('button', { name: 'Import into Codex' })
  await expect(submit).toBeDisabled()
  await modal.getByRole('checkbox', { name: reviewLabel }).check()
  await submit.click()
  await expect(modal.getByRole('button', { name: 'Importing…' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(modal).toBeVisible()
  expect(await requests(page)).toEqual([
    { command: 'codex_import_preview', args: { id } },
    { command: 'codex_import', args: { id, revision: 'fixture-revision' } },
  ])
  await page.evaluate(() => (window as typeof window & { importFixture: Fixture }).importFixture.complete?.())
  await expect(modal.getByRole('status')).toContainText('Codex session imported')
  await expect(modal.getByLabel('Codex resume command')).toHaveText('codex resume ' + session)
  await expect(modal).toContainText('Enable Standalone sessions in Filter')
  await expect(page.getByTestId('graph-handoff')).toHaveCount(0)
})

test('native preview and revision errors require a fresh explicit review', async ({ page }) => {
  const modal = await nativeComposer(page, { previewError: 'Wait until this Claude session is idle.', importError: 'The transcript changed. Review it again.' })
  await modal.getByRole('button', { name: 'Codex CLI', exact: true }).click()
  await expect(modal.getByRole('alert')).toHaveText('Wait until this Claude session is idle.')
  await expect(modal.getByRole('button', { name: 'Import into Codex' })).toHaveCount(0)
  await page.evaluate(() => { (window as typeof window & { importFixture: Fixture }).importFixture.previewError = '' })
  await modal.getByRole('button', { name: 'Review import again' }).click()
  const review = modal.getByRole('checkbox', { name: reviewLabel })
  await expect(review).not.toBeChecked()
  await review.check()
  await modal.getByRole('button', { name: 'Import into Codex' }).click()
  await expect(modal.getByRole('alert')).toHaveText('The transcript changed. Review it again.')
  expect((await requests(page)).map((request) => request.command)).toEqual(['codex_import_preview', 'codex_import_preview', 'codex_import'])
  await modal.getByRole('button', { name: 'Review import again' }).click()
  await expect(review).not.toBeChecked()
  await expect(modal.getByRole('button', { name: 'Import into Codex' })).toBeDisabled()
})

test('reveal an imported chat with ledger evidence, separate from messages and drafts', async ({page}) => {
  await page.goto('/')
  await page.locator('.relay-create').click()
  await page.getByRole('button', {name:'Codex CLI',exact:true}).click()
  await page.getByRole('checkbox', { name: reviewLabel }).check()
  await page.getByRole('button', {name:'Simulate import'}).click()
  await page.getByRole('button', {name:'Show on canvas'}).click()
  await expect(page.locator('[data-relation-kind="import"]')).toHaveAccessibleName('Open import evidence (1)')
  await expect(page.locator('.link-evidence')).toContainText('Simulated transcript import')
  await expect(page.locator('.canvas-card--selected')).toHaveCount(2)
  await expect(page.getByTestId('graph-handoff')).toHaveCount(0)
  await page.getByRole('button', {name:'Show workspace map'}).click()
  await expect(page.locator('.canvas-counts')).toContainText('4 messages')
  await page.reload()
  await page.locator('.filter-button').click()
  await page.getByLabel('Standalone sessions').check()
  await expect(page.locator('[data-relation-kind="import"]')).toHaveCount(0)
})
