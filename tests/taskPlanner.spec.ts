import { test, expect, type Page } from '@playwright/test'

const code = 'Implement a function to parse CSV files'
const prose = '请用中文润色这段文案'
type Scenario = 'ready' | 'limit' | 'offline' | 'uncertain' | 'changed' | 'fresh'
type Turn = { harness: string; model: string; effort: string; prompt: string; history: unknown[] }
type Trace = { checks: string[]; turns: Turn[] }

const trace = (page: Page): Promise<Trace> => page.evaluate(() => (window as any).plannerTrace)

async function plan(page: Page, scenario: Scenario) {
  await page.addInitScript(mode => {
    const w = window as any
    // Isolate manual actions from the recurring startup inventory.
    if (mode !== 'fresh') localStorage.setItem('canvas.auto-setup.v1', 'off')
    w.isTauri = true
    const log: Trace = w.plannerTrace = { checks: [], turns: [] }
    w.__TAURI_INTERNALS__ = { async invoke(name: string, args: any) {
      if (name === 'snapshot') return { agents: [], spaces: [], relations: [], scanned: Date.now(), warning: null }
      if (name === 'runtime_detect') return ['codex', 'claude', 'ollama']
      if (name === 'runtime_turn') {
        log.turns.push(args.request)
        if (mode === 'uncertain') throw { delivery: 'unconfirmed', message: 'No receipt from the provider.' }
        const model = mode === 'fresh' && args.request.model === 'sonnet' ? 'claude-sonnet-4-6' : args.request.model
        return { text: 'Synthetic planner reply', model, effort: args.request.effort,
          input: 75, output: 11, cached: 0, cacheWrite: 0, costUsd: null }
      }
      log.checks.push(args?.harness ? name + ':' + args.harness : name)
      if (mode === 'offline') throw Error('Private diagnostic payload')
      if (name === 'connector_status') {
        if (mode === 'uncertain' && args.harness === 'codex') return { state: 'signed-out', method: 'unknown' }
        return { state: 'signed-in', method: 'account' }
      }
      if (name === 'codex_routing_info') return {
        models: [{ id: 'gpt-5.4', default: true, efforts: ['low', 'medium', 'high'] }],
        windows: [{ usedPercent: mode === 'limit' || (mode === 'changed' && log.checks.filter(x=>x===name).length>1) ? 100 : 40, durationMins: 300, resetsAt: null }],
      }
      if (name === 'ollama_models') return ['qwen3-coder:30b']
      throw Error('Unexpected IPC')
    } }
  }, scenario)
  await page.goto('/')
  return openPlanner(page)
}

async function openPlanner(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Plan a task', exact: true }).click()
  const panel = page.locator('.task-plan')
  const task = panel.getByLabel('Task to plan', { exact: true })
  await task.fill(code)
  expect((await trace(page)).turns).toHaveLength(0)
  await panel.getByRole('button', { name: 'Check available models', exact: true }).click()
  return { panel, task, chosen: panel.locator('.tp-chosen'), start: panel.getByRole('button', { name: /^Start with / }) }
}

test('default local history learns from rated plans, then respects a persistent account-panel opt-out', async ({ page }) => {
  test.setTimeout(60_000)
  const button = (name: string) => page.getByRole('button', {name, exact:true})
  const saved = () => page.evaluate(() => localStorage.getItem('canvas.insights.v1'))
  const tracking = page.getByRole('checkbox', {name:'Track model performance on this device'})
  let planner = await plan(page, 'fresh')
  expect(await saved()).toBeNull()
  for (let i=0; i<6; i++) {
    // Keep the same task and effort for each provider. With just two ratings
    // on one side, the cold-start suggestion must still win.
    await expect(planner.chosen).toContainText('Codex')
    const claude = i%2 === 1
    if (claude) await planner.panel.getByLabel('Compare or override').selectOption('claude/sonnet')
    await planner.start.click()
    await expect(page.getByText('Synthetic planner reply', {exact:true})).toBeVisible()
    expect((await trace(page)).turns).toHaveLength(1)
    await button('Settings').click()
    await button('Canvas assistant').click()
    await button('Model insights').click()
    await expect(tracking).toBeChecked()
    const reply = page.getByRole('group', {name:'Reply 1', exact:true})
    await expect(reply).toContainText(claude ? 'claude-sonnet-4-6' : 'gpt-5.4')
    await reply.getByRole('button', {name:claude?'Accepted':'Rework'}).click()
    const raw = await saved()
    expect(raw).not.toContain(code)
    expect(raw).not.toContain('Synthetic planner reply')
    expect(JSON.parse(raw!).rows).toHaveLength(i+1)
    await page.reload()
    planner = await openPlanner(page)
  }
  await expect(planner.chosen).toContainText('Claude Code')
  await expect(planner.chosen).toContainText('Local ratings · 3/3 accepted')
  expect((await trace(page)).turns).toHaveLength(0)
  await button('Accounts & usage').click()
  await page.locator('.canvas-profile .cp-heading').click()
  await page.getByText('Preferences & local history', {exact:true}).click()
  const record = page.getByRole('checkbox', {name:'Record model performance'})
  await expect(record).toBeChecked()
  await record.uncheck()
  expect(await saved()).toBe('{"enabled":false}')
  await page.reload()
  planner = await openPlanner(page)
  await expect(planner.chosen).toContainText('Codex')
  await planner.start.click()
  await expect(page.getByText('Synthetic planner reply', {exact:true})).toBeVisible()
  await button('Settings').click()
  await button('Canvas assistant').click()
  await button('Model insights').click()
  await expect(tracking).not.toBeChecked()
  expect(await saved()).toBe('{"enabled":false}')
})

test('task edits change the proposal locally and only the approved model gets the original task', async ({ page }) => {
  const { task, chosen, start } = await plan(page, 'ready')
  await expect(chosen).toContainText('Codex')
  await expect(chosen).toContainText('gpt-5.4')
  await task.fill(prose)
  await expect(chosen).toContainText('Claude Code')
  await task.fill(code)
  await expect(start).toHaveAccessibleName(/^Start with Codex/)
  const before = await trace(page)
  expect(before.checks).toEqual(expect.arrayContaining(['connector_status:codex', 'connector_status:claude',
    'codex_routing_info', 'ollama_models']))
  expect(before.turns).toHaveLength(0)
  await start.click()
  await expect(page.getByText('Synthetic planner reply', { exact: true })).toBeVisible()
  const { turns } = await trace(page)
  expect(turns).toHaveLength(1)
  expect(turns[0]).toMatchObject({ harness: 'codex', model: 'gpt-5.4', prompt: code, history: [] })
})

test('quota fallback explains the change before dispatch and in the session run note', async ({ page }) => {
  await page.setViewportSize({ width: 970, height: 640 })
  const { panel, chosen, start } = await plan(page, 'limit')
  await expect(chosen).toContainText('Claude Code')
  await expect(panel.locator('.tp-reason')).toContainText(/limit/i)
  await expect(start).toHaveAccessibleName(/^Start with Claude Code/)
  expect((await trace(page)).turns).toHaveLength(0)
  await start.click()
  const note = page.locator('.run-note')
  await expect(note).toContainText('Run note')
  if (await note.locator('summary').count() && !(await note.evaluate(el => el.hasAttribute('open')))) {
    await note.locator('summary').click()
  }
  await expect(note).toContainText(/quota|limit/i)
  await expect(page.getByText('Synthetic planner reply', { exact: true })).toBeVisible()
  expect((await trace(page)).turns).toEqual([expect.objectContaining({ harness: 'claude', prompt: code })])
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(code)
})

test('local-only planning excludes both signed-in clients and submits only to the listed model', async ({ page }) => {
  const { panel, chosen, start } = await plan(page, 'ready')
  await expect(chosen).toContainText('Codex')
  await panel.getByLabel('Planning priority', { exact: true }).selectOption('local')
  await expect(chosen).toContainText('Ollama')
  await expect(chosen).toContainText('qwen3-coder:30b')
  await expect(start).toHaveAccessibleName(/^Start with Ollama/)
  await start.click()
  await expect(page.getByText('Synthetic planner reply', { exact: true })).toBeVisible()
  expect((await trace(page)).turns).toEqual([expect.objectContaining({
    harness: 'ollama', model: 'qwen3-coder:30b', prompt: code,
  })])
})

test('inconclusive probes cannot authorize a model, show private errors or start login', async ({ page }) => {
  const { panel, start } = await plan(page, 'offline')
  await expect.poll(async () => (await trace(page)).checks).toEqual(expect.arrayContaining([
    'connector_status:codex', 'connector_status:claude', 'ollama_models',
  ]))
  await expect(panel.getByRole('button', { name: 'Check available models', exact: true })).toBeEnabled()
  await expect(start.and(panel.locator(':enabled'))).toHaveCount(0)
  await expect(panel).not.toContainText('Private diagnostic payload')
  const { turns, checks } = await trace(page)
  expect(turns).toHaveLength(0)
  expect(checks.some(name => name.startsWith('provider_login') || name === 'codex_routing_info')).toBe(false)
})

test('a signed-out primary is skipped and an unconfirmed fallback is never replayed', async ({ page }) => {
  const { chosen, start } = await plan(page, 'uncertain')
  await expect(chosen).toContainText('Claude Code')
  expect((await trace(page)).checks).not.toContain('codex_routing_info')
  await start.click()
  await expect(page.getByRole('button', { name: 'Resume queue', exact: true })).toBeVisible()
  await expect(page.locator('.run-note')).toContainText('Run note')
  expect((await trace(page)).turns).toEqual([expect.objectContaining({ harness: 'claude', prompt: code })])
})

test('a quota change at approval time requires review of the new destination',async ({page})=>{
  const {panel,chosen,start}=await plan(page,'changed')
  await expect(chosen).toContainText('Codex')
  await start.click()
  await expect(panel.getByRole('alert')).toContainText('Availability changed')
  await expect(chosen).toContainText('Claude Code')
  expect((await trace(page)).turns).toHaveLength(0)
  await start.click()
  await expect(page.locator('.run-note')).toBeVisible()
  expect((await trace(page)).turns).toEqual([expect.objectContaining({harness:'claude'})])
})

test('explicit override is retained locally by default, without recording the task',async ({page})=>{
  const {panel,chosen,start}=await plan(page,'ready')
  await expect(chosen).toContainText('Codex')
  await panel.getByLabel('Compare or override',{exact:true}).selectOption('claude/sonnet')
  await expect(chosen).toContainText('Your choice')
  await start.click()
  await expect(page.getByText('Synthetic planner reply',{exact:true})).toBeVisible()
  const saved=await page.evaluate(()=>localStorage.getItem('canvas.insights.v1'))
  expect(saved).not.toContain('parse CSV')
  expect(JSON.parse(saved!).rows[0].plan).toMatchObject({task:'code',reason:'manual',selected:'claude'})
})
