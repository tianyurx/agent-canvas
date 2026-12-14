import { expect, test, type Page } from '@playwright/test'

const work='a'.repeat(32),paid='b'.repeat(32)
const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const turns=(p:Page)=>p.evaluate(()=>(window as any).s.turns)
async function setup(page:Page,mode='spent'){
  await page.addInitScript(({work,paid,mode})=>{
    const w=window as any
    w.isTauri=true
    if(mode==='defaults'){
      Object.defineProperty(navigator,'userAgent',{value:'Macintosh'})
      localStorage.setItem('canvas.device-settings.v1','saved')
    }
    localStorage.setItem('canvas.auto-setup.v1',mode==='auto'||mode==='defaults'?'on':'off')
    localStorage.setItem('canvas.provider-profiles.v1',JSON.stringify([
      {harness:'codex',profile:work,label:'Studio',auto:false},
      {harness:'claude',profile:paid,label:'Metered',auto:false}
    ]))
    if(mode!=='manual')localStorage.setItem('canvas.provider-auto.v1',JSON.stringify([
      {harness:'codex',profile:work,tag:'c'.repeat(64)}
    ]))
    if(mode==='project')localStorage.setItem('canvas.main-tasks.v1',JSON.stringify([{
      id:'f'.repeat(32),name:'Demo site',goal:'Build an API and write documentation, then integrate changes.',refs:[]
    }]))
    const state=w.s={turns:[] as any[],checks:[] as string[],spent:mode!=='fresh',drift:false}
    const info=(usedPercent:number)=>({models:[{id:'gpt-5.4',default:true,efforts:['low','medium','high']}],windows:[{usedPercent,resetsAt:null,durationMins:300}]})
    w.__TAURI_INTERNALS__={async invoke(name:string,args:any){
      if(name==='snapshot')return {agents:[],spaces:[],relations:[],scanned:Date.now(),warning:null}
      if(name==='device_settings'&&mode==='defaults')return {
        values:{hideGrid:false,highContrast:false,models:{codex:'gpt-5.4',claude:'sonnet'}},
        versions:[{id:'synthetic',at:1,kind:'baseline'}],
      }
      if(name==='runtime_detect')return ['codex','claude','ollama']
      if(name==='connector_status')return {state:'signed-in',method:args.harness==='claude'?'subscription':'account'}
      if(name==='codex_routing_info')return info(state.spent?100:12)
      if(name==='account_check'){
        state.checks.push(args.profile)
        if(args.profile===paid)return {state:'signed-in',method:'api-key',info:null}
        if(args.profile==='default'&&args.harness==='claude')return {state:'signed-in',method:'subscription',info:null}
        return {state:'signed-in',method:'account',...(args.profile===work?{identity:'1'.repeat(64),autoBinding:'c'.repeat(64)}:{}),
          info:info(args.profile===work?(state.drift?100:20):(state.spent?100:12))}
      }
      if(name==='ollama_models')return ['qwen3-coder:30b']
      if(name==='runtime_turn'){
        const r=args.request
        state.turns.push(r)
        if(mode==='project'&&state.turns.length===2)state.drift=true
        return {text:'Received turn '+state.turns.length,model:r.model,effort:r.effort||null,input:33,output:15,cached:0,cacheWrite:null,costUsd:null}
      }
      throw Error('Unexpected IPC')
    }}
  },{work,paid,mode})
  await page.goto('/')
}
const code='Fix a sorting bug in a local fixture'
const chosen=(p:Page)=>p.locator('.tp-chosen').last()
async function planner(p:Page){
  await btn(p,'Settings').click()
  await btn(p,'Plan a task').click()
  await p.getByLabel('Task to plan').fill(code)
  await btn(p,'Check available models').click()
}
test('default quota selects only a consented same-provider profile, lost availability requires another review',async({page:p})=>{
  await setup(p)
  await planner(p)
  await expect(chosen(p)).toContainText('Studio · Default limit reached · 80% left')
  expect(await turns(p)).toHaveLength(0)
  await p.evaluate(()=>{(window as any).s.drift=true})
  await btn(p,'Start with Codex').click()
  await expect(p.getByText(/Availability changed/)).toBeVisible()
  expect(await turns(p)).toHaveLength(0)
  await expect(chosen(p)).toContainText('Claude Code')
  expect(await p.evaluate(()=>(window as any).s.checks)).not.toContain(paid)
})

test('a manual pin outside Auto is honored, never replaced when exhausted',async({page:p})=>{
  await setup(p,'manual')
  await planner(p)
  await expect(chosen(p)).toContainText('Claude Code')
  await p.getByLabel('Plan account').selectOption('codex:'+work)
  await btn(p,'Check available models').click()
  await expect(chosen(p)).toContainText('Studio · Pinned profile')
  await btn(p,'Start with Codex').click()
  await expect(p.getByText('Received turn 1',{exact:true})).toBeVisible()
  const [req]=await turns(p)
  expect(req.account).toEqual({profile:work,method:'account',identity:'1'.repeat(64)})
  expect(req.prompt).toBe(code)
  expect(JSON.stringify(req)).not.toContain('Studio')
  await p.getByLabel('Managed agent message').fill('Keep the draft')
  await p.evaluate(()=>{(window as any).s.drift=true})
  await btn(p,'Refresh account').click()
  await expect(p.locator('.runtime-composer')).toContainText('Codex limit reached')
  await expect(p.getByLabel('Managed agent message')).toHaveValue('Keep the draft')
  expect(await turns(p)).toHaveLength(1)
})

test('continue on another profile preserves the unsent draft, never forwards history and leaves an exact receipt',async({page:p})=>{
  await setup(p,'fresh')
  await planner(p)
  await btn(p,'Start with Codex').click()
  await expect(p.getByText('Received turn 1',{exact:true})).toBeVisible()
  const draft='Implement the second half of the function'
  await p.getByLabel('Managed agent message').fill(draft)
  await p.evaluate(()=>{(window as any).s.spent=true})
  await btn(p,'Refresh account').click()
  await expect(p.locator('.runtime-composer')).toContainText('Available backup · Studio')
  await btn(p,'Continue elsewhere').click()
  await expect(p.getByLabel('Task to plan')).toHaveValue(draft)
  await btn(p,'Check available models').click()
  await expect(chosen(p)).toContainText('Studio')
  expect(await turns(p)).toHaveLength(1)
  await btn(p,'Start with Codex').click()
  await expect(p.getByText('Received turn 2',{exact:true})).toBeVisible()
  const [first,second]=await turns(p)
  expect(first.account).toEqual({profile:'default',method:'account'})
  expect(second.account).toEqual({profile:work,method:'account',identity:'1'.repeat(64)})
  expect(second.history).toEqual([])
  expect(second.prompt).toBe(draft)
  expect(second.node).not.toBe(first.node)
  await btn(p,'Handoffs').click()
  await p.locator('.forward-history-summary').click()
  await expect(p.locator('.forward-history-state')).toHaveText('Replied')
  await expect(p.locator('.forward-history-route')).toContainText(first.node.slice(-8))
  await expect(p.locator('.forward-history-route')).toContainText(second.node.slice(-8))
})
test('manual API turns require a cost setting and renewed consent after any edit',async({page:p})=>{
  await setup(p)
  await btn(p,'Settings').click()
  await p.getByLabel('Harness',{exact:true}).selectOption('claude')
  await p.locator('.agent-profile summary').click()
  const automatic=p.getByLabel('Auto-select model and effort')
  await expect(automatic).toBeChecked()
  await automatic.uncheck()
  await p.getByLabel('Agent account').selectOption(paid)
  await btn(p,'Check profiles').click()
  const create=btn(p,'Create managed agent')
  await expect(create).toBeDisabled()
  const stop=p.getByLabel('Estimated spending stop per turn (USD)')
  await stop.fill('0.99')
  const approve=p.getByRole('checkbox',{name:/Allow paid API/})
  await approve.check()
  await expect(create).toBeEnabled()
  await stop.fill('1.03')
  await expect(approve).not.toBeChecked()
  await expect(create).toBeDisabled()
  await approve.check()
  await p.getByLabel('Model',{exact:true}).fill('sonnet')
  await expect(approve).not.toBeChecked()
  await approve.check()
  await p.getByLabel('Reasoning effort').selectOption('high')
  await expect(approve).not.toBeChecked()
  await approve.check()
  await create.click()
  await p.getByLabel('Managed agent message').fill('Only this text')
  await btn(p,'Start').click()
  await expect(p.getByText('Received turn 1',{exact:true})).toBeVisible()
  const [req]=await turns(p)
  expect(req.account).toEqual({profile:paid,method:'api-key',apiConsent:true,budgetCents:103})
  expect(req.effort).toBe('high')
  expect(JSON.stringify(req)).not.toMatch(/Metered|Studio/)
})

test('project assignment stays with reviewed accounts and holds a changed dependent route',async({page:p})=>{
  await setup(p,'project')
  await p.locator('.task-recommend').click()
  await btn(p,'Check models').click()
  await expect(p.locator('.pp-assignment > .pp-piece').first()).toContainText('Studio')
  await btn(p,'Assign 3 tasks').click()
  await expect(p.getByRole('region',{name:'Project results'})).toContainText('availability changed')
  const sent=await turns(p)
  expect(sent.map((r:any)=>r.account.profile).sort()).toEqual([work,'default'])
})

test('automatic setup refreshes approved providers and sends no prompts',async({page:p})=>{
  await setup(p,'auto')
  await expect.poll(()=>p.evaluate(()=>(window as any).s.checks)).toEqual(['default',work])
  expect(await turns(p)).toHaveLength(0)
})

test('new agents default to an approved account with local model preview and editable effort',async({page:p})=>{
  await setup(p)
  await btn(p,'Settings').click()
  await p.getByLabel('Harness',{exact:true}).selectOption('codex')
  await p.locator('.agent-profile summary').click()
  await expect(p.getByLabel('Agent account')).toHaveValue('auto')
  await expect(p.getByLabel('Auto-select model and effort')).toBeChecked()
  await btn(p,'Check profiles').click()
  await expect(p.locator('.agent-profile summary')).toContainText('Studio')
  await btn(p,'Create managed agent').click()
  await p.getByLabel('Managed agent message').fill(code)
  await p.getByLabel('Routing preference').selectOption('complex')
  expect(await turns(p)).toHaveLength(0)
  await btn(p,'Start').click()
  await expect(p.getByText('Received turn 1',{exact:true})).toBeVisible()
  const [req]=await turns(p)
  expect(req.account).toEqual({profile:work,method:'account',identity:'1'.repeat(64)})
  expect(req.model).toBe('gpt-5.4')
  expect(req.effort).toBe('high')
})

test('a saved model prefill never enrolls a metered profile or carries its spending approval to another selection',async({page:p})=>{
  await setup(p,'defaults')
  await expect(p.locator('.auto-shortcut')).toBeVisible()
  await btn(p,'Settings').click()
  const harness=p.getByLabel('Harness',{exact:true})
  await expect(harness).toHaveValue('codex')
  await expect(p.getByLabel('Model',{exact:true})).toHaveValue('gpt-5.4')
  await harness.selectOption('claude')
  await expect(p.getByLabel('Model',{exact:true})).toHaveValue('sonnet')
  expect(await p.evaluate(()=>(window as any).s.checks)).not.toContain(paid)
  await p.locator('.agent-profile summary').click()
  const account=p.getByLabel('Agent account')
  await expect(account).toHaveValue('auto')
  await account.selectOption(paid)
  await btn(p,'Check profiles').click()
  const approval=p.getByRole('checkbox',{name:/Allow paid API/})
  await expect(approval).not.toBeChecked()
  const create=btn(p,'Create managed agent')
  await expect(create).toBeDisabled()
  await p.getByLabel('Estimated spending stop per turn (USD)').fill('0.90')
  await expect(create).toBeDisabled()
  await approval.check()
  await expect(create).toBeEnabled()
  await harness.selectOption('codex')
  await harness.selectOption('claude')
  await p.locator('.agent-profile summary').click()
  await expect(account).toHaveValue('auto')
  await account.selectOption(paid)
  await expect(approval).not.toBeChecked()
  await expect(create).toBeDisabled()
  expect(await turns(p)).toHaveLength(0)
})
