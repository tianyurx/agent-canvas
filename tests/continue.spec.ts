import { test, expect, type Page } from '@playwright/test'

type Call = { command: string; args: Record<string, string> }
type Fixture = {
  draftScope?: string | null
  awaitingStart?: boolean
  questionUntil?: number
  submission?: unknown
  calls: Call[]
  result?: (status: string) => void
  prepare?: () => void
  stop: boolean
  holdReview: boolean
  wrongWorkspace: boolean
  differentCheckout?: boolean
  failReview: boolean
  wrongPrevious?: boolean
  staleReceipt?: boolean
  recovery?: boolean
  historyMatched?: boolean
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
    const checkout = {branch:'feature/verified-handoff',commit:'ac3ee15ac8edd987f53fb53ed0d9771b3a3d370b',index:true}
    bridge.__TAURI_INTERNALS__ = {async invoke(command,args) {
      if (command === 'pending_questions') return !fixture.questionUntil ? [] : [{
        node:'l:codex:' + session, id:'callback-1', harness:'codex', expiresAt:fixture.questionUntil,
        prompt:{title:'Choose format',detail:'',permission:false,fields:[{
          question:'Which format?',options:[{label:'Compact',description:'',grant:false}],multi:false,free:false,
        }]},
      }]
      if (command === 'answer_question') {
        fixture.submission = args
        fixture.questionUntil = undefined
        return
      }
      if (command === 'snapshot') return {
        agents: [{id:source,space:'w1',provider:'claude',kind:'session',title:'Synthetic import',
          status:'idle',updated:1,history:false,parent:null,model:'',linked:true,context:null,total:null,sid:''}],
        spaces: [{ id:'w1',name:'fixture',project:'Import',branch:'main',source:'conductor' }],
        scanned: Date.now(),relations:[],warning:null,
      }
      if (command === 'detail') return {events:[],before:null,source:'fixture',output:null,warning:null}
      if (command === 'codex_import_preview') return {workspace,home:'/fixture/home',revision:'abc',bytes:512,checkout}
      if (command === 'codex_import') return session
      if (!command.startsWith('codex_continue_')) throw new Error('Unexpected command')
      fixture.calls.push({command,args})
      if (command === 'codex_continue_review') {
        if (fixture.holdReview) await new Promise<void>(resolve => { fixture.prepare = resolve })
        if (fixture.failReview) throw new Error('sensitive error')
        return {ticket:'secret-' + (++review),account,model:args.afterTurn && args.model || 'example-model',provider:'example-provider',
          draftScope:fixture.draftScope === undefined ? 'scope-a' : fixture.draftScope,
          afterTurn:fixture.wrongPrevious ? 'unrelated-turn' : args.afterTurn,
          checkout:fixture.differentCheckout ? {...checkout,branch:'switched'} : checkout,
          workspace:fixture.wrongWorkspace ? '/elsewhere' : workspace, expiresAt:Date.now()+fixture.ttl}
      }
      if (command === 'codex_continue_cancel') return fixture.stop
      const current = review > 1 && fixture.recovery && !fixture.staleReceipt ? 'ac97be7f-45fe-4c38-b552-704cf6488aca' : turn
      if (command === 'codex_continue_status') return fixture.awaitingStart ? {phase:'sending',turn:null} : {phase:'started',turn:current}
      if (command === 'codex_continue_send') return new Promise((resolve,reject) => {
        fixture.result = status => {
          if (status === 'disconnect') reject(new Error('sensitive error'))
          else if (status === 'recheck') resolve({status:'notSent',turn:null,answer:null,accountChanged:true,reviewAvailable:true})
          else if (status === 'changed') resolve({status:'notSent',turn:null,answer:null,accountChanged:true})
          else if (status === 'changedAfter') resolve({status:'unconfirmed',turn:current,answer:null,accountChanged:true})
          else if (status === 'changedReply') resolve({status:'replied',turn:current,answer,historyMatched:true,accountChanged:true,reviewAvailable:true})
          else if (status === 'different') resolve({status:'replied',turn:'other-turn',answer:'unrelated reply'})
          else resolve({status,turn:current,historyMatched:fixture.historyMatched,recoverable:fixture.recovery && status==='interrupted',answer:status === 'replied' ? answer : null})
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

for (const status of ['changed','changedAfter','changedReply','changedAfterStart']) {
  test(`an account change closes the draft without retrying (${status})`, async ({page}) => {
    const {panel,review,draft,send} = await nativeImport(page)
    if (status === 'changed') await page.evaluate(()=>{ window.continuationFixture.awaitingStart=true })
    await review.click()
    await draft.fill('Private follow-up')
    await send.click()
    if (status !== 'changed') await expect(panel).toContainText('Codex started this turn')
    await finish(page,status === 'changedAfterStart' ? 'recheck' : status)
    await expect(panel).toContainText('account or workspace may have changed')
    await expect(panel).toContainText(status === 'changed' ? 'Message not sent' : 'Outcome unconfirmed')
    if (status !== 'changed') {
      await expect(panel).toContainText('may still be running')
      await expect(panel).toContainText(turn)
    }
    for (const text of [account,answer,'Private follow-up','Reply received']) await expect(panel).not.toContainText(text)
    for (const control of [draft,review,send,panel.getByRole('button',{name:'Review account again'})]) await expect(control).toHaveCount(0)
    expect((await calls(page)).filter(c=>c.command.endsWith('_send'))).toHaveLength(1)
  })
}

test('only a verified unsent account change can reopen the original import with a new ticket', async ({page})=>{
  const {panel,review,draft,send} = await nativeImport(page)
  await page.evaluate(()=>{window.continuationFixture.awaitingStart = true})
  await review.click()
  await draft.fill('Do not repeat this')
  await send.click()
  await finish(page,'recheck')
  await expect(panel).toContainText('Message not sent')
  await expect(draft).toHaveCount(0)
  const again = panel.getByRole('button',{name:'Review account again'})
  await expect(again).toBeVisible()
  await again.evaluate(el=>{(el as HTMLButtonElement).click();(el as HTMLButtonElement).click()})
  await expect(draft).toBeFocused()
  await expect(draft).toHaveValue('')
  await expect(send).toBeDisabled()
  await expect(panel).not.toContainText('scope-a')
  expect((await calls(page)).filter(c=>c.command.endsWith('_review')).map(c=>c.args)).toEqual([{session},{session}])
  expect((await calls(page)).filter(c=>c.command.endsWith('_send'))).toHaveLength(1)
  await draft.fill('New work for the reviewed account')
  await send.click()
  await finish(page,'replied')
  await expect(panel).toContainText('Reply received')
  expect((await calls(page)).filter(c=>c.command.endsWith('_send')).map(c=>c.args)).toEqual([
    {ticket:'secret-1',message:'Do not repeat this'},{ticket:'secret-2',message:'New work for the reviewed account'},
  ])
})

for (const scope of ['scope-b',null]) {
  test(`an expired draft stays out of a changed or unverifiable account with the same label (${scope})`, async ({page})=>{
    const {panel,review,draft,send} = await nativeImport(page)
    await page.clock.install()
    await review.click()
    await draft.fill('Private old message')
    await page.clock.fastForward(121_000)
    await expect(panel).toContainText('Review expired')
    await page.evaluate(next=>{window.continuationFixture.draftScope=next},scope)
    await review.click()
    await expect(panel).toContainText(account)
    await expect(draft).toHaveValue('')
    await expect(send).toBeDisabled()
    await expect(panel).toContainText('Previous draft cleared')
    expect((await calls(page)).filter(c=>c.command.endsWith('_send'))).toHaveLength(0)
  })
}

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
  await expect(panel.locator('.checkout-details')).toContainText('feature/verified-handoff')
  await expect(panel.locator('.checkout-details')).toContainText('ac3ee15ac8ed')
  await expect(panel).toContainText('example-provider · example-model')
  await expect(panel).toContainText('may cost credits')
  await expect(panel).toContainText('asks Codex to stop after five minutes')
  await expect(send).toBeInViewport()
  await expect(send).toBeDisabled()
  await expect(draft).toHaveValue('')
  await expect(draft).toHaveAttribute('maxlength','4000')
  await page.evaluate(() => { window.continuationFixture.historyMatched = true })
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
  await expect(panel).toContainText('Local history matches the message, model and reply')
  await expect(panel).toContainText('Check the result against your task')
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
  await expect(panel.getByRole('button',{name:'Review follow-up'})).toHaveCount(0)
  await expect(modal.getByRole('button',{name:'Close handoff'})).toBeEnabled()
  expect((await calls(page)).filter(x => x.command.endsWith('_cancel'))).toEqual([
    {command:'codex_continue_cancel',args:{ticket:'secret-1'}},
  ])
})

async function interrupted(page:Page) {
  const ui = await nativeImport(page)
  await page.evaluate(()=>{window.continuationFixture.recovery = true})
  await ui.review.click()
  await ui.draft.fill('Original instructions')
  await ui.send.click()
  await ui.stop.click()
  const recover = ui.panel.getByRole('button',{name:'Review follow-up'})
  await expect(recover).toHaveCount(0)
  await finish(page,'interrupted')
  await expect(recover).toBeInViewport()
  await expect(ui.panel).toContainText(turn)
  return {...ui,recover}
}

test('verified interruption allows an empty new draft in the same thread with a new model', async ({page})=>{
  const {panel,recover,draft,send} = await interrupted(page)
  await panel.locator('summary').click()
  await panel.getByLabel('Codex model ID').fill('other-model:local')
  await recover.evaluate(el=>{ (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click() })
  await expect(draft).toBeFocused()
  await expect(draft).toHaveValue('')
  await expect(send).toBeDisabled()
  await expect(panel).toContainText('other-model:local')
  await expect(panel).toContainText(turn)
  await expect(panel).toContainText(session)
  await expect(panel).toContainText('ac3ee15ac8ed')
  expect((await calls(page)).filter(c=>c.command.endsWith('_send'))).toHaveLength(1)
  expect((await calls(page)).filter(c=>c.command.endsWith('_review'))).toEqual([
    {command:'codex_continue_review',args:{session}},
    {command:'codex_continue_review',args:{session,model:'other-model:local',afterTurn:turn}}
  ])
  await draft.fill('Check partial work first')
  await send.evaluate(el=>{ (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click() })
  await finish(page,'replied')
  await expect(panel).toContainText('Reply received')
  await expect(panel).toContainText('ac97be7f-45fe-4c38-b552-704cf6488aca')
  await expect(recover).toHaveCount(0)
  expect((await calls(page)).filter(c=>c.command.endsWith('_send')).map(c=>c.args)).toEqual([
    {ticket:'secret-1',message:'Original instructions'},{ticket:'secret-2',message:'Check partial work first'}
  ])
  const saved = await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))
  for(const secret of ['secret-2','Check partial work first',account,turn]) expect(saved).not.toContain(secret)
})

test('a changed interruption or checkout cancels the new review without another send',async({page})=>{
  const {panel,recover,draft} = await interrupted(page)
  for(const flag of ['wrongPrevious','differentCheckout'] as const) {
    await page.evaluate(key=>{window.continuationFixture[key]=true},flag)
    await recover.click()
    await expect(panel.getByRole('alert')).toBeVisible()
    await expect(draft).toHaveCount(0)
    await page.evaluate(key=>{window.continuationFixture[key]=false},flag)
  }
  expect((await calls(page)).filter(c=>c.command.endsWith('_cancel')).map(c=>c.args.ticket)).toEqual(['secret-1','secret-2','secret-3'])
  expect((await calls(page)).filter(c=>c.command.endsWith('_send'))).toHaveLength(1)
})

test('a repeated terminal ID cannot confirm the new turn',async({page})=>{
  const {panel,recover,draft,send} = await interrupted(page)
  await page.evaluate(()=>{window.continuationFixture.staleReceipt=true})
  await recover.click()
  await draft.fill('New instruction')
  await send.click()
  await finish(page,'replied')
  await expect(panel).toContainText('Outcome unconfirmed')
  await expect(panel).not.toContainText(answer)
  await expect(recover).toHaveCount(0)
  await expect(send).toHaveCount(0)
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
  await expect(panel).toContainText('Check the Codex thread')
  await expect(panel).not.toContainText('Local history matches')
  expect((await calls(page)).filter(x => x.command.endsWith('_send'))).toHaveLength(1)
  await expect(panel).not.toContainText('confirmed the interruption')
  await expect(panel.getByLabel('Codex reply')).toHaveText(answer)
})

test('a different branch at the same commit releases the ticket without sending or reimporting', async ({page})=>{
  const {modal,panel,review,draft,send} = await nativeImport(page)
  await expect(modal.locator('.codex-import-details .checkout-details')).toContainText('feature/verified-handoff')
  await page.evaluate(()=>{window.continuationFixture.differentCheckout=true})
  await review.click()
  await expect(panel.getByRole('alert')).toContainText('Git checkout')
  await expect(draft).toHaveCount(0)
  await expect(send).toHaveCount(0)
  await expect.poll(async()=> (await calls(page)).map(c=>c.command)).toEqual(['codex_continue_review','codex_continue_cancel'])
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
  await timeline.getByText('Review files & tests').click()
  await timeline.getByLabel('JUnit XML report').setInputFiles({
    name:'example.xml',mimeType:'application/xml',
    buffer:Buffer.from('<testsuite><testcase name="boundary"><failure/></testcase></testsuite>'),
  })
  await expect(timeline.getByText('Failed · boundary')).toBeVisible()
  await expect(timeline.getByRole('button',{name:'Checks passed'})).toBeDisabled()
  await timeline.getByRole('button',{name:'Needs rework'}).click()
  await expect(timeline.getByRole('status')).toContainText('Needs rework')
  await expect(timeline).toContainText('Reply recorded')
  await timeline.getByRole('button',{name:'Undo review'}).click()
  await expect(timeline.getByRole('button',{name:'Checks passed'})).toBeVisible()
  await expect(page.locator('[data-relation-kind="import"]')).toHaveCount(1)
})

test('the demo keeps both interruption and reply IDs on a single import timeline',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  await page.goto('/')
  const {panel,review,draft,send,stop} = await doImport(page,true)
  await review.click()
  await draft.fill('Check progress')
  await send.click()
  await stop.click()
  const recover = panel.getByRole('button',{name:'Review follow-up'})
  await expect(recover).toBeInViewport()
  await recover.click()
  await expect(draft).toHaveValue('')
  await draft.fill('Continue from the last completed step')
  await send.click()
  await expect(panel).toContainText('Demo · Reply received')
  const latest = await panel.locator('code').filter({hasText:/^Turn /}).innerText()
  expect(latest).not.toBe('Turn demo-turn')
  await page.getByRole('button',{name:'Show on canvas'}).click()
  const timeline=page.getByRole('region',{name:'Latest Codex turn'})
  await expect(timeline.getByRole('listitem')).toHaveCount(4)
  await expect(timeline).toContainText('Previous turn interrupted')
  await expect(timeline).toContainText('Reply recorded')
  await expect(timeline.locator('code')).toHaveText([latest.slice(5),'demo-turn'])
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

test('answer a live callback inside the locked import without sending a second turn', async ({page}) => {
  const {panel,review,draft,send,stop} = await nativeImport(page)
  await review.click()
  await draft.fill('Build the report')
  await send.click()
  await expect(stop).toBeVisible()
  await page.evaluate(() => {
    window.continuationFixture.questionUntil = Date.now() + 60_000
    window.dispatchEvent(new Event('canvas-questions-changed'))
  })
  await panel.getByRole('button',{name:'Answer question'}).click()
  const modal = page.getByRole('dialog',{name:'Questions'})
  await modal.getByRole('radio',{name:'Compact'}).check()
  await modal.getByRole('button',{name:'Reply',exact:true}).click()
  await expect(modal).toContainText('Reply forwarded to Codex')
  expect(await page.evaluate(() => window.continuationFixture.submission)).toEqual({
    id:'callback-1',answer:{cancel:false,fields:[{picks:[0],text:''}]},
  })
  await page.keyboard.press('Escape')
  await expect(stop).toBeVisible()
  await finish(page,'replied')
  await expect(panel).toContainText(answer)
  expect((await calls(page)).filter(call => call.command === 'codex_continue_send')).toHaveLength(1)
})
