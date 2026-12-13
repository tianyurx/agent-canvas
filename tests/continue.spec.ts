import { test, expect, type Page } from '@playwright/test'

type Call = { command: string; args: Record<string, string> }
type Fixture = {
  calls: Call[]
  result?: (status: string) => void
  prepare?: () => void
  stop: boolean
  holdReview: boolean
  wrongWorkspace: boolean
  failReview: boolean
  ttl: number
}
declare global { interface Window { continuationFixture: Fixture } }
const session = 'e834c61d-a8eb-4450-b273-b3e1671c614b'
const turn = 'a634c61d-a8eb-4450-b273-b3e1671c614c'
const source = 's:12345678-0000-4000-8000-000000000000'
const account = 'private-account@example.invalid'
const workspace = '/fixture/workspace'
const answer = '<script>alert(1)</script> still text'

async function nativeImport(page: Page) {
  await page.setViewportSize({width:970,height:640})
  await page.addInitScript(({source,session,workspace,turn,account,answer}) => {
    const fixture: Fixture = window.continuationFixture = {
      calls:[], stop:true, holdReview:false, wrongWorkspace:false, failReview:false, ttl:120_000,
    }
    const bridge = window as typeof window & {
      isTauri:boolean
      __TAURI_INTERNALS__: {invoke: (command:string,args: Record<string,string>) => Promise<unknown>}
    }
    bridge.isTauri = true
    let review = 0
    bridge.__TAURI_INTERNALS__ = {async invoke(command,args) {
      if (command === 'snapshot') return {
        agents: [{id:source,space:'w1',provider:'claude',kind:'session',title:'Synthetic import',
          status:'idle',updated:1,history:false,parent:null,model:'',linked:true,context:null,total:null,sid:''}],
        spaces: [{ id:'w1',name:'fixture',project:'Import',branch:'main',source:'conductor' }],
        scanned: Date.now(),relations:[],warning:null,
      }
      if (command === 'detail') return {events:[],before:null,source:'fixture',output:null,warning:null}
      if (command === 'codex_import_preview') return {workspace,home:'/fixture/home',revision:'abc',bytes:512}
      if (command === 'codex_import') return session
      if (!command.startsWith('codex_continue_')) throw new Error('Unexpected command')
      fixture.calls.push({command,args})
      if (command === 'codex_continue_review') {
        if (fixture.holdReview) await new Promise<void>(resolve => { fixture.prepare = resolve })
        if (fixture.failReview) throw new Error('sensitive error')
        return {ticket:'secret-' + (++review),account,model:'example-model',provider:'example-provider',
          workspace:fixture.wrongWorkspace ? '/elsewhere' : workspace, expiresAt:Date.now()+fixture.ttl}
      }
      if (command === 'codex_continue_cancel') return fixture.stop
      if (command === 'codex_continue_status') return {phase:'started',turn}
      if (command === 'codex_continue_send') return new Promise((resolve,reject) => {
        fixture.result = status => {
          if (status === 'disconnect') reject(new Error('sensitive error'))
          else if (status === 'different') resolve({status:'replied',turn:'other-turn',answer:'unrelated reply'})
          else resolve({status,turn,answer:status === 'replied' ? answer : null})
        }
      })
      throw new Error('Unknown command')
    }}
  }, {source,session,workspace,turn,account,answer})
  await page.goto('/')
  await page.locator('.canvas-card[data-kind="session"]').filter({hasText:'Synthetic import'}).click()
  return doImport(page, false)
}

async function doImport(page: Page, preview: boolean) {
  await page.getByRole('button', {name:'Hand off',exact:true}).click()
  const modal = page.getByRole('dialog', {name:'Draft handoff'})
  await modal.getByRole('button',{name:'Codex CLI',exact:true}).click()
  await modal.getByRole('checkbox',{name:/I reviewed the destination/}).check()
  await modal.getByRole('button',{name:preview ? 'Simulate import' : 'Import into Codex'}).click()
  const panel = modal.getByRole('region',{name:'Continue in Codex'})
  const review = panel.getByRole('button',{name:'Review next turn'})
  const draft = panel.getByRole('textbox',{name:'Next message'})
  const send = panel.getByRole('button',{name:preview ? 'Simulate send' : 'Send',exact:true})
  const stop = panel.getByRole('button',{name:'Stop',exact:true})
  await expect(review).toBeInViewport()
  return {modal,panel,review,draft,send,stop}
}

const calls = (page:Page) => page.evaluate(() => window.continuationFixture.calls)
const finish = (page:Page, status:string) => page.evaluate(value => window.continuationFixture.result?.(value),status)

test('a separate review and explicit send bind one message to the imported session', async ({page}) => {
  const {modal,panel,review,draft,send,stop} = await nativeImport(page)
  expect(await calls(page)).toEqual([])
  await expect(panel).toContainText('Plugins and hooks may run')
  await page.evaluate(() => {window.continuationFixture.holdReview = true})
  await review.click()
  const done = modal.getByRole('button',{name:'Done',exact:true})
  await expect(done).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(modal).toBeVisible()
  await page.evaluate(() => window.continuationFixture.prepare?.())
  await expect(draft).toBeFocused()
  await expect(panel).toContainText(account)
  await expect(panel).toContainText(workspace)
  await expect(panel).toContainText('example-provider · example-model')
  await expect(panel).toContainText('may cost credits')
  await expect(panel).toContainText('asks Codex to stop after five minutes')
  await expect(send).toBeInViewport()
  await expect(send).toBeDisabled()
  await expect(draft).toHaveValue('')
  await expect(draft).toHaveAttribute('maxlength','4000')
  await draft.fill('Next step')
  await draft.press('Enter')
  await draft.pressSequentially('review only')
  expect(await calls(page)).toEqual([{command:'codex_continue_review',args:{session}}])
  await send.evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click() })
  await expect(stop).toBeInViewport()
  await expect(done).toBeDisabled()
  await expect(modal.getByRole('button',{name:'Another chat'})).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(panel).toContainText('Codex started this turn')
  expect((await calls(page)).filter(x => x.command.endsWith('_send'))).toEqual([
    {command:'codex_continue_send',args:{ticket:'secret-1',message:'Next step\nreview only'}},
  ])
  await finish(page,'replied')
  await expect(panel).toContainText('Reply received')
  await expect(panel).toContainText(turn)
  await expect(panel.getByLabel('Codex reply')).toHaveText(answer)
  await expect(panel.locator('script')).toHaveCount(0)
  await expect(done).toBeEnabled()
  await modal.getByRole('button',{name:'Another chat'}).click()
  await modal.getByRole('button',{name:'Codex CLI',exact:true}).click()
  await expect(review).toHaveCount(0)
  await expect(panel).toContainText('Reply received')
  await done.click()
  expect((await calls(page)).filter(x => x.command.endsWith('_cancel'))).toEqual([])
  const saved = await page.evaluate(() => JSON.stringify([localStorage,sessionStorage]))
  for (const secret of [account,'secret-1',answer,'review only']) expect(saved).not.toContain(secret)
})

test('a stop request waits for the matching terminal receipt', async ({page}) => {
  const {modal,panel,review,draft,send,stop} = await nativeImport(page)
  await review.click()
  await draft.fill('Check progress')
  await send.click()
  await stop.click()
  await expect(panel).toContainText('Waiting for confirmation')
  await expect(panel).not.toContainText('confirmed the interruption')
  await expect(modal.getByRole('button',{name:'Close handoff'})).toBeDisabled()
  await finish(page,'interrupted')
  await expect(panel).toContainText('Codex confirmed the interruption')
  await expect(modal.getByRole('button',{name:'Close handoff'})).toBeEnabled()
  expect((await calls(page)).filter(x => x.command.endsWith('_cancel'))).toEqual([
    {command:'codex_continue_cancel',args:{ticket:'secret-1'}},
  ])
})

test('a lost stop request and disconnected send leave the outcome unknown without retrying', async ({page}) => {
  const {panel,review,draft,send,stop} = await nativeImport(page)
  await page.evaluate(() => {window.continuationFixture.stop = false})
  await review.click()
  await draft.fill('Check progress')
  await send.click()
  await stop.click()
  await expect(panel).toContainText('Could not confirm the stop request')
  await finish(page,'disconnect')
  await expect(panel).toContainText('Outcome unconfirmed')
  await expect(panel).not.toContainText('sensitive error')
  await expect(review).toHaveCount(0)
  await expect(send).toHaveCount(0)
  expect((await calls(page)).filter(x => x.command.endsWith('_send'))).toHaveLength(1)
})

test('a conflicting turn ID cannot turn an unrelated reply into a receipt', async ({page}) => {
  const {panel,review,draft,send} = await nativeImport(page)
  await review.click()
  await draft.fill('Check the selected conversation')
  await send.click()
  await expect(panel).toContainText(turn)
  await finish(page,'different')
  await expect(panel).toContainText('Outcome unconfirmed')
  await expect(panel).toContainText(turn)
  await expect(panel).not.toContainText('unrelated reply')
})

test('a reply that wins a stop race remains a reply', async ({page}) => {
  const {panel,review,draft,send,stop} = await nativeImport(page)
  await review.click()
  await draft.fill('Send once')
  await send.click()
  await stop.click()
  await finish(page,'replied')
  await expect(panel).toContainText('Reply received')
  await expect(panel).not.toContainText('confirmed the interruption')
  await expect(panel.getByLabel('Codex reply')).toHaveText(answer)
})

test('invalid and expired reviews cannot send and leaving the route releases unused tickets', async ({page}) => {
  const {modal,panel,review,draft,send} = await nativeImport(page)
  await page.evaluate(() => {window.continuationFixture.failReview = true})
  await review.click()
  await expect(panel.getByRole('alert')).toContainText('No message was sent')
  await expect(panel).not.toContainText('sensitive error')
  await page.evaluate(() => {Object.assign(window.continuationFixture,{failReview:false,wrongWorkspace:true})})
  await review.click()
  await expect(draft).toHaveCount(0)
  await page.clock.install()
  await page.evaluate(() => {Object.assign(window.continuationFixture,{wrongWorkspace:false,ttl:30_000})})
  await review.click()
  await draft.fill('Keep this draft')
  await page.clock.fastForward(31_000)
  await expect(panel).toContainText('Review expired')
  await expect(send).toHaveCount(0)
  await page.evaluate(() => {window.continuationFixture.ttl = 120000})
  await review.click()
  await expect(draft).toHaveValue('Keep this draft')
  await modal.getByRole('button',{name:'Same chat'}).click()
  await modal.getByRole('button',{name:'Codex CLI',exact:true}).click()
  await review.click()
  await expect(draft).toHaveValue('')
  await modal.getByRole('button',{name:'Done',exact:true}).click()
  expect((await calls(page)).filter(x => x.command.endsWith('_cancel')).map(x=>x.args.ticket)).toEqual([
    'secret-1','secret-2','secret-3','secret-4',
  ])
  expect((await calls(page)).filter(x => x.command.endsWith('_send'))).toHaveLength(0)
})

test('demo lets users try a continuation without calling any provider', async ({page}) => {
  await page.setViewportSize({width:970,height:640})
  await page.goto('/')
  const {panel,review,draft,send} = await doImport(page,true)
  await review.click()
  await expect(draft).toBeFocused()
  await draft.fill('Example task')
  await expect(send).toBeInViewport()
  await send.click()
  await expect(panel).toContainText('Demo · Reply received')
  await expect(panel).toContainText('simulation')
  await expect(review).toHaveCount(0)
  await page.getByRole('button',{name:'Show on canvas'}).click()
  const timeline = page.getByRole('region',{name:'Latest Codex turn'})
  await expect(timeline.getByRole('listitem')).toHaveCount(3)
  await expect(timeline).toContainText('Reply recorded')
  await timeline.getByText('Turn ID').click()
  await expect(timeline.locator('code')).toHaveText('demo-turn')
  await timeline.getByRole('button',{name:'Needs rework'}).click()
  await expect(timeline.getByRole('status')).toContainText('Needs rework')
  await expect(timeline).toContainText('Reply recorded')
  await timeline.getByRole('button',{name:'Undo review'}).click()
  await expect(timeline.getByRole('button',{name:'Checks passed'})).toBeVisible()
  await expect(page.locator('[data-relation-kind="import"]')).toHaveCount(1)
})

test('a model override must match the reviewed model and cannot trigger an automatic send', async ({page}) => {
  const {panel,review,draft} = await nativeImport(page)
  await panel.locator('summary').click()
  const field = panel.getByLabel('Codex model ID')
  await field.fill('unknown model')
  await expect(review).toBeDisabled()
  await field.fill('alternate-model')
  await field.press('Enter')
  expect(await calls(page)).toEqual([])
  await review.click()
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(draft).toHaveCount(0)
  expect((await calls(page)).map(c => c.command)).toEqual(['codex_continue_review','codex_continue_cancel'])
  await panel.getByLabel('Codex model ID').fill('example-model')
  await review.click()
  await expect(draft).toBeFocused()
  expect((await calls(page)).at(-1)?.args).toEqual({session,model:'example-model'})
})
