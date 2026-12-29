import { test, expect, type Page } from '@playwright/test'

const ids = { a: 's:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa', b: 's:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb', c: 's:cccccccc-cccc-4ccc-bccc-cccccccccccc' }

async function setup(page: Page, actions: object[], options: { status?: string; language?: string; receipt?: object; turnMs?: number; rule?: string; passes?: object[] } = {}) {
  await page.addInitScript(({ ids, actions, options }) => {
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    if (options.rule) localStorage.setItem('canvas.project-models.v1', JSON.stringify([{ repository: options.rule, allow: [] }]))
    const w = window as any
    const now = Date.now()
    const spaces = [{ id: 'w1', source: 'conductor', name: 'alpha', branch: 'main', project: 'Shop', repository: 'project:shop' },
      { id: 'w2', source: 'conductor', name: 'beta', branch: 'main', project: 'Open', repository: 'project:open' }, { id: 'w3', source: 'conductor', name: 'gamma', branch: 'main', project: 'Billing prod', repository: 'project:open' }]
    const agents = [['a', 'Plan the release', 'a'], ['b', 'Write the notes', 'b'], ['c', 'Rotate billing keys', 'c']].map(([k, title, c]) => ({
      id: (ids as any)[k], sid: '', kind: 'session', space: k === 'a' ? 'w1' : k === 'b' ? 'w2' : 'w3', parent: null, linked: false, history: false, title, provider: 'claude',
      status: options.status ?? 'idle', model: '', updated: now - 60000, total: null, context: null, routeRevision: c.repeat(64),
    }))
    let rows: any[] = actions.map((a, i) => ({ id: 'a:' + i, from: ids.a, at: now, state: 'waiting', ...a }))
    const calls: any[] = []
    let passes: any[] = (options.passes ?? []).map((p, i) => ({ id: 'p' + i, from: ids.a, repository: 'project:open', name: 'Open', agents: false, at: now - 1000, until: now + 3600000, left: 10, ...p }))
    w.move = (status: string, updated: number, n = 1) => Object.assign(agents[n], { status, updated })
    let turns = 0
    const job = { id: 'job', state: 'active', revision: 'r1', rule: '0 9 * * *' }
    w.touch = () => { agents[1].updated = Date.now() + 1000 }
    w.ask = (row: any) => { rows = [...rows, { from: ids.a, at: Date.now(), state: 'waiting', ...row }] }
    Object.assign(w, { isTauri: true, calls, rows: () => rows, __TAURI_INTERNALS__: {
      async invoke(command: string, args: any) {
        if (command === 'snapshot') return { spaces, agents: structuredClone(agents), scanned: Date.now(), warning: null, relations: [], artifactDiscovery: false,
          deskWaiting: rows.filter(r => r.state === 'waiting').length }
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
        if (command === 'conductor_access') return !w.noaccess
        if (/^desk_pass_/.test(command)) calls.push([command, structuredClone(args)])
        if (command === 'desk_passes') return structuredClone(passes)
        if (command === 'desk_pass_add') { passes = [{ id: 'new', at: Date.now(), until: Date.now() + args.choice.hours * 3600000, left: args.choice.count, ...args.choice }]; return structuredClone(passes) }
        if (command === 'desk_pass_revoke') { passes = passes.filter(p => p.id !== args.id); return structuredClone(passes) }
        if (command === 'desk_pass_claim') {
          const row = rows.find(r => r.id === args.action.id && r.state === 'waiting')
          if (!row) throw 'This request changed or is no longer waiting.'
          passes[0].left--
          Object.assign(row, { state: 'running', pass: true })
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
        if (command === 'conductor_send' && w.slow) await new Promise(d => setTimeout(d, w.slow))
        if (command === 'conductor_send' && w.real) { Object.assign(agents[1], { status: 'working', updated: Date.now() }); setTimeout(() => Object.assign(agents[1], { status: 'idle', updated: Date.now() }), 3000) }
        if (command === 'conductor_send') return options.receipt ?? { state: 'posted' }
        if (command === 'runtime_turn') {
          w.live = (w.live ?? 0) + 1; w.most = Math.max(w.most ?? 0, w.live); setTimeout(() => w.live--, options.turnMs ?? 0)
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

const all = (page: Page, name: string) => page.evaluate(n => (window as any).calls.filter((c: any[]) => c[0] === n).map((c: any[]) => c[1]), name)
const init = (page: Page, v: object) => page.addInitScript(v => Object.assign(window, v), v)
test('rv revoke while queued', async ({ page }) => {
  await init(page, { slow: 5000 })
  await setup(page, [{ kind: 'message', target: ids.b, text: 'One' }, { kind: 'message', target: ids.c, text: 'Two' }], { passes: [{}] })
  await expect.poll(async () => (await all(page, 'conductor_send')).length, { timeout: 9000 }).toBe(1)
  console.log('RV claims before revoke', (await all(page, 'desk_pass_claim')).length)
  await page.evaluate(() => { (window as any).move('idle', Date.now() + 500, 2); return (window as any).__TAURI_INTERNALS__.invoke('desk_pass_revoke', { id: 'p0' }) })
  console.log('RV passes', JSON.stringify(await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('desk_passes'))))
  await page.waitForTimeout(7000)
  console.log('RV sent after revoke and after target moved', JSON.stringify((await all(page, 'conductor_send')).map((c: any) => c.text)))
})
test('rv two names one repository', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'x' }])
  console.log('RV project options', JSON.stringify(await page.getByRole('group', { name: 'New permission' }).getByLabel('Project').locator('option').allInnerTexts()))
  await page.evaluate(ids => { const w = window as any; w.__TAURI_INTERNALS__.invoke('desk_pass_add', { choice: { from: ids.a, repository: 'project:open', name: 'Open', agents: false, hours: 8, count: 10 } }); setTimeout(() => w.ask({ id: 'a:9', kind: 'message', target: ids.c, text: 'To billing' }), 50) }, ids)
  await page.waitForTimeout(8000)
  console.log('RV sent to Billing prod', JSON.stringify((await all(page, 'conductor_send')).map((c: any) => c.text)))
})
test('rv follow-up to the same chat', async ({ page }) => {
  await init(page, { real: true })
  await setup(page, [{ kind: 'message', target: ids.b, text: 'One' }, { kind: 'message', target: ids.b, text: 'Two' }], { passes: [{}] })
  await page.waitForTimeout(14000)
  console.log('RV real updates', JSON.stringify(await page.evaluate(() => (window as any).rows().map((r: any) => [r.text, r.state, r.note]))), 'left', await page.evaluate(async () => (await (window as any).__TAURI_INTERNALS__.invoke('desk_passes'))[0].left))
})
test('rv no accessibility', async ({ page }) => {
  await init(page, { noaccess: true })
  await setup(page, [{ kind: 'message', target: ids.b, text: 'One' }], { passes: [{}] })
  await page.waitForTimeout(6000)
  console.log('RV noaccess', JSON.stringify(await page.evaluate(() => (window as any).rows().map((r: any) => [r.text, r.state, r.note]))), 'left', await page.evaluate(async () => (await (window as any).__TAURI_INTERNALS__.invoke('desk_passes'))[0].left))
})
test('rv more than three agents', async ({ page }) => {
  await setup(page, [0, 1, 2, 3].map(n => ({ kind: 'start', target: 'codex', text: 'T' + n })), { passes: [{ agents: true }], turnMs: 9000 })
  await page.waitForTimeout(7000)
  console.log('RV starts, most at once', await page.evaluate(() => (window as any).most))
  await expect.poll(() => page.evaluate(() => (window as any).rows().filter((r: any) => r.state === 'done').length), { timeout: 12000 }).toBeGreaterThan(2)
  await page.evaluate(() => { const w = window as any; w.rows().filter((r: any) => r.state === 'done').forEach((r: any, i: number) => w.ask({ id: 'a:m' + i, kind: 'message', target: r.chat, text: 'More', at: Date.now() + 1 })); for (const n of [5, 6]) w.ask({ id: 'a:s' + n, kind: 'start', target: 'codex', text: 'S' + n }) })
  await page.waitForTimeout(9000)
  console.log('RV with follow-ups, most at once', await page.evaluate(() => (window as any).most))
})
test('rv layout', async ({ page }) => {
  await setup(page, [{ kind: 'message', target: ids.b, text: 'x' }])
  await page.getByRole('group', { name: 'New permission' }).scrollIntoViewIfNeeded(); await page.screenshot({ path: '/tmp/rv65.png' })
})
