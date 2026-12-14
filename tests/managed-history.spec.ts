import { expect, test, type Locator, type Page } from '@playwright/test'

const journalKey = 'uac.forwardJournal.v1'
const sourceId = 's:12345678-0000-4000-8000-000000000041'
const sourceTitle = 'Conductor managed-history source'
const targetTitle = 'Managed history target'
const replyText = 'Private managed-history fixture reply'

type Dispatch = { node: string; token: string; harness: string; prompt: string; history: unknown[] }

async function mockNative(page: Page, pending = false, failSecond = false) {
  const turns: Dispatch[] = []
  await page.exposeFunction('recordManagedHistoryTurn', (request: Dispatch) => { turns.push(request) })
  await page.addInitScript(({ pending, failSecond, sourceId, sourceTitle, replyText }) => {
    const browser = window as Window & { recordManagedHistoryTurn: (request: unknown) => Promise<void> }
    let count = 0
    const agent = {
      id: sourceId, space: 'history-fixture', provider: 'Claude', kind: 'session', title: sourceTitle,
      status: 'idle', updated: Date.now(), history: false, parent: null, model: 'test', linked: true,
      context: null, total: null, sid: '',
    }
    Object.assign(browser, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        async invoke(command: string, args: Record<string, unknown>) {
          if (command === 'snapshot') return { agents: [agent], spaces: [
            { id: agent.space, name: 'Fixture workspace', project: 'demo', branch: 'topic', source: 'conductor' },
          ], scanned: Date.now(), relations: [], warning: null }
          if (command === 'detail') return { events: [], before: null, source: 'fixture', output: null, warning: null }
          if (command === 'runtime_detect') return ['codex']
          if (command === 'runtime_turn') {
            await browser.recordManagedHistoryTurn(args.request)
            if (++count === 2 && failSecond) throw { delivery: 'unknown', message: 'Reply lost.' }
            if (pending) return new Promise(() => {})
            return { text: replyText, input: null, output: null, cached: null, cacheWrite: null,
              costUsd: null, model: null, effort: null }
          }
          throw Error(`Unexpected mock command ${command}`)
        },
      },
    })
  }, { pending, failSecond, sourceId, sourceTitle, replyText })
  return turns
}

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const stored = (page: Page) => page.evaluate(key => localStorage.getItem(key), journalKey)
const optIn = (section: Locator) => section.getByRole('checkbox', { name: 'Save future forwards on this device' })

async function openHistory(page: Page) {
  const handoffs = button(page, 'Handoffs')
  if (await handoffs.getAttribute('aria-pressed') !== 'true') await handoffs.click()
  const section = page.getByRole('region', { name: 'Managed forwards', exact: true })
  const opener = section.locator('.forward-history-summary')
  await expect(opener).toBeVisible()
  if (await section.locator(':scope > details').getAttribute('open') === null) await opener.click()
  await expect(section.locator('.forward-history-body')).toBeVisible()
  return section
}

async function nameAndCreate(page: Page) {
  const settings = page.getByRole('dialog', { name: 'Connections' })
  await settings.getByRole('combobox', { name: 'Harness', exact: true }).selectOption('codex')
  await settings.getByText('Advanced options', { exact: true }).click()
  await settings.getByLabel('Agent title', { exact: true }).fill(targetTitle)
  await button(settings, 'Create managed agent').click()
  await expect(settings).toHaveCount(0)
  const composer = page.getByRole('form', { name: 'Canvas-managed agent controls' })
  await expect(composer).toBeVisible()
  return composer
}

async function prepareForward(page: Page, brief: string) {
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: sourceTitle }).click()
  await button(page, 'Forward').click()
  const draft = page.getByRole('dialog', { name: 'Forward draft' })
  await draft.getByLabel('Message draft').fill(brief)
  await button(draft, 'Open draft').click()
  const composer = await nameAndCreate(page)
  await expect(composer.getByLabel('Managed agent message')).toHaveValue(brief)
  return composer
}

async function openOneAttempt(section: Locator, state: string) {
  const attempt = section.locator('.forward-history-attempt')
  await expect(attempt).toHaveCount(1)
  await expect(attempt.locator('.forward-history-state')).toHaveText(state)
  await attempt.locator('summary').click()
  await expect(attempt.getByRole('list', { name: 'Attempt timeline' })).toBeVisible()
  return attempt
}

test('opted-in managed forward saves only metadata and retains its original identity through reload', async ({ page }) => {
  const turns = await mockNative(page)
  const brief = 'Do not persist this private fixture brief'
  await page.goto('/')
  const initial = await openHistory(page)
  await expect(optIn(initial)).not.toBeChecked()
  expect(await stored(page)).toBeNull()
  await optIn(initial).check()
  await expect(initial).toContainText('No managed forwards yet.')

  const composer = await prepareForward(page, brief)
  expect(turns).toHaveLength(0)
  await button(composer, 'Start').click()
  await expect(page.getByText(replyText, { exact: true })).toBeVisible()
  await expect(button(page, 'Interactions · 1')).toBeVisible()
  const first = await openOneAttempt(await openHistory(page), 'Replied')
  await expect(first.getByRole('list', { name: 'Attempt timeline' }).locator('strong')).toHaveText(['Queued', 'Submitted', 'Replied'])
  await expect(button(first, 'Open source')).toBeVisible()
  await expect(button(first, 'Open target')).toBeVisible()
  expect(turns).toHaveLength(1)
  expect(turns[0]).toMatchObject({ harness: 'codex', prompt: brief, history: [] })

  const raw = await stored(page)
  expect(raw).not.toBeNull()
  for (const privateText of [brief, replyText, sourceTitle, targetTitle]) expect(raw).not.toContain(privateText)
  const metadata = {
    version: 1, records: [{
      token: turns[0].token, source: 'agent:' + sourceId, target: 'agent:' + turns[0].node, harness: 'codex',
      steps: [
        { state: 'Queued', at: expect.any(Number) },
        { state: 'Submitted', at: expect.any(Number) },
        { state: 'Replied', at: expect.any(Number) },
      ],
    }],
  }
  expect(JSON.parse(raw!)).toEqual(metadata)

  await page.reload()
  const reloaded = await openHistory(page)
  await expect(optIn(reloaded)).toBeChecked()
  const restored = await openOneAttempt(reloaded, 'Replied')
  await expect(restored).toContainText('Target unavailable')
  await expect(restored).toContainText(turns[0].node.slice(-8))
  await expect(button(restored, 'Open target')).toHaveCount(0)
  await expect(button(restored, 'Open source')).toBeVisible()
  expect(JSON.parse((await stored(page))!)).toEqual(metadata)
  expect(turns).toHaveLength(1)

  await button(page, 'Settings').click()
  const sameName = await nameAndCreate(page)
  await expect(page.locator('.summary-title h2')).toContainText(targetTitle)
  await expect(sameName.getByLabel('Managed agent message')).toHaveValue('')
  await expect(button(page, 'Interactions · 0')).toBeVisible()
  const history = await openHistory(page)
  const unrelated = await openOneAttempt(history, 'Replied')
  await expect(unrelated).toContainText('Target unavailable')
  await expect(button(unrelated, 'Open target')).toHaveCount(0)
  expect(turns).toHaveLength(1)

  await button(unrelated, 'Remove from history').click()
  const confirmation = unrelated.getByRole('group', { name: 'Confirm record removal' })
  await expect(confirmation).toBeVisible()
  expect(JSON.parse((await stored(page))!)).toEqual(metadata)
  await button(confirmation, 'Remove record').click()
  await expect(history).toContainText('No managed forwards yet.')
  expect(JSON.parse((await stored(page))!)).toEqual({ version: 1, records: [] })
  await page.reload()
  await expect(await openHistory(page)).toContainText('No managed forwards yet.')
  expect(turns).toHaveLength(1)
})

test('a submitted forward interrupted by reload becomes unconfirmed without resending', async ({ page }) => {
  const turns = await mockNative(page, true)
  const brief = 'Private brief from an interrupted attempt'
  await page.goto('/')
  await optIn(await openHistory(page)).check()
  const composer = await prepareForward(page, brief)
  await button(composer, 'Start').click()
  await expect.poll(() => turns.length).toBe(1)
  const pending = await openOneAttempt(await openHistory(page), 'Submitted')
  await expect(pending.getByRole('list', { name: 'Attempt timeline' }).locator('strong')).toHaveText(['Queued', 'Submitted'])
  expect(await stored(page)).not.toContain(brief)

  await page.reload()
  const history = await openHistory(page)
  const attempt = await openOneAttempt(history, 'Unconfirmed')
  await expect(attempt.getByRole('list', { name: 'Attempt timeline' }).locator('strong')).toHaveText(['Queued', 'Submitted', 'Unconfirmed'])
  await expect(attempt.getByRole('list', { name: 'Attempt timeline' })).toContainText('After restart')
  await expect(attempt.getByRole('button', { name: /retry|review draft|open target/i })).toHaveCount(0)
  await expect(page.getByRole('form', { name: 'Canvas-managed agent controls' })).toHaveCount(0)
  expect(turns).toHaveLength(1)

  await optIn(history).uncheck()
  expect(await stored(page)).toBeNull()
  await page.reload()
  const disabled = await openHistory(page)
  await expect(optIn(disabled)).not.toBeChecked()
  await expect(disabled).toContainText('No managed forwards yet.')
  expect(turns).toHaveLength(1)
})

test('a lost handoff can be reviewed and sent to a different target only on explicit Start', async ({ page }) => {
  const turns = await mockNative(page, false, true)
  await page.goto('/')
  await button(page, 'Settings').click()
  const composer = await nameAndCreate(page)
  await composer.getByLabel('Managed agent message').fill('Private earlier context')
  await button(composer, 'Start').click()
  await expect(page.getByText(replyText, { exact:true })).toBeVisible()
  const first = turns[0]
  await page.getByRole('button', { name: /^All workspaces/ }).click()
  await page.locator('.canvas-card[data-kind="session"]').filter({ hasText: sourceTitle }).click()
  await button(page, 'Forward').click()
  const draft = page.getByRole('dialog', { name: 'Forward draft' })
  const target = draft.getByLabel('Target agent')
  await target.selectOption(first.node)
  await expect(draft.getByRole('checkbox', { name: /recent turns/ })).not.toBeChecked()
  const message = 'Approved handoff'
  await draft.getByLabel('Message draft').fill(message)
  await button(draft, 'Open draft').click()
  await expect(composer.getByLabel('Managed agent message')).toHaveValue(message)
  expect(turns).toHaveLength(1)
  await button(composer, 'Send').click()
  await expect(page.getByText('Reply lost.', { exact:true }).first()).toBeVisible()
  expect(turns[1]).toMatchObject({ node:first.node, history:[], prompt:message })
  const history = await openHistory(page)
  const attempt = await openOneAttempt(history, 'Unconfirmed')
  await button(attempt, 'Review draft').click()
  await expect(draft).toContainText('may repeat work')
  await expect(target).toHaveValue(first.node)
  await expect(draft.getByLabel('Message draft')).toHaveValue(message)
  await target.selectOption('')
  await button(draft, 'Open draft').click()
  const replacement = await nameAndCreate(page)
  await expect(replacement.getByLabel('Managed agent message')).toHaveValue(message)
  expect(turns).toHaveLength(2)
  await button(replacement, 'Start').click()
  await expect.poll(() => turns.length).toBe(3)
  expect(turns[2]).toMatchObject({ history:[], prompt:message })
  expect(turns[2].node).not.toBe(first.node)
  expect(turns[2].token).not.toBe(turns[1].token)
  expect(await stored(page)).toBeNull()
})

for (const removed of [true, false]) {
  test(removed ? 'review a held draft and continue without saving after another window opts out'
    : 'reopen before forwarding when another window has newer receipts', async ({page}) => {
    const turns = await mockNative(page)
    await page.goto('/')
    await optIn(await openHistory(page)).check()
    const brief = 'Review this held brief'
    const composer = await prepareForward(page, brief)
    const other = await page.context().newPage()
    await other.goto('/')
    const newer = JSON.stringify({ version:1, records:[{
      source:'agent:other', target:'agent:managed:'+'b'.repeat(32), token:'a'.repeat(32), harness:'codex',
      steps:[{at:123,state:'Queued'},{at:124,state:'Submitted'}],
    }] })
    await other.evaluate(({key,removed,newer})=>{
      if (removed) localStorage.removeItem(key)
      else localStorage.setItem(key,newer)
    }, {key:journalKey,removed,newer})
    await other.close()
    await button(composer, 'Start').click()
    await expect(composer.getByRole('alert')).toContainText('could not verify the local receipt')
    await expect(button(page, 'Interactions · 0')).toBeVisible()
    const section = await openHistory(page)
    const attempt = await openOneAttempt(section, 'Not sent')
    await expect(optIn(section)).not.toBeChecked()
    await expect(button(section, 'Retry saving receipts')).toHaveCount(0)
    expect(turns).toHaveLength(0)
    if (removed) {
      await button(section, 'Continue without saving').click()
      await expect(section.locator('.forward-history-notice')).toHaveCount(0)
      await button(attempt,'Review draft').click()
      const draft = page.getByRole('dialog', { name:'Forward draft' })
      await expect(draft.getByLabel('Message draft')).toHaveValue(brief)
      expect(await stored(page)).toBeNull()
    } else {
      await expect(section).toContainText('reopen Canvas')
      await expect(optIn(section)).toBeDisabled()
      await expect(button(section, 'Continue without saving')).toHaveCount(0)
      expect(await stored(page)).toBe(newer)
      await page.reload()
      await openOneAttempt(await openHistory(page),'Unconfirmed')
    }
    expect(turns).toHaveLength(0)
  })
}

for (const blocked of [true, false]) {
  test(blocked ? 'save retry keeps the failed forward as a draft without sending'
    : 'a reply lost from saved history stays unconfirmed after reload', async ({ page }) => {
    const turns = await mockNative(page)
    await page.goto('/')
    const history = await openHistory(page)
    await optIn(history).check()
    const message = 'Do not persist the interrupted draft'
    const composer = await prepareForward(page, message)
    await page.evaluate(({key, blocked}) => {
      const write = Storage.prototype.setItem
      Storage.prototype.setItem = function (k, v) {
        if (this === localStorage && k === key) {
          const steps = JSON.parse(v).records[0]?.steps
          if (blocked && steps?.length >= 2 && !sessionStorage.getItem('save-ok')) {
            throw new DOMException('Synthetic full disk', 'QuotaExceededError')
          }
          if (!blocked && steps?.at(-1)?.state === 'Replied') return
        }
        write.call(this, k, v)
      }
    }, { key:journalKey, blocked })
    await button(composer, 'Start').click()
    if (blocked) {
      await expect(composer.getByRole('alert')).toContainText('could not verify the local receipt')
      await expect(button(page, 'Interactions · 0')).toBeVisible()
    } else {
      await expect(page.getByText(replyText, { exact:true })).toBeVisible()
    }
    const warning = page.locator('.canvas-warning').filter({hasText:'Receipt history could not be saved'})
    await expect(warning).toBeVisible()
    await button(warning, 'Retry save').click()
    await expect(warning).toBeVisible()
    const section = await openHistory(page)
    const attempt = await openOneAttempt(section, blocked ? 'Not sent' : 'Replied')
    const save = button(section, 'Retry saving receipts')
    await expect(save).toBeVisible()
    const raw = (await stored(page))!
    expect(JSON.parse(raw).records[0].steps.at(-1).state).toBe(blocked ? 'Queued' : 'Submitted')
    expect(raw).not.toContain(message)
    expect(raw).not.toContain(replyText)
    expect(turns).toHaveLength(blocked ? 0 : 1)
    if (blocked) {
      await save.click()
      await expect(save).toBeVisible()
      await page.evaluate(() => sessionStorage.setItem('save-ok','yes'))
      await save.click()
      await expect(save).toHaveCount(0)
      await expect(warning).toHaveCount(0)
      expect(JSON.parse((await stored(page))!).records[0].steps.at(-1).state).toBe('Not sent')
      await button(attempt,'Review draft').click()
      const draft = page.getByRole('dialog', { name:'Forward draft' })
      await expect(draft.getByLabel('Message draft')).toHaveValue(message)
      await expect(draft).toContainText('did not leave Canvas')
      expect(turns).toHaveLength(0)
    }
    await page.reload()
    const restored = await openOneAttempt(await openHistory(page), blocked ? 'Not sent' : 'Unconfirmed')
    await expect(button(restored,'Review draft')).toHaveCount(0)
    if (!blocked) await expect(restored).toContainText('After restart')
    expect(turns).toHaveLength(blocked ? 0 : 1)
  })
}

test('withdraw a queued forward from history without clearing other messages or saving its text',async({page})=>{
  const turns=await mockNative(page)
  await page.goto('/')
  await optIn(await openHistory(page)).check()
  const brief='Test an expired link on a phone. '+'long'.repeat(60)
  const composer=await prepareForward(page,brief)
  await button(composer,'Pause queue').click()
  await button(composer,'Queue').click()
  await composer.getByLabel('Managed agent message').fill('Check the remaining links')
  await button(composer,'Queue').click()
  await expect(composer).toContainText('2 queued')
  const history=await openHistory(page)
  const filter=history.getByLabel('Unresolved only')
  await filter.check()
  const row=await openOneAttempt(history,'Queued')
  await expect(row).not.toContainText(brief)
  await expect(row).toContainText('Queue · #1')
  await button(row,'Show message').click()
  await expect(row.locator('pre')).toHaveText(brief)
  expect(await row.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await button(row,'Hide message').click()
  await expect(row.locator('pre')).toHaveCount(0)
  await expect(row).toContainText('pauses the remaining queue')
  await button(row,'Withdraw from queue').press('Enter')
  await expect(filter).toBeFocused()
  await expect(history).toContainText('Withdrawn.')
  await expect(history.locator('.forward-history-attempt')).toHaveCount(0)
  await filter.uncheck()
  const cleared=await openOneAttempt(history,'Cleared')
  await expect(cleared.locator('.forward-live')).toHaveCount(0)
  await expect(cleared.locator('ol strong')).toHaveText(['Queued','Cleared'])
  await button(cleared,'Review draft').click()
  const review=page.getByRole('dialog',{name:'Forward draft'})
  await expect(review.getByLabel('Message draft')).toHaveValue(brief)
  await expect(review.getByLabel('Target agent')).toHaveValue(/^managed:/)
  await expect(review).toContainText('did not leave Canvas')
  await expect(review.getByRole('checkbox',{name:/recent turns/})).not.toBeChecked()
  await button(review,'Close forward draft').click()
  expect(turns).toHaveLength(0)
  expect(await stored(page)).not.toContain('Test an expired link')
  await button(cleared,'Open target').click()
  await expect(composer).toContainText('1 queued')
  await button(composer,'Resume queue').click()
  await expect.poll(()=>turns.map(t=>t.prompt)).toEqual(['Check the remaining links'])
  await page.reload()
  const saved=await openOneAttempt(await openHistory(page),'Cleared')
  await expect(saved.getByRole('button',{name:/Withdraw|Stop|Review draft|Show message/})).toHaveCount(0)
  expect(turns).toHaveLength(1)
})

test('a stop from the receipt preserves the interrupted draft and requires an explicit retry on transport failure',async({page})=>{
  const stops: {node:string;token:string}[]=[]
  await page.exposeFunction('trackLocalStop',(stop:{node:string;token:string})=>stops.push(stop))
  const turns=await mockNative(page,true)
  await page.goto('/')
  await page.evaluate(()=>{
    const w=window as Window & {__TAURI_INTERNALS__:{invoke:(command:string,args:unknown)=>Promise<unknown>};
      trackLocalStop:(args:unknown)=>Promise<void>; settleStop:()=>void}
    const invoke=w.__TAURI_INTERNALS__.invoke
    let attempts=0
    w.__TAURI_INTERNALS__.invoke=async(command,args)=>{
      if(command==='runtime_stop'){
        await w.trackLocalStop(args)
        if(++attempts===1)throw Error('fixture bridge lost')
        return
      }
      if(command!=='runtime_turn')return invoke(command,args)
      return new Promise((_,reject)=>{
        w.settleStop=()=>reject({delivery:'stopped',message:'Local request stopped.'})
        void invoke(command,args)
      })
    }
  })
  await page.setViewportSize({width:1000,height:680})
  const brief='Check the sign-up form on mobile.'
  const composer=await prepareForward(page,brief)
  await button(composer,'Start').click()
  await expect.poll(()=>turns.length).toEqual(1)
  const row=await openOneAttempt(await openHistory(page),'Submitted')
  await expect(composer).toHaveCount(0)
  await button(row,'Stop this turn').press('Enter')
  await expect(row).toContainText('Stop unconfirmed')
  await expect(row.locator('summary')).toBeFocused()
  const id={node:turns[0].node,token:turns[0].token}
  expect(stops).toEqual([id])
  await button(row,'Try stop again').click()
  await expect(button(row,'Stopping…')).toBeDisabled()
  await expect(row.locator('.forward-history-state')).toHaveText('Submitted')
  await expect.poll(()=>stops.length).toBe(2)
  await page.evaluate(()=>(window as Window & {settleStop:()=>void}).settleStop())
  await expect(row.locator('ol strong')).toHaveText(['Queued','Submitted','Stopped'])
  await expect(row).toContainText('cancellation remains unconfirmed')
  await expect(row.locator('.forward-live')).toHaveCount(0)
  await button(row,'Review draft').click()
  const review=page.getByRole('dialog',{name:'Forward draft'})
  await expect(review.getByLabel('Message draft')).toHaveValue(brief)
  await expect(review.getByLabel('Target agent')).toHaveValue(id.node)
  await button(review,'Close forward draft').click()
  expect(stops).toEqual([id,id])
  expect(turns).toHaveLength(1)
})
