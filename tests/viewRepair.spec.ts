import { expect, test, type Page } from '@playwright/test'

// Use the same ES module instance as the running Vite app.
const moduleURL = '/src/canvasViewRepair.ts'
async function inspect(page: Page) {
  return page.evaluate(async url => (await import(url)).inspectView(), moduleURL)
}
async function repair(page: Page, action: string) {
  return page.evaluate(async ([url, name]) => (await import(url)).repairView(name), [moduleURL, action])
}
const card = (page: Page) => page.locator('.react-flow__node[data-id="agent:atlas-main"]')
const position = (page: Page) => card(page).evaluate(node => node.style.transform)
const viewport = (page: Page) => page.locator('.react-flow__viewport').evaluate(node => node.style.transform)
async function drag(page: Page, dx: number, dy: number) {
  const box = (await card(page).boundingBox())!
  await page.mouse.move(box.x + 40, box.y + 32)
  await page.mouse.down()
  await page.mouse.move(box.x + 40 + dx, box.y + 32 + dy, { steps: 10 })
  await page.mouse.up()
}
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Hide details', exact: true }).first().click()
  await expect(page.locator('.react-flow__edge-path')).toHaveCount(11)
  await expect.poll(() => inspect(page)).toMatchObject({ available: true })
})

test('fit and layout undo restore moved cards and camera, preserving all connections', async ({ page }) => {
  const original = await position(page)
  const camera = await viewport(page)
  await drag(page, 720, 470)
  const dropped = await position(page)
  expect(dropped).not.toBe(original)
  const state = await inspect(page)
  expect(state).toEqual({ available: true, nodes: 10, edges: 11, drawn: 11, overlap: false, moved: 1, offscreen: expect.any(Number), canUndo: false })
  expect(await repair(page, 'other')).toBe(false)
  for (const action of ['fit', 'layout']) {
    expect(await repair(page, action)).toBe(true)
    await expect.poll(() => viewport(page)).not.toEqual(camera)
    await expect.poll(() => position(page)).toBe(action === 'fit' ? dropped : original)
    await expect.poll(() => inspect(page)).toMatchObject({ canUndo: true, offscreen: 0, moved: action === 'fit' ? 1 : 0 })
    await expect(page.locator('.react-flow__edge-path')).toHaveCount(11)
    await page.getByRole('button', { name: 'Refresh', exact: true }).click()
    expect(await repair(page, 'undo')).toBe(true)
    await expect.poll(() => position(page)).toBe(dropped)
    await expect.poll(() => viewport(page)).toBe(camera)
    expect(await inspect(page)).toEqual(state)
    expect(await repair(page, 'undo')).toBe(false)
  }
})

test('undo cannot overwrite a new drag or cross to another workbench', async ({ page }) => {
  expect(await repair(page, 'layout')).toBe(true)
  await expect.poll(() => inspect(page)).toMatchObject({ canUndo: true })
  await drag(page, 40, 60)
  const moved = await position(page)
  expect(await repair(page, 'undo')).toBe(false)
  expect(await position(page)).toBe(moved)
  expect(await repair(page, 'fit')).toBe(true)
  await page.getByRole('button', { name: 'Open workbench studio/relay' }).click()
  await expect(page.locator('.canvas-membership')).toHaveCount(2)
  expect(await repair(page, 'undo')).toBe(false)
  expect(await inspect(page)).toMatchObject({ available: true, canUndo: false, moved: 0 })
})

test('a stale recommendation can be detected and a repair cannot interrupt dragging', async ({ page }) => {
  const unchanged = await page.evaluateHandle(async url => {
    const api = await import(url)
    const before = api.viewRevision()
    return () => Object.is(before, api.viewRevision())
  }, moduleURL)
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  expect(await unchanged.evaluate(check => check())).toBe(true)
  const box = (await card(page).boundingBox())!
  await page.mouse.move(box.x + 40, box.y + 32)
  await page.mouse.down()
  await page.mouse.move(box.x + 290, box.y + 112, { steps: 10 })
  expect(await unchanged.evaluate(check => check())).toBe(false)
  expect(await repair(page, 'layout')).toBe(false)
  await page.mouse.up()
  await expect.poll(() => inspect(page)).toMatchObject({ available: true, moved: 1 })
})
