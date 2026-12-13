import { test, expect, type Page } from '@playwright/test'

async function open(page: Page) {
  await page.setViewportSize({ width: 970, height: 640 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Agent files', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Agent files' })
  const files = dialog.getByRole('navigation', { name: 'Available agent files' })
  return { dialog, files, contents: dialog.getByLabel('File contents') }
}

test('copy a workspace skill into Codex, refuse duplicates and restore the missing destination', async ({ page }) => {
  const { dialog, files, contents } = await open(page)
  const source = files.getByRole('button', { name: /review\/SKILL.md.*Workspace.*Claude/ })
  await source.click()
  await expect(contents).toHaveValue(/Check tests/)
  const original = await contents.inputValue()
  const copy = dialog.getByRole('button', { name: 'Draft copy for Codex' })
  await contents.fill(original + 'unsaved')
  await expect(copy).toBeDisabled()
  await contents.fill(original)
  await copy.click()
  await expect(dialog.getByLabel('File path')).toHaveText('/demo/workspaces/atlas/.agents/skills/review/SKILL.md')
  await expect(contents).toHaveValue(original)
  await expect(dialog.getByText(/SKILL.md snapshot only/)).toBeVisible()
  await expect(dialog.getByText(/referenced scripts or resources/)).toBeVisible()
  await contents.fill(original + 'Check Codex tools.\n')
  await dialog.getByRole('button', { name: 'Review changes' }).click()
  await expect(dialog.getByLabel('Diff preview')).toContainText('--- /dev/null')
  await expect(dialog.getByLabel('Diff preview')).toContainText('+Check Codex tools.')
  await dialog.getByRole('button', { name: 'Save file' }).click()
  await expect(dialog.getByRole('status')).toContainText('File saved')
  await expect(dialog.getByText('Already in the Claude workspace')).toBeVisible()
  await source.click()
  await expect(contents).toHaveValue(original)
  await expect(copy).toHaveCount(0)
  await expect(dialog.getByText('Already in the Codex workspace')).toBeVisible()
  await files.getByRole('button', { name: /review\/SKILL.md.*Workspace.*Codex/ }).click()
  await dialog.getByRole('button', { name: 'History', exact: true }).click()
  await dialog.getByRole('button', { name: /Inspect revision Before creation/ }).click()
  await dialog.getByRole('button', { name: 'Remove file and record revision' }).click()
  await expect(dialog.getByRole('status')).toContainText('File removed')
  await source.click()
  await expect(copy).toBeEnabled()
  await expect(contents).toHaveValue(original)
})

test('copying personal instructions warns before save and respects discard', async ({ page }) => {
  const { dialog, files, contents } = await open(page)
  const source = files.getByRole('button', { name: /summarize.*Personal/ })
  await source.click()
  await dialog.getByRole('button', { name: 'Draft copy for Claude' }).click()
  await expect(dialog.getByLabel('File path')).toHaveText('/demo/workspaces/atlas/.claude/skills/summarize/SKILL.md')
  await expect(contents).toHaveValue(/Explain pending decisions/)
  const warning = dialog.getByText(/personal instructions in the repository/)
  await expect(warning).toBeInViewport()
  await dialog.getByRole('button', { name: 'Review changes' }).click()
  await expect(warning).toBeInViewport()
  await expect(dialog.getByLabel('Diff preview')).toContainText('+Explain pending decisions.')
  await source.click()
  await expect(dialog.getByRole('alert')).toContainText('Discard unsaved edits?')
  await dialog.getByRole('button', { name: 'Keep editing' }).click()
  await expect(warning).toBeVisible()
  await source.click()
  await dialog.getByRole('button', { name: 'Discard edits' }).click()
  await expect(dialog.getByRole('button', { name: 'Draft copy for Claude' })).toBeEnabled()
  await expect(warning).toHaveCount(0)
  await files.getByRole('button', { name: /summarize.*Workspace/ }).click()
  await expect(contents).toHaveValue('')
  await expect(dialog.getByRole('button', { name: 'Review changes' })).toBeDisabled()
})

test('a new destination on disk cannot become the baseline for a copied draft', async ({ page }) => {
  await page.addInitScript(() => {
    const bridge = window as typeof window & {
      isTauri: boolean; __TAURI_INTERNALS__: { invoke: (command: string, args: Record<string, string>) => Promise<unknown> }
    }
    const file = { key: 'source', name: 'review/SKILL.md', path: '/fixture/.claude/skills/review/SKILL.md',
      scope: 'workspace', kind: 'skill', provider: 'Claude', exists: true }
    let targetReads = 0
    bridge.isTauri = true
    bridge.__TAURI_INTERNALS__ = {
      async invoke(command, args) {
        if (command === 'snapshot') return {
          agents: [{ id: 's:fixture', space: 'w1', provider: 'claude', kind: 'session', title: 'Skill fixture', status: 'idle',
            updated: 1, history: false, parent: null, model: '', linked: true, context: null, total: null, sid: '' }],
          spaces: [{ id: 'w1', name: 'fixture', project: 'Demo', branch: 'main', source: 'conductor' }],
          scanned: Date.now(), relations: [], warning: null,
        }
        if (command === 'detail') return { events: [], before: null, source: 'fixture', output: null, warning: null }
        if (command === 'agent_files') return [file]
        if (command === 'agent_skill') return { ...file, key: 'target', path: '/fixture/.agents/skills/review/SKILL.md', provider: 'Codex', exists: false }
        if (command === 'agent_file_read') {
          if (args.key === 'source') return { revision: 'old', text: 'Source snapshot', exists: true, history: [] }
          if (++targetReads === 1) return { revision: 'missing', text: '', exists: false, history: [] }
          return { revision: 'new', text: 'Another session created this file', exists: true, history: [] }
        }
        if (command === 'agent_file_preview' && args.revision === 'missing') throw new Error('Revision conflict')
        throw new Error('Unexpected command ' + command)
      },
    }
  })
  await page.goto('/')
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: 'Skill fixture' }).click()
  await page.getByRole('button', { name: 'Agent files', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Agent files' })
  await dialog.getByRole('button', { name: 'Draft copy for Codex' }).click()
  await expect(dialog.getByLabel('File contents')).toHaveValue('Source snapshot')
  await dialog.getByRole('button', { name: 'Reload from disk' }).click()
  await expect(dialog.getByRole('alert')).toContainText('A skill now exists')
  await dialog.getByRole('button', { name: 'Review changes' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Revision conflict')
  await expect(dialog.getByRole('button', { name: 'Save file' })).toHaveCount(0)
})
