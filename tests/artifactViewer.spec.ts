import { test, expect, type Page } from '@playwright/test'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const viewer = (p: Page) => p.getByRole('dialog', { name: 'Canvas viewer' })
const control = (p: Page, name: string) => viewer(p).getByRole('button', { name, exact: true })
const choose = (p: Page, name: string) => p.locator('.shelf-link').getByText(name, { exact: true }).click()
const calls = (p: Page) => p.evaluate(() => Reflect.get(window, 'actions'))
const samples = {
  Release: 'http://localhost:4173/release',
  Website: 'https://example.invalid/release?tab=layout#example',
  Remote: 'https://example.invalid/view.jpg?size=3',
  HTML: '/fixture/Site & pages/home.HTML',
  HTM: '/fixture/page.htm',
  PNG: '/fixture/screen.png',
  JPEG: '/fixture/cover.JPEG',
  JPG: '/fixture/card.jpg',
  GIF: '/fixture/walk.gif',
  WebP: '/fixture/lake.webp',
  Notes: '/fixture/readme.md',
  Code: '/fixture/entry.ts',
  PDF: '/fixture/guide.pdf',
}

async function desktop(p: Page, mac = true) {
  await p.addInitScript(({ entries, mac }) => {
    Object.defineProperty(navigator, 'userAgent', { value: mac ? 'Macintosh' : 'Linux' })
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    const bookmarks = Object.entries(entries).map(([name, address], i) => ({
      name, address, id: 'artifact:' + String(i).padStart(32, '0'), links: [],
    }))
    localStorage.setItem('canvas.artifacts.v1', JSON.stringify(bookmarks))
    const actions: unknown[] = []
    Object.assign(window, { isTauri: true, actions, __TAURI_INTERNALS__: {
      async invoke(cmd: string, args: { address: string }) {
        if (cmd === 'snapshot') return { spaces: [], agents: [], relations: [], scanned: 1, warning: null }
        if (cmd === 'code_editors') return []
        if (['open_artifact', 'view_artifact', 'preview_artifact'].includes(cmd)) {
          actions.push({ cmd, args })
          if (cmd === 'view_artifact' && sessionStorage.getItem('reject')) throw sessionStorage.getItem('reject')
          return
        }
        throw Error('Unsupported fixture command')
      },
    } })
  }, { entries: samples, mac })
  await p.goto('/')
}

test('Mac viewer receives only a clicked address, including manual images, offline pages and localhost', async ({ page: p }) => {
  await desktop(p)
  const expected = []
  for (const [name, address] of Object.entries(samples)) {
    await choose(p, name)
    const open = button(p, 'Open in Canvas')
    if (['Notes', 'PDF', 'Code'].includes(name)) {
      await expect(open).toHaveCount(0)
      continue
    }
    const hint = address.startsWith('http') ? 'isolated web session' : name.startsWith('HTM') ? 'Scripts and linked assets are blocked' : 'local image'
    await expect(p.locator('.artifact-open')).toContainText(hint)
    await expect(button(p, 'Preview image')).toHaveCount(0)
    expect(await calls(p)).toEqual(expected)
    await open.click()
    expected.push({ cmd: 'view_artifact', args: { address } })
    expect(await calls(p)).toEqual(expected)
    await expect(viewer(p)).toHaveCount(0)
  }
  await choose(p, 'Website')
  await button(p, 'Open website').click()
  expect(await calls(p)).toEqual([...expected, { cmd: 'open_artifact', args: { address: samples.Website } }])
})

test('viewer errors belong to the selected artifact and never send it externally without a separate click', async ({ page: p }) => {
  await desktop(p)
  await p.evaluate(() => sessionStorage.setItem('reject', 'Cannot read this file.'))
  await choose(p, 'PNG')
  await button(p, 'Open in Canvas').click()
  await expect(p.locator('.artifact-open [role=alert]')).toContainText('Cannot read this file.')
  await expect(p.locator('.artifact-open [role=alert]')).toContainText('Open file')
  await choose(p, 'Website')
  await expect(p.locator('.artifact-open [role=alert]')).toHaveCount(0)
  expect(await calls(p)).toEqual([{ cmd: 'view_artifact', args: { address: samples.PNG } }])
  await choose(p, 'PNG')
  await button(p, 'Open in Canvas').click()
  await button(p, 'Open file').click()
  await expect(p.locator('.artifact-open [role=alert]')).toHaveCount(0)
  expect((await calls(p)).map((action: { cmd: string }) => action.cmd)).toEqual(['view_artifact', 'view_artifact', 'open_artifact'])
})

test('missing bookmarks offer a path correction without retrying the missing file externally', async ({ page: p }) => {
  await desktop(p)
  await p.evaluate(() => sessionStorage.setItem('reject', 'The artifact file was not found.'))
  await choose(p, 'PNG')
  await button(p, 'Open in Canvas').click()
  const error = p.locator('.artifact-open [role=alert]')
  await expect(error).toContainText('Edit links')
  await expect(error).not.toContainText('Open file')
  await button(p, 'Edit links').click()
  await expect(p.getByLabel('URL or absolute file path')).toHaveValue(samples.PNG)
  expect(await calls(p)).toEqual([{ cmd: 'view_artifact', args: { address: samples.PNG } }])
})

test('non-Mac desktops keep the original external actions', async ({ page: p }) => {
  await desktop(p, false)
  await choose(p, 'HTML')
  await expect(button(p, 'Open in Canvas')).toHaveCount(0)
  await button(p, 'Open file').click()
  await choose(p, 'Website')
  await expect(button(p, 'Open in Canvas')).toHaveCount(0)
  await button(p, 'Open website').click()
  expect(await calls(p)).toEqual([samples.HTML, samples.Website].map(address => ({ cmd: 'open_artifact', args: { address } })))
})

test('offline sample website has local navigation and zoom without opening real web content', async ({ page: p }) => {
  const requests: string[] = []
  await p.route('http://localhost:4173/**', route => { requests.push(route.request().url()); return route.abort() })
  await p.goto('/#viewer')
  await expect(p.locator('.artifact-address')).toHaveText(samples.Release)
  await expect(viewer(p)).toHaveCount(0)
  await button(p, 'Open in Canvas').click()
  await expect(viewer(p)).toContainText('Offline demo')
  await expect(viewer(p)).toContainText('Sample website')
  await expect(viewer(p).locator('iframe, object, embed, img, a[href]')).toHaveCount(0)
  await expect(control(p, 'Back')).toBeDisabled()
  await control(p, 'Explore the trail').click()
  await expect(viewer(p).getByRole('heading')).toHaveText('Mirror Lake Loop')
  await control(p, 'Back').click()
  await expect(viewer(p).locator('.viewer-address')).toContainText(samples.Release)
  await control(p, 'Forward').click()
  await expect(viewer(p).locator('.viewer-address')).toContainText('/trails/mirror-lake')
  await control(p, 'Zoom in').click()
  await expect(control(p, 'Reset zoom')).toHaveText('125%')
  await control(p, 'Reload').click()
  await expect(viewer(p)).toContainText('Reloaded')
  await expect(viewer(p).getByRole('heading')).toHaveText('Mirror Lake Loop')
  await control(p, 'Reset zoom').click()
  await expect(control(p, 'Reset zoom')).toHaveText('100%')
  await control(p, 'Done').click()
  await expect(viewer(p)).toHaveCount(0)
  expect(requests).toEqual([])
  expect(p.url()).toContain('/#viewer')
})

test('offline image demo scales the illustration, keeps controls in reach and closes on Escape', async ({ page: p }) => {
  await p.goto('/#viewer')
  await choose(p, 'canvas.png')
  await button(p, 'Open in Canvas').click()
  await expect(viewer(p)).toContainText('Sample image')
  await expect(viewer(p)).toContainText('No file opened')
  await expect(control(p, 'Back')).toBeDisabled()
  await expect(control(p, 'Forward')).toBeDisabled()
  const image = viewer(p).getByRole('img')
  const width = (await image.boundingBox())!.width
  await control(p, 'Zoom out').click()
  expect((await image.boundingBox())!.width).toBeLessThan(width)
  await p.setViewportSize({ width: 390, height: 710 })
  await control(p, 'Reload').click()
  await expect(viewer(p)).toContainText('Reloaded')
  await expect(control(p, 'Done')).toBeInViewport()
  await expect(image).toBeInViewport({ ratio: .99 })
  await p.keyboard.press('Escape')
  await expect(viewer(p)).toHaveCount(0)
  await expect(p.locator('.artifact-address')).toHaveText('/demo/design/canvas.png')
})
