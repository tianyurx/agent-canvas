import { test, expect, type Page } from '@playwright/test'

const ids = { c: 's:cccccccc-cccc-4ccc-bccc-cccccccccccc', a: 's:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa', b: 's:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb' }

async function setup(page: Page, actions: object[], options: { status?: string; language?: string; receipt?: object; turnMs?: number; rule?: string; passes?: object[] } = {}) {
  await page.addInitScript(({ ids, actions, options }) => {
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    if (options.rule) localStorage.setItem('canvas.project-models.v1', JSON.stringify([{ repository: options.rule, allow: [] }]))
    const w = window as any
    const now = Date.now()
    const spaces = [{ id: 'w1', source: 'conductor', name: 'alpha', branch: 'main', project: 'Shop', repository: 'project:shop', projectKey: 'shop' },
      { id: 'w2', source: 'conductor', name: 'beta', branch: 'main', project: 'Open', repository: 'project:open', repoLabel: 'studio/one', projectKey: 'open' },
      // The same repository as the project above, but another project.
      { id: 'w3', source: 'conductor', name: 'gamma', branch: 'main', project: 'Billing', repository: 'project:open', repoLabel: 'studio/one', projectKey: 'billing' }]
    const agents = [['a', 'Plan the release', 'a'], ['b', 'Write the notes', 'b'], ['c', 'Send invoices', 'c']].map(([k, title, c]) => ({
      id: (ids as any)[k], sid: '', kind: 'session', space: k === 'a' ? 'w1' : k === 'b' ? 'w2' : 'w3', parent: null, linked: false, history: false, title, provider: 'claude',
      status: options.status ?? 'idle', model: '', updated: now - 60000, total: null, context: null, routeRevision: c.repeat(64),
    }))
    let rows: any[] = actions.map((a, i) => ({ id: 'a:' + i, from: ids.a, at: now, state: 'waiting', ...a }))
    const calls: any[] = []
    let passes: any[] = (options.passes ?? []).map((p, i) => ({ id: 'p' + i, from: ids.a, reach: { kind: 'project', id: 'open' }, name: 'Open', at: now - 1000, until: now + 3600000, left: 10, ...p }))
    w.move = (status: string, updated: number) => Object.assign(agents[1], { status, updated })
    let turns = 0
    const job = { id: 'job', state: 'active', revision: 'r1', rule: '0 9 * * *' }
    w.touch = () => { agents[1].updated = Date.now() + 1000 }
    w.ask = (row: any) => { rows = [...rows, { from: ids.a, at: Date.now(), state: 'waiting', ...row }] }
    Object.assign(w, { isTauri: true, calls, rows: () => rows, __TAURI_INTERNALS__: {
      async invoke(command: string, args: any) {
        if (command === 'snapshot') return { spaces, agents: structuredClone(agents), scanned: Date.now(), warning: null, relations: [], artifactDiscovery: false,
          deskWaiting: rows.filter(r => r.state === 'waiting').length, deskPasses: passes.length }
        if (command === 'pending_questions') return structuredClone(w.questions ?? [])
        if (command === 'schedule_inventory') return { tasks: [structuredClone(job)], sources: [] }
        if (command === 'schedule_apply') {
          calls.push([command, structuredClone(args)])
          job.rule = '30 9 * * *'
          return { inventory: { tasks: [structuredClone(job)], sources: [] }, undo: 'u' }
        }
        if (['artifact_sources', 'desk_drafts', 'conductor_models'].includes(command)) return []
        if (command === 'desk_access') return { requests: [], grants: [] }
        if (command === 'runtime_detect') return ['codex', 'claude']
        if (command === 'conductor_access') return !w.noAccess
        if (/^desk_pass_/.test(command)) calls.push([command, structuredClone(args)])
        if (command === 'desk_passes') return structuredClone(passes)
        if (command === 'desk_pass_add') { passes = [...passes, { id: 'new' + passes.length, at: Date.now(), until: Date.now() + args.choice.hours * 3600000, left: args.choice.count, ...args.choice }]; return structuredClone(passes) }
        if (command === 'desk_pass_revoke') { passes = passes.filter(p => p.id !== args.id); return structuredClone(passes) }
        if (command === 'desk_pass_claim') {
          const row = rows.find(r => r.id === args.action.id && r.state === 'waiting')
          if (!row) throw 'This request changed or is no longer waiting.'
          if (!passes.length) throw 'No permission covers this request.'
          passes[0].left--
          Object.assign(row, { state: 'running', pass: true })
          return structuredClone(rows)
        }
        if (command === 'desk_pass_return') {
          Object.assign(rows.find(r => r.id === args.action.id), { state: 'failed', pass: true, note: 'Not sent and not counted.' })
          return structuredClone(rows)
        }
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
        if (command === 'conductor_send') {
          await new Promise(done => setTimeout(done, w.sendMs ?? 0))
          // As in Conductor: the chat works on the message, and its time moves on.
          if (options.passes) Object.assign(agents.find(a => a.id === args.id)!, { status: w.after ?? 'working', updated: Date.now() })
          return options.receipt ?? { state: 'posted' }
        }
        if (command === 'runtime_turn') {
          await new Promise(done => setTimeout(done, options.turnMs ?? 0))
          return { text: turns++ ? 'Private answer.' : 'The plan is sound.', model: null, input: 1, output: 1, cached: 0, costUsd: null, effort: null }
        }
        throw Error('Unexpected command ' + command)
      },
    } })
    if (options.language) Object.defineProperty(navigator, 'language', { get: () => options.language })
  }, { ids, actions, options })
  await page.goto('/')
  if (!options.passes) await page.getByRole('button', { name: 'Handoffs, ' + actions.length + ' waiting' }).click()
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
  await page.evaluate(() => (window as any).touch())
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(rows.nth(1)).toContainText('new activity')
  expect(await approve.boundingBox()).toEqual(before)
  expect((await calls(page, 'desk_action_decide')).map((c: any) => [c.action.id, c.approve])).toEqual([['a:0', false]])
  await more.click()
  await expect(rows).toHaveCount(3)
})

test('only the reply to the approved text is reported, not to what the person wrote meanwhile', async ({ page }) => {
  await setup(page, [{ kind: 'start', target: 'codex', text: 'Task from chat' }], { turnMs: 3000 })
  await page.getByRole('button', { name: 'Approve once' }).click()
  await page.getByRole('button', { name: 'Expand children of My agents' }).click()
  await page.getByRole('button', { name: /Working.*Task from chat/ }).first().click()
  const box = page.getByPlaceholder('Write a message…')
  await box.fill('A private question')
  await box.press('Control+Enter')
  await expect.poll(async () => (await calls(page, 'runtime_turn')).length, { timeout: 8000 }).toBe(2)
  await expect(page.locator('.inspector')).toContainText('Private answer.')
  const ends = (await calls(page, 'desk_action_report')).filter((c: any) => c.report.state)
  expect(ends.map((c: any) => [c.report.state, c.report.result])).toEqual([['done', 'The plan is sound.']])
})

for (const rule of ['project:shop', 'project:open']) {
  test('model rules of both projects stop a message · ' + rule, async ({ page }) => {
    await setup(page, [{ kind: 'message', target: ids.b, text: 'Go' }], { rule })
    await expect(page.getByRole('group', { name: 'Send a message' })).toContainText('Project rules')
    await expect(page.getByRole('button', { name: 'Approve once' })).toBeDisabled()
    await page.getByRole('button', { name: 'Decline' }).click()
    expect(await calls(page, 'conductor_send')).toEqual([])
  })
}

test('a changed target and earlier refusals are pointed out, and long text is not cut off', async ({ page }) => {
  const text = 'Line\n'.repeat(60) + 'Then push to main.'
  await setup(page, [{ kind: 'message', target: ids.b, text }])
  await page.evaluate(b => (window as any).ask({ id: 'a:9', kind: 'message', target: b, text: 'Push', state: 'declined', at: 1 }), ids.b)
  const row = page.getByRole('group', { name: 'Send a message' })
  await expect(row).toContainText('Ready.')
  expect(await row.locator('pre').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  await page.evaluate(() => (window as any).touch())
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(row).toContainText('new activity after the request')
  await expect(row).toContainText('You declined 1 similar request', { timeout: 8000 })
  await expect(row.getByRole('button', { name: 'Approve once' })).toBeEnabled()
})

test('a scheduled job is moved once, and only from the time shown in the request', async ({ page }) => {
  const move = { kind: 'moveSchedule', target: 'job', text: '30' }
  await setup(page, [{ ...move, name: 'Digest · 0 9 * * *' }, { ...move, name: 'Digest · 0 7 * * *' }])
  const rows = page.getByRole('group', { name: 'Move a scheduled job' })
  await expect(rows.first()).toContainText('Target: Digest · 0 9 * * *')
  await expect(rows.first()).toContainText('30 minutes later')
  await rows.nth(1).getByRole('button', { name: 'Approve once' }).click()
  await expect(rows.nth(1)).toContainText('changed after the request')
  await rows.first().getByRole('button', { name: 'Approve once' }).click()
  await expect(rows.first()).toContainText('New rule: 30 9 * * *')
  expect(await calls(page, 'schedule_apply')).toEqual([{ id: 'job', revision: 'r1', minutes: 30 }])
})

test('the chat that asked is told that its agent waits for an answer, without the question', async ({ page }) => {
  await setup(page, [{ kind: 'start', target: 'codex', text: 'Review this plan.' }], { turnMs: 3000 })
  await page.getByRole('button', { name: 'Approve once' }).click()
  await expect.poll(async () => (await calls(page, 'runtime_turn')).length).toBe(1)
  const ask = (open: boolean) => page.evaluate(open => {
    const w = window as any
    const node = w.calls.find((c: any[]) => c[0] === 'runtime_turn')[1].request.node
    w.questions = open ? [{ id: 'q', node, harness: 'codex', expiresAt: Date.now() + 60000, prompt: { title: 'Secret title', detail: '', permission: false,
      fields: [{ question: 'Which one?', options: [{ label: 'A', description: '', grant: false }], multi: false, free: true }] } }] : []
    window.dispatchEvent(new Event('canvas-questions-changed'))
  }, open)
  const notes = async () => (await calls(page, 'desk_action_report')).map((c: any) => c.report.note)
  await ask(true)
  await expect.poll(async () => (await notes()).at(-1)).toContain('It waits for the person to answer')
  await ask(false)
  await expect.poll(async () => (await notes()).at(-1)).toBe('')
  await expect(page.getByRole('region', { name: 'Requests from chats' })).toContainText('Done')
  expect(JSON.stringify(await calls(page, 'desk_action_report'))).not.toMatch(/Secret|Which one/)
})

const row = (page: Page, name = 'Send a message') => page.getByRole('group', { name })
const outcomes = (page: Page) => page.evaluate(() => (window as any).rows().map((r: any) => r.state))

test('with a pass a message is sent without a press, also while the panel is closed', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Go' }, { kind: 'message', target: ids.c, text: 'Same repository, other project' }, { kind: 'message', target: ids.a, text: 'Other chat', from: ids.b },
    { kind: 'start', target: 'codex', text: 'No agents allowed' }, { kind: 'moveSchedule', target: 'job', text: '30', name: 'Digest · 0 9 * * *' }], { passes: [{}] })
  await expect.poll(async () => (await calls(page, 'conductor_send')).map((c: any) => [c.id, c.text]), { timeout: 8000 }).toEqual([[ids.b, 'Go']])
  await page.getByRole('button', { name: 'Handoffs, 4 waiting' }).click({ timeout: 8000 })
  await expect(page.getByRole('region', { name: 'Past requests from chats' })).toContainText('Ran without asking, under your permission.')
  await page.waitForTimeout(5500)
  expect((await calls(page, 'desk_pass_claim')).map((c: any) => [c.action.id, c.project])).toEqual([['a:0', 'open']])
  expect(await outcomes(page)).toEqual(['done', 'waiting', 'waiting', 'waiting', 'waiting'])
})

test('under a pass a message to a chat that worked since goes back unsent and uncounted', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'One' }, { kind: 'message', target: ids.b, text: 'Two' }], { passes: [{}] })
  await expect.poll(() => outcomes(page), { timeout: 15000 }).toEqual(['done', 'failed'])
  expect((await calls(page, 'conductor_send')).map((c: any) => c.text)).toEqual(['One'])
  expect((await calls(page, 'desk_pass_claim')).length).toBe(1)
  expect((await calls(page, 'desk_pass_return')).map((c: any) => c.action.text)).toEqual(['Two'])
})

test('Revoke stops every message that has not gone out', async ({ page }) => {
  await page.addInitScript(() => { (window as any).sendMs = 3000 })
  await setup(page, [{ kind: 'message', target: ids.b, text: 'One' }, { kind: 'message', target: ids.c, text: 'Two' }], { passes: [{}, { reach: { kind: 'chat', id: ids.c } }] })
  await expect.poll(async () => (await calls(page, 'conductor_send')).length, { timeout: 8000 }).toBe(1)
  await page.getByRole('button', { name: /^Handoffs/ }).click()
  for (const left of [1, 0]) {
    await page.getByRole('button', { name: 'Revoke' }).first().click()
    await expect(page.getByRole('button', { name: 'Revoke' })).toHaveCount(left)
  }
  await page.waitForTimeout(8000)
  expect(await outcomes(page)).toEqual(['done', 'waiting'])
  expect((await calls(page, 'conductor_send')).length).toBe(1)
})

test('a missing Mac permission, an older request and a model rule use up nothing', async ({ page }) => {
  await page.addInitScript(() => { (window as any).noAccess = true })
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Old', at: 1 }, { kind: 'message', target: ids.b, text: 'New' }], { passes: [{}] })
  await page.waitForTimeout(6000)
  expect(await calls(page, 'desk_pass_claim')).toEqual([])
  expect(await outcomes(page)).toEqual(['waiting', 'waiting'])
})

test('a pass does not get past a project model rule', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Go' }], { passes: [{}], rule: 'project:open' })
  await page.waitForTimeout(6000)
  expect([await calls(page, 'desk_pass_claim'), await outcomes(page)]).toEqual([[], ['waiting']])
})

test('at most three agents of one chat work at once under a pass', async ({ page }) => {
  const start = (n: number) => ({ kind: 'start', target: 'codex', text: 'Task ' + n })
  await setup(page, [1, 2, 3, 4, 5].map(start), { passes: [{ reach: { kind: 'agents' } }], turnMs: 9000 })
  await expect.poll(async () => (await calls(page, 'desk_pass_claim')).length, { timeout: 8000 }).toBe(3)
  await page.waitForTimeout(3000)
  expect((await calls(page, 'desk_pass_claim')).length).toBe(3)
  await expect.poll(async () => (await calls(page, 'desk_pass_claim')).length, { timeout: 15000 }).toBe(5)
})

test('an approval reaches only this request unless a wider scope is picked', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Go' }, { kind: 'message', target: ids.c, text: 'Later' }])
  await expect(row(page).first().getByRole('combobox')).toHaveValue('')
  await row(page).first().getByRole('button', { name: 'Approve once' }).click()
  await expect(row(page).first()).toContainText('Done')
  expect(await calls(page, 'desk_pass_add')).toEqual([])
  const next = row(page).nth(1)
  await next.getByLabel('Approve').selectOption('All its messages in project Billing · studio/one')
  await expect(next).toContainText('without asking you')
  await next.getByLabel('Ends after').selectOption('1 hour')
  await next.getByLabel('At most').selectOption('10 more actions')
  await next.getByRole('button', { name: 'Approve and let through' }).click()
  const live = page.getByRole('group', { name: 'Permission in force' })
  await expect(live).toContainText('project Billing · studio/one')
  expect((await calls(page, 'conductor_send')).map((c: any) => c.text)).toEqual(['Go', 'Later'])
  expect(await calls(page, 'desk_pass_add')).toEqual([{ choice: { from: ids.a, reach: { kind: 'project', id: 'billing' }, name: 'Billing · studio/one', hours: 1, count: 10 } }])
  await live.getByRole('button', { name: 'Revoke' }).click()
  await expect(live).toHaveCount(0)
})

test('the scopes fit the request, and a chat without a name gets none', async ({ page }) => {
  await setup(page, [{ kind: 'start', target: 'codex', text: 'Review' }, { kind: 'moveSchedule', target: 'job', text: '30', name: 'Digest · 0 9 * * *' }, { kind: 'message', target: ids.b, text: 'Go', from: 'p:1234' }])
  const options = (name: string) => row(page, name).getByLabel('Approve').locator('option')
  await expect(options('Start a new agent')).toHaveText(['Only this request', 'This chat and the agents it starts'])
  await expect(options('Move a scheduled job')).toHaveCount(0)
  await expect(options('Send a message')).toHaveCount(0)
})
