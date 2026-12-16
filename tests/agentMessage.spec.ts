import { test, expect, type Page } from '@playwright/test'

const sid = '12345678-4321-4000-8000-123456789abc'
const node = (provider:string) => 'l:' + provider + ':' + sid
const card = (page:Page,provider:string) => page.locator('[data-id="agent:' + node(provider) + '"] .canvas-card')
const composer = (page:Page) => page.locator('.session-compose')
const input = (page:Page) => composer(page).getByRole('textbox',{name:'Message'})
const button = (page:Page,name:string) => composer(page).getByRole('button',{name,exact:true})
const calls = (page:Page) => page.evaluate(() => (window as any).sent)

async function setup(page:Page, providers:string[], clients = providers.map(s=>s.split(':')[0])) {
  await page.addInitScript(({providers,clients,sid})=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const w = window as any
    const now = Date.now()
    const spaces = providers.map(name => {
      const source = name.split(':')[0]
      return {id:'local:'+source,source,name:source,branch:'',project:'Local'}
    })
    const agents = providers.map((name,i)=>({
      id:'l:'+name+':'+sid,sid,kind:'local',space:spaces[i].id,parent:null,linked:true,history:false,
      title:i ? 'Review notes' : 'Release checklist',provider:spaces[i].source,status:'quiet',
      model:'',updated:now-100000,total:null,context:null,
    }))
    Object.assign(w,{agents,clients,isTauri:true,sent:[],__TAURI_INTERNALS__:{
      async invoke(command:string,args:any) {
        if(command==='snapshot')return {spaces,agents:structuredClone(agents),scanned:Date.now(),warning:null,relations:[],artifactDiscovery:false}
        if(command==='pending_questions'||command==='artifact_sources')return []
        if(command==='runtime_detect')return clients
        if(command==='detail')return {source:'history',warning:null,before:null,events:[
          {kind:'user',text:'Check the release notes',at:now-120000},
          {kind:'assistant',text:'Reviewed the changes and tests.',at:now-100000},
        ]}
        if(command==='codex_routing_info'){
          if(w.readFailed) throw Error('read unavailable')
          return {models:[{id:'model-a'},{id:'model-b'}],windows:[]}
        }
        if(command==='session_message'){
          w.sent.push(args)
          if(w.hold)return new Promise(resolve=>{w.done=resolve})
          if(w.fail)throw w.fail
          return 'Confirmed test reply'
        }
        if(command==='runtime_turn'){w.sent.push(args);return 'New agent reply'}
        throw Error('Unexpected command ' + command)
      }
    }})
  },{providers,clients,sid})
  await page.goto('/')
  await page.locator('.filter-button').click()
  await page.getByLabel('Standalone sessions').check()
  await page.keyboard.press('Escape')
  await card(page,providers[0]).click()
  await expect(input(page)).toBeVisible()
}

test('Message choices stay with the original node, preserve draft and mode, and never post on selection',async({page:p},info)=>{
  await setup(p,['claude','codex'])
  const model=composer(p).getByLabel('Message model')
  await input(p).fill('Local fixture')
  await model.selectOption('sonnet')
  await card(p,'codex').click()
  await expect(model).toHaveValue('')
  await button(p,'Read models from Codex').click()
  await model.selectOption('model-a')
  await input(p).fill('Check the outline')
  await p.evaluate(()=>{(window as any).readFailed=true})
  await button(p,'Read models from Codex').click()
  await expect(composer(p)).toContainText('Selection kept')
  await expect(model).toHaveValue('model-a')
  expect(await calls(p)).toEqual([])
  await input(p).press('Control+Enter')
  await expect(input(p)).toHaveValue('')
  await card(p,'claude').click()
  await expect(model).toHaveValue('sonnet')
  await expect(input(p)).toHaveValue('Local fixture')
  await composer(p).getByLabel('Tool mode').selectOption('read')
  await composer(p).screenshot({path:info.outputPath('message-claude.png')})
  await button(p,'Send').click()
  await expect.poll(()=>calls(p)).toMatchObject([{id:node('codex'),model:'model-a',mode:'agent'},{id:node('claude'),model:'sonnet',mode:'read'}])
})
test('custom models are validated, blocked sends preserve the pick, and ACP has no model override',async({page:p})=>{
  await setup(p,['claude','copilot'])
  await input(p).fill('Check only')
  await composer(p).getByLabel('Message model').selectOption('*')
  for(const id of ['--help','gpt-fixture','sk-secret','claude-a b']){
    await composer(p).getByLabel('Model ID').fill(id)
    await expect(button(p,'Send')).toBeDisabled()
    await input(p).press('Control+Enter')
  }
  expect(await calls(p)).toEqual([])
  await composer(p).getByLabel('Model ID').fill('claude-fixture')
  await p.evaluate(()=>{(window as any).fail={delivery:'not_sent',message:'Unsupported model.'}})
  await button(p,'Send').click()
  await expect(composer(p)).toContainText('Unsupported model')
  await expect(composer(p).getByLabel('Model ID')).toHaveValue('claude-fixture')
  await expect(input(p)).toHaveValue('Check only')
  expect(await calls(p)).toHaveLength(1)
  await card(p,'copilot').click()
  await expect(composer(p).getByLabel('Message model')).toHaveCount(0)
})
test('a busy original chat pins its selected model and cannot resend',async({page:p})=>{
  await setup(p,['codex'])
  const model=composer(p).getByLabel('Message model')
  await model.selectOption('*')
  await input(p).fill('Review the last change')
  await expect(button(p,'Send')).toBeDisabled()
  await composer(p).getByLabel('Model ID').fill('model-x')
  await p.evaluate(()=>{(window as any).hold=true})
  await button(p,'Send').click()
  await expect(model).toBeDisabled()
  await expect(composer(p).getByLabel('Model ID')).toBeDisabled()
  await input(p).press('Control+Enter')
  expect(await calls(p)).toMatchObject([{model:'model-x'}])
  await p.evaluate(()=>{const w=window as any;w.hold=false;w.done('Done')})
  await expect(input(p)).toHaveValue('')
  await expect(model).toBeEnabled()
})
test('tool choices belong to one original thread and reach the bridge',async({page:p},info)=>{
  await setup(p,['claude','codex'])
  const mode=composer(p).getByRole('combobox',{name:'Tool mode'})
  await expect(mode).toHaveValue('agent')
  await expect(composer(p)).toContainText('Original project')
  await composer(p).screenshot({path:info.outputPath('claude-mode.png')})
  await mode.selectOption('chat')
  await card(p,'codex').click()
  await expect(mode).toHaveValue('agent')
  await mode.selectOption('read')
  await input(p).fill('Inspect')
  await button(p,'Send').click()
  await expect(input(p)).toHaveValue('')
  await card(p,'claude').click()
  await expect(mode).toHaveValue('chat')
  await input(p).fill('Chat')
  await button(p,'Send').click()
  await expect.poll(()=>calls(p)).toMatchObject([{id:node('codex'),mode:'read'},{id:node('claude'),mode:'chat'}])
})

test('same ID in two clients keeps separate drafts and suppresses duplicate dispatch across selection',async({page})=>{
  await setup(page,['codex','claude'])
  await input(page).fill('first')
  await input(page).press('Enter')
  await expect(input(page)).toHaveValue('first\n')
  await page.evaluate(()=>{(window as any).hold=true})
  await button(page,'Send').click()
  await expect(input(page)).toHaveAttribute('readonly','')
  await card(page,'claude').click()
  await expect(input(page)).toHaveValue('')
  await input(page).fill('second')
  await card(page,'codex').click()
  await expect(button(page,'Sending…')).toBeDisabled()
  await page.evaluate(()=>{const w=window as any;w.hold=false;w.done('Done')})
  await expect(input(page)).toHaveValue('')
  await card(page,'claude').click()
  await expect(input(page)).toHaveValue('second')
  await input(page).press('Control+Enter')
  await expect(input(page)).toHaveValue('')
  await composer(page).getByText('View reply').click()
  await expect(composer(page)).toContainText('Confirmed test reply')
  const sent = await calls(page)
  expect(sent).toEqual(['codex','claude'].map((provider,i)=>({
    id:node(provider),mode:'agent',text:i?'second':'first\n',updated:expect.any(Number),token:expect.stringMatching(/^[a-f0-9]{32}$/),
  })))
  expect(sent[0].token).not.toBe(sent[1].token)
})

for(const provider of ['antigravity:app','antigravity:ide','antigravity:cli','copilot','muse']) {
  test(provider + ' checks the exact local ID and keeps unsupported load drafts',async({page})=>{
    await setup(page,[provider])
    await page.evaluate(()=>{(window as any).fail={delivery:'not_sent',message:'Original chat unavailable.'}})
    await input(page).fill('Check this task')
    await button(page,'Send').click()
    await expect(composer(page)).toContainText('Not sent.')
    await expect(input(page)).toHaveValue('Check this task')
    expect(await calls(page)).toMatchObject([{id:node(provider),text:'Check this task'}])
  })
}

test('unconfirmed delivery survives edit and navigation without retry',async({page})=>{
  await setup(page,['codex','claude'])
  await page.evaluate(()=>{(window as any).fail='bridge disconnected'})
  await input(page).fill('Review this')
  await button(page,'Send').click()
  await expect(input(page)).toHaveValue('Review this')
  await input(page).fill('Review again')
  await card(page,'claude').click()
  await card(page,'codex').click()
  await input(page).press('Control+Enter')
  await button(page,'I checked the chat').click()
  await expect(button(page,'Send')).toBeEnabled()
  expect(await calls(page)).toHaveLength(1)
})

test('editor and desktop-only sessions allow drafts, copy and explicit new chat with no automatic send',async({page})=>{
  await setup(page,['vscode','antigravity:app'],['desktop:antigravity','codex'])
  await expect(button(page,'Send')).toHaveCount(0)
  await input(page).fill('Editor')
  await expect(button(page,'Copy draft')).toBeEnabled()
  await card(page,'antigravity:app').click()
  await expect(composer(page)).toContainText('CLI unavailable')
  await input(page).fill('Only the chosen text')
  await button(page,'New agent').click()
  await page.getByRole('button',{name:'Create managed agent'}).click()
  await expect(page.getByLabel('Managed agent message')).toHaveValue('Only the chosen text')
  expect(await calls(page)).toHaveLength(0)
  await page.getByRole('button',{name:'Start',exact:true}).click()
  await expect(page.getByText('New agent reply',{exact:true})).toBeVisible()
  expect(await calls(page)).toHaveLength(1)
})

test('updated or active chat needs review without losing the draft',async({page})=>{
  await setup(page,['codex'])
  await input(page).fill('Do the next step')
  await page.evaluate(()=>{const a=(window as any).agents[0]; a.updated++; a.status='working'})
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await expect(button(page,'Use updated chat')).toBeVisible({timeout:9000})
  await button(page,'Use updated chat').click()
  await expect(button(page,'Send')).toBeDisabled()
  await expect(input(page)).toHaveValue('Do the next step')
  expect(await calls(page)).toEqual([])
})

test('an archived node still has a composer and never resumes',async({page})=>{
  await setup(page,['codex'])
  await page.locator('.filter-button').click()
  await page.getByLabel('Archived sessions').check()
  await page.keyboard.press('Escape')
  await input(page).fill('Keep this draft')
  await page.evaluate(()=>{const a=(window as any).agents[0]; a.status='archived';a.history=true})
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await expect(composer(page)).toContainText('Archived chat',{timeout:9000})
  await expect(input(page)).toHaveValue('Keep this draft')
  await expect(button(page,'Send')).toHaveCount(0)
  await input(page).press('Control+Enter')
  expect(await calls(page)).toEqual([])
})
