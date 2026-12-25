import { test, expect, type Page } from '@playwright/test'

const ids = { a: 's:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa', b: 's:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb' }

async function setup(page: Page, actions: object[], options: { status?: string; language?: string; receipt?: object } = {}) {
  await page.addInitScript(({ ids, actions, options }) => {
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    const w = window as any
    const now = Date.now()
    const spaces = [{ id: 'w1', source: 'conductor', name: 'alpha', branch: 'main', project: 'Shop' }]
    const agents = [['a', 'Plan the release', 'a'], ['b', 'Write the notes', 'b']].map(([k, title, c]) => ({
      id: (ids as any)[k], sid: '', kind: 'session', space: 'w1', parent: null, linked: false, history: false, title, provider: 'claude',
      status: options.status ?? 'idle', model: '', updated: now - 60000, total: null, context: null, routeRevision: c.repeat(64),
    }))
    let rows: any[] = actions.map((a, i) => ({ id: 'a:' + i, from: ids.a, at: now, state: 'waiting', ...a }))
    const calls: any[] = []
    w.ask = (row: any) => { rows = [...rows, { from: ids.a, at: Date.now(), state: 'waiting', ...row }] }
    Object.assign(w, { isTauri: true, calls, rows: () => rows, __TAURI_INTERNALS__: {
      async invoke(command: string, args: any) {
        if (command === 'snapshot') return { spaces, agents: structuredClone(agents), scanned: Date.now(), warning: null, relations: [], artifactDiscovery: false,
          deskWaiting: rows.filter(r => r.state === 'waiting').length }
        if (['pending_questions', 'artifact_sources', 'desk_drafts', 'conductor_models'].includes(command)) return []
        if (command === 'desk_access') return { requests: [], grants: [] }
        if (command === 'runtime_detect') return ['codex', 'claude']
        if (command === 'conductor_access') return true
        if (command === 'desk_actions') return structuredClone(rows)
        if (/^desk_action_|^conductor_send$|^runtime_turn$|^pause_schedules$/.test(command)) calls.push([command, structuredClone(args)])
        if (command === 'desk_action_decide') {
          const row = rows.find(r => r.id === args.action.id && r.state === 'waiting')
          if (!row) throw 'This request changed or is no longer waiting.'
          row.state = args.approve ? 'running' : 'declined'
          return structuredClone(rows)
        }
        if (command === 'desk_action_report') {
          rows = rows.map(r => r.id === args.id ? { ...r, ...args.report, state: args.report.state ?? r.state } : r)
          return structuredClone(rows)
        }
        if (command === 'conductor_send') return options.receipt ?? { state: 'posted' }
        if (command === 'runtime_turn') return { text: 'The plan is sound.', model: null, input: 1, output: 1, cached: 0, costUsd: null, effort: null }
        throw Error('Unexpected command ' + command)
      },
    } })
    if (options.language) Object.defineProperty(navigator, 'language', { get: () => options.language })
  }, { ids, actions, options })
  await page.goto('/')
  await page.getByRole('button', { name: 'Handoffs, ' + actions.length + ' waiting' }).click()
}
const calls = (page: Page, name: string) => page.evaluate(n => (window as any).calls.filter((c: any[]) => c[0] === n).map((c: any[]) => c[1]), name)
const long = 'Run the tests.\n' + 'Keep the output. '.repeat(60) + 'LAST LINE'

test('a message is shown in full, sent once after approval, and its end is recorded', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: long }])
  const row = page.getByRole('group', { name: 'Send a message' })
  await expect(row).toContainText('Asked by: Plan the release')
  await expect(row).toContainText('Target: Write the notes')
  await expect(row).toContainText('LAST LINE')
  expect(await calls(page, 'conductor_send')).toEqual([])
  await row.getByRole('button', { name: 'Approve once' }).dblclick()
  await expect(page.getByRole('region', { name: 'Requests from chats' })).toContainText('Send a message · Done')
  const sent = await calls(page, 'conductor_send')
  expect(sent.map((s: any) => [s.id, s.text])).toEqual([[ids.b, long]])
  expect((await calls(page, 'desk_action_decide')).length).toBe(1)
  await expect(page.getByRole('button', { name: 'Handoffs', exact: true })).toBeVisible()
})

test('declining sends nothing', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Go' }])
  await page.getByRole('button', { name: 'Decline' }).click()
  await expect(page.getByRole('region', { name: 'Requests from chats' })).toContainText('Declined')
  expect(await calls(page, 'conductor_send')).toEqual([])
})

test('a busy chat cannot be approved yet', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Go' }], { status: 'working' })
  await expect(page.getByRole('button', { name: 'Approve once' })).toBeDisabled()
  await expect(page.getByRole('group', { name: 'Send a message' })).toContainText('Wait until this chat is idle.')
})

test('a message without a receipt is reported as unconfirmed, never as sent', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Go' }], { receipt: { state: 'unconfirmed' } })
  await page.getByRole('button', { name: 'Approve once' }).click()
  await expect(page.getByRole('region', { name: 'Requests from chats' })).toContainText('Unconfirmed')
  expect((await calls(page, 'desk_action_report')).at(-1).report.state).toBe('unconfirmed')
})

test('an approved agent starts with only the task text and its reply is recorded', async ({ page }) => {
  await setup(page, [{ kind: 'start', target: 'codex', text: 'Review this plan.' }], { language: 'zh-CN' })
  const row = page.getByRole('group', { name: '启动新 agent' })
  await expect(row).toContainText('独立 Canvas 文件夹')
  await row.getByRole('button', { name: '批准这一次' }).click()
  await expect(page.getByRole('region', { name: '聊天提出的请求' })).toContainText('已完成')
  const [turn] = await calls(page, 'runtime_turn')
  expect([turn.request.harness, turn.request.prompt, turn.request.history]).toEqual(['codex', 'Review this plan.', []])
  const reports = await calls(page, 'desk_action_report')
  expect(reports[0].report.chat).toMatch(/^managed:[0-9a-f]{32}$/)
  expect(reports.at(-1).report).toMatchObject({ state: 'done', result: 'The plan is sound.' })
})

test('two approvals in a row both reach Conductor', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'One' }, { kind: 'message', target: ids.a, from: ids.b, text: 'Two' }])
  await page.getByRole('button', { name: 'Approve once' }).first().click()
  await page.getByRole('button', { name: 'Approve once' }).last().click()
  await expect(page.getByRole('region', { name: 'Requests from chats' }).getByText('Send a message · Done')).toHaveCount(2)
  expect((await calls(page, 'conductor_send')).map((s: any) => s.text)).toEqual(['One', 'Two'])
})

test('approve buttons stay in place while requests arrive and are answered', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'One' }, { kind: 'message', target: ids.b, text: 'Two' }])
  const rows = page.getByRole('group', { name: 'Send a message' })
  const approve = rows.nth(1).getByRole('button', { name: 'Approve once' })
  const before = await approve.boundingBox()
  await page.evaluate(b => (window as any).ask({ id: 'a:9', kind: 'message', target: b, text: 'Three' }), ids.b)
  const more = page.getByRole('button', { name: 'Show 1 new request' })
  await expect(more).toBeVisible({ timeout: 8000 })
  const at = (await rows.first().getByRole('button', { name: 'Decline' }).boundingBox())!
  await page.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 2)
  await expect(rows.first()).toContainText('Declined')
  expect(await approve.boundingBox()).toEqual(before)
  expect((await calls(page, 'desk_action_decide')).map((c: any) => [c.action.id, c.approve])).toEqual([['a:0', false]])
  await more.click()
  await expect(rows).toHaveCount(3)
})
