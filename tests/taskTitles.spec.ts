import { test,expect,type Page } from '@playwright/test'
const node=(p:Page,id:string)=>p.locator('.react-flow__node[data-id="agent:'+id+'"]')
const clicks=(p:Page)=>p.evaluate(()=>(window as any).calls)
async function open(p:Page,zh=false){
  await p.addInitScript(zh=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    if(zh)localStorage.setItem('canvas.profile.v1',JSON.stringify({enabled:true,assignments:0,hidden:0,data:{v:1,language:'zh',axis:'topic',priority:'balanced',byTask:{}}}))
    const w=window as any
    const spaces=[{id:'studio',name:'Canvas Studio',project:'Desktop',source:'conductor',branch:'release'}]
    const agents=[
      ['main','Desktop release',''],['one','Hume the 2nd','请检查安装包。不要上传。'],
      ['two','Turing','验证多选归档'],['three','Cicero the 2nd',''],['four','Review settings','Some other work'],
      ['five','Agent 12','You are the reviewer for accessibility in the navigation and onboarding workflows'],
    ].map(([id,title,taskHint],i)=>({
      id,sid:id,title,taskHint,spawnName:id==='three'?'check_release':undefined,space:'studio',provider:i===4?'claude':'codex',linked:true,kind:i?'child':'session',
      parent:i?'main':null,status:i===1?'working':'idle',model:'',history:false,updated:Date.now()-10000*i,context:null,total:null
    }))
    Object.assign(w,{isTauri:true,calls:[],__TAURI_INTERNALS__:{
      async invoke(command:string,args:any){
        if(command==='snapshot')return {agents,spaces,scanned:Date.now(),warning:null,relations:[]}
        if(command==='pending_questions'||command==='artifact_sources')return []
        if(command==='ollama_models')return ['local:small','test-cloud']
        if(command==='runtime_turn'){
          w.calls.push(args.request)
          return {text:'Review accessibility',model:'local:small'}
        }
        if(command==='detail')return {events:[{kind:'user',text:'private message',at:1}],source:'history',before:null,warning:null}
        throw Error('Unexpected command '+command)
      }
    }})
  },zh)
  await p.emulateMedia({reducedMotion:'reduce'})
  await p.goto('/')
  await expand(p)
}
async function expand(p:Page){
  const main=node(p,'main')
  await expect(main).toBeVisible()
  if(!await node(p,'one').isVisible())await main.press('Enter')
  await expect(node(p,'one')).toBeVisible()
  if(!await node(p,'five').isVisible())await p.locator('.react-flow__node[data-id="more:agent:main"] button').click()
  await expect(node(p,'five')).toBeVisible()
}
async function settings(p:Page){
  await p.getByRole('button',{name:'Settings',exact:true}).click()
  const dialog=p.getByRole('dialog',{name:'Connections'})
  await dialog.getByRole('navigation').getByRole('button',{name:'Appearance',exact:true}).click()
  return dialog
}
test('smart titles default to task plus native nickname, search both, preserve named children',async({page:p},info)=>{
  await open(p)
  await expect(node(p,'one')).toContainText('（检查安装包）Hume the 2nd')
  await expect(node(p,'two')).toContainText('（验证多选归档）Turing')
  await expect(node(p,'three')).toContainText('（Check release）Cicero the 2nd')
  await expect(node(p,'four')).toContainText('Review settings')
  await expect(node(p,'four')).not.toContainText('Some other work')
  await expect(node(p,'five')).not.toContainText('You are')
  await p.screenshot({path:info.outputPath('titles.png')})
  const search=p.getByLabel('Search workspaces or sessions')
  for(const term of ['Turing','验证多选']){
    await search.fill(term)
    await search.press('Enter')
    await expect(node(p,'two')).toBeVisible()
    await expect(node(p,'one')).toHaveCount(0)
  }
  expect(await clicks(p)).toEqual([])
})
test('right-click editor saves, restores and never overrides a personal name',async({page:p})=>{
  await open(p)
  async function edit(){
    await node(p,'two').click({button:'right'})
    await p.getByRole('menuitem',{name:'Task title…'}).click()
    return p.getByRole('dialog',{name:'Subagent task title'})
  }
  const dialog=await edit()
  await dialog.getByLabel('Task title',{exact:true}).fill('Review archive')
  await dialog.getByRole('button',{name:'Save title'}).click()
  await p.reload()
  await expand(p)
  await expect(node(p,'two')).toContainText('（Review archive）Turing')
  await edit()
  await dialog.getByRole('button',{name:'Use original'}).click()
  await expect(node(p,'two')).not.toContainText('Review archive')
  await edit()
  await dialog.getByRole('button',{name:'Automatic'}).click()
  await expect(node(p,'two')).toContainText('验证多选归档')
  await node(p,'two').press('Enter')
  await p.getByRole('button',{name:'Edit canvas name'}).click()
  await p.getByLabel('Display name').fill('My own title')
  await p.getByRole('button',{name:'Save name'}).click()
  await expect(node(p,'two')).toContainText('My own title')
  await expect(node(p,'two')).not.toContainText('验证多选归档')
  expect(await clicks(p)).toEqual([])
})
test('display preferences persist and only explicit local AI shortens ambiguous assignments once',async({page:p})=>{
  await open(p)
  await settings(p)
  const mode=p.getByLabel('Show on cards')
  await expect(mode).toHaveValue('both')
  await mode.selectOption('original')
  await expect(node(p,'two')).not.toContainText('验证多选归档')
  await mode.selectOption('task')
  await expect(node(p,'two')).not.toContainText('Turing')
  expect(await clicks(p)).toEqual([])
  await p.getByRole('button',{name:'Choose local model'}).click()
  const model=p.getByLabel('Local Ollama model')
  await expect(model.locator('option')).toHaveCount(2)
  await model.selectOption('local:small')
  await expect(node(p,'five')).toContainText('Review accessibility')
  const calls=await clicks(p)
  expect(calls).toHaveLength(1)
  expect(calls[0].prompt).toContain('You are the reviewer')
  expect(calls[0].prompt).not.toMatch(/private message|验证多选归档/)
  expect(calls[0]).toMatchObject({harness:'ollama',model:'local:small',suggestName:true,history:[]})
  expect(await p.evaluate(()=>localStorage.getItem('canvas.subagent-titles.v1'))).not.toContain('You are the reviewer')
  await p.reload()
  await expand(p)
  await expect(node(p,'five')).toContainText('Review accessibility')
  await expect(node(p,'two')).not.toContainText('Turing')
  expect(await clicks(p)).toEqual([])
})
test('Chinese right-click menu supports keyboard, preview, local regeneration and cancel',async({page:p},info)=>{
  await open(p,true)
  await node(p,'two').press('Shift+F10')
  await p.keyboard.press('End')
  await expect(p.getByRole('menuitem').last()).toBeFocused()
  await p.keyboard.press('Home')
  const title=p.getByRole('menuitem',{name:'任务标题…'})
  await expect(p.getByRole('menuitem').first()).toBeFocused()
  while(!await title.evaluate(el=>el===document.activeElement))await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  const d=p.getByRole('dialog',{name:'子 Agent 任务标题'})
  await d.getByRole('button',{name:'选择本地模型'}).click()
  await d.getByLabel('本地 Ollama 模型').selectOption('local:small')
  await p.screenshot({path:info.outputPath('title-editor-zh.png')})
  await d.getByRole('button',{name:'重新生成标题'}).click()
  await expect(d.locator('input')).toHaveValue('Review accessibility')
  await p.keyboard.press('Escape')
  await expect(node(p,'two')).toContainText('（验证多选归档）Turing')
  expect(await clicks(p)).toHaveLength(1)
})

test('an unverifiable project rule blocks model requests and keeps local task extraction available',async({page:p})=>{
  await open(p)
  await p.evaluate(()=>localStorage.setItem('canvas.project-models.v1','invalid'))
  await node(p,'two').click({button:'right'})
  await p.getByRole('menuitem',{name:'Task title…'}).click()
  const dialog=p.getByRole('dialog',{name:'Subagent task title'})
  await dialog.getByRole('button',{name:'Choose local model'}).click()
  await dialog.getByLabel('Local Ollama model').selectOption('local:small')
  await dialog.getByRole('button',{name:'Regenerate title'}).click()
  await expect(dialog.getByRole('alert')).toContainText('Cannot verify')
  await expect(dialog.locator('input')).toHaveValue('验证多选归档')
  expect(await clicks(p)).toEqual([])
})
