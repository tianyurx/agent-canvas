import { test, expect, type Page } from '@playwright/test'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const harness=(p:Page)=>p.getByLabel('Harness',{exact:true})
const create=(p:Page)=>button(p,'Create managed agent')
const input=(p:Page)=>p.getByLabel('Managed agent message')
async function open(p:Page){
  await p.setViewportSize({width:970,height:640})
  await p.goto('/')
  await button(p,'Settings').click()
}
async function native(p:Page,delayed=false){
  await p.addInitScript(delay=>{
    const calls:any[]=[]
    Object.assign(window,{isTauri:true,clientCalls:calls,__TAURI_INTERNALS__:{async invoke(cmd:string,args:any){
      if(cmd==='snapshot')return {spaces:[],agents:[],relations:[],scanned:Date.now(),warning:null}
      if(cmd==='runtime_detect')return ['qwen','kimi','muse','ollama','antigravity']
      if(cmd==='runtime_acp_models'){
        calls.push(args)
        if(args.harness==='kimi')throw Error('synthetic private provider failure')
        if(delay)await new Promise<void>(resolve=>window.addEventListener('finish-models',()=>resolve(),{once:true}))
        return {configId:'active-model',current:'general(openai)',models:['general(openai)','qwen-coder(openai)','other-coder(remote)']}
      }
      if(cmd==='runtime_turn'){calls.push(args.request);return {text:'fixture answer',model:null}}
      throw Error('unsupported')
    }}})
  },delayed)
  await open(p)
}
const calls=(p:Page)=>p.evaluate(()=>(window as any).clientCalls)
test('Qwen needs a requested empty session, shows the suggestion, permits override and pins the first choice',async({page:p})=>{
  await native(p)
  await harness(p).selectOption('qwen')
  await expect(button(p,'Suggest a model')).toBeVisible()
  expect(await calls(p)).toEqual([])
  await button(p,'Suggest a model').click()
  await expect(p.getByText(/2 models available/)).toBeVisible()
  await create(p).click()
  await input(p).fill('帮我修复一个报错')
  const picker=p.getByLabel('Suggested model override')
  await expect(p.locator('.route-choice span')).toContainText('qwen-coder(openai)')
  await expect(picker.locator('option')).toHaveCount(3)
  await picker.selectOption('general(openai)')
  expect(await calls(p)).toEqual([{harness:'qwen'}])
  await button(p,'Start').click()
  await expect(p.locator('.route-choice span')).toContainText('Pinned · general(openai)')
  await expect(picker).toHaveCount(0)
  await expect(button(p,'Send')).toBeDisabled()
  expect((await calls(p))[1]).toMatchObject({harness:'qwen',model:'general(openai)',modelConfigId:'active-model',effort:'',prompt:'帮我修复一个报错'})
})
test('a failed catalog never uses a default until the user returns to original settings',async({page:p})=>{
  await native(p)
  await harness(p).selectOption('kimi')
  await button(p,'Suggest a model').click()
  await expect(p.getByText(/No verified model list/)).toBeVisible()
  await expect(create(p)).toBeDisabled()
  await expect(p.locator('body')).not.toContainText('synthetic private')
  await button(p,'Use original settings').click()
  await expect(create(p)).toBeEnabled()
  expect(await calls(p)).toEqual([{harness:'kimi'}])
})
test('switching clients drops an in-flight catalog and preserves manual model entry',async({page:p})=>{
  await native(p,true)
  await harness(p).selectOption('qwen')
  await button(p,'Suggest a model').click()
  await expect(create(p)).toBeDisabled()
  await harness(p).selectOption('muse')
  await p.evaluate(()=>window.dispatchEvent(new Event('finish-models')))
  await p.getByLabel('Model',{exact:true}).fill('manual')
  await create(p).click()
  await input(p).fill('Debug a failure')
  await expect(p.getByLabel('Suggested model override')).toHaveCount(0)
  await button(p,'Start').click()
  await expect.poll(async()=> (await calls(p)).length).toBe(2)
  expect((await calls(p))[1]).toMatchObject({harness:'muse',model:'manual'})
  expect((await calls(p))[1]).not.toHaveProperty('modelConfigId')
})
test('Ollama works without an account, previews on typing and never claims an effort setting',async({page:p})=>{
  await open(p)
  await harness(p).selectOption('ollama')
  await button(p,'Suggest a model').click()
  await create(p).click()
  await input(p).fill('Review this patch')
  await expect(p.locator('.route-choice')).toContainText('qwen3-coder:30b')
  await expect(p.locator('.route-choice')).not.toContainText('effort')
  await button(p,'Start').click()
  await expect(p.locator('.route-choice')).toContainText('Pinned · qwen3-coder:30b')
})
