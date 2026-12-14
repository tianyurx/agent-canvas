import { expect, test, type Page } from '@playwright/test'

// A synthetic graph in an isolated React root. Nothing in the production build
// needs a way to force exceptions or bypass normal graph initialization.
async function renderFault(page: Page, mode: 'once' | 'persistent' | 'disabled' | 'offline' | 'commit') {
  await page.route('**/src/main.tsx*', route => route.fulfill({ contentType: 'application/javascript', body: '' }))
  await page.goto('/')
  await page.evaluate(async mode => {
    const react = (await import('/node_modules/.vite/deps/react.js')).default
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default
    const { GraphRecovery } = await import('/src/GraphRecovery.tsx')
    const root = createRoot(document.querySelector('#root'), { onCaughtError() {} })
    let broken = true
    const calls: unknown[][] = []
    class FaultOnMount extends react.Component {
      componentDidMount() { throw Error('synthetic-private-graph') }
      render() { return 'Failed during mount' }
    }
    function Graph() {
      if (broken) throw Error('synthetic-private-graph')
      return mode === 'commit' ? react.createElement(FaultOnMount) : 'Rendered graph'
    }
    const draw = () => root.render(react.createElement(GraphRecovery, {
      enabled: mode !== 'disabled',
      begin: (...data: unknown[]) => {
        calls.push(['begin', ...data])
        if (mode !== 'persistent') broken = false
        if (mode === 'offline') throw Error()
        return (...receipt: unknown[]) => calls.push(['done', ...receipt])
      },
      review: () => calls.push(['review']),
    }, react.createElement(Graph)))
    Object.assign(window, { calls, draw, recover() { broken = false }, fail() { broken = true; draw() } })
    draw()
  }, mode)
}
const calls = (p: Page) => p.evaluate(() => (window as any).calls)

test('automatic graph recovery reports only the committed outcome, dismisses and stops after one retry', async ({ page }) => {
  await renderFault(page, 'once')
  await expect(page.getByRole('status')).toContainText('Graph reopened')
  await expect(page.locator('#root')).toContainText('Rendered graph')
  expect(await calls(page)).toEqual([['begin'], ['done', true]])
  await page.getByRole('button', { name: 'Dismiss' }).click()
  await expect(page.getByRole('status')).toHaveCount(0)
  await page.evaluate(() => (window as any).fail())
  await expect(page.getByRole('alert')).toContainText('couldn’t draw')
  expect(await calls(page)).toEqual([['begin'], ['done', true]])
})

for (const mode of ['persistent', 'disabled'] as const) {
  test(mode+' faults leave a stable fallback with manual recovery and no duplicate reports', async ({ page }) => {
    await renderFault(page, mode)
    await expect(page.getByRole('alert')).toContainText('couldn’t draw')
    await expect(page.locator('body')).not.toContainText('synthetic-private-graph')
    await page.evaluate(() => (window as any).draw())
    await page.getByRole('button', { name: 'Troubleshoot' }).click()
    expect(await calls(page)).toEqual([['begin'], ['done', false], ['review']])
    await page.evaluate(() => (window as any).recover())
    await page.getByRole('button', { name: 'Retry graph' }).click()
    await expect(page.locator('#root')).toContainText('Rendered graph')
    expect(await calls(page)).toEqual([['begin'], ['done', false], ['review']])
  })
}

test('a broken report channel cannot stop local graph recovery', async ({ page }) => {
  await renderFault(page, 'offline')
  await expect(page.locator('#root')).toContainText('Rendered graph')
  expect(await calls(page)).toEqual([['begin']])
})

test('a mount failure during the retry never counts as successful recovery', async ({ page }) => {
  await renderFault(page, 'commit')
  await expect(page.getByRole('alert')).toContainText('couldn’t draw')
  expect(await calls(page)).toEqual([['begin'], ['done', false]])
})
