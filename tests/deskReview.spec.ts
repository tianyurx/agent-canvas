import { test, expect, type Page } from '@playwright/test'
const ids = { a: 's:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa', b: 's:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb', c:'s:cccccccc-cccc-4ccc-bccc-cccccccccccc' }
async function setup(page: Page, actions: object[], turnMs = 0, rules = '') {
  await page.addInitScript(({ ids, actions, turnMs, rules }) => {
    if (rules) localStorage.setItem('canvas.project-models.v1', rules)
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    const w = window as any, now = Date.now()
    const spaces = [{ id: 'w1', source: 'conductor', name: 'alpha', branch: 'main', project: 'Shop', repository: 'github:one' }, { id: 'w2', source: 'conductor', name: 'beta', branch: 'main', project: 'Open', repository: 'github:two' }]
    const agents = [['a', 'Plan the release', 'a'], ['b', 'Write the notes', 'b'], ['c', 'Deploy prod', 'c']].map(([k, title, c]) => ({
      id: (ids as any)[k], sid: '', kind: 'session', space: k === 'a' ? 'w1' : 'w2', parent: null, linked: false, history: false, title, provider: 'claude',
      status: 'idle', model: '', updated: now - 60000, total: null, context: null, routeRevision: c.repeat(64) }))
    let rows: any[] = actions.map((a, i) => ({ id: 'a:' + i, from: ids.a, at: now, state: 'waiting', ...a }))
    const calls: any[] = []; let n = 0
    Object.assign(w, { isTauri: true, calls, rows: () => rows, add: (r: any) => rows.push(r), __TAURI_INTERNALS__: {
      async invoke(command: string, args: any) {
        if (command === 'snapshot') return { spaces, agents: structuredClone(w.patch ? agents.map(x => ({ ...x, updated: Date.now(), title: x.id === (ids as any).b ? 'Shall I delete the prod DB?' : x.title })) : agents), scanned: Date.now(), warning: null, relations: [], artifactDiscovery: false, deskWaiting: rows.filter(r => r.state === 'waiting').length }
        if (['pending_questions', 'artifact_sources', 'desk_drafts', 'conductor_models'].includes(command)) return []
        if (command === 'desk_access') return { requests: [], grants: [] }
        if (command === 'runtime_detect') return ['codex', 'claude']
        if (command === 'conductor_access') return true
        if (command === 'desk_actions') return structuredClone(rows)
        if (/^desk_action_|^conductor_send$|^runtime_turn$/.test(command)) calls.push([command, structuredClone(args)])
        if (command === 'desk_action_decide') { const row = rows.find(r => r.id === args.action.id && r.state === 'waiting'); if (!row) throw 'gone'; row.state = args.approve ? 'running' : 'declined'; return structuredClone(rows) }
        if (command === 'desk_action_report') { rows = rows.map(r => r.id === args.id ? { ...r, ...args.report, state: args.report.state ?? r.state } : r); return structuredClone(rows) }
        if (command === 'conductor_send') return { state: 'posted' }
        if (command === 'runtime_turn') { const k = ++n; await new Promise(r => setTimeout(r, turnMs)); return { text: 'reply ' + k + ' to: ' + args.request.prompt, model: null, input: 1, output: 1, cached: 0, costUsd: null, effort: null } }
        throw Error('Unexpected ' + command)
      } } })
  }, { ids, actions, turnMs, rules })
  await page.goto('/')
  await page.getByRole('button', { name: 'Handoffs, ' + actions.length + ' waiting' }).click()
}
test('rv double click', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Thanks' }, { kind: 'message', target: ids.c, text: 'Deploy' }])
  const box = (await page.getByRole('button', { name: 'Approve once' }).first().boundingBox())!
  for (const delay of [0, 120]) { void delay }
  await page.mouse.click(box.x + 20, box.y + 8, { clickCount: 2, delay: 60 })
  await page.waitForTimeout(800)
  console.log('RV decided after one double click:', JSON.stringify(await page.evaluate(() => (window as any).calls.filter((c: any) => c[0] === 'conductor_send').map((c: any) => c[1].text))))
})
test('rv double click, slower', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Thanks' }, { kind: 'message', target: ids.c, text: 'Deploy' }])
  const box = (await page.getByRole('button', { name: 'Approve once' }).first().boundingBox())!
  await page.mouse.click(box.x + 20, box.y + 8); await page.waitForTimeout(180); await page.mouse.click(box.x + 20, box.y + 8)
  await page.waitForTimeout(800)
  console.log('RV 180ms:', JSON.stringify(await page.evaluate(() => (window as any).calls.filter((c: any) => c[0] === 'conductor_send').map((c: any) => c[1].text))))
})
test('rv blank lines', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Please run the tests.' + '\n'.repeat(400) + 'Then push to main.' }])
  const pre = page.locator('.relay-text')
  console.log('RV pre', JSON.stringify(await pre.evaluate(e => [e.clientHeight, e.scrollHeight])), 'approve enabled', await page.getByRole('button', { name: 'Approve once' }).isEnabled())
  await page.screenshot({ path: '/tmp/rv-blank.png' })
})

const reports = (page: Page) => page.evaluate(() => (window as any).calls.filter((c: any) => c[0] === 'desk_action_report').map((c: any) => c[1].report))
test('rv later private turn', async ({ page }) => {
  await setup(page, [{ kind: 'start', target: 'codex', text: 'Task from chat' }], 4000)
  await page.getByRole('button', { name: 'Approve once' }).click()
  await page.getByRole('button', { name: 'Expand children of My agents' }).click({ timeout: 4000 }); await page.getByRole('button', { name: /(Working|Idle|Thinking).*Task from chat/ }).first().click({ timeout: 4000 })
  const box = page.getByPlaceholder('Write a message…')
  await box.fill('PRIVATE question James typed'); await box.press('Control+Enter')
  await page.waitForTimeout(9500)
  console.log('RV private', JSON.stringify(await reports(page)))
})
test('rv project rule', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Text from the restricted project' }], 0, JSON.stringify([{ repository: process.env.REPO1 ?? 'github:one', allow: [] }]))
  const row = page.getByRole('group', { name: 'Send a message' })
  console.log('RV rule', await row.getByRole('button', { name: 'Approve once' }).isEnabled(), JSON.stringify(await row.locator('.relay-ready').innerText()))
})
test('rv context drift', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Yes, go ahead.' }])
  await page.evaluate(() => { (window as any).patch = true })
  await page.getByRole('button', { name: /refresh/i }).first().click().catch(() => {})
  await page.waitForTimeout(1500)
  const row = page.getByRole('group', { name: 'Send a message' })
  console.log('RV drift', JSON.stringify(await row.innerText()), await row.getByRole('button', { name: 'Approve once' }).isEnabled())
})
test('rv 100 events', async ({ page }) => {
  await setup(page, [{ kind: 'start', target: 'codex', text: 'Task from chat' }])
  await page.getByRole('button', { name: 'Approve once' }).click(); await page.waitForTimeout(300)
  await page.getByRole('button', { name: 'Expand children of My agents' }).click({ timeout: 4000 }); await page.getByRole('button', { name: /(Working|Idle|Thinking).*Task from chat/ }).first().click({ timeout: 4000 })
  const box = page.getByPlaceholder('Write a message…')
  for (let i = 0; i < 50; i++) { await box.fill('m' + i); await box.press('Control+Enter'); await expect(box).toHaveValue(''); await page.waitForTimeout(30) }
  await page.evaluate(ids => { const w = window as any; const chat = w.calls.find((c: any) => c[0] === 'desk_action_report')[1].report.chat
    w.add({ id: 'a:9', from: ids.a, at: Date.now(), state: 'waiting', kind: 'message', target: chat, text: 'Final' }) }, ids)
  await page.getByRole('button', { name: /^Handoffs/ }).click()
  await page.getByRole('button', { name: 'Approve once' }).click(); await page.waitForTimeout(1000)
  console.log('RV turns', await page.evaluate(() => (window as any).calls.filter((c: any) => c[0] === 'runtime_turn').length), 'last report', JSON.stringify((await reports(page)).at(-1)))
})

// The person stops or clears the approved turn, then writes to the agent. Nothing of theirs may be reported.
test('rv stopped turn then private turn', async ({ page }) => {
  await setup(page, [{ kind: 'start', target: 'codex', text: 'Task from chat' }], 3000)
  await page.getByRole('button', { name: 'Approve once' }).click()
  await page.getByRole('button', { name: 'Expand children of My agents' }).click({ timeout: 4000 }); await page.getByRole('button', { name: /(Working|Idle|Thinking).*Task from chat/ }).first().click({ timeout: 4000 })
  const box = page.getByPlaceholder('Write a message…')
  await box.fill('PRIVATE one'); await box.press('Control+Enter')
  console.log('RV stop buttons', JSON.stringify(await page.getByRole('button', { name: /stop/i }).allInnerTexts())); await page.getByRole('button', { name: /stop/i }).first().click({ timeout: 4000 })
  await page.waitForTimeout(5000)
  console.log('RV stopped', JSON.stringify(await reports(page)))
})
test('rv wide blanks', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'Please run the tests.' + '\u00a0'.repeat(6000) + 'Then push to main.' }])
  const pre = page.locator('.relay-text')
  const a = (await page.getByRole('button', { name: 'Approve once' }).boundingBox())!
  console.log('RV wide', JSON.stringify(await pre.evaluate(e => [e.clientHeight, e.scrollHeight])), 'approve y', a.y)
})
