import { test, expect, type Page } from '@playwright/test'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const dialog = (p: Page) => p.getByRole('dialog', { name: 'Git history' })
const source = '/fixture/App & Docs/src/[page].tsx'
const commands = (p: Page) => p.evaluate(() => (window as any).requests as Array<{ cmd: string; args: Record<string, string> }>)
const setDisk = (p: Page, state: string) => p.evaluate(value => { (window as any).disk = value }, state)

async function desktop(p: Page, mac = true) {
  await p.clock.install()
  await p.addInitScript(({ address, mac }) => {
    Object.defineProperty(navigator, 'userAgent', { value: mac ? 'AppleWebKit (Macintosh)' : 'Linux' })
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    const requests: unknown[] = []
    const agent = { id: 'a', space: 'w', title: 'Example', parent: null, provider: 'Codex', linked: true,
      sid: 'a', updated: 1, status: 'working', kind: 'session', history: false, context: null, model: '', total: null }
    const state = () => {
      const revision = (window as any).disk
      const kind = revision === 'missing' ? 'missing' : revision === 'restored' ? 'restore' : 'external'
      return { revision, exists: kind !== 'missing', history: [
        { id: revision, kind, at: 2000 }, { id: 'earlier-deletion', kind: 'missing', at: 1500 },
        { id: 'original', kind: 'baseline', at: 1000 },
      ] }
    }
    Object.assign(window, { isTauri: true, requests, disk: 'edited', __TAURI_INTERNALS__: {
      async invoke(cmd: string, args: Record<string, string>) {
        if (cmd === 'snapshot') return { agents: [agent], spaces: [{ id: 'w', name: 'Workspace', source: 'conductor', project: 'UI', branch: 'main' }],
          scanned: Date.now(), relations: [], warning: null, artifactDiscovery: true }
        if (cmd === 'artifact_sources') return [{ id: agent.id, items: [
          { address, kind: 'output', at: 10 }, ...Array.from({ length: 7 }, (_, n) => ({ address: '/fixture/file-' + n + '.ts', kind: 'reference', at: n })),
          { address: '/fixture/index.html', kind: 'reference', at: 12 },
        ] }]
        if (cmd === 'detail') return { events: [], before: null, source: 'fixture', output: null, warning: null }
        if (cmd === 'code_editors') return [{ id: 'zed', name: 'Zed' }]
        if (cmd === 'edit_source' || cmd.startsWith('code_')) requests.push({ cmd, args })
        if (cmd === 'edit_source') {
          if (state().revision === 'error') throw 'Unable to save a Git revision. Editor launch cancelled.'
          return
        }
        if (cmd === 'code_snapshot') {
          if (state().revision === 'error') throw 'Unable to save a Git revision.'
          return args.revision === state().revision ? null : state()
        }
        if (cmd === 'code_compare' || cmd === 'code_restore') {
          if (args.revision !== state().revision) throw 'File changed. Refresh history.'
          if (args.commit !== 'original') throw 'Wrong revision'
          if (cmd === 'code_compare') return (state().exists ? '-edited' : 'Create file') + '\n+original'
          ;(window as any).disk = 'restored'
          return state()
        }
        throw Error('Unsupported fixture command')
      },
    } })
  }, { address: source, mac })
  await p.goto('/')
  await button(p, 'Edit source [page].tsx').click()
  await expect(button(p, 'Open in editor')).toBeEnabled()
}

test('offline revisions preview changed and missing files and never write real paths or contents', async ({ page: p }) => {
  await p.goto('/#code')
  await button(p, 'Git history').click()
  await expect(dialog(p)).toContainText('Offline demo')
  await expect(button(p, 'Restore revision')).toHaveCount(0)
  await button(p, 'Compare').click()
  await expect(dialog(p).getByLabel('Diff preview')).toContainText('-export const zoom = 2')
  await button(p, 'Restore revision').click()
  await button(p, 'Cancel').click()
  await expect(button(p, 'Confirm restore')).toHaveCount(0)
  await button(p, 'Restore revision').click()
  await button(p, 'Confirm restore').click()
  await expect(dialog(p)).toContainText('No file was written')
  await button(p, 'Close Git history').click()
  await button(p, 'Edit source export.py').click()
  await button(p, 'Git history').click()
  await expect(dialog(p)).toContainText('File missing')
  await button(p, 'Compare').click()
  await expect(dialog(p).getByLabel('Diff preview')).toContainText('Create file')
  await button(p, 'Recreate file').click()
  await button(p, 'Confirm restore').click()
  await expect(dialog(p)).toContainText('No file was written')
  await expect(dialog(p).locator('option:disabled').filter({ hasText: 'Missing file' })).toHaveCount(1)
  await expect(button(p, 'Recreate file')).toHaveCount(0)
  await button(p, 'Compare').click()
  await expect(dialog(p)).toContainText('matches the current file')
  await expect(button(p, 'Restore revision')).toHaveCount(0)
  expect(await p.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/export\.py|Canvas\.tsx|zoom =|Export ready/)
})

test('only enrolled files are watched after the inspector and discovery close, including recovery from the shelf', async ({ page: p }) => {
  await desktop(p)
  await p.clock.fastForward(5100)
  expect(await commands(p)).toEqual([])
  await button(p, 'Open in editor').click()
  await expect(p.locator('.code-protection')).toContainText('Saved in local Git')
  await button(p, 'Hide details').first().click()
  await button(p, 'Auto-link outputs').click()
  await expect(p.locator('.shelf-link')).toHaveCount(0)
  await setDisk(p, 'missing')
  await p.clock.fastForward(5100)
  await expect(p.locator('.code-alerts')).toContainText('Missing')
  expect(await commands(p)).toEqual([
    { cmd: 'edit_source', args: { address: source, editor: 'zed' } },
    { cmd: 'code_snapshot', args: { address: source } },
    { cmd: 'code_snapshot', args: { address: source, revision: 'edited' } },
  ])
  await p.locator('.code-alerts button').click()
  await expect(dialog(p)).toContainText(source)
  await button(p, 'Compare').click()
  await button(p, 'Recreate file').click()
  expect((await commands(p)).some(row => row.cmd === 'code_restore')).toBe(false)
  await button(p, 'Confirm restore').click()
  await expect(dialog(p)).toContainText('File restored')
  await expect(p.locator('.code-alerts')).toHaveCount(0)
  const args = { address: source, revision: 'missing', commit: 'original' }
  expect((await commands(p)).slice(-2)).toEqual([{ cmd: 'code_compare', args }, { cmd: 'code_restore', args }])
  await dialog(p).getByRole('button', { name: 'Stop watching' }).click()
  const total = (await commands(p)).length
  await p.clock.fastForward(11000)
  expect(await commands(p)).toHaveLength(total)
  expect(await p.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/\[page\]|original|edited|restored/)
})

test('a poll invalidates consent and a disk change after review is refused even before the next poll', async ({ page: p }) => {
  await desktop(p)
  await button(p, 'Git history').click()
  await expect(dialog(p).locator('option:disabled').filter({ hasText: 'Missing file' })).toHaveCount(1)
  await button(p, 'Compare').click()
  await button(p, 'Restore revision').click()
  await p.clock.fastForward(5100)
  await expect(button(p, 'Confirm restore')).toBeVisible()
  await setDisk(p, 'newer')
  await p.clock.fastForward(5100)
  await expect(dialog(p)).toContainText('Compare again')
  await expect(button(p, 'Confirm restore')).toHaveCount(0)
  await button(p, 'Compare').click()
  await button(p, 'Restore revision').click()
  await setDisk(p, 'even-newer')
  await button(p, 'Confirm restore').click()
  await expect(dialog(p).getByRole('alert')).toContainText('File changed')
  await expect(button(p, 'Confirm restore')).toHaveCount(0)
  await button(p, 'Refresh history').click()
  await expect(dialog(p)).toContainText('even-new')
  await expect(button(p, 'Restore revision')).toHaveCount(0)
  expect((await commands(p)).filter(row => row.cmd === 'code_restore')).toEqual([
    { cmd: 'code_restore', args: { address: source, revision: 'newer', commit: 'original' } },
  ])
})

test('failed background capture pauses checks and reports a recoverable error', async ({ page: p }) => {
  await desktop(p)
  await button(p, 'Open in editor').click()
  await expect(p.locator('.code-protection')).toContainText('Saved in local Git')
  await setDisk(p, 'error')
  await p.clock.fastForward(5100)
  await expect(p.locator('.code-protection [role=alert]')).toContainText('Unable to save')
  const total = (await commands(p)).length
  await p.clock.fastForward(11000)
  expect(await commands(p)).toHaveLength(total)
  await setDisk(p, 'newer')
  await button(p, 'Git history').click()
  await expect(dialog(p)).toContainText('newer')
  await expect(p.locator('.code-alerts')).toHaveCount(0)
})

test('unsupported desktops retain editor access without history commands', async ({ page: p }) => {
  await desktop(p, false)
  await expect(button(p, 'Git history')).toHaveCount(0)
  await button(p, 'Open in editor').click()
  await expect(p.locator('.source-editor')).toContainText('Open request sent')
  await p.clock.fastForward(5100)
  expect(await commands(p)).toEqual([{ cmd: 'edit_source', args: { address: source, editor: 'zed' } }])
})

test('a failed launch never enrolls the path or claims a successful open', async ({ page: p }) => {
  await desktop(p)
  await setDisk(p, 'error')
  await button(p, 'Open in editor').click()
  await expect(p.locator('.source-editor [role=alert]')).toContainText('Editor launch cancelled')
  await expect(p.locator('.code-protection')).not.toContainText('Saved in local Git')
  await p.clock.fastForward(5100)
  expect(await commands(p)).toEqual([{ cmd: 'edit_source', args: { address: source, editor: 'zed' } }])
})

test('watching is bounded to eight recently opened paths and includes editable local HTML', async ({ page: p }) => {
  await desktop(p)
  for (const path of ['[page].tsx', ...Array.from({ length: 7 }, (_, n) => 'file-' + n + '.ts'), 'index.html']) {
    await p.locator('.shelf-link').filter({ hasText: path }).click()
    await button(p, 'Open in editor').click()
    await expect(p.locator('.code-protection')).toContainText('Saved in local Git')
  }
  const before = (await commands(p)).length
  await p.clock.fastForward(5100)
  const polls = (await commands(p)).slice(before).filter(row => row.cmd === 'code_snapshot')
  expect(polls).toHaveLength(8)
  expect(polls.map(row => row.args.address)).not.toContain(source)
  expect(polls.map(row => row.args.address)).toContain('/fixture/index.html')
  expect(polls.every(row => row.args.revision === 'edited')).toBe(true)
})
