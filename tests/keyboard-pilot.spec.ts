import { expect, test, type Locator, type Page } from '@playwright/test'

// Exercise actual Tab order. A focus() call could pass on an unreachable control.
async function tabTo(page: Page, element: Locator, limit = 80) {
  for (let i = 0; i < limit; i++) {
    if (await element.evaluate(node => node === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  await expect(element).toBeFocused({ timeout: 100 })
}

test.use({
  viewport: { width: 970, height: 640 },
  deviceScaleFactor: 2,
  reducedMotion: 'reduce',
  forcedColors: 'active',
})

test('keyboard-only access to settings, receipt history and subagent details at minimum size', async ({ page }) => {
  await page.goto('/')
  const key = (value: string) => page.keyboard.press(value)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const settings = button('Settings')
  await expect(settings).toBeVisible()
  await key('Control+k')
  await expect(page.getByLabel('Search workspaces or sessions')).toBeFocused()
  await tabTo(page, settings)
  await key('Enter')
  const panel = page.getByRole('dialog', {name:'Connections'})
  await expect(panel).toBeVisible()
  await tabTo(page, panel.locator('.runtime-inventory summary'))
  await key('Enter')
  await expect(panel.locator('.runtime-inventory')).toHaveJSProperty('open', true)
  await tabTo(page, panel.getByRole('searchbox', {name:'Search harnesses'}))
  await page.keyboard.type('Muse')
  await expect(panel.getByRole('button', { name:'View recent sessions for Meta Muse Code' })).toBeVisible()
  await key('Escape')
  await expect(panel.getByRole('searchbox', { name:'Search harnesses' })).toHaveValue('')
  await key('Escape')
  await expect(panel).toHaveCount(0)
  await expect(settings).toBeFocused()

  await key('Control+k')
  await tabTo(page, button('Handoffs'))
  await key('Enter')
  const opener = page.locator('.forward-history-summary')
  await expect(opener).toBeVisible()
  // The whole page lies between the toolbar and this panel. The sidebar's workflows entry added one stop.
  await tabTo(page, opener, 100)
  await key('Enter')
  await expect(page.locator('.forward-history-body')).toContainText('No managed forwards yet.')
  await key('Control+k')
  await tabTo(page, button('Handoffs'))
  await key('Space')
  await expect(opener).toHaveCount(0)
  const child = page.locator('.react-flow__node[data-id="agent:atlas-review"]')
  await tabTo(page, child)
  await key('Enter')
  await expect(page.locator('.summary-title h2')).toHaveText(await child.locator('.canvas-card__title').innerText())
  const divider = page.getByRole('separator',{name:'Resize details'})
  await tabTo(page, divider)
  const width = await divider.getAttribute('aria-valuenow')
  await key('End')
  await expect(divider).toHaveAttribute('aria-valuenow', (await divider.getAttribute('aria-valuemax'))!)
  await key('Home')
  await expect(divider).toHaveAttribute('aria-valuenow', (await divider.getAttribute('aria-valuemin'))!)
  await key('Enter')
  await expect(divider).toHaveAttribute('aria-valuenow', width!)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
