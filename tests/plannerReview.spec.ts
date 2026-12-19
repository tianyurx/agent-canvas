import { test, expect, type Page } from '@playwright/test'

const panel=(p:Page)=>p.locator('.next-dialog')
const button=(p:Page,name:string)=>panel(p).getByRole('button',{name,exact:true})
const state=(p:Page)=>p.evaluate(()=>(window as any).turns as any[])
const share=(p:Page)=>panel(p).locator('.pp-transfer')
const first=(p:Page)=>panel(p).locator('.pp-consent button.pp-primary')
const approve=(p:Page)=>share(p).locator('input[type=checkbox]')
const send=(p:Page)=>share(p).locator('button.pp-primary')

async function prepare(p:Page,base:string,zh=false){
  const l=(en:string,cn:string)=>zh?cn:en
  await p.route('**/*',r=>new URL(r.request().url()).origin===new URL(base).origin?r.continue():r.abort())
  await p.addInitScript(zh=>{
    Object.defineProperty(navigator,'language',{value:zh?'zh-CN':'en-US'})
    localStorage.setItem('canvas.auto-setup.v1','off')
    const w=window as any
    w.isTauri=true
    w.turns=[]
    w.claude='a'.repeat(64)
    w.codex='b'.repeat(64)
    w.models=['sim-default','sim-design','sim-pseudocode','sim-tests']
    w.__TAURI_INTERNALS__={async invoke(name:string,args:any){
      if(name==='snapshot')return {spaces:[],agents:[],scanned:Date.now(),relations:[],warning:null}
      if(name==='task_record')return 'f'.repeat(40)
      if(name==='runtime_detect')return ['claude','codex']
      if(name==='connector_status')return {method:args.harness==='claude'?'subscription':'account',
        state:'signed-in',at:Date.now(),identity:w[args.harness]}
      if(name==='codex_routing_info')return {identity:w.codex,models:w.models.map((id:string,i:number)=>({id,default:i===0,efforts:['low','medium','high']})),
        windows:[{usedPercent:w.used??12,durationMins:300,resetsAt:w.expired?1:Math.floor(Date.now()/1000)+4800}]}
      if(name==='runtime_turn'){
        const request=args.request
        w.turns.push(request)
        const n=w.turns.length
        if(n===w.fail)throw {delivery:'not_sent',message:'Simulated failure'}
        if(w.changeDuring&&n===2)w.models=w.models.slice(0,3)
        const answers=zh?['模拟计划 · 满 50 减 5，检查重复使用。','方案 · 先算商品小计，再加运费。','草稿 · 每次均从原始小计计算。','预计结果 · 53、49、50，未执行。','模拟复核 · 缺少实际输出。']:
          ['Test plan · check the threshold and two clicks.','Design draft · exclude shipping.','Pseudocode draft · use original cents.','Predictions · 53, 49, 50. Not executed.','Simulated review · missing actual output.']
        return {text:n===w.blank?' ':n===w.private?'DB_PASSWORD=DEMO':answers[n-1],model:w.swap===n?'unexpected':request.model,
          effort:null,input:5,output:11,cached:0,costUsd:null,cacheWrite:null}
      }
      throw Error('Unexpected IPC')
    }}
  },zh)
  await p.goto('/')
  await p.locator('.nu-shortcut').click()
  await button(p,l('Team library','团队模板库')).click()
  await button(p,l('Examples','官方示例')).click()
  await panel(p).locator('.exchange-grid button').filter({hasText:'Opus'}).click()
  await expect(panel(p).getByRole('checkbox')).toBeChecked()
  await button(p,l('Open editable copy','打开可编辑副本')).click()
  await button(p,l('New task from team','用模板新建任务')).click()
  await button(p,l('Create and review','创建并检查')).click()
  await button(p,l('Check models','检查模型')).click()
  const selectors=panel(p).locator('.pp-route-grid select')
  await expect(selectors).toHaveCount(4)
  await expect(first(p)).toBeDisabled()
  for(const [i,id] of ['claude|opus|','codex|sim-design|medium','codex|sim-pseudocode|medium','codex|sim-tests|medium'].entries()){
    await expect(selectors.nth(i).locator('option[value="'+id+'"]')).toHaveCount(1)
    await selectors.nth(i).selectOption(id)
  }
  await expect(first(p)).toBeDisabled()
  await panel(p).locator('.pp-consent input[type=checkbox]').check()
  await expect(first(p)).toBeEnabled()
  expect(await state(p)).toHaveLength(0)
}

async function plan(p:Page){
  await first(p).click()
  await expect(share(p).locator(':scope > div')).toHaveCount(3)
  expect(await state(p)).toHaveLength(1)
  await expect(send(p)).toBeDisabled()
  await approve(p).check()
}
async function workers(p:Page){
  await send(p).click()
  await expect(share(p).locator(':scope > div')).toHaveCount(1)
  expect(await state(p)).toHaveLength(4)
  await expect(send(p)).toBeDisabled()
  await approve(p).check()
}

for(const zh of [false,true])test('model pins, reviewed fan-out, exact receipts and same-node return '+(zh?'zh-CN':'en'),async({page:p,baseURL},info)=>{
  await prepare(p,baseURL!,zh)
  const lang=zh?'zh-CN':'en'
  await panel(p).locator('.pp-route-grid').evaluate(el=>el.scrollIntoView({block:'center'}))
  await p.screenshot({path:info.outputPath('models-'+lang+'.png')})
  await plan(p)
  const messages=await share(p).locator('pre').allTextContents()
  await p.screenshot({path:info.outputPath('dispatch-'+lang+'.png')})
  await workers(p)
  const preview=await share(p).locator('pre').textContent()
  for(const text of zh?['方案 ·','草稿 ·','预计结果 ·']:['Design draft','Pseudocode draft','Predictions'])expect(preview).toContain(text)
  await p.screenshot({path:info.outputPath('return-'+lang+'.png')})
  await send(p).click()
  const verdict=panel(p).locator('.pp-verdict')
  await expect(verdict).toHaveAttribute('data-state','replied')
  await verdict.evaluate(el=>el.scrollIntoView({block:'end'}))
  await p.screenshot({path:info.outputPath('review-'+lang+'.png')})
  const calls=await state(p)
  expect(calls.map(r=>r.model)).toEqual(['opus','sim-design','sim-pseudocode','sim-tests','opus'])
  expect(calls.map(r=>r.node)).toHaveLength(5)
  expect(new Set(calls.map(r=>r.node)).size).toBe(4)
  expect(new Set(calls.map(r=>r.token)).size).toBe(5)
  expect(calls[0].node).toBe(calls[4].node)
  expect(calls[0].account).toEqual(calls[4].account)
  for(const [i,r] of calls.entries()){
    expect(r.account.identity).toBe((i===0||i===4?'a':'b').repeat(64))
    expect(r.history).toEqual([])
    expect(r.prompt).not.toContain(r.account.identity)
    if(i>0&&i<4)expect(r.prompt).toBe(messages[i-1])
  }
  expect(calls[4].prompt).toBe(preview)
  await expect(panel(p).locator('.pp-proof')).toHaveCount(5)
  await expect(panel(p).locator('.pp-history')).toContainText('Project receipts · 5')
  await expect(panel(p).locator('.pp-feedback [aria-pressed=true]')).toHaveCount(0)
  await expect(share(p)).toHaveCount(0)
})


for(const mode of ['identity','catalog','quota','expiry','project','rules','stop','between','missing','failed','mismatch','returnAccount','returnFailure']){
  test('hold before the next transfer · '+mode,async({page:p,baseURL})=>{
    await prepare(p,baseURL!)
    await plan(p)
    if(mode.startsWith('return'))await workers(p)
    await p.evaluate(mode=>{
      const w=window as any
      if(mode==='identity')w.codex='c'.repeat(64)
      if(mode==='catalog')w.models.splice(1,1)
      if(mode==='quota')w.used=100
      if(mode==='expiry')w.expired=true
      if(mode==='project'){
        const k='canvas.main-tasks.v1',list=JSON.parse(localStorage.getItem(k)!)
        list[0].goal='Unrelated change'
        localStorage.setItem(k,JSON.stringify(list))
      }
      if(mode==='rules')localStorage.setItem('canvas.project-models.v1',JSON.stringify([{repository:'project:fake',allow:[]}]))
      if(mode==='between')w.changeDuring=true
      if(mode==='missing')w.blank=2
      if(mode==='failed')w.fail=2
      if(mode==='mismatch')w.swap=2
      if(mode==='returnAccount')w.claude='d'.repeat(64)
      if(mode==='returnFailure')w.fail=5
    },mode)
    if(mode==='stop')await button(p,'Stop plan').click()
    else await send(p).click()
    await expect(panel(p).locator('.pp-run strong[role=status]')).toHaveText('Review interrupted work')
    await expect(share(p)).toHaveCount(0)
    const count=mode==='returnFailure'?5:mode==='returnAccount'?4:['between','missing','failed','mismatch'].includes(mode)?3:1
    expect(await state(p)).toHaveLength(count)
    await expect(button(p,'Accept all replies')).toHaveCount(0)
    await expect(panel(p).locator('.pp-feedback')).toHaveCount(0)
  })
}

test('private worker text requires an edited summary and a new confirmation',async({page:p,baseURL})=>{
  await prepare(p,baseURL!)
  await plan(p)
  await p.evaluate(()=>{(window as any).private=3})
  await workers(p)
  await expect(send(p)).toBeDisabled()
  await expect(share(p).getByRole('alert')).toContainText('private')
  await share(p).locator('.pp-summaries summary').click()
  await share(p).getByLabel('Share from step 3').selectOption('summary')
  const field=share(p).getByLabel('Summary from step 3',{exact:true})
  await field.fill('No sensitive details')
  await expect(approve(p)).not.toBeChecked()
  await approve(p).check()
  await field.fill('Clean summary')
  await expect(send(p)).toBeDisabled()
  await approve(p).check()
  await send(p).evaluate(e=>{(e as HTMLElement).click();(e as HTMLElement).click()})
  await expect(panel(p).locator('.pp-verdict')).toHaveAttribute('data-state','replied')
  const calls=await state(p)
  expect(calls).toHaveLength(5)
  expect(calls[4].prompt).toContain('Clean summary')
  expect(JSON.stringify(calls)).not.toContain('DB_PASSWORD=DEMO')
  expect(await p.evaluate(()=>JSON.stringify(localStorage))).not.toContain('DB_PASSWORD=DEMO')
})

test('no silent fallback with a missing marker before the first call',async({page:p,baseURL})=>{
  await prepare(p,baseURL!)
  await p.evaluate(()=>{(window as any).claude=undefined})
  await first(p).click()
  await expect(panel(p).locator('.pp-run strong[role=status]')).toHaveText('Review interrupted work')
  expect(await state(p)).toHaveLength(0)
})

test('locked team retains both approval gates and the verified original reviewer',async({page:p,baseURL})=>{
  await prepare(p,baseURL!)
  await button(p,'Lock & schedule').click()
  const dialog=p.locator('.tr-dialog')
  const click=(name:string)=>dialog.getByRole('button',{name,exact:true}).click()
  await click('Save locked version')
  await click('Run once')
  await click('Check models and accounts')
  await dialog.getByRole('checkbox').check()
  await click('Start this run')
  await click('View run')
  await expect(share(p).locator(':scope > div')).toHaveCount(3)
  expect(await state(p)).toHaveLength(1)
  await expect(send(p)).toBeDisabled()
  await approve(p).check()
  await workers(p)
  await send(p).click()
  await expect(panel(p).locator('.pp-verdict')).toHaveAttribute('data-state','replied')
  const calls=await state(p)
  expect(calls.map(r=>r.model)).toEqual(['opus','sim-design','sim-pseudocode','sim-tests','opus'])
  expect(calls[0].node).toBe(calls[4].node)
})
