import { expect, test, type Page } from '@playwright/test'

type ProbeResult = { protocolVersion: 1; canList: boolean; canLoad: boolean; authMethods: number }
type Call = { name: string; args: Record<string, unknown> }
type ProfileFixture = {
  calls: Call[]
  probes: Record<string, { resolve: (reply: ProbeResult) => void; reject: (error: Error) => void }>
}

async function settings(page: Page) {
  await page.setViewportSize({ width: 970, height: 640 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Connections' })
  await expect(dialog.getByRole('combobox', { name: 'Harness', exact: true })).toBeEnabled()
  return dialog
}

async function mockNativeProfiles(page: Page) {
  await page.addInitScript(() => {
    // Isolate manual actions from the recurring startup inventory.
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    const profileFixture: ProfileFixture = { calls: [], probes: {} }
    Object.assign(window, {
      isTauri: true,
      profileFixture,
      __TAURI_INTERNALS__: {
        async invoke(name: string, args: Record<string, unknown>) {
      if(name==='workflow_library')return null // Canvas reads only its own folder here.
          if (name === 'pending_questions') return []
          if (name === 'snapshot') return { agents: [], spaces: [], relations: [], scanned: 1, warning: null }
          profileFixture.calls.push({ name, args })
          if (name === 'runtime_detect') return ['muse', 'hermes', 'desktop:antigravity', 'desktop:workbuddy']
          if (name === 'runtime_acp_probe') {
            return new Promise<ProbeResult>((resolve, reject) => {
              profileFixture.probes[String(args.harness)] = { resolve, reject }
            })
          }
          if (name === 'runtime_turn') {
            return { text: 'Muse mock reply', input: null, output: null, cached: null, cacheWrite: null,
              costUsd: null, model: null, effort: null }
          }
          throw Error('Unexpected IPC')
        },
      },
    })
  })
}

const calls = (page: Page) => page.evaluate(() => (window as Window & { profileFixture: ProfileFixture }).profileFixture.calls)

test('preview profiles are searchable and simulate an explicit ACP handshake', async ({ page }) => {
  const dialog = await settings(page)
  const harness = dialog.getByRole('combobox', { name: 'Harness', exact: true })
  for (const [id, name] of [
    ['antigravity', 'Google Antigravity'], ['muse', 'Meta Muse Code'],
    ['trae', 'TRAE Code'], ['copilot', 'GitHub Copilot CLI'],
  ]) {
    const option = harness.locator(`option[value="${id}"]`)
    await expect(option).toHaveText(name)
    await expect(option).toBeEnabled()
  }

  const inventory = dialog.locator('.runtime-inventory')
  const search = inventory.getByRole('searchbox', { name: 'Search harnesses' })
  await expect(search).toBeHidden()
  await inventory.locator('summary').click()
  const workBuddy = inventory.locator('.runtime-harness').filter({ has: page.getByText('WorkBuddy desktop', { exact: true }) })
  await expect(workBuddy).toContainText('Desktop detected')
  await inventory.getByRole('checkbox', { name: 'Installed only' }).check()
  await expect(workBuddy).toHaveCount(0)

  await search.fill('智谱')
  await expect(inventory.locator('.runtime-harness')).toHaveCount(0)
  await inventory.getByRole('checkbox', { name: 'Installed only' }).uncheck()
  await expect(inventory.locator('.runtime-harness')).toContainText('GLM · community adapter')
  await search.fill('MiniMax')
  await expect(inventory.locator('.runtime-harness')).toContainText('code-acp acp')
  await search.fill('  meta MSP  ')
  await expect(inventory.locator('.runtime-harness')).toHaveCount(1)
  await search.press('Enter')
  await expect(dialog).toBeVisible()
  await inventory.getByRole('button', { name: 'Select Meta Muse Code', exact: true }).click()
  await expect(harness).toHaveValue('muse')
  const model = dialog.getByLabel('Model', { exact: true })
  await expect(model).toBeVisible()
  await expect(model).not.toHaveAttribute('required', '')
  await expect(dialog.getByRole('button', { name: 'Create managed agent', exact: true })).toBeEnabled()

  await search.fill('disable-request-user-input')
  await expect(inventory.locator('.runtime-harness')).toHaveCount(1)
  await expect(inventory.getByRole('button', { name: 'Selected Meta Muse Code', exact: true })).toBeDisabled()
  const selected = dialog.getByRole('region', { name: 'Selected harness' })
  await expect(selected.getByText('Simulates an ACP handshake.')).toBeVisible()
  await expect(selected.getByText(/handshake confirmed/)).toHaveCount(0)
  await selected.getByRole('button', { name: 'Check protocol', exact: true }).click()
  await expect(selected.getByRole('status')).toContainText('Demo result · ACP v1 handshake confirmed')
  await expect(selected.getByRole('status')).toContainText('Sending messages depends on')
})

test('native profiles keep desktop detection, protocol checks, and a managed turn separate', async ({ page }) => {
  await mockNativeProfiles(page)
  const dialog = await settings(page)
  const harness = dialog.getByRole('combobox', { name: 'Harness', exact: true })
  const selected = dialog.getByRole('region', { name: 'Selected harness' })
  const inventory = dialog.locator('.runtime-inventory')
  await inventory.locator('summary').click()
  const antigravity = inventory.locator('.runtime-harness').filter({ has: page.getByText('Google Antigravity', { exact: true }) })
  await expect(antigravity).toContainText('Desktop detected')
  await expect(antigravity.getByRole('button', { name: 'Select Google Antigravity' })).toHaveCount(0)
  await expect(antigravity.getByRole('button', { name: 'View recent sessions for Google Antigravity' })).toBeVisible()
  await expect(harness.locator('option[value="antigravity"]')).toBeDisabled()
  await expect(harness.locator('option[value="workbuddy"]')).toBeDisabled()

  await harness.selectOption('muse')
  const check = selected.getByRole('button', { name: 'Check protocol', exact: true })
  await expect(check).toBeEnabled()
  expect((await calls(page)).map(call => call.name)).toEqual(['runtime_detect'])
  await check.click()
  await expect(selected.getByRole('button', { name: 'Checking…', exact: true })).toBeDisabled()
  await expect.poll(async () => (await calls(page)).at(-1)).toEqual({ name: 'runtime_acp_probe', args: { harness: 'muse' } })

  await harness.selectOption('hermes')
  await expect(check).toBeEnabled()
  await check.click()
  await expect.poll(async () => (await calls(page)).at(-1)).toEqual({ name: 'runtime_acp_probe', args: { harness: 'hermes' } })
  await page.evaluate(() => {
    const { probes } = (window as Window & { profileFixture: ProfileFixture }).profileFixture
    probes.hermes.reject(Error('fixture private protocol error'))
  })
  await expect(selected.getByRole('status')).toContainText('Could not confirm the ACP handshake')
  await expect(dialog).not.toContainText('fixture private protocol error')
  await page.evaluate(async () => {
    const { probes } = (window as Window & { profileFixture: ProfileFixture }).profileFixture
    probes.muse.resolve({ protocolVersion: 1, canList: true, canLoad: true, authMethods: 9 })
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
  await expect(selected.getByRole('status')).toContainText('Could not confirm the ACP handshake')
  await expect(selected.getByText(/handshake confirmed/)).toHaveCount(0)

  await inventory.getByRole('searchbox', { name: 'Search harnesses' }).fill('MSP')
  await inventory.getByRole('button', { name: 'Select Meta Muse Code', exact: true }).click()
  await expect(harness).toHaveValue('muse')
  await expect(check).toBeEnabled()
  await expect(selected.getByText(/handshake confirmed/)).toHaveCount(0)
  await check.click()
  await expect.poll(async () => (await calls(page)).filter(call => call.name === 'runtime_acp_probe')).toHaveLength(3)
  await page.evaluate(() => {
    const { probes } = (window as Window & { profileFixture: ProfileFixture }).profileFixture
    probes.muse.resolve({ protocolVersion: 1, canList: true, canLoad: false, authMethods: 1 })
  })
  const capabilities = selected.getByRole('status')
  await expect(capabilities).toContainText('ACP v1 handshake confirmed')
  await expect(capabilities.locator('div').filter({ has: page.getByText('Session listing', { exact: true }) })).toHaveText(/Session listing\s*Advertised/)
  await expect(capabilities.locator('div').filter({ has: page.getByText('Session loading', { exact: true }) })).toHaveText(/Session loading\s*Unreported/)

  await dialog.getByLabel('Model', { exact: true }).fill('muse-model')
  await dialog.getByRole('button', { name: 'Create managed agent', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect((await calls(page)).map(call => call.name)).toEqual([
    'runtime_detect', 'runtime_acp_probe', 'runtime_acp_probe', 'runtime_acp_probe',
  ])
  const composer = page.getByRole('form', { name: 'Canvas-managed agent controls' })
  await composer.getByLabel('Managed agent message').fill('Send this approved fixture')
  await composer.getByRole('button', { name: 'Start', exact: true }).click()
  await expect(page.getByText('Muse mock reply', { exact: true })).toBeVisible()
  expect((await calls(page)).at(-1)).toMatchObject({ name: 'runtime_turn', args: { request: {
    harness: 'muse', model: 'muse-model', history: [], prompt: 'Send this approved fixture',
  } } })
})

test('open independent read-only local histories from the inventory', async ({ page }) => {
  for (const [name, heading, transcript] of [
    ['Google Antigravity', 'Antigravity', 'The sign-in button wraps'],
    ['Meta Muse Code', 'Muse Code', 'The header has a fixed gap'],
    ['GitHub Copilot CLI', 'Copilot CLI', 'The session stays selected'],
    ['VS Code Chat', 'VS Code Chat', 'Focus should return to the Settings button'],
  ]) {
    const dialog = await settings(page)
    const inventory = dialog.locator('.runtime-inventory')
    await inventory.locator('summary').click()
    await inventory.getByRole('button', { name: 'View recent sessions for ' + name }).click()
    await expect(page.locator('.canvas-caption h1')).toHaveText(heading)
    const sessions = page.locator('.canvas-card[data-kind="session"]')
    await expect(sessions).toHaveCount(1)
    await sessions.first().click()
    await expect(page.locator('.event-assistant')).toContainText(transcript)
    await expect(page.getByText('Agent files', {exact:true})).toHaveCount(0)
  }
})

test('desktop detection can open an empty local view without launching a CLI', async ({ page }) => {
  await mockNativeProfiles(page)
  const dialog = await settings(page)
  await dialog.locator('.runtime-inventory summary').click()
  await dialog.getByRole('button', { name: 'View recent sessions for Google Antigravity' }).click()
  await expect(page.getByText('No Antigravity sessions found in the last 48 hours')).toBeVisible()
  await page.getByRole('button', { name: 'Show all workspaces' }).click()
  await expect(page.locator('.canvas-caption h1')).toHaveText('All workspaces')
  expect((await calls(page)).map(call => call.name)).toEqual(['runtime_detect'])
})

test('VS Code is a history source and forwarding to Copilot CLI requires approval', async ({ page }) => {
  const dialog = await settings(page)
  const inventory = dialog.locator('.runtime-inventory')
  await inventory.locator('summary').click()
  await inventory.getByRole('searchbox').fill('vscode')
  const vscode = inventory.locator('.runtime-harness').filter({ hasText: 'VS Code Chat' }).filter({ hasText: 'Read only' })
  await expect(vscode).toHaveCount(1)
  await expect(vscode.getByRole('button', { name: /Select VS Code/ })).toHaveCount(0)
  await expect(dialog.locator('option[value="vscode"]')).toBeDisabled()
  await vscode.getByRole('button', { name: /View recent sessions/ }).click()
  const cards = page.locator('.canvas-card[data-kind="session"]')
  await expect(cards).toHaveCount(1)
  await page.locator('.filter-button').click()
  await page.getByLabel('Older VS Code & Copilot').check()
  await expect(cards).toHaveCount(2)
  await page.locator('.filter-button').click()
  await cards.filter({ hasText: 'Review keyboard shortcuts' }).click()
  await expect(page.locator('.event-assistant')).toContainText('Tab reaches each row')
  await page.getByRole('button', { name: 'Forward', exact: true }).click()
  const draft = page.getByRole('dialog', { name: 'Forward draft' })
  await draft.getByRole('button', { name: 'Include latest reply' }).click()
  await draft.getByRole('button', { name: 'Open draft' }).click()
  await dialog.getByRole('combobox', { name: 'Harness', exact: true }).selectOption('copilot')
  await dialog.getByRole('button', { name: 'Create managed agent' }).click()
  await expect(page.getByLabel('Managed agent message')).toHaveValue('Tab reaches each row. The selected session opens with Enter.')
  await expect(page.getByText('Not started', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  await expect(page.getByText(/Demo reply · Tab reaches/)).toBeVisible()
  const badge = page.locator('[data-relation-kind="forward"][data-relation-source="agent:l:vscode:demo:earlier"]')
  await expect(badge).toBeInViewport()
  await expect(cards.filter({ hasText: 'Review keyboard shortcuts' })).toBeInViewport()
  const branch = page.locator('.react-flow__node[data-id="space:local:vscode"] .canvas-card__branch')
  await page.getByRole('button', { name: 'Fit visible nodes' }).click()
  await branch.click()
  await expect(badge).toHaveCount(0)
  await branch.click()
  await expect(badge).toBeVisible()
})

test('empty editor view offers opt-in older history without running an executable', async ({ page }) => {
  await mockNativeProfiles(page)
  const dialog = await settings(page)
  await dialog.locator('.runtime-inventory summary').click()
  await dialog.getByRole('button', { name: 'View recent sessions for VS Code Chat' }).click()
  await expect(page.getByText('No VS Code Chat sessions found in the last 48 hours')).toBeVisible()
  await page.getByRole('button', { name: 'Include older VS Code & Copilot chats' }).click()
  await expect(page.getByText('No supported VS Code Chat sessions found')).toBeVisible()
  await page.locator('.filter-button').click()
  await expect(page.getByLabel('Older VS Code & Copilot')).toBeChecked()
  await page.getByLabel('Standalone sessions').uncheck()
  await page.getByLabel('Standalone sessions').check()
  await expect(page.getByLabel('Older VS Code & Copilot')).not.toBeChecked()
  expect((await calls(page)).map(call => call.name)).toEqual(['runtime_detect'])
})
