import { test, expect, type Page } from '@playwright/test'

const history = 'canvas.conductor.handoffs.v1'
const copy = (page: Page) => page.getByRole('button',{name:'Copy and open target'})

async function fixture(page: Page) {
  await page.addInitScript(() => {
    const w = window as any
    w.attempts = []
    w.isTauri = true
    w.state = {source: 'a', target: 'b', stage: 0}
    const spaces = ['source','target','other'].map(id => ({id, name:'workspace',project:'demo',branch:id,source:'conductor'}))
    w.__TAURI_INTERNALS__ = {invoke: async (cmd: string, args: any) => {
      if (cmd === 'snapshot') {
        const {source, target} = w.state
        const agents = spaces.map(({id},i) => ({
          id:'s:12345678-0000-4000-8000-00000000000'+i,space:id,provider:i?'Codex':'Claude',kind:'session',title:i?'Same name':'Alpha',
          status:'idle',updated:100-i,history:false,parent:null,model:'test',linked:true,context:null,total:null,sid:'',
          routeRevision:[source,target,'c'][i]?.repeat(64)
        }))
        return {agents,spaces:spaces.map(s=>({...s,branch:s.id+'-'+(w.state[s.id] ?? 'unknown')})),scanned:Date.now(),relations:[],warning:null}
      }
      if (cmd === 'detail') return {events:[{kind:'user',at:1,text:'Original excerpt',name:'',error:false}],before:null,source:'fixture',output:null,warning:null}
      if (cmd === 'prepare_handoff') {
        w.attempts.push(args)
        return {opened:false}
      }
      if (cmd === 'handoff_status') return args.items.map(({token}:any)=>({
        token, posted:w.state.stage >= 1 ? 100 : null, replied:w.state.stage >= 2 ? 200 : null
      }))
      throw new Error('Unexpected command '+cmd)
    }}
  })
  await page.goto('/')
}

async function draft(page: Page) {
  await page.locator('.canvas-card[data-kind="session"]').filter({hasText:'Alpha'}).click()
  await page.locator('.relay-create').click()
  const modal = page.getByRole('dialog')
  await modal.getByRole('searchbox').fill('target-b')
  await expect(modal.getByRole('radio')).toHaveCount(1)
  await modal.getByRole('radio',{name:/Same name/}).check()
  await modal.getByLabel('Next action').fill('Private test goal')
}

async function rescan(page: Page, changes: Record<string, unknown>) {
  await page.evaluate(values => {
    Object.assign((window as any).state,values)
    document.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')!.click()
  },changes)
}

test('changed workspace metadata invalidates both ends, removes the stale excerpt and never submits an unverified route', async ({page}) => {
  await fixture(page)
  await draft(page)
  await page.getByRole('button',{name:'Add recent excerpt'}).click()
  const brief = page.getByLabel('Handoff brief')
  await expect(brief).toHaveValue(/Original excerpt/)
  await expect(copy(page)).toBeEnabled()
  await rescan(page,{target:'d'})
  await expect(page.locator('.handoff-check')).toContainText('target-b')
  await expect(page.locator('.handoff-route')).toContainText('target-d')
  await expect(copy(page)).toBeDisabled()
  await page.getByRole('button',{name:'Use updated route'}).click()
  await expect(copy(page)).toBeEnabled()
  await rescan(page,{source:'e'})
  await expect(page.locator('.handoff-check')).toContainText('Previous source')
  await expect(brief).not.toHaveValue(/Original excerpt/)
  await expect(brief).toHaveValue(/Private test goal/)
  await expect(copy(page)).toBeDisabled()
  await page.getByRole('button',{name:'Use updated route'}).click()
  await rescan(page,{target:null})
  await expect(page.getByText(/Cannot verify the session route/)).toBeVisible()
  await expect(copy(page)).toBeDisabled()
  await rescan(page,{target:'d'})
  await copy(page).click()
  const attempts = await page.evaluate(()=>(window as any).attempts)
  expect(attempts).toHaveLength(1)
  expect(attempts[0]).toMatchObject({sourceRevision:'e'.repeat(64),targetRevision:'d'.repeat(64)})
  expect(attempts[0].text).not.toContain('Original excerpt')
})

test('a copied draft survives launch failure, pending consent tracks receipt changes and manual checks remain separate', async ({page}) => {
  await fixture(page)
  await draft(page)
  await page.getByLabel('Next action').fill(' ')
  await expect(copy(page)).toBeDisabled()
  await page.getByLabel('Next action').fill('Private test goal')
  await copy(page).click()
  await expect(page.locator('.relay-note')).toContainText('Conductor did not open')
  await expect(page.getByTestId('graph-handoff')).toHaveText('Draft')
  await page.reload()
  await page.getByTestId('graph-handoff').click()
  await expect(page.locator('.relay-note')).toContainText('Open the target manually')
  await draft(page)
  const approve = page.getByRole('checkbox',{name:'Prepare a separate handoff'})
  await expect(copy(page)).toBeDisabled()
  await approve.check()
  await expect(copy(page)).toBeEnabled()
  await rescan(page,{stage:1})
  await expect(page.locator('.handoff-check')).toContainText('1 awaiting a reply')
  await expect(approve).not.toBeChecked()
  await expect(copy(page)).toBeDisabled()
  await rescan(page,{stage:2})
  await expect(approve).toHaveCount(0)
  await expect(copy(page)).toBeEnabled()
  await page.keyboard.press('Escape')
  await page.getByTestId('graph-handoff').click()
  await expect(page.getByTestId('graph-handoff')).toHaveText('Reply')
  await page.getByRole('button',{name:'Needs rework'}).click()
  await page.reload()
  await page.getByTestId('graph-handoff').click()
  await expect(page.locator('.relay-review')).toContainText('Needs rework')
  await page.getByRole('button',{name:'Undo review'}).click()
  await page.getByRole('button',{name:'Checks passed'}).click()
  await page.getByRole('button',{name:'All handoffs'}).click()
  await expect(page.locator('.relay-row')).toContainText('Your review · Checks passed')
  await expect(page.getByTestId('graph-handoff')).toHaveText('Reply')
  const saved = await page.evaluate(key=>localStorage.getItem(key),history)
  expect(saved).not.toMatch(/Private test|Alpha|target-b|Same name|Revision|Original excerpt/)
  expect(JSON.parse(saved!)).toMatchObject([{openFailed:true,review:{result:'accepted'}}])
})
