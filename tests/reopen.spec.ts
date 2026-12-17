import { test, expect, type Locator, type Page } from '@playwright/test'

const id = 's:12345678-0000-4000-8000-000000000000'
const session = 'e834c61d-a8eb-4450-b273-b3e1671c614b'
const turn = 'a634c61d-a8eb-4450-b273-b3e1671c614c'
const reply = '18befb49-5723-4408-90a9-e3078253f37d'
const proof = 'a7'.repeat(32)
const revision = 'source-revision'
const home = '/fixture/home'
const workspace = '/fixture/workspace'
const checkout = {branch:'main',commit:'ac3ee15ac8edd987f53fb53ed0d9771b3a3d370b',index:true}
const account = 'reviewed-account@example.invalid'
const saved = () => ({proof,expiresAt:Date.now() + 86_400_000})
const interrupted = () => ({status:'interrupted',session,turn,checkpoint:saved()})

type Previous = {status:string; session?:string; turn?:string; checkpoint?:ReturnType<typeof saved>}
type Args = Record<string, unknown>
type Call = {command:string; args:Args}
type Invoke = (command:string,args:Args) => Promise<unknown>

// The mock desktop owns the checkpoint and command history across webview reloads.
async function desktop(page:Page, previous?:Previous) {
  const fixture = {previous,failSave:false,failForget:false,failReview:false,wrongTurn:false,accountSwitch:false}
  const calls:Call[] = []
  const requests = (name:string) => calls.filter(c => c.command === name).map(c => c.args)
  await page.exposeFunction('invokeFixture', async (command:string,args:Args) => {
    if (command === 'pending_questions') return []
    if (command === 'snapshot') return {
      agents:[{id,space:'w1',provider:'claude',kind:'session',title:'Checkpoint source',status:'idle',
        updated:1,history:false,parent:null,model:'',linked:true,context:null,total:null,sid:''}],
      spaces:[{id:'w1',name:'fixture',project:'Recovery',branch:'main',source:'conductor'}],
      scanned:Date.now(),relations:[],warning:null,
    }
    if (command === 'detail') return {events:[],before:null,source:'fixture',output:null,warning:null}
    if (command === 'codex_continue_status') return {phase:'started',turn}
    if (command === 'workflow_library') return null // Canvas reads only its own folder here.
    calls.push({command,args})
    switch (command) {
      case 'codex_import_preview': return {workspace,home,revision,bytes:512,checkout,previous:fixture.previous}
      case 'codex_import': return session
      case 'codex_continue_review':
        if (fixture.failReview) throw new Error('private verification error')
        return {ticket:'ticket-' + requests(command).length,account,provider:'fixture',model:args.model || 'initial-model',
          workspace,checkout,afterTurn:fixture.wrongTurn ? reply : args.afterTurn,expiresAt:Date.now()+120_000}
      case 'codex_continue_cancel': return true
      case 'codex_continue_send':
        if (fixture.accountSwitch) return {status:'notSent',accountChanged:true,reviewAvailable:true,turn:null,answer:null}
        if (fixture.previous) {
          fixture.previous = {status:'replied',session,turn:reply}
          return {status:'replied',turn:reply,answer:'Follow-up complete'}
        }
        fixture.previous = {status:'interrupted',session,turn}
        return {status:'interrupted',turn,recoverable:true,answer:null}
      case 'codex_checkpoint_save':
        if (fixture.failSave) throw new Error('private save error')
        fixture.previous = interrupted()
        return fixture.previous.checkpoint
      case 'codex_checkpoint_forget':
        if (fixture.failForget) return false
        fixture.previous = {status:'interrupted',session,turn}
        return true
      default: throw new Error('Unexpected command ' + command)
    }
  })
  await page.addInitScript(({home,remember}) => {
    const bridge = window as typeof window & {isTauri:boolean; invokeFixture:Invoke; __TAURI_INTERNALS__:{invoke:Invoke}}
    localStorage.setItem('canvas.auto-setup.v1','off')
    if (remember) localStorage.setItem('canvas.conductor.handoff-preferences.v1',
      JSON.stringify({configured:true,route:'import',approvedHome:home}))
    bridge.isTauri = true
    bridge.__TAURI_INTERNALS__ = {invoke:bridge.invokeFixture}
  },{home,remember:!!previous})
  await page.goto('/')
  const modal = page.getByRole('dialog',{name:'Draft handoff'})
  const button = (name:string) => modal.getByRole('button',{name,exact:true})
  const panel = modal.getByRole('region',{name:'Continue in Codex'})
  async function open() {
    await page.locator('.canvas-card[data-kind="session"]').filter({hasText:'Checkpoint source'}).click()
    await page.getByRole('button',{name:'Hand off',exact:true}).click()
    if (!previous) await button('Codex CLI').click()
    if (fixture.previous) {
      await expect(modal.locator('.codex-import')).toHaveAttribute('data-previous',fixture.previous.status)
      await expect(button('Import into Codex')).toHaveCount(0)
      await expect(modal.getByRole('checkbox',{name:/I reviewed|Remember my approval/})).toHaveCount(0)
      await expect(button('Review next turn')).toHaveCount(0)
      await expect(button('Send')).toHaveCount(0)
    }
  }
  return {fixture,calls,requests,open,modal,button,panel,
    draft:panel.getByRole('textbox',{name:'Next message'}),review:button('Review follow-up'),
    forget:button('Forget checkpoint'),save:button('Save for later'),send:button('Send')}
}

async function clickTwice(button:Locator) {
  await button.evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click() })
}

test('a verified unsent change preserves the checkpoint and requires the same interruption proof',async ({page})=>{
  const {fixture,open,panel,review,button,draft,send,requests} = await desktop(page,interrupted())
  await open()
  await review.click()
  await draft.fill('Hold this message')
  fixture.accountSwitch=true
  await send.click()
  await expect(panel).toContainText('Message not sent')
  await expect(panel).toContainText('Checkpoint saved')
  fixture.accountSwitch=false
  await clickTwice(button('Review account again'))
  await expect(draft).toHaveValue('')
  await expect(send).toBeDisabled()
  const request={session,afterTurn:turn,reopen:{id,revision,proof}}
  expect(requests('codex_continue_review')).toEqual([request,request])
  expect(requests('codex_continue_send')).toHaveLength(1)
  await draft.fill('Check partial results')
  await send.click()
  await expect(panel).toContainText('Reply received')
  expect(requests('codex_continue_send')[1]).toEqual({ticket:'ticket-2',message:'Check partial results'})
  expect(requests('codex_import')).toHaveLength(0)
})

test('save once, reload and review a blank follow-up against the same interruption before sending',async ({page}) => {
  const {fixture,open,modal,panel,button,draft,send,review,save,requests} = await desktop(page)
  await open()
  await modal.getByRole('checkbox',{name:/I reviewed the destination/}).check()
  await modal.getByRole('checkbox',{name:/Remember my approval/}).check()
  await button('Import into Codex').click()
  await expect(save).toHaveCount(0)
  await button('Review next turn').click()
  await draft.fill('Original task')
  await send.click()
  await expect(save).toBeVisible()
  await expect(panel).toContainText('24 hours')
  expect(requests('codex_checkpoint_save')).toEqual([])
  fixture.failSave = true
  await save.click()
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(panel).not.toContainText('private save error')
  await expect(panel).not.toContainText('Checkpoint saved')
  fixture.failSave = false
  await clickTwice(save)
  await expect(panel).toContainText('Checkpoint saved')
  expect(requests('codex_checkpoint_save')).toEqual([{session,turn},{session,turn}])
  await page.reload()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('canvas.conductor.handoff-preferences.v1')!).approvedHome)).toBe(home)
  await open()
  await expect(review).toBeVisible()
  await expect(modal).not.toContainText(proof)
  await expect(draft).toHaveCount(0)
  expect(requests('codex_continue_review')).toEqual([{session}])
  await panel.locator('summary').click()
  await panel.getByLabel('Codex model ID').fill('other-model')
  await clickTwice(review)
  await expect(draft).toBeFocused()
  await expect(draft).toHaveValue('')
  await expect(send).toBeDisabled()
  for (const text of [session,turn,account,'other-model',workspace,'ac3ee15ac8ed']) await expect(panel).toContainText(text)
  expect(requests('codex_continue_review')).toEqual([
    {session},{session,afterTurn:turn,model:'other-model',reopen:{id,revision,proof}},
  ])
  await draft.fill('Inspect partial results')
  expect(requests('codex_continue_send')).toEqual([{ticket:'ticket-1',message:'Original task'}])
  await clickTwice(send)
  await expect(panel).toContainText('Follow-up complete')
  await expect(panel).toContainText(reply)
  await expect(review).toHaveCount(0)
  await page.reload()
  await open()
  await expect(review).toHaveCount(0)
  expect(requests('codex_import')).toEqual([{id,revision}])
  expect(requests('codex_continue_send')).toEqual([
    {ticket:'ticket-1',message:'Original task'},{ticket:'ticket-2',message:'Inspect partial results'},
  ])
  const stored = await page.evaluate(() => JSON.stringify([localStorage,sessionStorage]))
  for (const value of [proof,turn,account,'ticket-2','Original task','Inspect partial results']) expect(stored).not.toContain(value)
})

test('a saved home approval cannot import again or dispatch from any read-only previous result',async ({page}) => {
  const {fixture,calls,open,review,save,draft,button,modal} = await desktop(page,interrupted())
  const checkpoint = saved()
  const results:Previous[] = [
    {status:'pristine',session},{status:'started',session,turn},{status:'failed',session,turn},{status:'replied',session,turn},
    {status:'unverified'},{status:'changed',session,turn,checkpoint},{status:'ambiguous',session,turn,checkpoint},
    {status:'interrupted',session,turn},{status:'interrupted',session,checkpoint},{status:'interrupted',turn,checkpoint},
    {status:'interrupted',session,turn,checkpoint:{...checkpoint,proof:''}},
    {status:'interrupted',session,turn,checkpoint:{proof,expiresAt:Date.now()-1000}},
  ]
  for (const result of results) {
    fixture.previous = result
    await open()
    await expect(review).toHaveCount(0)
    await expect(save).toHaveCount(0)
    await expect(draft).toHaveCount(0)
    const exact = result.session && !['changed','ambiguous','unverified'].includes(result.status)
    await expect(button('Show on canvas')).toHaveCount(exact ? 1 : 0)
    await expect(modal.getByRole('status')).toContainText('Check Codex history')
    if (!exact) await expect(modal).not.toContainText(session)
    await button('Done').click()
  }
  expect(calls).toEqual(results.map(() => ({command:'codex_import_preview',args:{id}})))
})

test('checkpoint expiry closes an unsent draft and releases its review', async ({page}) => {
  const {open,review,draft,send,calls,modal} = await desktop(page,{...interrupted(),checkpoint:{proof,expiresAt:Date.now()+30_000}})
  await page.clock.install()
  await open()
  await review.click()
  await draft.fill('Draft for an expiring checkpoint')
  await expect(send).toBeEnabled()
  await page.clock.fastForward(31_000)
  await expect(modal).toContainText('No active checkpoint')
  await expect(draft).toHaveCount(0)
  await expect(send).toHaveCount(0)
  await expect.poll(() => calls.map(c => c.command)).toEqual([
    'codex_import_preview','codex_continue_review','codex_continue_cancel',
  ])
  expect(calls.at(-1)?.args).toEqual({ticket:'ticket-1'})
})

test('a stale proof or a mismatched interrupted turn cannot open a draft or consume another send',async ({page}) => {
  const {fixture,open,review,panel,button,calls,draft} = await desktop(page,interrupted())
  await open()
  fixture.failReview = true
  await review.click()
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(panel).not.toContainText('private verification error')
  await expect(draft).toHaveCount(0)
  await button('Done').click()
  fixture.failReview = false
  fixture.wrongTurn = true
  await open()
  await review.click()
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(draft).toHaveCount(0)
  await expect.poll(() => calls.map(c => c.command)).toEqual([
    'codex_import_preview','codex_continue_review','codex_import_preview','codex_continue_review','codex_continue_cancel',
  ])
  expect(calls.at(-1)?.args).toEqual({ticket:'ticket-2'})
})

test('forget removes only the saved checkpoint, retaining the import without offering a new task',async ({page}) => {
  const {fixture,open,calls,button,forget,review,panel,save} = await desktop(page,interrupted())
  await open()
  fixture.failForget = true
  await forget.click()
  await expect(panel.getByRole('alert')).toBeVisible()
  fixture.failForget = false
  await clickTwice(forget)
  await expect(forget).toHaveCount(0)
  await expect(review).toHaveCount(0)
  await page.reload()
  await open()
  await expect(button('Show on canvas')).toBeVisible()
  await expect(save).toHaveCount(0)
  await expect(review).toHaveCount(0)
  const preview = {command:'codex_import_preview',args:{id}}
  const revoke = {command:'codex_checkpoint_forget',args:{id,session,proof}}
  expect(calls).toEqual([preview,revoke,revoke,preview])
})

test('the demo can reveal a saved interruption on the canvas without sending',async ({page}) => {
  await page.goto('/#checkpoint')
  await page.getByRole('button',{name:'Hand off',exact:true}).click()
  const modal = page.getByRole('dialog',{name:'Draft handoff'})
  await modal.getByRole('button',{name:'Codex CLI',exact:true}).click()
  await expect(modal.getByRole('button',{name:'Review follow-up'})).toBeVisible()
  await expect(modal.getByRole('button',{name:'Simulate import'})).toHaveCount(0)
  await modal.getByRole('button',{name:'Show on canvas'}).click()
  const timeline = page.getByRole('region',{name:'Latest Codex turn'})
  await expect(timeline).toContainText('Turn interrupted')
  await expect(timeline.locator('code')).toHaveText('demo-interrupted-turn')
  await expect(page.locator('[data-relation-kind="import"]')).toHaveCount(1)
})
