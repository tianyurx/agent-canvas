import { expect, test, type Page } from '@playwright/test'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const dialog = (p: Page) => p.getByRole('dialog', { name: 'Questions' })
const card = (p: Page, text: string) => dialog(p).locator('nav button').filter({ hasText: text })
const calls = (p: Page) => p.evaluate(() => Reflect.get(window, 'answers'))
const notify = (p: Page, mode: string) => p.evaluate(value => {
  Reflect.set(window, 'mode', value)
  window.dispatchEvent(new Event('canvas-questions-changed'))
}, mode)

async function desktop(p: Page) {
  await p.addInitScript(() => {
    const options = [{ label: 'Option <a>', description: '<img src="invalid">', grant: false }]
    const fields = [{ question: 'Private prompt', multi: false, options, free: true }]
    const prompt = { fields, title: 'Original request', detail: 'Details', permission: false }
    const row = { id: 'one', node: 'managed:test-session', harness: 'codex', expiresAt: Date.now() + 60000, prompt }
    const answers: unknown[] = []
    let reads = 0
    Object.assign(window, { isTauri: true, mode: 'empty', answers, reads, __TAURI_INTERNALS__: {
      async invoke(command: string, args: unknown) {
        if (command === 'snapshot') return { spaces: [], agents: [], relations: [], scanned: 1, warning: null }
        const mode = Reflect.get(window, 'mode')
        if (command === 'pending_questions') {
          Reflect.set(window, 'reads', ++reads)
          if (mode === 'slow-empty') {
            await new Promise(resolve => setTimeout(resolve, 220))
            return []
          }
          if (mode === 'offline') throw Error('Disconnected')
          if (mode === 'changed') return [{ ...row, prompt: { ...prompt, title: 'Replacement' } }]
          if (mode === 'expired') return [{ ...row, expiresAt: 1 }]
          return mode === 'empty' ? [] : [row]
        }
        if (command === 'answer_question') {
          answers.push(args)
          if (mode === 'lost') throw Error('private error')
          await new Promise(resolve => setTimeout(resolve, 350))
          Reflect.set(window, 'mode', 'empty')
          return
        }
        throw Error('Unexpected call')
      },
    } })
  })
  await p.goto('/')
  await expect.poll(() => p.evaluate(() => Reflect.get(window, 'reads'))).toBeGreaterThan(0)
}

test('sample keeps drafts separate, requires all answers and navigates to the exact agent', async ({ page: p }) => {
  await p.goto('/#questions')
  await expect(dialog(p)).toContainText('Offline demo')
  await expect(dialog(p).locator('nav button')).toHaveCount(3)
  await dialog(p).getByRole('radio', { name: /CSV/ }).check()
  await expect(button(p, 'Reply')).toBeDisabled()
  await dialog(p).getByRole('radio', { name: 'Latest release' }).check()
  await card(p, 'Claude Code').click()
  await expect(button(p, 'Reply')).toBeDisabled()
  await dialog(p).getByRole('checkbox', { name: /Agent status/ }).check()
  await dialog(p).getByRole('checkbox', { name: /Last update/ }).check()
  await expect(dialog(p).getByRole('checkbox', { checked: true })).toHaveCount(2)
  await dialog(p).getByRole('textbox').fill('Private demo answer')
  await expect(dialog(p).getByRole('checkbox', { checked: true })).toHaveCount(0)
  await card(p, 'Codex').click()
  await expect(dialog(p).getByRole('radio', { checked: true })).toHaveCount(2)
  await expect(dialog(p).getByRole('textbox')).toHaveValue('')
  await button(p, 'Reply').click()
  await expect(dialog(p)).toContainText('Reply simulated')
  await card(p, 'Claude Code').click()
  await expect(dialog(p).getByRole('textbox')).toHaveValue('Private demo answer')
  await button(p, 'Open agent').click()
  await expect(dialog(p)).toHaveCount(0)
  await expect(p.locator('.inspector .summary-title')).toContainText('Build the session canvas')
  expect(await p.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('Private demo answer')
})

test('approval requires an explicit choice, review and one-time confirmation', async ({ page: p }) => {
  await p.setViewportSize({ width: 970, height: 640 })
  await p.goto('/#questions')
  await card(p, 'OpenCode').click()
  await expect(button(p, 'Review decision')).toBeDisabled()
  await expect(dialog(p).getByRole('radio', { checked: true })).toHaveCount(0)
  await dialog(p).getByRole('radio', { name: /Allow once/ }).check()
  await expect(button(p, 'Confirm once')).toHaveCount(0)
  await button(p, 'Review decision').click()
  await expect(dialog(p)).toContainText('/demo/release/checklist.md')
  await expect(button(p, 'Confirm once')).toBeInViewport()
  await card(p, 'Codex').click()
  await card(p, 'OpenCode').click()
  await expect(button(p, 'Confirm once')).toHaveCount(0)
  await button(p, 'Review decision').click()
  await button(p, 'Confirm once').click()
  await expect(dialog(p)).toContainText('Decision simulated')
  await expect(card(p, 'OpenCode')).toHaveCount(0)
})

test('the active bridge stays idle until signaled and uses only the request id and answer once', async ({ page: p }) => {
  await desktop(p)
  await expect(button(p, 'Questions')).toHaveCount(0)
  const before = await p.evaluate(() => Reflect.get(window, 'reads'))
  await p.waitForTimeout(1200)
  expect(await p.evaluate(() => Reflect.get(window, 'reads'))).toBe(before)
  await notify(p, 'live')
  await button(p, 'Questions').click()
  await expect(dialog(p)).toContainText('<img src="invalid">')
  await expect(dialog(p).locator('img, a')).toHaveCount(0)
  await dialog(p).getByRole('radio').check()
  await dialog(p).getByRole('textbox').fill('My private answer')
  await expect(dialog(p).getByRole('radio')).not.toBeChecked()
  await button(p, 'Reply').evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click() })
  await expect(dialog(p)).toContainText('Queued for Codex')
  await expect(dialog(p)).toContainText('Agent receipt and execution are unconfirmed')
  expect(await calls(p)).toEqual([{ id: 'one', answer: { cancel: false, fields: [{ picks: [], text: 'My private answer' }] } }])
  await button(p, 'Close questions').click()
  await expect(button(p, 'Questions')).toHaveCount(0)
  expect(await p.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('My private answer')
})

test('disconnect, a changed prompt and expiry all invalidate old actions', async ({ page: p }) => {
  await desktop(p)
  await notify(p, 'live')
  await button(p, 'Questions').click()
  await dialog(p).getByRole('textbox').fill('old draft')
  await notify(p, 'offline')
  await expect(dialog(p).getByRole('alert')).toContainText('Connection unavailable')
  await expect(button(p, 'Reply')).toBeDisabled()
  await notify(p, 'changed')
  await expect(dialog(p)).toContainText('Request closed or changed')
  await card(p, 'Replacement').click()
  await expect(dialog(p).getByRole('textbox')).toHaveValue('')
  await notify(p, 'expired')
  await expect(dialog(p)).toContainText('Request closed or changed')
  await expect(button(p, 'Reply')).toHaveCount(0)
  expect(await calls(p)).toEqual([])
})

test('explicit cancellation and a lost receipt never auto-retry', async ({ page: p }) => {
  await desktop(p)
  await notify(p, 'lost')
  await button(p, 'Questions').click()
  await button(p, 'Cancel request').click()
  await button(p, 'Go back').click()
  expect(await calls(p)).toEqual([])
  await button(p, 'Cancel request').click()
  await button(p, 'Confirm cancel').click()
  await expect(dialog(p)).toContainText('Delivery unconfirmed')
  await notify(p, 'live')
  await expect(dialog(p).locator('nav button')).toHaveCount(0)
  expect(await calls(p)).toEqual([{ id: 'one', answer: { cancel: true, fields: [] } }])
})

test('a signal during an empty read triggers another read and compact controls remain reachable', async ({ page: p }) => {
  await desktop(p)
  await p.setViewportSize({ width: 390, height: 740 })
  await p.evaluate(() => {
    for (const mode of ['slow-empty', 'live']) {
      Reflect.set(window, 'mode', mode)
      window.dispatchEvent(new Event('canvas-questions-changed'))
    }
  })
  await expect(button(p, 'Questions')).toBeInViewport({ ratio: 1 })
  await button(p, 'Questions').click()
  await expect(button(p, 'Close questions')).toBeInViewport({ ratio: 1 })
  await expect(button(p, 'Reply')).toBeInViewport({ ratio: 1 })
  await p.keyboard.press('Escape')
  expect(await calls(p)).toEqual([])
})

test('identical task and question names still navigate to and answer only the selected client', async ({page: p}) => {
  await p.addInitScript(() => {
    const agents = ['codex','claude'].map((provider, index) => ({
      id: 's:fixture-same-task-' + index, space: 'w1', provider, kind: 'session', title: 'Same task',
      status: 'idle', updated: 5, history: false, parent: null, model: '', linked: true, context: null, total: null, sid: '',
    }))
    const field = { question: 'Which release?', options: [{ label: 'Latest', description: '', grant: false }], multi: false, free: true }
    let rows = agents.map((a, index) => ({
      id: 'unique-' + index, harness: a.provider, node: a.id, expiresAt: Date.now() + 120000,
      prompt: { title: 'Same question', detail: '', permission: false, fields: [field] },
    }))
    const answers: unknown[] = []
    Object.assign(window, {isTauri: true, answers, __TAURI_INTERNALS__: {
      async invoke(command: string, args: { id: string }) {
        if (command === 'snapshot') return {
          agents, spaces: [{ id:'w1', name:'Fixture', project:'Demo', branch:'feature', source:'conductor' }],
          scanned: Date.now(), relations: [], warning: null,
        }
        if (command === 'detail') return { events: [], before: null, source: 'fixture', output: null, warning: null }
        if (command === 'pending_questions') return rows
        if (command === 'answer_question') {
          answers.push(args)
          rows = rows.filter(row => row.id !== args.id)
          return
        }
        throw Error('Unexpected call')
      },
    }})
  })
  await p.goto('/')
  await button(p, 'Questions').click()
  await expect(dialog(p).locator('nav button')).toHaveCount(2)
  await card(p, 'Claude Code').click()
  await button(p, 'Open agent').click()
  await button(p, 'Review request').click()
  await expect(dialog(p).locator('.questions-identity')).toContainText('Claude Code')
  await dialog(p).getByRole('radio', {name: 'Latest'}).check()
  await button(p, 'Reply').click()
  await expect(dialog(p)).toContainText('Reply forwarded to Claude Code')
  expect(await calls(p)).toEqual([{ id:'unique-1', answer: { cancel:false, fields:[{ picks:[0], text:'' }] } }])
  await expect(dialog(p).locator('nav button')).toHaveCount(1)
  await expect(card(p, 'Codex')).toBeVisible()
})
