import { test, expect } from '@playwright/test'

test('dragging across other cards keeps all admitted links and preserves the drop until layout resets', async ({ page }) => {
  await page.goto('/')
  const card = page.locator('.react-flow__node[data-id="agent:atlas-main"]')
  const relation = page.locator('[data-relation-source="agent:atlas-main"][data-relation-target="agent:orbit-main"]')
  await expect(relation).toBeVisible()
  const list = () => page.getByTestId('graph-relation').evaluateAll(badges =>
    badges.map(badge => {
      const node = badge as HTMLElement
      return [node.dataset.relationKind, node.dataset.relationSource, node.dataset.relationTarget].join('/')
    }).sort())
  const before = await list()
  const original = await card.evaluate(node => node.style.transform)
  const bounds = (await card.boundingBox())!
  const x = bounds.x + 40
  const y = bounds.y + bounds.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (const [dx, dy] of [[100, 20], [250, 20], [290, 115], [55, 210]]) {
    await page.mouse.move(x + dx, y + dy, { steps: 5 })
    await expect.poll(list).toEqual(before)
  }
  await page.mouse.up()
  await expect.poll(list).toEqual(before)

  const dropped = await card.evaluate(node => node.style.transform)
  expect(dropped).not.toBe(original)
  const linkPath = page.locator('.canvas-relation .react-flow__edge-path[marker-end]')
  await expect(linkPath).toHaveCount(before.length)
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect.poll(() => card.evaluate(node => node.style.transform)).toBe(dropped)
  await page.getByRole('button', { name: 'Hide details', exact: true }).first().click()
  await expect.poll(() => card.evaluate(node => node.style.transform)).toBe(dropped)
  await page.getByRole('button', { name: 'Auto layout' }).click()
  await expect.poll(() => card.evaluate(node => node.style.transform)).toBe(original)
  await expect.poll(list).toEqual(before)
})

test('a handoff and an observed link sharing endpoints survive dragging the sessions together', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Hand off', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Draft handoff' })
  await modal.getByRole('radio', { name: /Design release exports/ }).check()
  await modal.getByLabel('Next action').fill('Inspect the synthetic release')
  const viewport = page.locator('.react-flow__viewport')
  const initialView = await viewport.evaluate(node => node.style.transform)
  await modal.getByRole('button', { name: 'Simulate handoff' }).click()
  const handoff = page.getByTestId('graph-handoff')
  const observed = page.locator('[data-relation-source="agent:atlas-main"][data-relation-target="agent:orbit-main"]')
  await expect(handoff).toBeInViewport()
  await expect(observed).toBeInViewport()

  const source = page.locator('.react-flow__node[data-id="agent:atlas-main"]')
  const target = page.locator('.react-flow__node[data-id="agent:orbit-main"]')
  await expect(source).toBeInViewport()
  await expect(target).toBeInViewport()
  // Fit-to-relation animates the viewport. Wait for the new view and a stable source.
  await expect.poll(() => viewport.evaluate(node => node.style.transform)).not.toBe(initialView)
  await source.hover()
  const a = (await source.boundingBox())!
  const b = (await target.boundingBox())!
  const before = await source.evaluate(node => node.style.transform)
  // Use screen coordinates for scaled cards. An offset within an unscaled node can hit the pane.
  await page.mouse.move(a.x + 45, a.y + a.height / 2)
  expect(await source.evaluate((node, point) =>
    node.contains(document.elementFromPoint(point.x, point.y)), { x: a.x + 45, y: a.y + a.height / 2 })).toBe(true)
  await page.mouse.down()
  await page.mouse.move(b.x + 46, b.y + b.height / 2 + 10, { steps: 12 })
  await expect(handoff).toHaveCount(1)
  await expect(observed).toHaveCount(1)
  await page.mouse.up()
  await expect.poll(() => source.evaluate(node => node.style.transform)).not.toBe(before)
  await expect(handoff).toHaveText('Draft')
  await expect(page.locator('.canvas-handoff .react-flow__edge-path[marker-end]')).toHaveCount(1)
  await expect(observed).toHaveCount(1)
})

test('an artifact stays pinned to a visible owner and reopens its other linked branch when selected', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Add artifact' }).click()
  const form = page.getByRole('dialog', { name: 'Link artifact' })
  await form.getByPlaceholder('https://example.com or /Users/…/index.html').fill('https://example.invalid/')
  const current = form.getByRole('checkbox', { name: /Build the session canvas/ })
  await expect(current).toBeChecked()
  await current.uncheck()
  await form.getByLabel('Display name (optional)').fill('Synthetic release note')
  await form.getByRole('checkbox', { name: /Design release exports/ }).check()
  await form.getByRole('checkbox', { name: /Review layout edge cases/ }).check()
  await form.getByRole('button', { name: 'Save artifact' }).click()
  const artifact = page.locator('.canvas-card[data-kind="artifact"]')
  const atlas = page.locator('.react-flow__node[data-id="agent:atlas-main"]')
  const edges = page.locator('[data-relation-kind="artifact"]')
  await expect(artifact).toHaveClass(/canvas-card--selected/)
  await expect(artifact.locator('.canvas-card__meta')).toHaveText('Artifact')
  await expect(edges).toHaveCount(2)
  await atlas.locator('.canvas-card__title').click()
  await atlas.locator('.canvas-card__branch').click()
  await expect(edges).toHaveCount(1)
  await artifact.click()
  await expect(edges).toHaveCount(2)
  await expect(artifact).toHaveClass(/canvas-card--selected/)
})
