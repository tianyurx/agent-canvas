import { test, expect, type Page } from '@playwright/test'

type Request = { command: string; args: Record<string, unknown> }
type Fixture = { requests: Request[]; previewError: string; importError: string; complete?: () => void }

const id = 's:12345678-0000-4000-8000-000000000000'
const session = 'e834c61d-a8eb-4450-b273-b3e1671c614b'
const reviewLabel = 'I reviewed the destination and want to import the full transcript'

async function nativeComposer(page: Page, overrides: { previewError?: string; importError?: string; brief?: boolean } = {}) {
  await page.addInitScript(({ id, session, overrides }) => {
    const windowBridge = window as typeof window & {
      isTauri: boolean
      importFixture: Fixture
      __TAURI_INTERNALS__: { invoke: (command: string, args: Record<string, unknown>) => Promise<unknown> }
    }
    const fixture: Fixture = { requests: [], previewError: '', importError: '', ...overrides }
    // Import must still require review with background checks disabled.
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    if (overrides.brief) localStorage.setItem('canvas.conductor.handoff-preferences.v1', JSON.stringify({
      configured: true, route: 'another', includeExcerpt: true, approvedHome: '/fixture/codex-home',
    }))
    const source = { id, space: 'w1', provider: 'claude', kind: 'session', title: 'Import fixture', status: 'idle',
      updated: 1, history: false, parent: null, model: '', linked: true, context: null, total: null, sid: '' }
    const target = { ...source, id: 's:' + session, title: 'Review the export', provider: 'codex', routeRevision: 'b'.repeat(64) }
    windowBridge.isTauri = true
    windowBridge.importFixture = fixture
    windowBridge.__TAURI_INTERNALS__ = {
      async invoke(command, args) {
      if(command==='workflow_library')return null // Canvas reads only its own folder here.
        if (command === 'pending_questions') return []
        if (command === 'snapshot') return {
          agents: overrides.brief ? [{ ...source, routeRevision: 'a'.repeat(64) }, target] : [source],
          spaces: [{ id: 'w1', name: 'fixture', project: 'Import', branch: 'main', source: 'conductor' }],
          scanned: Date.now(), relations: [], warning: null,
        }
        if (command === 'detail') return { events: overrides.brief ? [{kind:'user',text:'UNREVIEWED EXCERPT',at:1}] : [],
          before: null, source: 'fixture', output: null, warning: null }
        fixture.requests.push({ command, args })
        if (command === 'codex_import_preview') {
          if (fixture.previewError) throw new Error(fixture.previewError)
          return { workspace: '/fixture/workspace', home: '/fixture/codex-home', bytes: 2048, records: 4, revision: 'fixture-revision',
            checkout:{branch:null,commit:'8a0f7c2effdf6915aef153e550bde15512bc34d9',index:false} }
        }
        if (command === 'codex_import') {
          if (fixture.importError) throw new Error(fixture.importError)
          return new Promise<string>((resolve) => { fixture.complete = () => resolve(session) })
        }
        throw new Error('Unexpected command ' + command)
      },
    }
  }, { id, session, overrides })
  await page.goto('/')
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: 'Import fixture' }).click()
  if (overrides.brief) await expect(page.getByText('UNREVIEWED EXCERPT', {exact:true}).first()).toBeVisible()
  await page.getByRole('button', { name: 'Hand off', exact: true }).click()
  return page.getByRole('dialog', { name: 'Draft handoff' })
}

// On a Mac the message box of the open chat reads its models, the permission to send and the app's
// name. Those reads are not part of a handoff. Every other command is checked.
const messageBox = ['conductor_models', 'conductor_access', 'plugin:app|name']
const requests = (page: Page) => page.evaluate(ignored =>
  (window as typeof window & { importFixture: Fixture }).importFixture.requests.filter(r => !ignored.includes(r.command)), messageBox)

test('browser import is explicitly simulated for Claude and unavailable for Codex', async ({ page }) => {
  await page.setViewportSize({ width: 970, height: 640 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Hand off', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Draft handoff' })
  await modal.getByRole('button', { name: 'Codex CLI', exact: true }).click()
  await expect(modal).toContainText('Demo mode uses a sample transcript')
  await expect(modal).toContainText('Codex home')
  await expect(modal).toContainText('32,768 bytes')
  const simulate = modal.getByRole('button', { name: 'Simulate import' })
  await expect(simulate).toBeDisabled()
  await modal.getByRole('checkbox', { name: reviewLabel }).check()
  await expect(simulate).toBeInViewport()
  await simulate.click()
  await expect(modal.getByRole('status')).toContainText('Simulated Codex import')
  await expect(modal.getByLabel('Codex resume command')).toContainText('codex resume ')
  await modal.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.getByTestId('graph-handoff')).toHaveCount(0)

  await page.locator('.sidebar .space-button').filter({ hasText: 'orbit' }).click()
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: 'Design release exports' }).click()
  await page.getByRole('button', { name: 'Hand off', exact: true }).click()
  await expect(modal.getByRole('button', { name: 'Codex CLI', exact: true })).toHaveCount(0)
})

test('native import requires explicit review, uses the preview revision and locks while writing', async ({ page }) => {
  const modal = await nativeComposer(page)
  expect(await requests(page)).toEqual([])
  await modal.getByRole('button', { name: 'Codex CLI', exact: true }).click()
  await expect(modal).toContainText('/fixture/workspace')
  await expect(modal).toContainText('/fixture/codex-home')
  await expect(modal.locator('.checkout-details')).toContainText('Detached HEAD · 8a0f7c2effdf · No index')
  await expect(modal).toContainText('Check unstaged changes and untracked files separately')
  await expect(modal).toContainText('2,048 bytes')
  await expect(modal).toContainText('4 user and assistant records')
  expect(await requests(page)).toEqual([{ command: 'codex_import_preview', args: { id } }])
  const submit = modal.getByRole('button', { name: 'Import into Codex' })
  await expect(submit).toBeDisabled()
  await modal.getByRole('checkbox', { name: reviewLabel }).check()
  await submit.click()
  await expect(modal.getByRole('button', { name: 'Importing…' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(modal).toBeVisible()
  expect(await requests(page)).toEqual([
    { command: 'codex_import_preview', args: { id } },
    { command: 'codex_import', args: { id, revision: 'fixture-revision' } },
  ])
  await page.evaluate(() => (window as typeof window & { importFixture: Fixture }).importFixture.complete?.())
  await expect(modal.getByRole('status')).toContainText('Codex session imported')
  await expect(modal.getByLabel('Codex resume command')).toHaveText('codex resume ' + session)
  await expect(modal).toContainText('Enable Standalone sessions in Filter')
  await expect(page.getByTestId('graph-handoff')).toHaveCount(0)
})

test('an unverified source can become a manual brief without an automatic excerpt or recipient', async ({page}) => {
  await page.setViewportSize({width:970,height:640})
  const previewError = 'Some records belong to another Claude chat, subagent or working directory. Import stopped. Review the original chat or write a brief instead.'
  const modal = await nativeComposer(page, {brief:true, previewError})
  const brief = modal.getByLabel('Handoff brief')
  const recipient = modal.getByRole('radio',{name:/Review the export/})
  await expect(brief).toHaveValue(/UNREVIEWED EXCERPT/)
  await recipient.check()
  await modal.getByLabel('Task goal').fill('Review just the public export')
  await modal.getByRole('button',{name:'Codex CLI',exact:true}).click()
  await expect(modal.getByRole('alert')).toHaveText(previewError)
  await expect(modal.getByRole('button',{name:'Import into Codex'})).toHaveCount(0)
  const fallback = modal.getByRole('button',{name:'Write a brief'})
  await expect(fallback).toBeInViewport()
  await fallback.click()
  await expect(recipient).not.toBeChecked()
  await expect(brief).not.toHaveValue(/UNREVIEWED EXCERPT/)
  await expect(brief).toHaveValue(/Review just the public export/)
  await expect(modal.getByRole('button',{name:'Add recent excerpt'})).toHaveCount(0)
  await expect(modal.getByRole('button',{name:'Copy and open target'})).toBeDisabled()
  await recipient.check()
  await expect(modal.getByRole('button',{name:'Copy and open target'})).toBeEnabled()
  expect(await requests(page)).toEqual([{command:'codex_import_preview',args:{id}}])
})

test('a manually edited brief survives import failure and needs a recipient-specific review', async ({page}) => {
  const modal = await nativeComposer(page, {brief:true, previewError:'Transcript has mixed sessions.'})
  const brief = modal.getByLabel('Handoff brief')
  await expect(brief).toHaveValue(/UNREVIEWED EXCERPT/)
  const edit = await brief.inputValue() + ' My changes'
  await brief.fill(edit)
  await modal.getByRole('button',{name:'Codex CLI',exact:true}).click()
  await modal.getByRole('button',{name:'Review edited brief'}).click()
  await expect(brief).toHaveValue(edit)
  const confirm = modal.getByRole('checkbox',{name:'I checked this brief for the selected recipient'})
  const copy = modal.getByRole('button',{name:'Copy and open target'})
  await expect(confirm).toBeDisabled()
  await modal.getByRole('radio',{name:/Review the export/}).check()
  await expect(copy).toBeDisabled()
  await brief.fill('My changes')
  await confirm.check()
  await expect(copy).toBeEnabled()
  await brief.fill('A new change')
  await expect(confirm).not.toBeChecked()
  await expect(copy).toBeDisabled()
  await modal.getByRole('button',{name:'Rebuild from fields'}).click()
  await expect(confirm).toHaveCount(0)
  await expect(brief).not.toHaveValue(/UNREVIEWED EXCERPT/)
  expect(await requests(page)).toEqual([{command:'codex_import_preview',args:{id}}])
})

test('a failed recheck after a submission never offers an unsent shortcut', async ({page}) => {
  const modal = await nativeComposer(page, {brief:true, importError:'Check the original thread.'})
  await modal.getByRole('button',{name:'Codex CLI',exact:true}).click()
  await modal.getByRole('button',{name:'Import into Codex'}).click()
  await expect(modal.getByRole('alert')).toHaveText('Check the original thread.')
  await page.evaluate(() => { (window as typeof window & { importFixture: Fixture }).importFixture.previewError = 'History unavailable.' })
  await modal.getByRole('button',{name:'Review import again'}).click()
  await expect(modal.getByRole('alert')).toHaveText('History unavailable.')
  await expect(modal).toContainText('A thread may already exist.')
  await expect(modal.getByRole('button',{name:'Write a brief'})).toHaveCount(0)
  await expect(modal).not.toContainText('No import requested')
  expect((await requests(page)).map(r=>r.command)).toEqual(['codex_import_preview','codex_import','codex_import_preview'])
})

test('native preview and revision errors require a fresh explicit review', async ({ page }) => {
  const modal = await nativeComposer(page, { previewError: 'Wait until this Claude session is idle.', importError: 'The transcript changed. Review it again.' })
  await modal.getByRole('button', { name: 'Codex CLI', exact: true }).click()
  await expect(modal.getByRole('alert')).toHaveText('Wait until this Claude session is idle.')
  await expect(modal.getByRole('button', { name: 'Import into Codex' })).toHaveCount(0)
  await page.evaluate(() => { (window as typeof window & { importFixture: Fixture }).importFixture.previewError = '' })
  await modal.getByRole('button', { name: 'Review import again' }).click()
  const review = modal.getByRole('checkbox', { name: reviewLabel })
  await expect(review).not.toBeChecked()
  await review.check()
  await modal.getByRole('button', { name: 'Import into Codex' }).click()
  await expect(modal.getByRole('alert')).toHaveText('The transcript changed. Review it again.')
  expect((await requests(page)).map((request) => request.command)).toEqual(['codex_import_preview', 'codex_import_preview', 'codex_import'])
  await modal.getByRole('button', { name: 'Review import again' }).click()
  await expect(review).not.toBeChecked()
  await expect(modal.getByRole('button', { name: 'Import into Codex' })).toBeDisabled()
})

test('reveal an imported chat with ledger evidence, separate from messages and drafts', async ({page}) => {
  await page.goto('/')
  await page.locator('.relay-create').click()
  await page.getByRole('button', {name:'Codex CLI',exact:true}).click()
  await page.getByRole('checkbox', { name: reviewLabel }).check()
  await page.getByRole('button', {name:'Simulate import'}).click()
  await page.getByRole('button', {name:'Show on canvas'}).click()
  await expect(page.locator('[data-relation-kind="import"]')).toHaveAccessibleName('Open import evidence (1)')
  await expect(page.locator('.link-evidence')).toContainText('Simulated transcript import')
  await expect(page.locator('.canvas-card--selected')).toHaveCount(2)
  await expect(page.getByTestId('graph-handoff')).toHaveCount(0)
  await page.getByRole('button', {name:'Show workspace map'}).click()
  await expect(page.locator('.canvas-counts')).toContainText('4 messages')
  await page.reload()
  await page.locator('.filter-button').click()
  await page.getByLabel('Standalone sessions').check()
  await expect(page.locator('[data-relation-kind="import"]')).toHaveCount(0)
})
