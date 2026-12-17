import { test, expect, type Page, type Locator } from '@playwright/test'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const calls = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).setup.calls)
const checks = ['runtime_detect', 'schedule_inventory', 'extension_inventory', 'ollama_models',
  'connector_status:codex', 'connector_status:claude']

async function startDesktop(page: Page, scenario: 'ready' | 'task' | 'schedule' | 'delayed' | 'slow-scan', provider: 'codex' | 'claude' = 'codex') {
  await page.addInitScript(({mode, provider}) => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh' })
    const w = window as any
    w.isTauri = true
    const state = w.setup = {
      calls: [] as string[], active: false, fail: false, signedIn: false,
      finish: null as null | (() => void),
    }
    const space = { id: 'local:' + provider, name: provider === 'claude' ? 'Claude Code' : 'Codex', project: 'Fixture', branch: '', source: provider }
    const agent = { id: 'a1', sid: 's1', space: space.id, title: 'Local fixture', parent: null,
      status: 'working', provider, model: '', kind: 'local', history: false,
      total: null, context: null, linked: true, updated: Date.now() }
    w.__TAURI_INTERNALS__ = { async invoke(name: string, args: any) {
      if(name==='workflow_library')return null // Canvas reads only its own folder here.
      if (name === 'pending_questions') return []
      if (name === 'snapshot') {
        if (mode === 'slow-scan' && !state.finish) await new Promise<void>(resolve=>{state.finish=resolve})
        if (args.local) state.calls.push('local')
        return { spaces: args.local ? [space] : [], agents: args.local ? [agent] : [],
          relations: [], scanned: Date.now(), warning: null, artifactDiscovery: true }
      }
      const harness = args?.harness
      state.calls.push(harness ? name + ':' + harness : name)
      if (name === 'artifact_sources') return [{ id: agent.id, items: [
        { address: 'https://fixture.invalid/preview', kind: 'output', at: 10 },
      ] }]
      if (name === 'runtime_detect') return ['codex', 'claude', 'ollama']
      if (name === 'ollama_models') return ['demo:latest']
      if (name === 'schedule_inventory') return {
        tasks: [{ id: 'j1', source: 'claude', name: 'Private fixture job', kind: 'Test',
          state: state.active ? 'active' : 'paused', ruleType: 'cron', rule: '0 10 * * *',
          timeZone: null, anchor: null, lastRun: null, scope: null, contentKey: null, profile: null }],
        sources: [{ id: 'claude', label: 'Claude Code', status: 'ok', count: 1 }],
      }
      if (name === 'extension_inventory') return {
        items: [{ id: 'e1', host: 'codex', kind: 'skill', name: 'Private fixture skill',
          state: 'present', source: 'fixture', version: null, fingerprint: null, transport: null }],
        sources: [{ id: 'codex', host: 'codex', label: 'Codex', status: 'ok', count: 1 }],
      }
      if (name === 'connector_status') {
        if (state.fail) throw Error('Private fixture error')
        if (mode === 'delayed' && harness === 'codex') await new Promise<void>(resolve => { state.finish = resolve })
        if (mode === 'ready' || state.signedIn) {
          return { state: 'signed-in', method: harness === 'codex' ? 'api-key' : 'subscription' }
        }
        const signedOut = harness === (mode === 'schedule' ? 'claude' : 'codex')
        return { state: signedOut ? 'signed-out' : 'unknown', method: 'unknown' }
      }
      if (name === 'provider_login' && harness === 'codex') {
        state.signedIn = true
        return 'signed-in'
      }
      throw Error('Unexpected IPC')
    } }
  }, {mode: scenario, provider})
  await page.goto('/')
}

async function openSetup(page:Page, scenario:Parameters<typeof startDesktop>[1]) {
  await startDesktop(page, scenario)
  await button(page, 'Automatic setup').click()
  const panel = page.locator('.auto-panel')
  await expect(button(panel,'Turn off')).toBeVisible()
  return panel
}

test('setup starts by default, restores local sessions and checks automatically after reload', async ({ page }) => {
  const panel = await openSetup(page, 'ready')
  await expect(panel).toContainText('API key')
  await expect(panel).toContainText('Subscription')
  await expect(panel).not.toContainText('Private fixture')
  await expect(page.locator('[data-relation-kind="artifact"]')).toHaveCount(1)
  expect(await calls(page)).toEqual(expect.arrayContaining([...checks, 'local', 'artifact_sources']))
  await expect(page.locator('.setup-welcome')).toHaveCount(0)
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('Private fixture')
  await page.reload()
  await expect.poll(() => calls(page)).toEqual(expect.arrayContaining([...checks, 'local', 'artifact_sources']))
  await button(page, 'Automatic setup').click()
  await button(panel, 'Review schedules').click()
  await expect(page.getByRole('dialog', { name: 'Schedules' })).toBeVisible()
})

test('a signed-out task links to a checked account and login waits for the user', async ({ page }) => {
  const panel = await openSetup(page, 'task')
  await expect(panel).toContainText('Signed out')
  await expect(panel).toContainText('Unconfirmed')
  await expect(page.locator('.auto-shortcut')).toContainText('Sign in')
  await button(panel, 'Accounts & usage').click()
  const card = page.getByRole('region', { name: 'Codex account' })
  await expect(button(card, 'Sign in')).toBeEnabled()
  expect(await calls(page)).not.toContain('provider_login:codex')
  await button(card, 'Sign in').click()
  await expect(card).toContainText('Signed in')
  expect((await calls(page)).filter(name => name.startsWith('provider_login'))).toEqual(['provider_login:codex'])
})

test('unknown credentials and paused schedules do not demand login, failed refresh clears stale alerts', async ({ page }) => {
  const panel = await openSetup(page, 'schedule')
  const shortcut = page.locator('.auto-shortcut')
  await expect(panel).toContainText('Signed out')
  await expect(panel).toContainText('Unconfirmed')
  await expect(shortcut).not.toContainText('Sign in')
  await page.evaluate(() => { (window as any).setup.active = true })
  await button(panel, 'Check now').click()
  await expect(shortcut).toContainText('Sign in')
  await page.evaluate(() => { (window as any).setup.fail = true })
  await button(panel, 'Check now').click()
  await expect(button(panel, 'Check now')).toBeEnabled()
  await expect(panel).not.toContainText('Signed out')
  await expect(panel).toContainText('Unconfirmed')
  await expect(shortcut).not.toContainText('Sign in')
  await expect(page.locator('body')).not.toContainText('Private fixture error')
  await button(panel, 'Review extensions').click()
  await expect(page.getByLabel('Search extensions')).toBeVisible()
})

test('turning setup off discards a late signed-out result and prevents probes on restart', async ({ page }) => {
  const panel = await openSetup(page, 'delayed')
  await expect.poll(() => calls(page)).toContain('connector_status:codex')
  await button(panel, 'Turn off').click()
  await page.evaluate(async () => {
    ;(window as any).setup.finish()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  await expect(button(panel, 'Enable automatic setup')).toBeVisible()
  await expect(panel).not.toContainText('Signed out')
  await expect(page.locator('.auto-shortcut')).not.toContainText('Sign in')
  expect(await page.evaluate(() => localStorage.getItem('canvas.auto-setup.v1'))).toBe('off')
  await page.reload()
  await button(page, 'Automatic setup').click()
  await expect(button(panel, 'Enable automatic setup')).toBeVisible()
  expect((await calls(page)).filter(name => checks.includes(name))).toEqual([])
})

test('Ollama prefill is editable and refresh never starts a model or replaces a draft', async ({page}) => {
  const panel = await openSetup(page, 'task')
  await button(panel,'Use Ollama').click()
  const model = page.locator('.runtime-model input')
  await expect(page.getByLabel('Harness',{exact:true})).toHaveValue('ollama')
  await expect(model).toHaveValue('demo:latest')
  await model.fill('my-local-model')
  const nav = page.locator('.runtime-nav')
  await button(nav,'Automatic setup').click()
  await button(panel,'Check now').click()
  await expect(button(panel,'Check now')).toBeEnabled()
  await button(nav,'New agent').click()
  await expect(model).toHaveValue('my-local-model')
  expect((await calls(page)).some(name=>/runtime_turn|provider_login|apply|install/.test(name))).toBe(false)
})

test('the five minute check skips hidden windows and catches up once when visible', async ({ page }) => {
  await page.clock.install()
  const panel = await openSetup(page, 'ready')
  await expect(panel).toContainText('API key')
  const runs = async () => (await calls(page)).filter(call=>call==='schedule_inventory').length
  const before = await runs()
  await page.evaluate(()=>Object.defineProperty(document,'hidden',{ value:true, configurable:true }))
  await page.clock.fastForward(6 * 60_000)
  expect(await runs()).toBe(before)
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:false, configurable:true})
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
  await expect.poll(runs).toBe(before+1)
  await page.clock.fastForward(15_000)
  expect(await runs()).toBe(before+1)
})

test('first launch explains automatic checks without opening a dialog or starting a turn',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  await startDesktop(page,'ready')
  const note=page.locator('.setup-welcome')
  await expect(note).toContainText('Canvas chat')
  await expect(note).toContainText('Automatic setup is on')
  await expect(note).toContainText('providers')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(()=>calls(page)).toEqual(expect.arrayContaining([...checks,'local','artifact_sources']))
  expect((await calls(page)).filter(c=>!['local','artifact_sources'].includes(c)).sort()).toEqual([...checks].sort())
  expect(await note.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await button(note,'Dismiss setup message').click()
  await expect(note).toHaveCount(0)
  await page.reload()
  await expect.poll(()=>calls(page)).toContain('connector_status:codex')
  await expect(note).toHaveCount(0)
  await button(page,'Automatic setup').click()
  await expect(page.locator('.auto-panel')).toContainText('Subscription')
})

for (const scan of ['ready', 'slow-scan'] as const) {
  test('All workspaces keeps local Claude visible after creating Codex · ' + scan, async ({page}) => {
    await startDesktop(page, scan, 'claude')
    const local = page.locator('.react-flow__node[data-id="space:local:claude"]')
    const all = page.locator('.all-spaces')
    await expect(all).toHaveAttribute('aria-pressed', 'true')
    if (scan === 'ready') await expect(local).toBeVisible()
    else await expect.poll(() => page.evaluate(() => !!(window as any).setup.finish)).toBe(true)
    await button(page, 'Settings').click()
    await page.getByLabel('Harness', {exact:true}).selectOption('codex')
    await button(page, 'Create managed agent').click()
    await expect(page.getByLabel('Managed agent message')).toBeVisible()
    await expect(page.locator('h1')).toHaveText('All workspaces')
    if (scan === 'slow-scan') await page.evaluate(() => (window as any).setup.finish())
    await expect(local).toBeVisible()
    await expect(all).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.react-flow__node[data-id="space:managed"]')).toBeVisible()
    await expect(page.locator('.summary-title h2')).toContainText('Codex')
    await page.locator('.filter-button').click()
    await expect(page.getByLabel('Standalone sessions')).toBeChecked()
    await expect(page.getByLabel('Standalone sessions')).toHaveAccessibleDescription(/48 hours.*cloud threads/)
    await page.keyboard.press('Escape')
    await page.locator('.ss-row').filter({hasText:'My agents'}).click()
    await expect(page.locator('h1')).toHaveText('My agents')
    const scans = (await calls(page)).filter(c => c === 'local').length
    await button(page, 'Refresh').click()
    await expect.poll(async () => (await calls(page)).filter(c => c === 'local').length).toBeGreaterThan(scans)
    await expect(page.locator('h1')).toHaveText('My agents')
    await expect(local).toHaveCount(0)
    await all.click()
    await expect(local).toBeVisible()
    expect((await calls(page)).some(c => /runtime_turn|provider_login/.test(c))).toBe(false)
  })
}

test('late first task scan uses the inventory already read at startup',async({page})=>{
  await startDesktop(page,'slow-scan')
  await button(page,'Review setup').click()
  await expect(page.locator('.auto-panel')).toContainText('Signed out')
  await page.evaluate(()=>{(window as any).setup.finish()})
  await expect(page.locator('.auto-panel')).toContainText('Found work for Codex')
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  for(const probe of checks)expect((await calls(page)).filter(c=>c===probe)).toHaveLength(1)
})

test('turning off from the first-run message persists until re-enabled',async({page})=>{
  await startDesktop(page,'ready')
  const note=page.locator('.setup-welcome')
  await button(note,'Turn off').click()
  await expect(note).toHaveCount(0)
  await page.reload()
  await expect(button(page,'Automatic setup')).toBeVisible()
  await expect(note).toHaveCount(0)
  await button(page,'Automatic setup').click()
  await expect(button(page,'Enable automatic setup')).toBeVisible()
  expect(await calls(page)).toEqual([])
  await button(page,'Enable automatic setup').click()
  await expect(page.locator('.auto-panel')).toContainText('API key')
  await page.reload()
  await expect.poll(()=>calls(page)).toContain('schedule_inventory')
  await expect(note).toHaveCount(0)
})

test('Canvas chat explains the missing CLI in both languages and opens setup without signing in',async({page})=>{
  await startDesktop(page,'task')
  await expect(page.locator('.auto-shortcut')).toContainText('Sign in')
  await button(page,'Canvas chat').click()
  const card=page.locator('.chat-setup')
  await expect(card).toContainText('Automatic setup is on')
  await expect(card).toContainText('Codex')
  await expect(card).not.toContainText('Private fixture')
  await button(page,'Switch chat language').click()
  await expect(card).toContainText('自动设置已开启')
  await button(card,'查看设置').click()
  await expect(page.locator('.auto-panel')).toContainText('Signed out')
  await expect(page.locator('.setup-welcome')).toHaveCount(0)
  await expect(page.locator('.sc-dialog')).toHaveCount(0)
  expect((await calls(page)).filter(c=>/provider_login|runtime_turn|apply|install/.test(c))).toEqual([])
  await button(page,'Turn off').click()
  await button(page,'Close connections').click()
  await button(page,'Canvas chat').click()
  const input=page.getByLabel('Message Canvas')
  await input.fill('自动设置开启了吗？')
  await input.press('Enter')
  await expect(page.locator('.chat-turn').last()).toContainText('自动设置已关闭')
  await input.fill('Is automatic setup on?')
  await input.press('Enter')
  await expect(page.locator('.chat-turn').last()).toContainText('Automatic setup is off')
  expect(await page.evaluate(()=>localStorage.getItem('canvas.auto-setup.v1'))).toBe('off')
})

test('old standalone opt-out and artifact opt-out survive upgrade and a setup off/on cycle',async({page})=>{
  await page.addInitScript(()=>{
    if(sessionStorage.getItem('seeded'))return
    sessionStorage.setItem('seeded','1')
    localStorage.setItem('canvas.auto-setup.v1','without-sessions')
    localStorage.setItem('canvas.discover-artifacts.v1','off')
  })
  await startDesktop(page,'ready')
  await button(page.locator('.setup-welcome'),'Review setup').click()
  const panel=page.locator('.auto-panel')
  await expect(panel).toContainText('Standalone sessions off')
  await expect(panel).toContainText('Artifact discovery off')
  await button(panel,'Turn off').click()
  await page.reload()
  await button(page,'Automatic setup').click()
  expect(await calls(page)).toEqual([])
  await button(panel,'Enable automatic setup').click()
  await expect(panel).toContainText('Standalone sessions off')
  await expect(panel).toContainText('Artifact discovery off')
  expect(await calls(page)).not.toContain('local')
  expect(await calls(page)).not.toContain('artifact_sources')
})

test('a failed preference read or corrupt value leaves checks disabled',async({page})=>{
  await page.addInitScript(()=>{
    if (!sessionStorage.getItem('corrupt')) {
      sessionStorage.setItem('corrupt','1')
      localStorage.setItem('canvas.auto-setup.v1','corrupted')
    } else {
      const read=Storage.prototype.getItem
      Storage.prototype.getItem=function(key){
        if(key==='canvas.auto-setup.v1')throw Error('private storage error')
        return read.call(this,key)
      }
    }
  })
  await startDesktop(page,'task')
  for(let i=0;i<2;i++){
    if(i)await page.reload()
    await expect(page.locator('.canvas-warning')).toContainText('Checks are off')
    await expect(page.locator('.setup-welcome')).toHaveCount(0)
    await button(page,'Automatic setup').click()
    await expect(button(page,'Enable automatic setup')).toBeVisible()
    expect(await calls(page)).toEqual([])
    await expect(page.locator('body')).not.toContainText('private storage error')
  }
})

test('a failed opt-out write warns on the canvas and stops checks in this window',async({page})=>{
  await page.clock.install()
  await page.addInitScript(()=>{
    const write=Storage.prototype.setItem
    Storage.prototype.setItem=function(key,value){
      if(key==='canvas.auto-setup.v1')throw Error('private storage error')
      return write.call(this,key,value)
    }
  })
  await startDesktop(page,'ready')
  await expect.poll(()=>calls(page)).toContain('connector_status:claude')
  await button(page.locator('.setup-welcome'),'Turn off').click()
  await expect(page.locator('.canvas-warning')).toContainText('this window only')
  await expect(page.locator('body')).not.toContainText('private storage error')
  await page.clock.fastForward(6*60_000)
  expect((await calls(page)).filter(c=>c==='schedule_inventory')).toHaveLength(1)
})

test('an initially hidden window waits to check and show the first-run message',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(document,'hidden',{value:true, configurable:true}))
  await startDesktop(page,'task')
  await expect(button(page,'Automatic setup')).toBeVisible()
  expect(await page.evaluate(()=>localStorage.getItem('canvas.setup-welcome.v1'))).toBeNull()
  expect((await calls(page)).filter(c=>checks.includes(c))).toEqual([])
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:false,configurable:true})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(()=>calls(page)).toContain('connector_status:codex')
  await expect(page.locator('.setup-welcome')).toBeVisible()
  expect(await page.evaluate(()=>localStorage.getItem('canvas.setup-welcome.v1'))).toBe('seen')
})

test('offline welcome is a simulation and never stores desktop preferences',async({page})=>{
  await page.goto('/#welcome')
  await expect(page.locator('.setup-welcome')).toContainText('Demo only')
  await button(page,'Review setup').click()
  await expect(page.locator('.auto-panel')).toContainText('simulated')
  await button(page,'Turn off').click()
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('setup')))).toEqual([])
  await page.reload()
  await expect(button(page,'Review setup')).toBeVisible()
})
