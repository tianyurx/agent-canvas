import { expect, test, type Locator, type Page } from '@playwright/test'

const journalKey = 'uac.forwardJournal.v1'
const sourceId = 's:12345678-0000-4000-8000-000000000041'
const sourceTitle = 'Conductor managed-history source'
const targetTitle = 'Managed history target'
const replyText = 'Private managed-history fixture reply'

type Dispatch = { node: string; token: string; harness: string; prompt: string; history: unknown[] }

async function mockNative(page: Page, pending = false, failSecond = false) {
  const turns: Dispatch[] = []
  await page.exposeFunction('recordManagedHistoryTurn', (request: Dispatch) => { turns.push(request) })
  await page.addInitScript(({ pending, failSecond, sourceId, sourceTitle, replyText }) => {
    const browser = window as Window & { recordManagedHistoryTurn: (request: unknown) => Promise<void> }
    let count = 0
    const agent = {
      id: sourceId, space: 'history-fixture', provider: 'Claude', kind: 'session', title: sourceTitle,
      status: 'idle', updated: Date.now(), history: false, parent: null, model: 'test', linked: true,
      context: null, total: null, sid: '',
    }
    Object.assign(browser, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        async invoke(command: string, args: Record<string, unknown>) {
          if (command === 'snapshot') return { agents: [agent], spaces: [
            { id: agent.space, name: 'Fixture workspace', project: 'demo', branch: 'topic', source: 'conductor' },
          ], scanned: Date.now(), relations: [], warning: null }
          if (command === 'detail') return { events: [], before: null, source: 'fixture', output: null, warning: null }
          if (command === 'runtime_detect') return ['codex']
          if (command === 'runtime_turn') {
            await browser.recordManagedHistoryTurn(args.request)
            if (++count === 2 && failSecond) throw { delivery: 'unknown', message: 'Reply lost.' }
            if (pending) return new Promise(() => {})
            return { text: replyText, input: null, output: null, cached: null, cacheWrite: null,
              costUsd: null, model: null, effort: null }
          }
          throw Error(`Unexpected mock command ${command}`)
        },
      },
    })
  }, { pending, failSecond, sourceId, sourceTitle, replyText })
  return turns
}

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const stored = (page: Page) => page.evaluate(key => localStorage.getItem(key), journalKey)
const optIn = (section: Locator) => section.getByRole('checkbox', { name: 'Save future forwards on this device' })

async function openHistory(page: Page) {
  const handoffs = button(page, 'Handoffs')
  if (await handoffs.getAttribute('aria-pressed') !== 'true') await handoffs.click()
  const section = page.getByRole('region', { name: 'Managed forwards', exact: true })
  const opener = section.locator('.forward-history-summary')
  await expect(opener).toBeVisible()
  if (await section.locator(':scope > details').getAttribute('open') === null) await opener.click()
  await expect(section.locator('.forward-history-body')).toBeVisible()
  return section
}

async function nameAndCreate(page: Page) {
  const settings = page.getByRole('dialog', { name: 'Connections' })
  await settings.getByRole('combobox', { name: 'Harness', exact: true }).selectOption('codex')
  await settings.getByText('Advanced options', { exact: true }).click()
  await settings.getByLabel('Agent title', { exact: true }).fill(targetTitle)
  await button(settings, 'Create managed agent').click()
  await expect(settings).toHaveCount(0)
  const composer = page.getByRole('form', { name: 'Canvas-managed agent controls' })
  await expect(composer).toBeVisible()
  return composer
}

async function prepareForward(page: Page, brief: string) {
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: sourceTitle }).click()
  await button(page, 'Forward').click()
  const draft = page.getByRole('dialog', { name: 'Forward draft' })
  await draft.getByLabel('Message draft').fill(brief)
  await button(draft, 'Open draft').click()
  const composer = await nameAndCreate(page)
  await expect(composer.getByLabel('Managed agent message')).toHaveValue(brief)
  return composer
}

async function openOneAttempt(section: Locator, state: string) {
  const attempt = section.locator('.forward-history-attempt')
  await expect(attempt).toHaveCount(1)
  await expect(attempt.locator('.forward-history-state')).toHaveText(state)
  await attempt.locator('summary').click()
  await expect(attempt.getByRole('list', { name: 'Attempt timeline' })).toBeVisible()
  return attempt
}

test('opted-in managed forward saves only metadata and retains its original identity through reload', async ({ page }) => {
  const turns = await mockNative(page)
  const brief = 'Do not persist this private fixture brief'
  await page.goto('/')
  const initial = await openHistory(page)
  await expect(optIn(initial)).not.toBeChecked()
  expect(await stored(page)).toBeNull()
  await optIn(initial).check()
  await expect(initial).toContainText('No managed forwards yet.')

  const composer = await prepareForward(page, brief)
  expect(turns).toHaveLength(0)
  await button(composer, 'Start').click()
  await expect(page.getByText(replyText, { exact: true })).toBeVisible()
  await expect(button(page, 'Interactions · 1')).toBeVisible()
  const first = await openOneAttempt(await openHistory(page), 'Replied')
  await expect(first.getByRole('list', { name: 'Attempt timeline' }).locator('strong')).toHaveText(['Queued', 'Submitted', 'Replied'])
  await expect(button(first, 'Open source')).toBeVisible()
  await expect(button(first, 'Open target')).toBeVisible()
  expect(turns).toHaveLength(1)
  expect(turns[0]).toMatchObject({ harness: 'codex', prompt: brief, history: [] })

  const raw = await stored(page)
  expect(raw).not.toBeNull()
  for (const privateText of [brief, replyText, sourceTitle, targetTitle]) expect(raw).not.toContain(privateText)
  const metadata = {
    version: 1, records: [{
      token: turns[0].token, source: 'agent:' + sourceId, target: 'agent:' + turns[0].node, harness: 'codex',
      steps: [
        { state: 'Queued', at: expect.any(Number) },
        { state: 'Submitted', at: expect.any(Number) },
        { state: 'Replied', at: expect.any(Number) },
      ],
    }],
  }
  expect(JSON.parse(raw!)).toEqual(metadata)

  await page.reload()
  const reloaded = await openHistory(page)
  await expect(optIn(reloaded)).toBeChecked()
  const restored = await openOneAttempt(reloaded, 'Replied')
  await expect(restored).toContainText('Target unavailable')
  await expect(restored).toContainText(turns[0].node.slice(-8))
  await expect(button(restored, 'Open target')).toHaveCount(0)
  await expect(button(restored, 'Open source')).toBeVisible()
  expect(JSON.parse((await stored(page))!)).toEqual(metadata)
  expect(turns).toHaveLength(1)

  await button(page, 'Settings').click()
  const sameName = await nameAndCreate(page)
  await expect(page.locator('.summary-title h2')).toContainText(targetTitle)
  await expect(sameName.getByLabel('Managed agent message')).toHaveValue('')
  await expect(button(page, 'Interactions · 0')).toBeVisible()
  const history = await openHistory(page)
  const unrelated = await openOneAttempt(history, 'Replied')
  await expect(unrelated).toContainText('Target unavailable')
  await expect(button(unrelated, 'Open target')).toHaveCount(0)
  expect(turns).toHaveLength(1)

  await button(unrelated, 'Remove from history').click()
  const confirmation = unrelated.getByRole('group', { name: 'Confirm record removal' })
  await expect(confirmation).toBeVisible()
  expect(JSON.parse((await stored(page))!)).toEqual(metadata)
  await button(confirmation, 'Remove record').click()
  await expect(history).toContainText('No managed forwards yet.')
  expect(JSON.parse((await stored(page))!)).toEqual({ version: 1, records: [] })
  await page.reload()
  await expect(await openHistory(page)).toContainText('No managed forwards yet.')
  expect(turns).toHaveLength(1)
})

test('a submitted forward interrupted by reload becomes unconfirmed without resending', async ({ page }) => {
  const turns = await mockNative(page, true)
  const brief = 'Private brief from an interrupted attempt'
  await page.goto('/')
  await optIn(await openHistory(page)).check()
  const composer = await prepareForward(page, brief)
  await button(composer, 'Start').click()
  await expect.poll(() => turns.length).toBe(1)
  const pending = await openOneAttempt(await openHistory(page), 'Submitted')
  await expect(pending.getByRole('list', { name: 'Attempt timeline' }).locator('strong')).toHaveText(['Queued', 'Submitted'])
  expect(await stored(page)).not.toContain(brief)

  await page.reload()
  const history = await openHistory(page)
  const attempt = await openOneAttempt(history, 'Unconfirmed')
  await expect(attempt.getByRole('list', { name: 'Attempt timeline' }).locator('strong')).toHaveText(['Queued', 'Submitted', 'Unconfirmed'])
  await expect(attempt.getByRole('list', { name: 'Attempt timeline' })).toContainText('After restart')
  await expect(attempt.getByRole('button', { name: /retry|review draft|open target/i })).toHaveCount(0)
  await expect(page.getByRole('form', { name: 'Canvas-managed agent controls' })).toHaveCount(0)
  expect(turns).toHaveLength(1)

  await optIn(history).uncheck()
  expect(await stored(page)).toBeNull()
  await page.reload()
  const disabled = await openHistory(page)
  await expect(optIn(disabled)).not.toBeChecked()
  await expect(disabled).toContainText('No managed forwards yet.')
  expect(turns).toHaveLength(1)
})

test('a lost handoff can be reviewed and sent to a different target only on explicit Start', async ({ page }) => {
  const turns = await mockNative(page, false, true)
  await page.goto('/')
  await button(page, 'Settings').click()
  const composer = await nameAndCreate(page)
  await composer.getByLabel('Managed agent message').fill('Private earlier context')
  await button(composer, 'Start').click()
  await expect(page.getByText(replyText, { exact:true })).toBeVisible()
  const first = turns[0]
  await page.getByRole('button', { name: /^All workspaces/ }).click()
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: sourceTitle }).click()
  await button(page, 'Forward').click()
  const draft = page.getByRole('dialog', { name: 'Forward draft' })
  const target = draft.getByLabel('Target agent')
  await target.selectOption(first.node)
  await expect(draft.getByRole('checkbox', { name: /recent turns/ })).not.toBeChecked()
  const message = 'Approved handoff'
  await draft.getByLabel('Message draft').fill(message)
  await button(draft, 'Open draft').click()
  await expect(composer.getByLabel('Managed agent message')).toHaveValue(message)
  expect(turns).toHaveLength(1)
  await button(composer, 'Send').click()
  await expect(page.getByText('Reply lost.', { exact:true }).first()).toBeVisible()
  expect(turns[1]).toMatchObject({ node:first.node, history:[], prompt:message })
  const history = await openHistory(page)
  const attempt = await openOneAttempt(history, 'Unconfirmed')
  await button(attempt, 'Review draft').click()
  await expect(draft).toContainText('may repeat work')
  await expect(target).toHaveValue(first.node)
  await expect(draft.getByLabel('Message draft')).toHaveValue(message)
  await target.selectOption('')
  await button(draft, 'Open draft').click()
  const replacement = await nameAndCreate(page)
  await expect(replacement.getByLabel('Managed agent message')).toHaveValue(message)
  expect(turns).toHaveLength(2)
  await button(replacement, 'Start').click()
  await expect.poll(() => turns.length).toBe(3)
  expect(turns[2]).toMatchObject({ history:[], prompt:message })
  expect(turns[2].node).not.toBe(first.node)
  expect(turns[2].token).not.toBe(turns[1].token)
  expect(await stored(page)).toBeNull()
})
