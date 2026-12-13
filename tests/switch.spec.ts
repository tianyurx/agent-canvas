import { test, expect, type Page } from '@playwright/test'

type Fixture = {
  providers: string[]
  rejectOpen: boolean
  requests: { id: string; text: string }[]
}

const sourceId = 's:12345678-0000-4000-8000-000000000000'

async function mockNative(page: Page) {
  await page.clock.install()
  await page.addInitScript(({ sourceId }) => {
    const bridge = window as typeof window & {
      isTauri: boolean
      switchFixture: Fixture
      __TAURI_INTERNALS__: { invoke: (command: string, args: {id: string; text: string}) => Promise<unknown> }
    }
    const fixture = { providers: ['claude', 'codex'], rejectOpen: false, requests: [] }
    bridge.switchFixture = fixture
    bridge.isTauri = true
    bridge.__TAURI_INTERNALS__ = {
      async invoke(command, args) {
        if (command === 'snapshot') return {
          agents: fixture.providers.map((provider, index) => ({
            id: index ? 's:12345678-0000-4000-8000-000000000001' : sourceId,
            space: 'w1', provider, kind: 'session', title: index ? 'Other chat' : 'Original chat',
            status: 'idle', updated: 1, history: false, parent: null, model: '', linked: true, context: null, total: null, sid: '',
          })),
          spaces: [{id: 'w1', name: 'sample', project: 'Demo', branch: 'main', source: 'conductor'}],
          scanned: Date.now(), relations: [], warning: null,
        }
        if (command === 'detail') return {events: [], before: null, source: 'fixture', output: null, warning: null}
        if (command === 'handoff') {
          bridge.switchFixture.requests.push(args)
          if (fixture.rejectOpen) throw new Error('Could not open the original chat.')
          return 'Requested the original chat.'
        }
        throw new Error('Unexpected command ' + command)
      },
    }
  }, { sourceId })
  await page.goto('/')
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: 'Original chat' }).click()
  await page.getByRole('button', { name: 'Hand off', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Draft handoff' })
  await modal.getByRole('button', { name: 'Same chat', exact: true }).click()
  return modal
}

async function pollProviders(page: Page, providers: string[]) {
  await page.evaluate((values) => {
    (window as typeof window & { switchFixture: Fixture }).switchFixture.providers = values
  }, providers)
  await page.clock.fastForward(5_100)
}

test('same-chat preview is local and keeps the alternative draft intact', async ({ page }) => {
  await page.setViewportSize({ width: 970, height: 640 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Hand off', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Draft handoff' })
  await expect(modal.getByRole('button', { name: 'Another chat', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await modal.getByRole('radio', { name: /Design release exports/ }).check()
  await modal.getByLabel('Next action').fill('Keep this handoff draft')
  await modal.getByRole('button', { name: 'Same chat', exact: true }).click()
  await expect(modal.getByText('Simulated provider change')).toHaveCount(0)
  await expect(modal.getByLabel('Handoff brief')).toHaveCount(0)
  await expect(modal).not.toContainText('[UAC:')
  const simulate = modal.getByRole('button', { name: 'Simulate provider switch' })
  await expect(simulate).toBeInViewport()
  await simulate.click()
  await expect(modal.getByRole('status')).toContainText('Simulated provider change')
  await expect(modal.getByRole('status')).toContainText('Claude → Codex')
  await expect(page.getByTestId('graph-handoff')).toHaveCount(0)
  await modal.getByRole('button', { name: 'Another chat', exact: true }).click()
  await expect(modal.getByRole('radio', { name: /Design release exports/ })).toBeChecked()
  await expect(modal.getByLabel('Next action')).toHaveValue('Keep this handoff draft')
  await page.keyboard.press('Escape')
  await expect(page.locator('.summary-eyebrow')).toContainText('Claude')
})

test('same-chat native flow observes provider metadata for the activated session only', async ({ page }) => {
  const modal = await mockNative(page)
  const opener = modal.getByRole('button', { name: 'Open this chat in Conductor' })
  await pollProviders(page, ['codex', 'codex'])
  await expect(modal.getByText(/Choose Claude from the model picker/)).toBeVisible()
  await expect(modal.getByRole('status')).toHaveCount(0)
  await opener.click()
  await expect(modal.getByRole('status')).toContainText('Watching this chat')

  await pollProviders(page, ['codex', 'claude'])
  await expect(modal.getByRole('status')).toContainText('Watching this chat')
  await pollProviders(page, ['claude', 'claude'])
  await expect(modal.getByRole('status')).toContainText('Provider change observed')
  await expect(modal.getByRole('status')).toContainText('Codex → Claude · Conductor provider metadata')

  const requests = await page.evaluate(() => (window as typeof window & { switchFixture: Fixture }).switchFixture.requests)
  expect(requests).toEqual([{ id: sourceId, text: '' }])
  await expect(page.getByTestId('graph-handoff')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('canvas.conductor.handoffs.v1'))).toBeNull()
})

test('opening failure keeps the modal retryable and leaves observation inactive', async ({ page }) => {
  const modal = await mockNative(page)
  const opener = modal.getByRole('button', { name: 'Open this chat in Conductor' })
  await page.evaluate(() => { (window as typeof window & { switchFixture: Fixture }).switchFixture.rejectOpen = true })
  await opener.click()
  await expect(modal).toBeVisible()
  await expect(modal.getByRole('alert')).toHaveText('Could not open the original chat.')
  await expect(opener).toBeEnabled()
  await pollProviders(page, ['codex', 'codex'])
  await expect(modal.getByRole('status')).toHaveCount(0)
  await page.evaluate(() => { (window as typeof window & { switchFixture: Fixture }).switchFixture.rejectOpen = false })
  await opener.click()
  await expect(modal.getByRole('status')).toContainText('Watching this chat')
  await expect(modal.getByRole('alert')).toHaveCount(0)
})
