import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

let out = ''
test.beforeAll(() => {
  out = mkdtempSync(join(tmpdir(), 'canvas-gallery-'))
  execFileSync(process.execPath, ['templates/tools/build.mjs', out])
})
test.afterAll(() => rmSync(out, { recursive: true, force: true }))

const cases = [
  { file: 'templates.html', sentence: 'I need to check a release before it ships', first: 'Release readiness', word: 'release', none: 'Show all', home: 'index.html#codex' },
  { file: 'templates-zh.html', sentence: '帮我看看这次发布能不能上线', first: '软件发布验收', word: '发布', none: '查看全部', home: 'zh.html#codex' },
]
for (const c of cases) test(`the gallery finds a template from a whole sentence · ${c.file}`, async ({ page }) => {
  await page.goto(pathToFileURL(join(out, c.file)).href)
  const tiles = page.locator('#grid > *')
  const all = await tiles.count()
  expect(all).toBeGreaterThan(5)
  await page.fill('#search', c.sentence)
  await expect(tiles.first()).toContainText(c.first)
  expect(await tiles.count()).toBeLessThan(all)
  await page.fill('#search', c.word)
  await expect(tiles.first()).toContainText(c.first)
  await page.fill('#search', 'zzzz')
  await expect(page.locator('#grid')).toContainText(c.none)
  await page.fill('#search', '')
  await expect(tiles).toHaveCount(all)
  await expect(page.locator('.tryConnect a')).toHaveAttribute('href', c.home)
})
