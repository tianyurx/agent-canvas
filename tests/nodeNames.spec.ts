import { expect, test, type Page } from '@playwright/test'

async function setup(page:Page, mode:'normal'|'invalid'|'offline'='normal') {
  await page.addInitScript(mode=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const spaces=[{id:'design',name:'网站改版',directoryName:'alpine',project:'产品开发',source:'conductor',branch:'mobile'}]
    const agents=['main','sibling','child'].map((id,index)=>({
      id,space:'design',parent:index===2?'main':null,provider:index===1?'claude':'codex',
      kind:index===2?'child':'session',title:index===2?'Review changes':'界面验收',
      previousTitle:index===0?'final · 1234abcd':undefined,sid:id,model:'',total:null,context:null,
      status:'idle',updated:Date.now()-index*1000,linked:true,history:false,
    }))
    const turns:unknown[]=[]
    Object.assign(window,{turns,isTauri:true,__TAURI_INTERNALS__:{
      async invoke(command:string,args:{id:string;request:unknown}) {
        if (command==='snapshot') return {agents,spaces,scanned:Date.now(),warning:null,relations:[]}
        if (command==='pending_questions') return []
        if (command==='ollama_models') {
          if(mode==='offline') throw Error()
          return ['local:small','remote-cloud']
        }
        if (command==='runtime_turn') {
          turns.push(args.request)
          return {model:'local:small',text:mode==='invalid'?'Bad\nname':'修复移动端导航遮挡搜索框'}
        }
        if (command!=='detail') throw Error('Unexpected fixture command')
        const event=(kind:string,text:string,at:number)=>({kind,text,at,name:'',error:false})
        return {events:[event('system','private system context',1),
          event('user',args.id==='main'?'修复导航遮挡':'other session',2),
          event('tool','private command',3),event('result','private result',4),
          event('assistant','已调整移动端布局。',5)],
          before:null,source:'conductor',output:null,warning:null}
      }
    }})
  },mode)
  await page.goto('/')
  await expect(card(page,'agent:main')).toBeVisible()
}
const card=(page:Page,id:string)=>page.locator('[data-id="'+id+'"] .canvas-card')
const turns=(page:Page)=>page.evaluate(()=>Reflect.get(window,'turns') as {prompt:string}[])
async function edit(page:Page,id:string) {
  await card(page,id).click()
  if(id.startsWith('agent:')) await expect(page.locator('.report-chat')).toContainText('已调整移动端布局')
  await page.getByRole('button',{name:'Edit canvas name'}).click()
  return page.getByRole('dialog',{name:'Canvas name'})
}
test('local suggestions stay scoped to one node and can be restored after a restart',async({page})=>{
  await setup(page)
  const main=card(page,'agent:main')
  const dialog=await edit(page,'agent:main')
  await dialog.locator('summary').click()
  await expect(dialog.getByLabel('Local Ollama model')).toHaveValue('local:small')
  expect(await turns(page)).toEqual([])
  await dialog.getByText('Suggest name',{exact:true}).click()
  await expect(dialog.getByLabel('Display name')).toHaveValue('修复移动端导航遮挡搜索框')
  const requests=await turns(page)
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({harness:'ollama',history:[],model:'local:small',suggestName:true})
  expect(requests[0].prompt).toContain('修复导航遮挡')
  expect(requests[0].prompt).not.toMatch(/other session|private/)
  await expect(main).toContainText('界面验收')
  await dialog.getByText('Save name').click()
  await expect(main).toContainText('修复移动端导航遮挡搜索框')
  await expect(card(page,'agent:sibling')).toContainText('界面验收')
  expect(await page.evaluate(()=>localStorage.getItem('canvas.node-names.v1'))).not.toContain('已调整移动端布局')
  await page.reload()
  await expect(main).toContainText('修复移动端导航遮挡搜索框')
  const search=page.getByLabel('Search workspaces or sessions')
  for(const query of ['1234abcd','界面验收','移动端','alpine']){
    await search.fill(query)
    await search.press('Enter')
    await expect(main).toBeVisible()
  }
  await edit(page,'agent:main')
  await dialog.getByText('Use original').click()
  await expect(main).toContainText('界面验收')
  expect(await turns(page)).toEqual([])
})
test('workspace alias keeps the directory searchable and never samples child messages',async({page})=>{
  await setup(page)
  const root=card(page,'space:design')
  await expect(root).toContainText('网站改版')
  await expect(root).toContainText('alpine')
  const dialog=await edit(page,'space:design')
  await dialog.locator('summary').click()
  await dialog.getByText('Suggest name',{exact:true}).click()
  await expect(dialog.getByRole('status')).toBeVisible()
  const prompt=(await turns(page))[0].prompt
  expect(prompt).toContain('界面验收')
  expect(prompt).not.toMatch(/Review changes|修复导航遮挡|private/)
  await dialog.getByLabel('Display name').fill('移动端网站')
  await dialog.getByText('Save name').click()
  await expect(root).toContainText('移动端网站')
  await expect(page.locator('.space-button').filter({hasText:'移动端网站'})).toHaveAttribute('title',/网站改版.*alpine/)
  await expect(page.locator('.inspector h2')).toHaveText('移动端网站')
})
test('an invalid local response cannot silently rename a node',async({page})=>{
  await setup(page,'invalid')
  const dialog=await edit(page,'agent:main')
  await dialog.locator('summary').click()
  await dialog.getByText('Suggest name',{exact:true}).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByText('Save name')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(card(page,'agent:main')).toContainText('界面验收')
})
test('manual child alias stays available without Ollama',async({page})=>{
  await setup(page,'offline')
  await card(page,'agent:main').locator('.canvas-card__branch').click()
  await page.getByRole('button',{name:'Fit visible nodes'}).click()
  const dialog=await edit(page,'agent:child')
  await dialog.locator('summary').click()
  await expect(dialog).toContainText('No local models')
  await dialog.getByLabel('Display name').fill('检查窄屏')
  await dialog.getByText('Save name').click()
  await expect(card(page,'agent:child')).toContainText('检查窄屏')
  await expect(card(page,'agent:main')).toContainText('界面验收')
  expect(await turns(page)).toEqual([])
})
