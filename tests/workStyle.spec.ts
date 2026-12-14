import { test, expect, type Page } from '@playwright/test'
const key='canvas.assistant.memory.v1'
const privateText='I review pull requests. Private Willow project.'
const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const memory=(p:Page)=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)??'null'),key)
async function desktop(p:Page,mode='fresh'){
  await p.addInitScript(({key,mode})=>{
    // Exercise the portable desktop storage path on every host.
    Object.defineProperty(navigator,'userAgent',{value:'Canvas Linux'})
    const w=window as any
    w.isTauri=true
    w.trace=[]
    if(mode==='old'&&!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({
      memory:'Existing lesson',skills:[{id:'custom-one',name:'Old skill',instructions:'Stay.'}],history:[]
    }))
    if(mode==='off')localStorage.setItem('canvas.profile.v1','{"enabled":false}')
    if(mode==='denied'){
      const write=Storage.prototype.setItem
      Storage.prototype.setItem=function(k,v){if(k===key)throw new Error();return write.call(this,k,v)}
    }
    w.__TAURI_INTERNALS__={async invoke(name:string,args:any){
      w.trace.push([name,args])
      if(name==='snapshot')return {agents:[],spaces:[],relations:[],scanned:Date.now(),warning:null}
      if(name==='runtime_detect')return ['codex','claude','ollama']
      if(name==='ollama_models')return ['qwen3-coder:30b']
      if(name==='codex_routing_info')return {models:[{id:'gpt-5.4',default:true,efforts:['low','medium','high']}],windows:[]}
      if(name==='connector_status')return {state:'signed-in',method:'account'}
      if(name==='runtime_turn')return {text:'Approved synthetic response',model:'claude-sonnet-4-6',effort:'medium',input:45,output:20}
      if(name==='extension_inventory')return {items:[],sources:[]}
      if(name==='schedule_inventory')return {tasks:[],sources:[]}
      throw Error('Unexpected request')
    }}
  },{key,mode})
  await p.goto('/')
  await expect(p.locator('.setup-welcome')).toBeVisible()
}
async function setStyle(p:Page){
  await btn(p,'Set preferences').click()
  await p.locator('.ws-edit textarea').fill(privateText)
  await btn(p,'Lower cost').click()
  await btn(p,'Save to memory').click()
}
async function settings(p:Page){
  await btn(p,'Settings').click()
  await btn(p,'Canvas assistant').click()
  await btn(p,'Memory & skills').click()
  await p.locator('.ws-notes summary').click()
}

test('optional invitation, direct skip and discarding an unfinished answer never save or run a turn',async({page:p})=>{
  await desktop(p)
  await expect(p.locator('.ws-welcome')).toContainText('Optional')
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await btn(p,'Set preferences').click()
  await expect(btn(p,'Save to memory')).toBeDisabled()
  await p.locator('.ws-edit textarea').fill('private draft')
  await btn(p,'Skip').click()
  await expect(p.locator('.ws-welcome')).toHaveCount(0)
  await expect(btn(p,'Review setup')).toBeVisible()
  expect(await memory(p)).toBeNull()
  expect(await p.evaluate(()=>JSON.stringify((window as any).trace))).not.toMatch(/private draft|runtime_turn/)
  await p.reload()
  await expect(btn(p,'Settings')).toBeVisible()
  await expect(p.locator('.ws-welcome')).toHaveCount(0)
  await settings(p)
  await expect(p.locator('.ws-fields textarea')).toHaveValue('')
  await btn(p,'Faster replies').click()
  await btn(p,'Save changes').click()
  expect((await memory(p)).workStyle).toEqual({purpose:'',priority:'speed'})
})

test('first run preserves existing skills, applies clear priorities and sends only the reviewed task',async({page:p})=>{
  await desktop(p,'old')
  await setStyle(p)
  await expect(p.locator('.ws-welcome')).toContainText('Saved on this device')
  const saved=await memory(p)
  expect(saved.workStyle).toEqual({purpose:privateText,priority:'cost'})
  expect(saved.memory).toBe('Existing lesson')
  expect(saved.skills[0].name).toBe('Old skill')
  await p.locator('.ws-welcome button').click()
  await p.getByLabel('Task to plan').fill('Continue please')
  await expect(p.locator('.tp-memory')).toContainText('Code review')
  await expect(p.getByLabel('Planning priority')).toHaveValue('cost')
  await p.getByLabel('Task to plan').fill('Fix a crash')
  await expect(p.locator('.tp-memory')).not.toContainText('Code review')
  await p.getByLabel('Task to plan').fill('Continue please')
  await btn(p,'Check available models').click()
  await p.getByRole('button',{name:/^Start with Claude/}).click()
  await expect(p.getByText('Approved synthetic response',{exact:true})).toBeVisible()
  const wire=await p.evaluate(()=>(window as any).trace)
  expect(wire.filter(([name]:[string])=>name==='runtime_turn')).toHaveLength(1)
  expect(wire.find(([name]:[string])=>name==='runtime_turn')[1].request.prompt).toBe('Continue please')
  expect(JSON.stringify(wire)).not.toContain('Willow')
  expect(await p.evaluate(k=>JSON.stringify(Object.entries(localStorage).filter(([name])=>name!==k)),key)).not.toContain('Willow')
  expect(await p.evaluate(()=>localStorage.getItem('canvas.profile.v1'))).toBeNull()
  await p.reload()
  await settings(p)
  await expect(p.getByLabel('Personal memory')).toHaveValue('Existing lesson')
  await expect(p.locator('.ws-fields textarea')).toHaveValue(privateText)
  await btn(p,'Faster replies').click()
  await btn(p,'Save changes').click()
  await p.locator('summary').filter({hasText:'Revision history'}).click()
  await p.locator('.cm-revision summary').first().click()
  await p.locator('.cm-revision[open] button').first().click()
  expect((await memory(p)).workStyle.priority).toBe('cost')
  await btn(p,'Clear all memory & skills').click()
  await btn(p,'Confirm deletion').click()
  expect(await memory(p)).toBeNull()
})

test('a change outside the window invalidates an approved plan even when the old model stays available',async({page:p})=>{
  await desktop(p)
  await setStyle(p)
  await p.locator('.ws-welcome button').click()
  await p.getByLabel('Task to plan').fill('Continue')
  await btn(p,'Check available models').click()
  await p.evaluate(key=>localStorage.removeItem(key),key)
  await p.getByRole('button',{name:/^Start with Claude/}).click()
  await expect(p.locator('.task-plan')).toContainText('Planning preferences changed')
  expect(await p.evaluate(()=>JSON.stringify((window as any).trace))).not.toContain('runtime_turn')
  await expect(p.getByLabel('Planning priority')).toHaveValue('balanced')
})

test('write failure leaves a skippable draft and preference opt-out hides the question',async({page:p})=>{
  await desktop(p,'denied')
  await setStyle(p)
  await expect(p.locator('.ws-edit [role=alert]')).toBeVisible()
  expect(await memory(p)).toBeNull()
  await btn(p,'Skip').click()
  await expect(btn(p,'Review setup')).toBeVisible()
})

test('a prior opt-out is respected',async({page:p})=>{
  await desktop(p,'off')
  await expect(p.locator('.ws-welcome')).toHaveCount(0)
  expect(await memory(p)).toBeNull()
})

test('Chinese preview accepts a description alone, or skips without blocking the canvas',async({browser})=>{
  const p=await browser.newPage({locale:'zh-CN',viewport:{width:970,height:640}})
  try{
    await p.goto('/#welcome')
    await expect(p.locator('.ws-welcome')).toContainText('可选')
    await btn(p,'跳过').click()
    await expect(p.locator('.ws-welcome')).toHaveCount(0)
    await p.reload()
    await btn(p,'设置偏好').click()
    await p.locator('.ws-edit textarea').fill('主要做数据分析和日报')
    await expect(p.locator('.ws-hint')).toContainText('分析')
    await btn(p,'保存到记忆').click()
    await btn(p,'规划任务').click()
    await p.getByLabel('Task to plan').fill('继续')
    await expect(p.locator('.tp-memory')).toContainText('Analysis')
    await expect(p.getByLabel('Planning priority')).toHaveValue('balanced')
    expect(await memory(p)).toBeNull()
  }finally{await p.close()}
})

test('Next up reads the same local purpose and respects an explicit task choice',async({page:p})=>{
  await p.goto('/#welcome')
  await setStyle(p)
  await btn(p,'Next up').click()
  const panel=p.getByRole('dialog',{name:'Next up'})
  await p.getByRole('button',{name:'Prepare assignment'}).click()
  await panel.getByLabel('Assignment message').fill('Continue')
  await expect(panel.locator('.tp-memory')).toContainText('Code review')
  await expect(panel.getByLabel('Planning priority')).toHaveValue('cost')
  await panel.getByLabel('Task type').selectOption('debug')
  await expect(panel.locator('.tp-memory')).not.toContainText('Code review')
  await expect(panel.getByLabel('Assignment message')).toHaveValue('Continue')
  await expect(panel.getByRole('button',{name:'Assign to new agent'})).toBeEnabled()
})

test('rated plans update a separate summary without rewriting the saved answer',async({page:p})=>{
  await desktop(p)
  await setStyle(p)
  await p.evaluate(()=>{
    const sample={input:45,output:20,costUsd:null,estimate:null,model:'gpt-5.4',reported:true,
      effort:'medium',seconds:4,category:'chat',outcome:'replied',harness:'codex',check:'accepted',
      plan:{task:'debug',preferred:'codex',selected:'codex',priority:'speed',reason:'primary'}}
    localStorage.setItem('canvas.insights.v1',JSON.stringify({enabled:true,rows:[sample,sample,sample]}))
  })
  await p.reload()
  await settings(p)
  await expect(p.locator('.ws-history')).toContainText('3 of 3')
  await expect(p.locator('.ws-history')).toContainText('Debugging')
  await btn(p,'Use Faster replies in draft').click()
  await expect(btn(p,'Faster replies')).toHaveAttribute('aria-pressed','true')
  expect((await memory(p)).workStyle.priority).toBe('cost')
  await btn(p,'Discard').click()
  await btn(p,'Model insights').click()
  await btn(p,'Clear saved data').click()
  await btn(p,'Memory & skills').click()
  await p.locator('.ws-notes summary').click()
  await expect(p.locator('.ws-history')).toHaveCount(0)
  await expect(p.locator('.ws-fields textarea')).toHaveValue(privateText)
})
