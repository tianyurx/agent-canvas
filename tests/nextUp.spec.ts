import { expect, test, type Page } from '@playwright/test'

const panel = (page: Page) => page.getByRole('dialog', { name: 'Next up' })
const open = (page: Page) => page.getByRole('button', { name: 'Next up', exact: true }).click()
const prepare = (page: Page) => panel(page).getByRole('button', { name: 'Prepare assignment' }).click()
const message = (page: Page) => panel(page).getByLabel('Assignment message')
const assign = (page: Page) => panel(page).getByRole('button', { name: 'Assign to new agent' })
const source = (page: Page, name: string) => panel(page).locator('.nu-list').getByText(name, { exact: true })
const orbit = 'Design release exports'
const signal = 'Review release checklist'
const code = 'Implement a function to parse CSV files'

test('Next up finds waiting parents and finished children outside the canvas search', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Search workspaces or sessions').fill('Build the session canvas')
  await open(page)
  const view = panel(page)
  await expect(view.locator('.nu-detail h2')).toHaveText(orbit)
  await expect(view.locator('.nu-reason')).toContainText('2 subagents are marked done')
  await prepare(page)
  await expect(message(page)).toHaveValue(/Design release exports/)
  await expect(source(page, signal)).toBeVisible()
  await view.getByLabel('Task scope').selectOption('s:orbit')
  await expect(view.locator('.nu-row')).toHaveCount(3)
  await expect(source(page, signal)).toHaveCount(0)
  await view.getByRole('button', { name: /^Done / }).click()
  await expect(view.locator('.nu-row')).toHaveCount(2)
  await expect(view.locator('.nu-info')).toBeVisible()
  await expect(message(page)).toHaveCount(0)
})

test('active tasks stay read-only and a recent standalone session needs an explicit check', async ({ page }) => {
  await page.goto('/#next')
  const view = panel(page)
  await source(page, 'Build the session canvas').click()
  await expect(view.locator('.nu-reason')).toContainText('work in progress')
  await expect(assign(page)).toHaveCount(0)
  const include = view.getByRole('button', { name: 'Include standalone sessions' })
  if (await include.isVisible()) await include.click()
  await source(page, 'Evaluate build caching').click()
  await prepare(page)
  const check = view.getByRole('checkbox', { name: /original session is inactive/ })
  await expect(assign(page)).toBeDisabled()
  await check.check()
  await expect(assign(page)).toBeEnabled()
  await source(page, 'Fix keyboard navigation').click()
  await prepare(page)
  await expect(check).not.toBeChecked()
  await expect(assign(page)).toBeDisabled()
})

test('hide survives a rescan with the same evidence and can be undone', async ({ page }) => {
  await page.goto('/#next')
  const view = panel(page)
  await expect(view.locator('.nu-detail h2')).toHaveText(orbit)
  await view.getByRole('button', { name: 'Hide suggestion' }).click()
  await view.getByRole('button', { name: 'Refresh tasks' }).click()
  await expect(view.getByRole('button', { name: 'Refresh tasks' })).toBeEnabled()
  await expect(source(page, orbit)).toHaveCount(0)
  await expect(view.locator('.nu-detail h2')).toHaveText(signal)
  await view.getByRole('button', { name: 'Show hidden · 1' }).click()
  await expect(source(page, orbit)).toBeVisible()
})

test('one approved assignment links the managed reply to its source for review', async ({ page }) => {
  await page.goto('/#next')
  await prepare(page)
  await message(page).fill(code)
  await assign(page).click()
  await expect(panel(page)).toHaveCount(0)
  await expect(page.getByText('Demo reply · ' + code, { exact: true })).toBeVisible()
  const edge = page.locator('[data-relation-kind="forward"][data-relation-source="agent:orbit-main"]')
  await expect(edge).toBeVisible()
  await open(page)
  await source(page, orbit).click()
  await expect(panel(page).locator('.nu-reason')).toContainText('Review the reply')
  await expect(message(page)).toHaveCount(0)
  const receipt = panel(page).locator('.nu-reply')
  await expect(receipt).toContainText('Replied')
  await receipt.click()
  await expect(page.getByText('Demo reply · ' + code, { exact: true })).toBeVisible()
})

test('an existing recipient can take a second task without creating another agent', async ({ page }) => {
  await page.goto('/#next')
  await prepare(page)
  await message(page).fill(code)
  await assign(page).click()
  await expect(page.getByText('Demo reply · ' + code, { exact: true })).toBeVisible()
  await open(page)
  await source(page, signal).click()
  await prepare(page)
  const destination = panel(page).getByLabel('Assignment destination')
  await destination.selectOption({ index: 1 })
  await message(page).fill('List release blockers')
  await panel(page).getByRole('button', { name: 'Assign to selected agent' }).click()
  await expect(page.getByText('Demo reply · List release blockers', { exact: true })).toBeVisible()
  await open(page)
  await expect(panel(page).locator('.nu-row strong').filter({ hasText: 'Review child results · ' + orbit })).toHaveCount(1)
  await source(page, signal).click()
  await expect(panel(page).locator('.nu-reply')).toContainText('Replied')
})

type Trace = { change: 'identity' | 'working' | null; turns: { prompt:string; history:unknown[] }[] }
const trace = (page:Page):Promise<Trace> => page.evaluate(() => (window as any).nextTrace)

async function nativeAssignment(page: Page) {
  await page.addInitScript(() => {
    const w = window as any
    w.isTauri = true
    const log: Trace = w.nextTrace = { change: null, turns: [] }
    const updated = Date.now() - 300_000
    w.__TAURI_INTERNALS__ = { async invoke(name: string, args: any) {
      if (name === 'snapshot') return {
        spaces: [{ id: 'work', name: 'Release', project: 'Export', branch: 'demo', source: 'Conductor' }],
        agents: [{ id: 's:12345678-0000-4000-8000-000000000001', space: 'work', parent: null, kind: 'session',
          title: 'Check release exports', sid: log.change === 'identity' ? 'replacement' : 'stable-session',
          status: log.change === 'working' ? 'working' : 'idle', updated, linked: true, history: false,
          provider: 'Codex', model: 'gpt-5.4', total: null, context: null, routeRevision: '1'.repeat(64) }],
        scanned: Date.now(), relations: [], warning: null,
      }
      if (name === 'runtime_detect') return ['codex']
      if (name === 'connector_status') return { state: 'signed-in', method: 'account' }
      if (name === 'codex_routing_info') return {
        models: [{ id: 'gpt-5.4', default: true, efforts: ['low', 'medium', 'high'] }],
        windows: [{ usedPercent: 40, durationMins: 300, resetsAt: null }],
      }
      if (name === 'runtime_turn') {
        log.turns.push(args.request)
        return { text: 'Synthetic assignment reply', model: args.request.model, effort: args.request.effort,
          input: 75, output: 11, cached: 0, cacheWrite: 0, costUsd: null }
      }
      throw Error('Unexpected IPC')
    } }
  })
  await page.goto('/')
  await open(page)
  await prepare(page)
  await message(page).fill(code)
  await panel(page).getByRole('button', { name: 'Check available models' }).click()
  await expect(assign(page)).toBeEnabled()
  expect((await trace(page)).turns).toHaveLength(0)
}

for (const mode of ['identity','working'] as const) {
  test('final source check blocks assignment on a change to ' + mode, async ({ page }) => {
    await nativeAssignment(page)
    // Change the next snapshot synchronously with approval, before the verification read.
    await assign(page).evaluate((button, change) => {
      ;(window as any).nextTrace.change = change
      ;(button as HTMLButtonElement).click()
    }, mode)
    const view = panel(page)
    await expect(view.getByRole('alert')).toContainText('New activity changed this suggestion')
    await expect(assign(page)).toHaveCount(0)
    await view.getByRole('button', { name: 'Review latest status' }).click()
    if (mode === 'working') await expect(view.locator('.nu-info')).toBeVisible()
    else { await prepare(page); await expect(message(page)).not.toHaveValue(code) }
    expect((await trace(page)).turns).toHaveLength(0)
  })
}

test('double approval sends only the reviewed text once, without conversation history', async ({ page }) => {
  await nativeAssignment(page)
  await assign(page).evaluate(node => {
    const button = node as HTMLButtonElement
    button.click()
    button.click()
  })
  await expect(page.getByText('Synthetic assignment reply', { exact: true })).toBeVisible()
  expect((await trace(page)).turns).toEqual([expect.objectContaining({ prompt: code, history: [] })])
})
