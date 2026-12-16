import { test, expect, type Page } from '@playwright/test'

const first=(p:Page)=>p.locator('.child-chat')
const input=(p:Page)=>first(p).locator('textarea')
const send=(p:Page)=>first(p).getByRole('button',{name:'Send',exact:true})
const box=(p:Page)=>p.locator('.runtime-composer textarea')
const calls=(p:Page)=>p.evaluate(()=>(window as any).turns)
const graph=(p:Page)=>p.locator('.react-flow__node[data-id^="agent:managed:"]')
const card=(p:Page,id:string)=>p.locator('.react-flow__node[data-id="agent:'+id+'"]')
async function open(p:Page,id:string){
  if(id!=='root'&&!await card(p,id).count())await card(p,'root').press('Enter')
  await card(p,id).press('Enter')
}

async function desktop(p:Page,mode='normal'){
  await p.addInitScript(mode=>{
    localStorage.setItem('canvas.auto-setup.v1',mode==='report'?'on':'off')
    const w=window as any
    const spaces=[{id:'studio',source:'conductor',name:'Website',project:'Studio',repository:'project:studio',branch:'feat/design'}]
    const agents=['root','one','two'].map((id,i)=>({id,space:'studio',kind:i?'child':'session',provider:'claude',
      title:i?'Review landing page':'Design team',sid:i?'shared-suffix':'private-parent',status:i?'done':'idle',
      parent:i?'root':null,linked:true,history:false,total:null,context:null,model:'',updated:1000}))
    Object.assign(w,{isTauri:true,turns:[],agents,otherCalls:[],clients:mode==='offline'?[]:['claude','codex'],
      __TAURI_INTERNALS__:{async invoke(command:string,args:any){
        if(command==='snapshot')return {spaces,agents:structuredClone(agents),relations:[],scanned:Date.now(),warning:null}
        if(command==='pending_questions'||command==='artifact_sources')return []
        if(command==='runtime_detect')return w.clients
        if(command==='connector_status'&&mode==='report'){
          if(args.harness==='codex')w.codexChecked=true
          return {state:'signed-in',method:args.harness==='codex'?'account':'subscription'}
        }
        if(command==='detail'&&mode==='report')return {source:'history',before:null,warning:null,events:[
          {kind:'user',at:800,text:'Inspect the fixture'},
          {kind:'tool',at:900,text:'Private trace'}
        ]}
        if(command==='detail')return {source:'history',before:null,warning:null,events:args.id==='two'?[]:[
          {kind:'user',at:800,text:'Private assignment'},
          {kind:'tool',at:900,text:'Private trace'},
          {kind:'assistant',at:999,text:args.id==='root'?'Private parent report':'Two buttons need labels.'},
        ]}
        if(command==='runtime_turn'){
          const r=args.request
          w.turns.push(r)
          if(mode==='late')await new Promise<void>(resolve=>{w.finish=resolve})
          if(mode==='blocked'&&r.harness==='codex')throw {delivery:'not_sent',message:'Codex could not verify the selected model.'}
          if(mode==='fail')throw {delivery:'unconfirmed',message:'Check delivery first.'}
          return {text:'Canvas answer '+w.turns.length,input:30,output:18}
        }
        if(command.includes('send')||command.includes('message')||command==='handoff'||command.startsWith('post_'))w.otherCalls.push(command)
        throw Error('Unexpected service')
      }}
    })
  },mode)
  await p.emulateMedia({reducedMotion:'reduce'})
  await p.goto('/')
  if(mode==='report'){
    // Both clients are connected. Automatic setup picks Codex for general
    // tasks, but a Claude report must remain on Claude.
    await p.waitForFunction(()=>(window as any).codexChecked)
    await open(p,'root')
  }
  await open(p,'one')
  await expect(input(p)).toBeEditable()
}

test('first Send attaches a single editable Canvas conversation to the selected report',async({page:p})=>{
  await desktop(p)
  await expect(first(p)).toContainText('Claude Code')
  await expect(first(p)).toContainText('quota')
  await input(p).fill('Check the labels')
  await input(p).press('Enter')
  expect(await calls(p)).toEqual([])
  await expect(graph(p)).toHaveCount(0)
  await first(p).locator('.scope-route').click()
  await first(p).getByLabel('Chat model',{exact:true}).selectOption('codex')
  await first(p).getByLabel('Chat model ID').fill('test-model')
  await input(p).fill('Check the labels')
  await send(p).click()
  await expect(p.locator('.child-followup')).toContainText('Canvas answer 1')
  await expect(p.getByLabel('Canvas chat · Codex',{exact:true})).toBeEditable()
  await expect(p.locator('.report-chat')).toContainText('Two buttons need labels.')
  await expect(box(p)).toBeEmpty()
  const [a]=await calls(p)
  expect(a).toMatchObject({prompt:'Check the labels',harness:'codex',model:'test-model',history:[]})
  expect(a.node).toMatch(/^managed:/)
  await box(p).fill('Keep this draft')
  await open(p,'two')
  await expect(input(p)).toBeEmpty()
  await input(p).fill('Sibling draft')
  await open(p,'one')
  await expect(box(p)).toHaveValue('Keep this draft')
  await expect(p.locator('.child-followup')).toContainText('Canvas answer 1')
  await p.locator('.child-thread').click()
  await expect(p.locator('.inspector h2')).toContainText('Canvas chat')
  await expect(box(p)).toHaveValue('Keep this draft')
  await expect(first(p)).toHaveCount(0)
  await open(p,'one')
  await box(p).press('Control+Enter')
  await expect(p.locator('.child-followup')).toContainText('Canvas answer 2')
  const turns=await calls(p)
  expect(turns).toHaveLength(2)
  expect(turns[1]).toMatchObject({node:a.node,model:'test-model',harness:'codex',prompt:'Keep this draft',
    history:[{input:'Check the labels',output:'Canvas answer 1'}]})
  await open(p,'two')
  await expect(input(p)).toHaveValue('Sibling draft')
  await input(p).press('Meta+Enter')
  await expect(p.locator('.child-followup')).toContainText('Canvas answer 3')
  const sibling=(await calls(p))[2]
  expect(sibling.node).not.toBe(a.node)
  expect(sibling).toMatchObject({history:[],prompt:'Sibling draft'})
  expect(await p.evaluate(()=>(window as any).otherCalls)).toEqual([])
})

test('optional visible quote, delayed response and no cross-node delivery',async({page:p})=>{
  await desktop(p,'late')
  await first(p).getByText('Quote reply').click()
  await expect(input(p)).toHaveValue('> Two buttons need labels.\n\n')
  await input(p).press('Control+End')
  await input(p).pressSequentially('Which ones?')
  await input(p).press('Control+Enter')
  await expect(p.getByRole('button',{name:'Stop current turn'})).toBeEnabled()
  await open(p,'two')
  await input(p).fill('Separate')
  await p.evaluate(()=>(window as any).finish())
  await expect(p.locator('.child-followup')).toHaveCount(0)
  await expect(input(p)).toHaveValue('Separate')
  await open(p,'one')
  await expect(p.locator('.child-followup')).toContainText('Canvas answer 1')
  expect(await calls(p)).toHaveLength(1)
  expect((await calls(p))[0].prompt).toBe('> Two buttons need labels.\n\nWhich ones?')
  expect(await p.evaluate(()=>(window as any).otherCalls)).toEqual([])
})

test('offline keeps the draft and never falls back to the parent',async({page:p})=>{
  await p.setViewportSize({width:970,height:640})
  await desktop(p,'offline')
  await input(p).fill('Ask later')
  await expect(send(p)).toBeDisabled()
  await expect(first(p)).toContainText('Connect Codex')
  await input(p).press('Control+Enter')
  await open(p,'two')
  await open(p,'one')
  await expect(input(p)).toHaveValue('Ask later')
  expect(await calls(p)).toEqual([])
  expect(await p.evaluate(()=>(window as any).otherCalls)).toEqual([])
  await p.evaluate(()=>{(window as any).clients=['codex']})
  await first(p).getByText('Check again').click()
  await expect(first(p)).toContainText('Source client unavailable')
  await expect(send(p)).toBeDisabled()
  await expect(input(p)).toHaveValue('Ask later')
  expect(await calls(p)).toEqual([])
  await first(p).getByLabel('Chat model',{exact:true}).selectOption('codex')
  await expect(first(p)).toContainText('Different client')
  await send(p).click()
  await expect(p.locator('.child-followup')).toContainText('Canvas answer 1')
  expect(await calls(p)).toHaveLength(1)
})

test('completed Claude report separates the assignment from the missing reply and requires explicit quoting',async({page:p})=>{
  await desktop(p,'report')
  await expect(p.locator('.report-chat')).toContainText('Subagent finished')
  await expect(input(p)).toBeEmpty()
  await first(p).getByText('Quote task').click()
  await expect(input(p)).toHaveValue('> Inspect the fixture\n\n')
  await expect(first(p).getByLabel('Tool mode')).toHaveValue('agent')
  await send(p).click()
  await expect(p.locator('.child-followup')).toContainText('Canvas answer 1')
  expect(await calls(p)).toMatchObject([{harness:'claude',mode:'agent',history:[]}])
  expect(JSON.stringify(await calls(p))).not.toContain('Private trace')
})
test('a blocked first send can be restored to the source client, without dispatching twice',async({page:p},info)=>{
  await desktop(p,'blocked')
  await expect(first(p)).toContainText('Claude Code')
  await first(p).locator('.scope-route').click()
  await first(p).getByLabel('Chat model',{exact:true}).selectOption('codex')
  await input(p).fill('What changed?')
  await send(p).click()
  const restore=p.getByRole('button',{name:'Restore draft and choose client'})
  await expect(restore).toBeVisible()
  await p.screenshot({path:info.outputPath('child-not-sent.png')})
  await restore.click()
  await expect(input(p)).toHaveValue('What changed?')
  await expect(first(p)).toContainText('Claude Code')
  expect(await calls(p)).toHaveLength(1)
  await expect(first(p).getByLabel('Tool mode')).toHaveValue('agent')
  await first(p).screenshot({path:info.outputPath('child-claude.png')})
  await first(p).getByLabel('Tool mode').selectOption('read')
  await send(p).click()
  await expect(p.locator('.child-followup')).toContainText('Canvas answer 2')
  await expect(p.locator('.runtime-composer').getByLabel('Tool mode')).toHaveValue('read')
  expect(await calls(p)).toMatchObject([{harness:'codex',mode:'agent'},
    {harness:'claude',mode:'read',prompt:'What changed?',history:[]}])
})
test('unconfirmed response stays visible with the first message and is never auto-replayed',async({page:p})=>{
  await desktop(p,'fail')
  await input(p).fill('Check the labels')
  await send(p).click()
  await expect(p.getByRole('button',{name:'Resume queue'})).toBeVisible()
  await open(p,'two')
  await open(p,'one')
  await expect(p.locator('.child-followup')).toContainText('Check the labels')
  await expect(p.locator('.runtime-error')).toBeVisible()
  await expect(p.getByRole('button',{name:'Restore draft and choose client'})).toHaveCount(0)
  expect(await calls(p)).toHaveLength(1)
  expect(await p.evaluate(()=>(window as any).otherCalls)).toEqual([])
})
