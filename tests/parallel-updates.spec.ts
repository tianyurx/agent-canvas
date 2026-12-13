import { expect, test } from '@playwright/test'

type State = { callbacks: Map<string, (text: string) => void> }
type Browser = Window & { fixture: State }

test('simultaneous Muse and Antigravity replies notify and navigate by node', async ({page}) => {
  await page.addInitScript(() => {
    const fixture: State = { callbacks: new Map() }
    Object.assign(window, { isTauri: true, fixture, __TAURI_INTERNALS__: {
      async invoke(name: string, args: {request: {harness: string}}) {
        if (name === 'snapshot') return { agents: [], spaces: [], relations: [], scanned: 1, warning: null }
        if (name === 'runtime_detect') return ['muse','antigravity']
        if (name === 'runtime_turn') return new Promise<string>(resolve => {
          fixture.callbacks.set(args.request.harness, resolve)
        })
        throw Error('Unexpected IPC')
      }
    } })
  })
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', {name, exact:true})
  for (const name of ['muse', 'antigravity']) {
    await button('Settings').click()
    await page.getByLabel('Harness', {exact:true}).selectOption(name)
    await button('Create managed agent').click()
    await page.getByLabel('Managed agent message').fill('Test ' + name)
    await button('Start').click()
  }
  await button('Handoffs').click()
  await expect(page.getByLabel('Handoff history')).toBeVisible()
  await page.evaluate(() => {
    const { callbacks } = (window as Browser).fixture
    if (callbacks.size !== 2) throw Error('Expected two active agents')
    callbacks.get('antigravity')!('Antigravity output')
    callbacks.get('muse')!('Muse output')
  })
  const update = page.locator('.artifact-notice .toolbar-button')
  await expect(update).toContainText('+1 more')
  const firstIsMuse = (await update.innerText()).includes('Muse')
  const expected = firstIsMuse ? ['Muse output','Antigravity output'] : ['Antigravity output','Muse output']
  for (const answer of expected) {
    await update.click()
    await expect(page.locator('.inspector .event-assistant')).toContainText(answer)
  }
  await expect(update).toHaveCount(0)
})
