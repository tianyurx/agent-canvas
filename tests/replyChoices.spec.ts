import { expect, test } from '@playwright/test'

test('ordinary replies can fill an empty draft but cannot start another turn', async ({ page }) => {
  await page.addInitScript(() => {
    const sent: string[] = []
    Object.assign(window, { sent, isTauri: true, __TAURI_INTERNALS__: {
      async invoke(cmd: string, args: { request: { prompt: string } }) {
        if (cmd === 'snapshot') return { spaces: [], agents: [], relations: [], scanned: 1, warning: null }
        if (cmd === 'runtime_detect') return ['codex']
        if (cmd === 'pending_questions') return []
        if (cmd === 'runtime_turn') {
          sent.push(args.request.prompt)
          return 'Which format?\n1. Compact CSV\n2. JSON'
        }
        throw Error('Unexpected IPC')
      },
    } })
  })
  await page.setViewportSize({ width: 970, height: 640 })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const choices = page.getByRole('region', { name: 'Draft a reply' })
  const draft = page.getByLabel('Managed agent message')
  await page.goto('/')
  await button('Settings').click()
  await page.getByLabel('Harness', { exact: true }).selectOption('codex')
  await button('Create managed agent').click()
  await draft.fill('Show export formats')
  await button('Start').click()
  await expect(choices).toBeVisible()
  await draft.fill('An unsent draft')
  await expect(choices).toHaveCount(0)
  await draft.clear()
  await button('Pause queue').click()
  await expect(choices).toHaveCount(0)
  await button('Resume queue').click()
  await choices.getByRole('button', { name: 'Compact CSV' }).click()
  await expect(draft).toHaveValue('Compact CSV')
  await expect(choices).toHaveCount(0)
  await expect(button('Send')).toBeEnabled()
  expect(await page.evaluate(() => Reflect.get(window, 'sent'))).toEqual(['Show export formats'])
})
