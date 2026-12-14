import { expect, test, type Page } from '@playwright/test'

type Phase = 'waiting' | 'answered' | 'different' | 'revised' | 'failed' | 'warning' | 'orphan'
type Source = { phase: Phase; reads: number; calls: { prompt: string; history: unknown[] }[]
  hold?: boolean; release?: () => void }
declare global { interface Window { forwardSource: Source } }

async function openSource(page: Page, phase: Phase) {
  await page.clock.install()
  await page.addInitScript(initial => {
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    const source: Source = window.forwardSource = { phase: initial, reads: 0, calls: [] }
    const agent = { id: 's:11111111-1111-4111-8111-111111111111', sid: 'demo', kind: 'session',
      space: 'work', title: 'Review sign-up', provider: 'claude', model: '', updated: 12,
      parent: null, status: 'idle', history: false, linked: true, context: null, total: null }
    const event = (kind: string, at: number, text: string) => ({ kind, at, text, name: '', error: false })
    Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: {
      async invoke(command: string, args: { request: Source['calls'][number] }) {
        if (command === 'pending_questions') return []
        if (command === 'snapshot') return {
          agents: [agent], spaces: [{ id: 'work', name: 'Sign-up', branch: 'main', project: 'Example', source: 'conductor' }],
          relations: [], warning: null, scanned: Date.now(),
        }
        if (command === 'detail') {
          const phase = source.phase
          source.reads++
          if (source.hold) await new Promise<void>(resolve => { source.release = resolve })
          if (phase === 'failed') throw Error('Cannot refresh fixture')
          const events = [event('user', 1, 'Check billing'), event('assistant', 2, 'Private billing notes'),
            event('user', 3, 'Check expired links'), event('tool', 4, 'Private tool input')]
          if (phase === 'orphan') events.splice(0, events.length, event('assistant', 7, 'Unpaired reply'))
          else if (phase !== 'waiting') events.push(event('assistant', 5, 'Expired links now show a warning.'))
          if (phase === 'revised') events[4] = event('assistant', 5, 'Revised answer')
          if (phase === 'different') events.push(event('user', 6, 'Check email'), event('assistant', 7, 'New email details'))
          return { events, source: 'claude', before: null, output: null, warning: phase === 'warning' ? 'Partial page' : null }
        }
        if (command === 'runtime_detect') return ['codex']
        if (command === 'runtime_turn') {
          source.calls.push(args.request)
          return { text: 'Brief received', input: null, output: null, cached: null, cacheWrite: null, costUsd: null, model: null, effort: null }
        }
        throw Error('Unexpected IPC')
      },
    } })
  }, phase)
  await page.goto('/')
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: 'Review sign-up' }).click()
  await expect(page.locator('.event-assistant').first()).toBeVisible()
  await page.getByRole('button', { name: 'Forward', exact: true }).click()
  return page.getByRole('dialog', { name: 'Forward draft' })
}

async function refresh(page: Page, phase: Phase) {
  const count = await page.evaluate(next => {
    window.forwardSource.phase = next
    return window.forwardSource.reads
  }, phase)
  await page.clock.fastForward(5100)
  await expect.poll(() => page.evaluate(() => window.forwardSource.reads)).toBeGreaterThan(count)
}

test('an unanswered request cannot inherit the previous reply, including in the sent brief', async ({ page }) => {
  const dialog = await openSource(page, 'waiting')
  const reply = dialog.getByRole('button', { name: 'Include latest reply' })
  await expect(reply).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Include latest request' }).click()
  await expect(dialog.getByLabel('Message draft')).toHaveValue('Check expired links')
  await refresh(page, 'answered')
  await reply.click()
  const expected = 'Check expired links\n\nExpired links now show a warning.'
  await expect(dialog.getByLabel('Message draft')).toHaveValue(expected)
  await dialog.getByRole('button', { name: 'Open draft' }).click()
  const setup = page.getByRole('dialog', { name: 'Connections' })
  await setup.getByRole('combobox', { name: 'Harness', exact: true }).selectOption('codex')
  await setup.getByRole('button', { name: 'Create managed agent' }).click()
  await expect(page.getByLabel('Managed agent message')).toHaveValue(expected)
  expect(await page.evaluate(() => window.forwardSource.calls)).toEqual([])
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  await expect(page.getByText('Brief received', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.forwardSource.calls.map(({ prompt, history }) =>
    ({ prompt, history })))).toEqual([{ prompt: expected, history: [] }])
})

test('a poll cannot splice a second exchange into an edited quote', async ({ page }) => {
  const dialog = await openSource(page, 'answered')
  const editor = dialog.getByLabel('Message draft')
  await editor.fill('Check on mobile.')
  await dialog.getByRole('button', { name: 'Include latest request' }).click()
  await refresh(page, 'different')
  await expect(dialog.getByRole('button', { name: /Include latest/ })).toHaveCount(0)
  await expect(editor).toHaveValue('Check on mobile.\n\nCheck expired links')
  await expect(dialog.getByText(/source changed/i)).toBeVisible()
  await dialog.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit())
  await expect(dialog.getByLabel('Draft preview')).toHaveText('Check on mobile.\n\nCheck expired links')
  await expect(page.getByRole('dialog', { name: 'Connections' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Back to edit' }).click()
  await editor.fill('')
  await dialog.getByRole('button', { name: 'Include latest reply' }).click()
  await expect(editor).toHaveValue('New email details')
  expect(await page.evaluate(() => window.forwardSource.calls)).toEqual([])
})

test('failed refreshes and partial or unpaired pages allow only manual drafts', async ({ page }) => {
  const dialog = await openSource(page, 'answered')
  const include = dialog.getByRole('button', { name: /Include latest/ })
  await expect(include).toHaveCount(2)
  await dialog.getByLabel('Message draft').fill('My own notes')
  for (const phase of ['failed', 'warning', 'orphan'] as const) {
    await refresh(page, phase)
    await expect(include).toHaveCount(0)
    await expect(dialog.getByLabel('Message draft')).toHaveValue('My own notes')
    await expect(dialog.getByRole('button', { name: 'Open draft' })).toBeEnabled()
  }
  await refresh(page, 'answered')
  await expect(include).toHaveCount(2)
})

test('a revision between polls opens a review of the original text, then stages only that text', async ({ page }) => {
  const dialog = await openSource(page, 'answered')
  await dialog.getByRole('button', { name: 'Include latest reply' }).click()
  await page.evaluate(() => { window.forwardSource.phase = 'revised' })
  await dialog.getByRole('button', { name: 'Open draft' }).click()
  await expect(dialog.getByLabel('Draft preview')).toHaveText('Expired links now show a warning.')
  await expect(dialog.getByText(/source changed/i)).toBeVisible()
  const setup = page.getByRole('dialog', { name: 'Connections' })
  await expect(setup).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Open draft' }).click()
  await setup.getByRole('combobox', { name: 'Harness', exact: true }).selectOption('codex')
  await setup.getByRole('button', { name: 'Create managed agent' }).click()
  await expect(page.getByLabel('Managed agent message')).toHaveValue('Expired links now show a warning.')
  expect(await page.evaluate(() => window.forwardSource.calls)).toEqual([])
})

test('closing a draft cancels pending checks, including a second submit', async ({ page }) => {
  const dialog = await openSource(page, 'answered')
  await dialog.getByRole('button', { name: 'Include latest request' }).click()
  const reads = await page.evaluate(() => {
    window.forwardSource.hold = true
    return window.forwardSource.reads
  })
  await dialog.locator('form').evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit() })
  await expect(dialog.getByRole('button', { name: 'Checking source…' })).toBeDisabled()
  expect(await page.evaluate(() => window.forwardSource.reads)).toBe(reads + 1)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.evaluate(() => window.forwardSource.release!())
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Connections' })).toHaveCount(0)
  expect(await page.evaluate(() => window.forwardSource.calls)).toEqual([])
})

test('clearing an outdated quote uses the checked version without waiting for a poll', async ({ page }) => {
  await page.setViewportSize({ width: 970, height: 560 })
  const dialog = await openSource(page, 'answered')
  const quote = dialog.getByRole('button', { name: 'Include latest reply' })
  const editor = dialog.getByLabel('Message draft')
  await quote.click()
  await page.evaluate(() => { window.forwardSource.phase = 'revised' })
  await dialog.getByRole('button', { name: 'Open draft' }).click()
  await expect(dialog.getByLabel('Draft preview')).toBeFocused()
  await expect(dialog.getByRole('button', { name: 'Open draft' })).toBeInViewport()
  await dialog.getByRole('button', { name: 'Back to edit' }).click()
  await editor.fill('')
  await quote.click()
  await expect(editor).toHaveValue('Revised answer', { timeout: 1500 })
  await page.evaluate(() => { window.forwardSource.phase = 'failed' })
  await dialog.getByRole('button', { name: 'Open draft' }).click()
  await expect(dialog.getByLabel('Draft preview')).toHaveText('Revised answer')
  await dialog.getByRole('button', { name: 'Back to edit' }).click()
  await editor.fill('')
  await expect(quote).toHaveCount(0)
  await editor.fill('Please check the link.')
  const reads = await page.evaluate(() => window.forwardSource.reads)
  await dialog.getByRole('button', { name: 'Open draft' }).click()
  await expect(page.getByRole('dialog', { name: 'Connections' })).toBeVisible()
  expect(await page.evaluate(() => window.forwardSource.reads)).toBe(reads)
})

test('an older poll completing last cannot restore the previous exchange', async ({ page }) => {
  const dialog = await openSource(page, 'answered')
  const quote = dialog.getByRole('button', { name: 'Include latest reply' })
  await quote.click()
  await page.evaluate(() => { window.forwardSource.hold = true })
  await refresh(page, 'different')
  await page.evaluate(() => {
    window.forwardSource.hold = false
    window.forwardSource.phase = 'revised'
  })
  await dialog.getByRole('button', { name: 'Open draft' }).click()
  await expect(dialog.getByLabel('Draft preview')).toHaveText('Expired links now show a warning.')
  await page.evaluate(() => window.forwardSource.release!())
  await dialog.getByRole('button', { name: 'Back to edit' }).click()
  const editor = dialog.getByLabel('Message draft')
  await editor.fill('')
  await quote.click()
  await expect(editor).toHaveValue('Revised answer')
  expect(await page.evaluate(() => window.forwardSource.calls)).toEqual([])
})
