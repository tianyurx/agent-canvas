import { test, expect, type Page } from '@playwright/test'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const stored = (p: Page) => p.evaluate(() => localStorage.getItem('canvas.assistant.memory.v1'))

async function open(p: Page) {
  await button(p, 'Settings').click()
  await button(p, 'Canvas assistant').click()
  await button(p, 'Memory & skills').click()
}

async function mac(p: Page, fail = false) {
  await p.addInitScript(fail => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Canvas Macintosh' })
    const w = window as any
    w.isTauri = true
    w.failGit = fail
    const entries: any[] = []
    w.__TAURI_INTERNALS__ = { async invoke(method: string, args: any) {
      if (method === 'snapshot') return { agents: [], spaces: [], relations: [], scanned: Date.now(), warning: null }
      if (method === 'runtime_detect') return ['ollama']
      if (method === 'memory_history') return entries.map(({ id, at, kind }) => ({ id, at, kind }))
      if (method === 'memory_record') {
        if (w.failGit) throw 'Local Git unavailable.'
        const { next, restore, expected, source } = args.change
        if (expected !== (entries[0]?.id ?? null)) throw 'Stale change.'
        if (source && (!restore || !entries.some(e => e.id === source))) throw 'Invalid restore.'
        if (JSON.stringify(next) === JSON.stringify(entries[0]?.next)) return entries[0].id
        const id = String(entries.length + 1).repeat(40)
        const kind = !next ? 'missing' : restore ? 'restore' : !entries.length ? 'baseline' : 'edit'
        entries.unshift({ id, kind, at: Date.now(), next })
        return id
      }
      if (method === 'memory_revision') return entries.find(e => e.id === args.commit).next
      if (method === 'memory_erase') {
        if (args.expected !== entries[0]?.id) throw 'Stale erase.'
        entries.length = 0
        return
      }
      throw Error('Unavailable')
    } }
  }, fail)
  await p.goto('/')
}

test('Mac bridge versions preferences, skills and lessons, then previews a restore after clearing', async ({ page: p }) => {
  await mac(p)
  await button(p, 'Set preferences').click()
  await p.locator('.ws-edit textarea').fill('Review website changes')
  await button(p, 'Lower cost').click()
  await button(p, 'Save to memory').click()
  await expect(p.locator('.ws-welcome')).toContainText('Saved on this device')
  await open(p)
  await p.getByLabel('Personal memory').fill('Only review staged work')
  await button(p, 'Add skill').click()
  await p.getByLabel('Skill 1 name').fill('Review CSS')
  await p.getByLabel('Skill 1 instructions').fill('Check spacing')
  await button(p, 'Save changes').click()
  await button(p, 'Clear history').click()
  await expect(p.locator('.canvas-memory')).toContainText('Git history stays available')
  await button(p, 'Confirm deletion').click()
  await button(p, 'Clear all memory & skills').click()
  await button(p, 'Confirm deletion').click()
  await expect(p.locator('.cm-save')).toContainText('Memory cleared')
  expect(await stored(p)).toBeNull()
  await p.locator('.cm-archive summary').click()
  const version = p.getByLabel('Memory version')
  await expect(version.locator('option')).toHaveCount(4)
  await version.selectOption({ index: 2 })
  await expect(p.locator('.cm-compare section').first()).toContainText('Empty')
  for (const text of ['Only review staged work', 'Review website changes', 'Check spacing']) {
    await expect(p.locator('.cm-compare section').last()).toContainText(text)
  }
  expect(await stored(p)).toBeNull()
  await p.getByLabel('Personal memory').fill('Unsaved')
  await expect(button(p, 'Restore version')).toBeDisabled()
  await button(p, 'Discard').click()
  await button(p, 'Restore version').click()
  await expect(p.getByLabel('Personal memory')).toHaveValue('Only review staged work')
  await expect(p.getByLabel('Skill 1 instructions')).toHaveValue('Check spacing')
  await expect(version.locator('option').nth(1)).toContainText('Restored')
  await expect(version.locator('option')).toHaveCount(5)
  await button(p, 'Erase all versions and memory…').click()
  await expect(p.locator('.cm-archive')).toContainText('cannot be undone')
  await button(p, 'Erase permanently').click()
  await expect(p.locator('.cm-archive')).toContainText('No versions yet')
  expect(await stored(p)).toBeNull()
})

test('Git failure preserves both drafts and a skipped welcome stays optional', async ({ page: p }) => {
  await mac(p, true)
  await button(p, 'Set preferences').click()
  await p.locator('.ws-edit textarea').fill('Keep this draft')
  await button(p, 'Save to memory').click()
  await expect(p.locator('.ws-edit [role=alert]')).toContainText('Git history update failed')
  await expect(p.locator('.ws-edit textarea')).toHaveValue('Keep this draft')
  expect(await stored(p)).toBeNull()
  await button(p, 'Skip').click()
  await open(p)
  await p.getByLabel('Personal memory').fill('Remember this')
  await button(p, 'Save changes').click()
  await expect(p.locator('.canvas-memory [role=alert]')).toContainText('Git history update failed')
  await expect(p.getByLabel('Personal memory')).toHaveValue('Remember this')
  expect(await stored(p)).toBeNull()
  await p.evaluate(() => { (window as any).failGit = false })
  await button(p, 'Save changes').click()
  await expect(p.locator('.cm-save')).toContainText('Memory and skills saved')
  expect(JSON.parse((await stored(p))!).memory).toBe('Remember this')
})

test('offline demo can recover a cleared version until reload without writing storage', async ({ page: p }) => {
  await p.goto('/')
  await open(p)
  await p.getByLabel('Personal memory').fill('A sample lesson')
  await button(p, 'Save changes').click()
  await button(p, 'Clear all memory & skills').click()
  await button(p, 'Confirm deletion').click()
  await p.locator('.cm-archive summary').click()
  await expect(p.locator('.cm-archive')).toContainText('No Git writes')
  await p.getByLabel('Memory version').selectOption({ index: 2 })
  await button(p, 'Restore version').click()
  await expect(p.getByLabel('Personal memory')).toHaveValue('A sample lesson')
  expect(await stored(p)).toBeNull()
  await p.reload()
  await open(p)
  await p.locator('.cm-archive summary').click()
  await expect(p.locator('.cm-archive')).toContainText('No versions yet')
})
