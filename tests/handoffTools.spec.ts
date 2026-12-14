import { expect, test, type Page } from '@playwright/test'

const open = async (page: Page) => {
  await page.goto('/')
  await page.locator('.relay-create').click()
  return page.getByRole('dialog', {name:'Draft handoff'})
}

test('a tool check is optional and does not add any text to a handoff', async ({page}) => {
  await page.setViewportSize({width:970,height:640})
  const dialog = await open(page)
  const section = dialog.getByRole('region',{name:'Destination tools'})
  await expect(section).toHaveCount(0)
  await dialog.getByRole('radio',{name:/Design release exports/}).check()
  await dialog.getByLabel('Task goal').fill('Publish the release')
  const draft = dialog.locator('#handoff-brief')
  const original = await draft.inputValue()
  await section.getByRole('button',{name:/Check tools Codex/}).click()
  await expect(section).toContainText('2 to review')
  await section.getByText('issues',{exact:true}).click()
  await expect(section).toContainText('Source call recorded · Target lockfile')
  await section.getByLabel('Add a source tool to review').selectOption('plugin:project-tools@studio')
  await expect(section).toContainText('3 to review')
  await expect(section).toContainText('Disable rule found')
  await section.getByRole('button',{name:'Check tools again'}).click()
  await expect(section).toContainText('3 to review')
  await section.getByRole('button',{name:'Remove project-tools@studio from review'}).click()
  await expect(draft).toHaveValue(original)
  await expect(dialog.getByRole('button',{name:'Simulate handoff'})).toBeEnabled()
  await expect(dialog.getByRole('button',{name:'Simulate handoff'})).toBeInViewport()
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy()
  await dialog.getByRole('button',{name:'Simulate handoff'}).click()
  await expect(page.getByTestId('graph-handoff')).toHaveCount(1)
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain('project-tools')
})

test('same chat, import and another chat each need an independent tool check', async ({page}) => {
  const dialog=await open(page)
  const section=dialog.getByRole('region',{name:'Destination tools'})
  for (const name of ['Same chat','Codex CLI','Another chat']){
    await dialog.getByRole('button',{name,exact:true}).click()
    if(name==='Another chat')await dialog.getByRole('radio',{name:/Review release checklist/}).check()
    const trigger=section.locator('.hc-trigger')
    await expect(trigger).toHaveAttribute('aria-expanded','false')
    await expect(trigger).toContainText(name==='Another chat'?'Claude Code':'Codex')
    await trigger.click()
    await expect(section).toContainText(name==='Another chat'?'Different SKILL.md':'Matching SKILL.md')
  }
  await dialog.getByRole('radio',{name:/Design release exports/}).check()
  await expect(section.locator('.hc-trigger')).toHaveAttribute('aria-expanded','false')
  await expect(section).not.toContainText('release-notes')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('graph-handoff')).toHaveCount(0)
})

test('only stable route identity leaves the window and an old or failed check cannot supply an answer', async ({page}) => {
  await page.addInitScript(() => {
    const w = window as any
    w.isTauri = true
    w.checks=[]
    const agents = ['Alpha','Beta','Gamma'].map((title,i)=>({
      id:'s:12345678-0000-4000-8000-00000000000'+i,space:'ws',provider:i?'Codex':'Claude',kind:'session',title,
      routeRevision:'abc'[i].repeat(64),status:'idle',updated:1,history:false,parent:null,model:'test',linked:false,context:null,total:null,sid:''
    }))
    w.__TAURI_INTERNALS__ = {invoke:async(cmd:string,args:any)=>{
      if(cmd==='snapshot')return {agents,spaces:[{id:'ws',name:'sample',project:'demo',branch:'topic',source:'conductor'}],scanned: Date.now(),relations:[],warning:null}
      if(cmd==='detail')return {events:[],before:null,source:'fixture',output:null,warning:null}
      if(cmd==='handoff_status')return []
      if(cmd==='check_handoff_tools'){
        w.checks.push(args)
        const count=w.checks.length
        if(count===1)await new Promise<void>(resolve=>{w.release=resolve})
        if(count===3 || count===5)throw Error('private absolute path')
        if(count===4)return {from:'claude',to:'codex',history:'read',lock:'absent',issues:[],truncated:false,
          rows:[{kind:'skill',name:'orders',status:'different',observed:true,expected:false,sources:[],skill:{
            source:{path:'./.claude/skills/orders/SKILL.md',order:{line:1,field:'sequence_no',direction:'max'}},
            target:{path:'./.agents/skills/orders/SKILL.md',order:{line:1,field:'order_id',direction:'max'}},
          }}]}
        return {from:'claude',to:'codex',history:'unavailable',lock:'partial',issues:['./.codex/config.toml'],truncated:false,
          rows:[{kind:'mcp',name:count===1?'old-tool':'new-tool',status:'unknown',observed:false,expected:true,sources:[]}]}
      }
      throw Error('unexpected command')
    }}
  })
  await page.goto('/')
  await page.locator('.canvas-card[data-kind="session"]').filter({hasText:'Alpha'}).click()
  await page.locator('.relay-create').click()
  await page.getByRole('radio',{name:/Beta/}).check()
  await page.getByLabel('Task goal').fill('do not transmit')
  const section=page.getByRole('region',{name:'Destination tools'})
  expect(await page.evaluate(()=>(window as any).checks)).toEqual([])
  await section.locator('.hc-trigger').click()
  await expect(section).toContainText('Checking…')
  await page.getByRole('radio',{name:/Gamma/}).check()
  await section.locator('.hc-trigger').click()
  await expect(section).toContainText('new-tool')
  await page.evaluate(()=>(window as any).release())
  await expect(section).toContainText('Source history unavailable')
  await expect(section).not.toContainText('old-tool')
  await section.getByRole('button',{name:'Check tools again'}).click()
  await expect(section.getByRole('alert')).toContainText('Could not verify')
  await expect(section).not.toContainText('new-tool')
  await expect(section).not.toContainText('private absolute path')
  const calls = await page.evaluate(()=>(window as any).checks)
  expect(calls[0]).toEqual({request:{source:'s:12345678-0000-4000-8000-000000000000',sourceRevision:'a'.repeat(64),
    target:'s:12345678-0000-4000-8000-000000000001',targetRevision:'b'.repeat(64),route:'another'}})
  expect(calls[1].request.targetRevision).toEqual('c'.repeat(64))
  expect(JSON.stringify(calls)).not.toContain('do not transmit')
  await page.getByLabel('Next action').fill('Check the last order ID')
  const refresh = section.getByRole('button',{name:'Check tools again'})
  await refresh.click()
  const submit = page.getByRole('button',{name:'Copy and open target'})
  await expect(submit).toBeDisabled()
  await section.getByRole('checkbox').check()
  await expect(submit).toBeEnabled()
  await refresh.click()
  await expect(section).toContainText('Refresh failed')
  await expect(section).not.toContainText('sequence_no')
  await expect(section.getByRole('checkbox')).not.toBeChecked()
  await expect(submit).toBeDisabled()
  expect(JSON.stringify(await page.evaluate(()=>(window as any).checks))).not.toContain('last order ID')
})

test('final-order rules are reviewed for the current brief without copying the skill text', async ({page}) => {
  const dialog = await open(page)
  await dialog.getByRole('radio',{name:/Design release exports/}).check()
  const action = dialog.getByLabel('Next action')
  await action.fill('Read-only. Compare the last order ID in orders.csv with the local source. Leave the issue open.')
  const draft = dialog.locator('#handoff-brief')
  const original = await draft.inputValue()
  const section = dialog.getByRole('region',{name:'Destination tools'})
  const submit = dialog.getByRole('button',{name:'Simulate handoff'})
  const confirm = section.getByRole('checkbox',{name:/checked the ordering rule/})
  await section.locator('.hc-trigger').click()
  await expect(section.getByRole('alert')).toContainText('The final order check may give a different result')
  await expect(draft).toHaveValue(original)
  await expect(submit).toBeDisabled()
  await section.getByText('Compare rules · release-notes').click()
  const impact = section.locator('.hc-impact')
  await expect(impact).toContainText('./.claude/skills/release-notes/SKILL.md:8')
  await expect(impact).toContainText('./.agents/skills/release-notes/SKILL.md:12')
  await expect(impact).toContainText('max(sequence_no)')
  await expect(impact).toContainText('max(order_id)')
  if (process.env.SCR_DIR && test.info().project.name === 'chromium') {
    await section.scrollIntoViewIfNeeded()
    await dialog.screenshot({path:process.env.SCR_DIR+'/review.png'})
  }
  await section.getByRole('button',{name:'Add source rule to brief'}).click()
  expect(await draft.inputValue()).toContain(original)
  expect(await draft.inputValue()).toContain('maximum sequence_no')
  expect(await draft.inputValue()).not.toMatch(/SKILL.md|order_id|release-notes/)
  await expect(section.getByRole('button',{name:'Add source rule to brief'})).toHaveCount(0)
  await expect(submit).toBeDisabled()
  await confirm.check()
  await expect(submit).toBeEnabled()
  await section.locator('.hc-trigger').click()
  await action.fill('Verify the last order ID.')
  await expect(confirm).not.toBeChecked()
  await expect(submit).toBeDisabled()
  await confirm.check()
  await section.locator('.hc-trigger').click()
  await section.getByRole('button',{name:'Check tools again'}).click()
  await expect(confirm).not.toBeChecked()
  await expect(submit).toBeDisabled()
  await action.fill('Publish release notes')
  await expect(impact).toHaveCount(0)
  await expect(submit).toBeEnabled()
  await action.fill('核对最后一笔订单')
  await section.getByText('Compare rules · release-notes').click()
  await expect(impact).toContainText('sequence_no 最大')
  await expect(submit).toBeDisabled()
  await dialog.getByRole('radio',{name:/Review release checklist/}).check()
  await expect(impact).toHaveCount(0)
  await expect(submit).toBeEnabled()
})

test('an edited brief can keep its own wording after manual review', async ({page}) => {
  const dialog = await open(page)
  await dialog.getByRole('radio',{name:/Design release exports/}).check()
  const draft = dialog.locator('#handoff-brief')
  await draft.fill('Check the final order ID using my local rule. Leave the issue open.')
  const section = dialog.getByRole('region',{name:'Destination tools'})
  await section.locator('.hc-trigger').click()
  await section.getByRole('checkbox',{name:/checked the ordering rule/}).check()
  await expect(draft).toHaveValue('Check the final order ID using my local rule. Leave the issue open.')
  await dialog.getByRole('button',{name:'Simulate handoff'}).click()
  await expect(page.getByTestId('graph-handoff')).toHaveCount(1)
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toMatch(/SKILL\.md|sequence_no|my local rule/)
})
