import { expect, test, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.locator('.sc-dialog')
const results = (page: Page) => dialog(page).locator('.chat-results')
const input = (page: Page) => dialog(page).getByRole('textbox', { name: 'Message Canvas' })
async function ask(page: Page, message: string) {
  await input(page).fill(message)
  await input(page).press('Enter')
  await expect(input(page)).toHaveValue('')
}

test('chat keeps the numbered list in context and hiding a category only affects the current view', async ({ page }) => {
  await page.setViewportSize({ width: 970, height: 640 })
  await page.goto('/')
  await button(page, 'Canvas chat').click()
  await expect(dialog(page).locator('.sc-chat')).toBeVisible()
  await input(page).fill('帮我把shedule整理出来')
  await input(page).press('Shift+Enter')
  await expect(input(page)).toHaveValue('帮我把shedule整理出来\n')
  await ask(page, '帮我把shedule整理出来 我看一下都有什么分类列表')
  await expect(results(page)).toContainText('构建与开发')
  await ask(page, '第一类有哪些')
  for (const task of ['Daily build report', 'Morning build check', 'Build archive']) {
    await expect(results(page)).toContainText(task)
  }
  await ask(page, '把这一类都去掉')
  await expect(button(page, 'Review pause')).toBeVisible()
  await expect(button(page, 'Confirm pause')).toHaveCount(0)
  await button(page, 'Hide group').click()
  await expect(results(page)).not.toContainText('构建与开发')
  await expect(results(page)).not.toContainText('Daily build report')
  await button(page, 'Show hidden').click()
  await expect(results(page)).toContainText('构建与开发')
  expect(await dialog(page).evaluate(d => d.scrollWidth <= d.clientWidth)).toBeTruthy()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await button(page, 'Schedules').click()
  await expect(dialog(page).getByRole('button', { name: /Paused 1/ })).toBeVisible()
  // The packaged WebView check relies on this existing selector for the time preview.
  await expect(dialog(page).locator('.sc-check')).toHaveCount(1)
  await expect(dialog(page).locator('.sc-check')).toHaveText('Check a time')
  await button(page, 'Open schedule chat').click()
  await expect(input(page)).toBeVisible()
})

type Condition = 'success' | 'mixed' | 'partial' | 'stale'
const calls = (page: Page) => page.evaluate(() => Reflect.get(window, 'scheduleChatCalls'))

async function nativeChat(page: Page, condition: Condition) {
  await page.addInitScript(mode => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh' })
    if (mode === 'mixed') localStorage.setItem('canvas.playbooks.v1', 'git')
    const trace: unknown[] = []
    const names = ['Daily build report', 'Morning build check', 'Build archive', 'Build local backup']
    const tasks = ['codex', 'claude', 'codex', 'launchd'].map((source, i) => ({
      source, id: 't' + i, name: names[i], state: i === 2 ? 'paused' : 'active',
      kind: source === 'codex' ? 'Automation' : source === 'claude' ? 'Desktop' : 'LaunchAgent',
      profile: null, scope: null, anchor: null, timeZone: null, contentKey: null, lastRun: null,
      ruleType: source === 'codex' ? 'rrule' : 'cron',
      rule: source === 'codex' ? 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0' : '0 9 * * *',
      pauseRevision: i < 2 ? String(i + 1).repeat(64) : null,
    }))
    const sources = ['codex', 'claude', 'launchd'].map(id => ({
      id, label: id, count: tasks.filter(t => t.source === id).length, status: 'ok',
    }))
    let current = tasks
    Object.assign(window, { isTauri: true, scheduleChatCalls: trace, __TAURI_INTERNALS__: {
      async invoke(cmd: string, args: unknown) {
        if (cmd === 'snapshot') return { spaces: [], agents: [], relations: [], scanned: Date.now(), warning: null }
        if (cmd === 'playbook_read' && mode === 'mixed') return { tip: 'a'.repeat(40), data: JSON.stringify([{
          id: 'd'.repeat(32), goal: 'Daily build log', criteria: '', model: '', zone: 'UTC',
          timing: {cadence:'daily', day:1, time:'11:00'}, next: Date.now() + 86400000, runs: [], approvals: 0, rejected: false,
        }]) }
        if (cmd === 'schedule_inventory') return { tasks: current, sources }
        if (cmd.includes('schedule') || cmd === 'runtime_turn') trace.push([cmd, args])
        if (cmd === 'pause_schedules') {
          if (mode === 'stale') throw Error('Private fixture path')
          current = tasks.map((task, i) => i < (mode === 'partial' ? 1 : 2)
            ? { ...task, state: 'paused', pauseRevision: null } : task)
          return { inventory: { tasks: current, sources }, undo: 'fixture-token' }
        }
        if (cmd === 'undo_schedule_pause') {
          current = tasks
          return { tasks, sources }
        }
        throw Error('Unsupported fixture request')
      },
    } })
  }, condition)
  await page.goto('/')
  await button(page, 'Canvas chat').click()
  await expect(results(page)).toContainText('Build')
}

test('delete is refused and only the reviewed eligible tasks are paused once and restored by token', async ({ page }) => {
  await nativeChat(page, 'success')
  await ask(page, 'delete the first group')
  await expect(dialog(page)).toContainText(/cannot delete|can.t delete|never delete|deletion|not delete|can.t remove|original app/i)
  await expect(button(page, 'Confirm pause')).toHaveCount(0)
  await ask(page, '第一类有哪些')
  await ask(page, '把这一类都去掉')
  await button(page, 'Review pause').click()
  for (const task of ['Daily build report', 'Morning build check', 'Build archive', 'Build local backup']) {
    await expect(dialog(page)).toContainText(task)
  }
  const confirm = button(page, 'Confirm pause')
  await expect(confirm).toBeEnabled()
  expect(await calls(page)).toEqual([])
  await confirm.evaluate(button => {
    const submit = button as HTMLButtonElement
    submit.click()
    submit.click()
  })
  const undo = button(page, 'Undo pause')
  await expect(undo).toBeEnabled()
  const sent = await calls(page)
  expect(sent).toHaveLength(1)
  expect(sent[0][0]).toBe('pause_schedules')
  expect(Object.keys(sent[0][1])).toEqual(['targets'])
  expect(sent[0][1].targets.sort((a: {id: string}, b: {id: string}) => a.id.localeCompare(b.id))).toEqual([
    { id: 't0', revision: '1'.repeat(64) }, { id: 't1', revision: '2'.repeat(64) },
  ])
  await undo.click()
  await expect(undo).not.toBeVisible()
  const after = await calls(page)
  expect(after).toHaveLength(2)
  expect(after[1]).toEqual(['undo_schedule_pause', { token: 'fixture-token' }])
})

for (const condition of ['stale', 'partial'] as const) {
  test('a ' + condition + ' pause result clears the confirmation and never retries', async ({ page }) => {
    await nativeChat(page, condition)
    await ask(page, 'pause the first group')
    const confirm = button(page, 'Confirm pause')
    await expect(confirm).toBeEnabled()
    expect(await calls(page)).toEqual([])
    await confirm.click()
    await expect(dialog(page).getByRole('alert').first()).toBeVisible()
    await expect(dialog(page)).not.toContainText('Private fixture path')
    await expect(confirm).not.toBeVisible()
    await expect(button(page, 'Undo pause')).not.toBeVisible()
    expect(await calls(page)).toHaveLength(1)
  })
}

test('external pause and undo retain one independent Canvas playbook', async ({page}) => {
  await nativeChat(page, 'mixed')
  await ask(page, 'pause the first group')
  await expect(dialog(page)).toContainText('Daily build log')
  await button(page, 'Confirm pause').click()
  await button(page, 'Undo pause').click()
  await expect(button(page, 'Undo pause')).toHaveCount(0)
  const trace = await calls(page)
  expect(trace.map(([name]: [string]) => name)).toEqual(['pause_schedules', 'undo_schedule_pause'])
  expect(trace[0][1].targets.map(({id}: {id:string}) => id).sort()).toEqual(['t0','t1'])
  await button(page, 'Browse schedules').click()
  await expect(button(page, 'Playbooks · 1')).toBeVisible()
  await expect(button(page, 'Active 4')).toBeVisible()
})
