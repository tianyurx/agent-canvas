import { test, expect, type Page } from '@playwright/test'

test.use({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'})
const ids=[1,2,3].map(n=>'s:'+String(n).repeat(8)+'-1111-4111-8111-111111111111')
const space=(page:Page,n:number)=>page.locator('.react-flow__node[data-id="space:w'+n+'"]').press('Enter')
const agent=(page:Page,n:number)=>page.locator('.react-flow__node[data-id="agent:'+ids[n]+'"]').press('Enter')
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const calls=(page:Page)=>page.evaluate(()=>(window as any).sent)
async function desktop(page:Page){
  await page.addInitScript(ids=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const spaces=ids.map((_,i)=>({id:'w'+i,source:'conductor',name:'Studio',project:'Design',repository:i===2?'project:blue':'project:red',
      branch:['design','api','web'][i],created:100+i}))
    const agents=ids.map((id,i)=>({id,space:spaces[i].id,provider:'claude',kind:'session',title:'Team '+i,model:'example',
      sid:id.slice(2),parent:null,status:'idle',history:false,linked:true,total:null,context:null,updated:12345,routeRevision:String(i+1).repeat(64)}))
    const w=window as any
    Object.assign(w,{spaces,agents,isTauri:true,sent:[],plan:'Team plan\nBuild an accessible menu.',__TAURI_INTERNALS__:{
      async invoke(command:string,args:any){
        if(command==='snapshot')return structuredClone({spaces,agents,relations:[],scanned:Date.now(),warning:null})
        if(command==='pending_questions'||command==='artifact_sources')return []
        if(command==='runtime_detect')return ['claude','codex','ollama']
        if(command==='detail')return {source:'conductor',before:null,warning:null,events:[
          {kind:'user',text:'Test the dialog.',at:10},{kind:'assistant',text:'Dialog tested.',at:11}]}
        if(command==='conductor_access')return true
        if(command==='workspace_plan')return w.plan
        if(['runtime_turn','conductor_send','session_message','prepare_handoff','handoff','codex_continue_send'].includes(command)){
          w.sent.push({command,args})
          if(command==='conductor_send')return {state:w.uncertain===args.id?'unconfirmed':'posted'}
          return {text:'Done'}
        }
        throw Error('Unexpected command '+command)
      }
    }})
    if(sessionStorage.plan){w.plan=sessionStorage.plan;spaces[2].branch='moved'}
  },ids)
  await page.goto('/')
  await page.emulateMedia({reducedMotion:'reduce'})
}

test('private workspace notes survive reload, stay separate and require a new selection on every handoff',async({page:p},info)=>{
  await desktop(p)
  await space(p,0)
  await button(p,'Notes').click()
  await p.getByRole('textbox',{name:'Decisions',exact:true}).fill('Private decision')
  await p.getByLabel('To do',{exact:true}).fill('Share this one')
  await p.getByLabel('To verify',{exact:true}).fill('Internal only')
  await button(p,'Save notes').click()
  await p.reload()
  await expect(p.locator('.ss-row .ws-mark')).toHaveCount(1)
  await space(p,1)
  await button(p,'Notes').click()
  await expect(p.getByRole('textbox',{name:'Decisions',exact:true})).toHaveValue('')
  await p.locator('.ws-dialog').getByText('Cancel',{exact:true}).click()
  await space(p,0)
  await button(p,'Notes').click()
  await expect(p.getByRole('textbox',{name:'Decisions',exact:true})).toHaveValue('Private decision')
  await p.screenshot({path:info.outputPath('notes.png')})
  await p.keyboard.press('Escape')
  const open=async()=>{
    await agent(p,0)
    await p.locator('.nh-trigger').click()
    await agent(p,1)
    await p.locator('.nh-files summary').filter({hasText:'Workspace notes'}).click()
    await expect(p.getByRole('checkbox',{name:/To do/})).not.toBeChecked()
  }
  await open()
  await p.getByRole('checkbox',{name:/To do/}).check()
  await button(p,'Preview full message').click()
  await expect(p.locator('.nh-review pre')).toContainText('Share this one')
  await expect(p.locator('.nh-review pre')).not.toContainText('Private decision')
  await p.keyboard.press('Escape')
  await open()
  await button(p,'Preview full message').click()
  await expect(p.locator('.nh-review pre')).not.toContainText('Share this one')
  expect(await calls(p)).toEqual([])
})

const plan=async(p:Page)=>{
  await space(p,0)
  await button(p,'Share plan').click()
  await button(p,'Load plan.md').click()
  for(const row of await p.locator('.ws-destination input').all())await row.check()
  await button(p,'Review deliveries').click()
  await expect(p.locator('.ws-delivery')).toHaveCount(2)
}
test('a plan is reviewed per branch, pinned to the file, and delivered once even after lost receipts',async({page:p},info)=>{
  await desktop(p)
  await plan(p)
  const confirm=button(p,'Confirm and send')
  await p.evaluate(()=>{(window as any).plan+='\nCheck contrast.'})
  await confirm.click()
  await expect(p.getByRole('alert')).toContainText('plan.md changed')
  expect(await calls(p)).toEqual([])
  await p.keyboard.press('Escape')
  await plan(p)
  await p.evaluate(()=>{(window as any).spaces[2].branch='moved'})
  await confirm.click()
  await expect(p.getByRole('alert')).toContainText('branch')
  expect(await calls(p)).toEqual([])
  await p.keyboard.press('Escape')
  await plan(p)
  await expect(p.locator('.ws-delivery small').nth(1)).toContainText('moved')
  const payload=await p.locator('.ws-delivery pre').allTextContents()
  expect(payload).toEqual(Array(2).fill('Shared execution plan\n\nTeam plan\nBuild an accessible menu.\nCheck contrast.'))
  await p.screenshot({path:info.outputPath('plan.png')})
  await p.evaluate(id=>{(window as any).uncertain=id},ids[2])
  await confirm.click()
  await expect(p.locator('.ws-delivery output').first()).toContainText('Posted')
  await expect(p.locator('.ws-delivery output').last()).toContainText('Unconfirmed')
  await expect(confirm).toBeDisabled()
  expect((await calls(p)).map((c:any)=>[c.args.id,c.args.text])).toEqual(ids.slice(1).map((id,i)=>[id,payload[i]]))
  await p.evaluate(()=>{sessionStorage.plan=(window as any).plan})
  await p.reload()
  await plan(p)
  await confirm.click()
  await expect(p.locator('.ws-delivery output').first()).toContainText('skipped')
  await expect(p.locator('.ws-delivery output').last()).toContainText('Unconfirmed')
  expect(await calls(p)).toEqual([])
})

test('workspace notes survive a browser process restart',async({browserName,playwright},info)=>{
  const path=info.outputPath('profile')
  for(const initial of [true,false]){
    const ctx=await playwright[browserName].launchPersistentContext(path,{executablePath:process.env['CANVAS_'+browserName.toUpperCase()],
      userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',baseURL:info.project.use.baseURL})
    try{
      const p=await ctx.newPage()
      await desktop(p)
      await space(p,0)
      await button(p,'Notes').click()
      const field=p.getByRole('textbox',{name:'Decisions',exact:true})
      if(initial){await field.fill('Survives restart');await button(p,'Save notes').click()}
      else await expect(field).toHaveValue('Survives restart')
      expect(await calls(p)).toEqual([])
    }finally{await ctx.close()}
  }
})

test('project restrictions cover analysis, direct messages, plan delivery and node handoffs without losing drafts',async({page:p},info)=>{
  await desktop(p)
  await space(p,0)
  await button(p,'Model rules').click()
  const enabled=p.getByLabel('Restrict all workspaces in this project')
  await enabled.check()
  await p.getByLabel('Provider',{exact:true}).selectOption('ollama')
  await p.getByLabel('Model ID',{exact:true}).fill('local:1')
  await button(p,'Allow').click()
  await p.screenshot({path:info.outputPath('rules.png')})
  await button(p,'Save rules').click()
  await expect(p.locator('.ws-dialog')).toHaveCount(0)
  await p.reload()
  await space(p,2)
  await expect(button(p,'Model rules')).toBeVisible()
  await space(p,1)
  await expect(button(p,'Models restricted')).toBeVisible()
  const box=p.locator('.scope-chat textarea')
  await box.fill('Test restricted project')
  await button(p,'Plan').click()
  await expect(p.locator('.scope-chat [role=alert]')).toContainText('Project rules')
  await expect(box).toHaveValue('Test restricted project')
  await agent(p,1)
  const draft=p.locator('.conductor-compose textarea')
  await draft.fill('Keep this draft')
  await button(p,'Send').click()
  await expect(p.locator('.conductor-compose')).toContainText('Project rules')
  await expect(draft).toHaveValue('Keep this draft')
  await draft.fill('')
  await p.locator('.nh-trigger').click()
  await agent(p,2)
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.nh-review')).toContainText('Project rules')
  await p.keyboard.press('Escape')
  await plan(p)
  await button(p,'Confirm and send').click()
  await expect(p.locator('.ws-dialog')).toContainText('Project rules')
  await expect(p.locator('.ws-delivery pre').first()).toContainText('Team plan')
  expect(await calls(p)).toEqual([])
  await p.keyboard.press('Escape')
  await button(p,'Models restricted').click()
  await enabled.uncheck()
  await button(p,'Save rules').click()
  await expect(p.locator('.ws-dialog')).toHaveCount(0)
  await plan(p)
  await button(p,'Confirm and send').click()
  await expect(p.locator('.ws-delivery output').last()).toContainText('Posted')
  expect((await calls(p)).length).toBe(2)
})

test('a changed recipient cannot receive the reviewed excerpt, a restricted destination cannot prevent another permitted delivery',async({page:p})=>{
  await desktop(p)
  await space(p,0)
  await button(p,'Share plan').click()
  await p.locator('.ws-plan textarea').fill('Only this excerpt')
  for(const row of await p.locator('.ws-destination input').all())await row.check()
  await button(p,'Review deliveries').click()
  await p.evaluate(()=>{(window as any).agents[2].routeRevision='e'.repeat(64)})
  await button(p,'Confirm and send').click()
  await expect(p.locator('.ws-dialog [role=alert]')).toContainText('recipient changed')
  expect(await calls(p)).toEqual([])
  await button(p,'Edit recipients or plan').click()
  await expect(p.locator('.ws-plan textarea')).toHaveValue('Only this excerpt')
  for(const row of await p.locator('.ws-destination input').all())await row.check()
  await button(p,'Review deliveries').click()
  await p.evaluate(()=>localStorage.setItem('canvas.project-models.v1',JSON.stringify([{repository:'project:blue',allow:[]}])))
  await button(p,'Confirm and send').click()
  await expect(p.locator('.ws-delivery output').first()).toContainText('Posted')
  await expect(p.locator('.ws-delivery output').last()).toContainText('Blocked')
  const sent=await calls(p)
  expect(sent).toHaveLength(1)
  expect(sent[0].args).toMatchObject({id:ids[1],text:'Shared execution plan\n\nOnly this excerpt'})
})

test('Chinese workspace tools allow only the chosen local model and keep private notes out of prompts',async({page:p},info)=>{
  await p.addInitScript(()=>{
    Object.defineProperty(navigator,'language',{value:'zh-CN'})
    localStorage.setItem('canvas.project-models.v1',JSON.stringify([{repository:'project:red',allow:[{provider:'ollama',model:'local:1'}]}]))
  })
  await desktop(p)
  await space(p,0)
  await button(p,'便签').click()
  await p.locator('.ws-dialog textarea').first().fill('不传给模型的决定')
  await button(p,'保存便签').click()
  await expect(button(p,'共享计划')).toBeVisible()
  await expect(button(p,'已限制模型')).toBeVisible()
  const panel=p.locator('.scope-chat')
  await panel.locator('.scope-route').click()
  await panel.getByLabel('Planning model',{exact:true}).selectOption('ollama')
  await panel.getByLabel('Planning model ID').fill('local:2')
  await panel.locator('textarea').fill('规划测试')
  await button(p,'分析').click()
  await expect(panel.getByRole('alert')).toContainText('项目限制')
  expect(await calls(p)).toHaveLength(0)
  await p.screenshot({path:info.outputPath('zh.png')})
  await panel.locator('.scope-route').click()
  await panel.getByLabel('Planning model ID').fill('local:1')
  await button(p,'分析').click()
  await expect.poll(async()=> (await calls(p)).length).toBe(1)
  const sent=await calls(p)
  expect(sent[0].args.request).toMatchObject({harness:'ollama',model:'local:1'})
  expect(JSON.stringify(sent)).not.toContain('不传给模型的决定')
})

test('a file change between two dispatches keeps the first receipt and stops before the second',async({page:p})=>{
  await desktop(p)
  await plan(p)
  await p.evaluate(()=>{
    const w=window as any,api=w.__TAURI_INTERNALS__,call=api.invoke
    api.invoke=async(name:string,args:any)=>{
      const out=await call(name,args)
      if(name==='conductor_send')w.plan='Changed mid-batch'
      return out
    }
  })
  await button(p,'Confirm and send').click()
  await expect(p.getByRole('alert')).toContainText('plan.md changed')
  await expect(p.locator('.ws-delivery output').first()).toHaveText('Posted')
  await expect(p.locator('.ws-delivery output').last()).toHaveText('Not sent')
  expect(await calls(p)).toHaveLength(1)
})
test('two windows confirming the same plan race for one receipt per destination',async({page:p,context})=>{
  const second=await context.newPage()
  await Promise.all([desktop(p),desktop(second)])
  await Promise.all([plan(p),plan(second)])
  await Promise.all([button(p,'Confirm and send').click(),button(second,'Confirm and send').click()])
  for(const tab of [p,second]){
    await expect(button(tab,'Edit recipients or plan')).toBeEnabled()
    await expect(tab.getByRole('alert')).toHaveCount(0)
  }
  const results=await Promise.all([p,second].map(tab=>tab.locator('.ws-delivery output').allTextContents()))
  for(const i of [0,1]){
    const statuses=results.map(pair=>pair[i])
    expect(statuses.filter(status=>status==='Posted')).toHaveLength(1)
    expect(statuses.filter(status=>/skipped|Unconfirmed/.test(status))).toHaveLength(1)
  }
  const deliveries=[...await calls(p),...await calls(second)]
  expect(deliveries.map(d=>d.args.id).sort()).toEqual(ids.slice(1))
})
test('unavailable plan receipt storage leaves both chats unsent',async({page:p})=>{
  await desktop(p);await plan(p)
  await p.evaluate(()=>{
    IDBObjectStore.prototype.put=function(){throw Error('Fixture storage full')}
  })
  await button(p,'Confirm and send').click()
  await expect(p.getByRole('alert')).toContainText('Fixture storage full')
  expect(await calls(p)).toHaveLength(0)
})

test('receipt write failure after a post retains the claim across reloads',async({page:p})=>{
  await desktop(p);await plan(p)
  await p.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,key){
      if(value==='sent')throw Error('No space for final receipt')
      return put.call(this,value,key)
    }
  })
  await button(p,'Confirm and send').click()
  await expect(p.locator('.ws-delivery output')).toHaveText([/Unconfirmed/,/Unconfirmed/])
  expect(await calls(p)).toHaveLength(2)
  await p.reload();await plan(p)
  await button(p,'Confirm and send').click()
  await expect(p.locator('.ws-delivery output')).toHaveText([/Unconfirmed/,/Unconfirmed/])
  expect(await calls(p)).toHaveLength(0)
})

test('changing a checked note stops the handoff, then only a newly approved section reaches B',async({page:p})=>{
  await desktop(p)
  await space(p,0)
  await button(p,'Notes').click()
  await p.getByLabel('Decisions',{exact:true}).fill('Do not include')
  await p.getByLabel('To do',{exact:true}).fill('Initial to-do')
  await button(p,'Save notes').click()
  const review=async()=>{
    await agent(p,0)
    await p.locator('.nh-trigger').click()
    await agent(p,1)
    await p.locator('.nh-files summary').filter({hasText:'Workspace notes'}).click()
    const box=p.getByRole('checkbox',{name:/To do/})
    await expect(box).not.toBeChecked()
    await box.check()
    await button(p,'Preview full message').click()
    return p.locator('.nh-review pre')
  }
  await expect(await review()).toContainText('Initial to-do')
  await p.evaluate(()=>{
    const key=Object.keys(localStorage).find(k=>k.startsWith('canvas.notes.v1.'))!
    const notes=JSON.parse(localStorage.getItem(key)!)
    localStorage.setItem(key,JSON.stringify({...notes,todo:'Approved to-do'}))
  })
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.nh-review')).toContainText('Workspace notes changed')
  expect(await calls(p)).toEqual([])
  await p.keyboard.press('Escape')
  const shown=await review()
  await expect(shown).toContainText('Approved to-do')
  const text=await shown.textContent()
  expect(text).not.toContain('Do not include')
  await button(p,'Confirm handoff').click()
  await expect.poll(async()=> (await calls(p)).length).toBe(1)
  expect((await calls(p))[0].args).toMatchObject({id:ids[1],text})
})

test('a failed receipt read stops before the first provider call',async({page:p})=>{
  await desktop(p)
  await plan(p)
  await p.evaluate(()=>{
    IDBObjectStore.prototype.get=function(){
      const req={error:new Error('Receipt unavailable'),onerror:()=>{}}
      queueMicrotask(()=>req.onerror())
      return req as unknown as IDBRequest
    }
  })
  await button(p,'Confirm and send').click()
  await expect(p.getByRole('alert')).toContainText('Receipt unavailable')
  await expect(button(p,'Edit recipients or plan')).toBeEnabled()
  expect(await calls(p)).toEqual([])
})
