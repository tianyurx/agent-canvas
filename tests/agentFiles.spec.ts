import { test, expect, type Page } from '@playwright/test'

async function openAgentFiles(page: Page) {
  await page.getByRole('button', { name: 'Agent files', exact: true }).click()
  return page.getByRole('dialog', { name: 'Agent files' })
}

test('filter by scope, preview and save a change, and restore a prior revision', async ({ page }) => {
  await page.setViewportSize({ width: 970, height: 640 })
  await page.goto('/')
  const dialog = await openAgentFiles(page)
  const picker = dialog.getByRole('navigation', { name: 'Available agent files' })
  await expect(picker.getByRole('button')).toHaveCount(5)
  await dialog.getByLabel('File type').selectOption('skill')
  await dialog.getByLabel('File scope').selectOption('personal')
  await expect(picker.getByRole('button')).toHaveCount(1)
  await picker.getByRole('button', { name: /summarize/ }).click()
  await expect(dialog.getByLabel('File path')).toHaveText('/demo/.agents/skills/summarize/SKILL.md')
  await expect(dialog.getByText('Personal scope · across workspaces')).toBeVisible()
  await dialog.getByLabel('File type').selectOption('')
  await dialog.getByLabel('File scope').selectOption('')
  await dialog.getByRole('searchbox').fill('project claude memory')
  await expect(picker.getByRole('button')).toHaveCount(1)
  await picker.getByRole('button', { name: /MEMORY.md/ }).click()
  const contents = dialog.getByLabel('File contents')
  await expect(contents).toHaveValue(/dashboard uses local fixtures/)
  const original = await contents.inputValue()
  await contents.fill(original + '\n- Check the weekly comparison.\n')
  const review = dialog.getByRole('button', { name: 'Review changes' })
  await expect(review).toBeInViewport()
  await review.click()
  await expect(dialog.getByLabel('Diff preview')).toContainText('+\x2d Check the weekly comparison.')
  await dialog.getByRole('button', { name: 'Save file' }).click()
  await expect(dialog.getByRole('status')).toContainText('File saved')
  await dialog.getByRole('button', { name: 'History', exact: true }).click()
  await dialog.getByRole('button', { name: /Inspect revision Baseline/ }).click()
  await expect(dialog.getByLabel('Diff preview')).toContainText('-- Check the weekly comparison.')
  await dialog.getByRole('button', { name: 'Restore as new revision' }).click()
  await expect(dialog.getByRole('status')).toContainText('Restored as a new revision')
  await expect(dialog.getByRole('button', { name: /Inspect revision Restore/ })).toBeVisible()
  await dialog.getByRole('button', { name: 'Editor', exact: true }).click()
  await expect(contents).toHaveValue(original)
})

test('dirty close and file changes require explicit discard', async ({ page }) => {
  await page.goto('/')
  const dialog = await openAgentFiles(page)
  const files = dialog.getByRole('navigation', { name: 'Available agent files' })
  const contents = dialog.getByLabel('File contents')
  await expect(contents).toHaveValue(/Project instructions/)
  await contents.fill('Unsaved synthetic change')
  await files.getByRole('button', { name: /CLAUDE.md/ }).click()
  await expect(dialog.getByRole('alert')).toContainText('Discard unsaved edits?')
  await dialog.getByRole('button', { name: 'Keep editing' }).click()
  await expect(contents).toHaveValue('Unsaved synthetic change')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('alert')).toContainText('Closing this editor')
  await dialog.getByRole('button', { name: 'Discard edits' }).click()
  await expect(dialog).toHaveCount(0)
  await openAgentFiles(page)
  await expect(contents).toHaveValue(/Project instructions/)
})

test('new workspace skill stays a draft until saved and can be restored to missing', async ({ page }) => {
  await page.goto('/')
  const dialog = await openAgentFiles(page)
  await dialog.getByRole('button', { name: 'New skill', exact: true }).click()
  const create = dialog.getByRole('button', { name: 'Create skill draft' })
  await dialog.getByLabel('Skill name').fill('Invalid--Name')
  await expect(create).toBeDisabled()
  await dialog.getByLabel('Skill name').fill('release-review')
  await dialog.getByLabel('Skill provider').selectOption('Codex')
  await create.click()
  const contents = dialog.getByLabel('File contents')
  await expect(contents).toHaveValue(/name: release-review/)
  await expect(dialog.getByLabel('File path')).toHaveText('/demo/workspaces/atlas/.agents/skills/release-review/SKILL.md')
  await expect(dialog.getByText('File does not exist. Saving creates it at this path.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Review changes' }).click()
  await expect(dialog.getByLabel('Diff preview')).toContainText('--- /dev/null')
  await dialog.getByRole('button', { name: 'Save file' }).click()
  await expect(dialog.getByRole('status')).toContainText('File saved')
  await dialog.getByRole('button', { name: 'History', exact: true }).click()
  await dialog.getByRole('button', { name: /Inspect revision Before creation/ }).click()
  await expect(dialog.getByText(/This removes the file at the path shown/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Remove file and record revision' }).click()
  await expect(dialog.getByRole('status')).toContainText('File removed')
  await expect(dialog.getByText('File does not exist. Saving creates it at this path.')).toBeVisible()
  await dialog.getByRole('button',{name:'Close agent files'}).click()
  await openAgentFiles(page)
  await dialog.getByLabel('File type').selectOption('deleted')
  await dialog.getByRole('button',{name:/release-review.*Recoverable/}).click()
  await dialog.getByRole('button',{name:'Review last saved version'}).click()
  await expect(dialog.getByLabel('Diff preview')).toContainText('release-review')
  await dialog.getByRole('button',{name:'Restore as new revision'}).click()
  await expect(dialog.getByRole('status')).toContainText('Restored as a new revision')
  await dialog.getByRole('button',{name:'Editor', exact:true}).click()
  await expect(dialog.getByLabel('File contents')).toHaveValue(/name: release-review/)
})

test('a stale save keeps the draft and reloading uses the new disk baseline', async ({ page }) => {
  await page.addInitScript(() => {
    const bridge = window as typeof window & {
      isTauri: boolean; __TAURI_INTERNALS__: { invoke: (command: string, args: Record<string, string>) => Promise<unknown> }
    }
    let revision = 'before'
    let text = 'Original disk content'
    let stale = true
    bridge.isTauri = true
    bridge.__TAURI_INTERNALS__ = {
      async invoke(command, args) {
        if (command === 'snapshot') return {
          agents: [{ id: 's:test', space: 'w1', provider: 'claude', kind: 'session', title: 'File test session',
            status: 'idle', updated: 1, history: false, parent: null, model: '', linked: true, context: null, total: null, sid: '' }],
          spaces: [{ id: 'w1', name: 'fixture', project: 'Demo', branch: 'main', source: 'conductor' }],
          scanned: Date.now(), relations: [], warning: null,
        }
        if (command === 'detail') return { events: [], before: null, source: 'fixture', output: null, warning: null }
        if (command === 'agent_files')
          return [{ key: 'example', name: 'CLAUDE.md', path: '/fixture/CLAUDE.md', scope: 'workspace', kind: 'instructions', exists: true, provider: 'Claude' }]
        if (command === 'agent_file_read') return { revision, text, history: [], exists: true }
        if (command === 'agent_file_preview' && revision === args.revision) return '-' + text + '\n+' + args.text
        if (command === 'agent_file_save') {
          if (stale) {
            stale = false
            revision = 'external'
            text = 'Changed on disk'
            throw new Error('The file changed. Reload from disk to review it.')
          }
          if (revision !== args.revision) throw new Error('Unexpected stale revision')
          text = args.text
          revision = 'saved'
          return { revision, text, history: [], exists: true }
        }
        throw new Error('Unexpected command ' + command)
      },
    }
  })
  await page.goto('/')
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: 'File test session' }).click()
  const dialog = await openAgentFiles(page)
  const contents = dialog.getByLabel('File contents')
  await expect(contents).toHaveValue('Original disk content')
  await contents.fill('Keep this synthetic draft')
  await dialog.getByRole('button', { name: 'Review changes' }).click()
  await dialog.getByRole('button', { name: 'Save file' }).click()
  await expect(dialog.getByRole('alert')).toContainText('The file changed')
  await dialog.getByRole('button', { name: 'Reload from disk' }).click()
  await expect(contents).toHaveValue('Keep this synthetic draft')
  await dialog.getByRole('button', { name: 'Review changes' }).click()
  await expect(dialog.getByLabel('Diff preview')).toContainText('-Changed on disk')
  await dialog.getByRole('button', { name: 'Save file' }).click()
  await expect(dialog.getByRole('status')).toContainText('File saved')
})

test('the planning starter suggests a name and stays editable until reviewed and saved', async ({ page }) => {
  await page.setViewportSize({ width: 970, height: 640 })
  await page.goto('/')
  const dialog = await openAgentFiles(page)
  await dialog.getByRole('button', { name: 'New skill', exact: true }).click()
  const starter = dialog.getByLabel('Starter template')
  await expect(starter).toHaveValue('blank')
  await starter.selectOption({ label: 'Plan and delegate' })
  const name = dialog.getByLabel('Skill name')
  await expect(name).toHaveValue('plan-and-delegate')
  await name.fill('review-and-delegate')
  await starter.selectOption({ label: 'Blank skill' })
  await starter.selectOption({ label: 'Plan and delegate' })
  await expect(name).toHaveValue('review-and-delegate')
  await dialog.getByRole('button', { name: 'Create skill draft' }).click()
  const editor = dialog.getByLabel('File contents')
  await expect(editor).toHaveValue(/name: review-and-delegate[\s\S]*# Plan and delegate/)
  await expect(editor).toHaveValue(/When delegation is authorized and supported/)
  await expect(dialog.getByText('File does not exist. Saving creates it at this path.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Review changes' }).click()
  await expect(dialog.getByLabel('Diff preview')).toContainText('+# Plan and delegate')
  await dialog.getByRole('button', { name: 'Save file' }).click()
  await expect(dialog.getByRole('status')).toContainText('File saved')
})

test('Codex subagent drafts validate model and effort and can be rolled back', async ({ page }) => {
  await page.setViewportSize({ width: 970, height: 640 })
  await page.goto('/')
  const dialog = await openAgentFiles(page)
  await dialog.getByRole('button', { name: 'New subagent', exact: true }).click()
  await expect(dialog.getByLabel('Subagent name')).toHaveValue('quick-builder')
  await dialog.getByLabel('Subagent provider').selectOption('Codex')
  await dialog.getByLabel('Reasoning effort').selectOption('low')
  const model = dialog.getByLabel('Model (optional)')
  const create = dialog.getByRole('button', { name: 'Create subagent draft' })
  await model.fill('-invalid')
  await expect(create).toBeDisabled()
  await model.fill('fixture-mini.1')
  await expect(create).toBeInViewport()
  await create.click()
  await expect(dialog.getByLabel('File path')).toHaveText('/demo/workspaces/atlas/.codex/agents/quick-builder.toml')
  const editor = dialog.getByLabel('File contents')
  await expect(editor).toHaveValue(/name = "quick_builder"/)
  await expect(editor).toHaveValue(/model = "fixture-mini\.1"/)
  await expect(editor).toHaveValue(/model_reasoning_effort = "low"/)
  await expect(dialog.getByText('File does not exist. Saving creates it at this path.')).toBeVisible()
  await dialog.getByLabel('File type').selectOption({ label: 'Subagent' })
  await expect(dialog.getByRole('navigation', { name: 'Available agent files' }).getByRole('button')).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Review changes' }).click()
  await expect(dialog.getByLabel('Diff preview')).toContainText('+model_reasoning_effort = "low"')
  await dialog.getByRole('button', { name: 'Save file' }).click()
  await expect(dialog.getByRole('status')).toContainText('File saved')
  await dialog.getByRole('button', { name: 'History', exact: true }).click()
  await dialog.getByRole('button', { name: /Inspect revision Before creation/ }).click()
  await dialog.getByRole('button', { name: 'Remove file and record revision' }).click()
  await expect(dialog.getByRole('status')).toContainText('File removed')
})

test('a personal file is read only after the user selects it', async ({ page }) => {
  await page.addInitScript(() => {
    const bridge = window as typeof window & {
      isTauri: boolean; reads: number; __TAURI_INTERNALS__: { invoke: (command: string) => Promise<unknown> }
    }
    bridge.isTauri = true
    bridge.reads = 0
    bridge.__TAURI_INTERNALS__ = {
      async invoke(command) {
        if (command === 'snapshot') return {
          agents: [{ id: 's:test', space: 'w1', provider: 'claude', kind: 'session', title: 'Personal file fixture',
            status: 'idle', updated: 1, history: false, parent: null, model: '', linked: true, context: null, total: null, sid: '' }],
          spaces: [{ id: 'w1', name: 'fixture', project: 'Demo', branch: 'main', source: 'conductor' }],
          scanned: Date.now(), relations: [], warning: null,
        }
        if (command === 'detail') return { events: [], before: null, source: 'fixture', output: null, warning: null }
        if (command === 'agent_files') return [
          { key: 'personal', name: 'Personal/SKILL.md', path: '/fixture/Personal/SKILL.md', scope: 'personal', kind: 'skill', exists: true, provider: 'Claude' },
        ]
        if (command === 'agent_file_read') {
          bridge.reads++
          return { revision: 'fixture', text: 'Explicitly selected sample', history: [], exists: true }
        }
        throw new Error('Unexpected command ' + command)
      },
    }
  })
  await page.goto('/')
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: 'Personal file fixture' }).click()
  const dialog = await openAgentFiles(page)
  const file = dialog.getByRole('navigation', { name: 'Available agent files' }).getByRole('button', { name: /Personal\/SKILL.md/ })
  await expect(file).toBeVisible()
  await expect(dialog.getByLabel('File contents')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'New subagent' })).toBeDisabled()
  expect(await page.evaluate(() => (window as typeof window & { reads: number }).reads)).toBe(0)
  await file.click()
  await expect(dialog.getByLabel('File contents')).toHaveValue('Explicitly selected sample')
})
