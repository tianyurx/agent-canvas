import {test,expect,type Page,type Locator} from '@playwright/test'
const hit=(x:Locator)=>test.info().project.name==='webkit'?x.tap():x.click()
const key='s:33333333-3333-4333-8333-cccccccccccc'
const node=(p:Page)=>p.locator('.react-flow__node[data-id="agent:'+key+'"]')
const dialog=(p:Page)=>p.locator('.ct-review')
const calls=(p:Page)=>p.evaluate(()=>(window as any).calls)
async function mock(p:Page,zh=false){
  await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
  await p.addInitScript(({zh,key})=>{
    Object.defineProperty(navigator,'language',{value:zh?'zh-CN':'en-US'})
    localStorage.setItem('canvas.auto-setup.v1','off')
    const w=window as any
    w.isTauri=true;w.calls=[];w.at=3;w.work='IDs [3,1,3,2] → [1,2,3]'
    w.__TAURI_INTERNALS__={async invoke(name:string,args:any){
      if(name==='snapshot')return {spaces:[{id:'studio',name:'Design',project:'Demo',branch:'local',source:'conductor',repository:'project:example'}],
        agents:[{id:key,space:'studio',provider:'claude',kind:'session',sid:key.slice(2),title:'First occurrence',parent:null,linked:true,history:false,total:null,model:'',context:null,updated:20,status:'idle'}],
        relations:[],warning:null,scanned:Date.now()}
      if(name==='detail')return {source:'history',before:null,output:null,warning:null,events:[{kind:'user',at:1,text:'private earlier chat'},
        {kind:'assistant',at:1797350335000+w.at,text:w.work,error:false}]}
      if(name==='runtime_detect')return ['ollama']
      if(name==='ollama_models')return ['qwen3:8b']
      if(name==='task_record')return 'f'.repeat(40)
      if(name==='runtime_turn'){
        w.calls.push(args.request)
        return {text:w.at===3?'[1,2,3] violates order':'[3,1,2] preserves first occurrence',model:args.request.model,input:5,output:7}
      }
      throw Error('Unexpected IPC')
    }}
  },{zh,key})
  await p.goto('/')
}
for(const zh of [true,false])test('reviewer menu, keyboard, details, cancellation and stale source '+zh,async({page:p},info)=>{
  const l=(en:string,cn:string)=>zh?cn:en
  await mock(p,zh)
  await node(p).press('Shift+F10')
  await hit(p.getByRole('menuitem',{name:l('Add reviewer','添加监督者')}))
  const view=dialog(p)
  await expect(view.getByLabel(l('Exact excerpt','交付原文摘录'))).toHaveValue(/1,2,3/)
  await view.getByLabel(l('Checks · one per line','验收条件 · 每行一项')).fill(l('First occurrence','首次出现顺序'))
  await view.getByLabel('Planning model ID').fill('qwen3:8b')
  await view.screenshot({path:info.outputPath(zh?'reviewer-zh.png':'reviewer-en.png')})
  await p.keyboard.press('Escape')
  await node(p).press('Enter')
  await hit(p.locator('.review-trigger'))
  await view.getByLabel(l('Checks · one per line','验收条件 · 每行一项')).fill('First occurrence')
  await view.getByLabel('Planning model ID').fill('qwen3:8b')
  await hit(view.getByRole('checkbox'))
  await p.evaluate(()=>{(window as any).work='Different revision'})
  await hit(view.getByRole('button',{name:l('Send for review','发送复核')}))
  await expect(view.getByRole('alert')).toBeVisible()
  expect(await calls(p)).toHaveLength(0)
})
test('confirmed blocker, revised source and evidence-confirmed pass in separate sessions',async({page:p})=>{
  await mock(p)
  const view=dialog(p)
  const show=async()=>{
    await node(p).press('Shift+F10')
    await hit(p.getByRole('menuitem',{name:'Add reviewer'}))
  }
  for(let round=0;round<2;round++){
    await show()
    if(!round)await view.getByLabel('Checks · one per line').fill('First occurrence')
    await view.getByLabel('Planning model ID').fill('qwen3:8b')
    await hit(view.getByRole('checkbox'))
    await view.getByRole('button',{name:'Send for review'}).evaluate((b:HTMLButtonElement)=>{b.click();b.click()})
    await expect(view).toHaveCount(0)
    await expect.poll(()=>calls(p)).toHaveLength(round+1)
    await show()
    await expect(view).toContainText(round?'preserves first occurrence':'violates order')
    await expect(view.getByRole('button',{name:'Record decision'})).toBeDisabled()
    await view.getByLabel('Finding 0').selectOption(round?'met':'block')
    await view.getByLabel('Evidence quote').fill(round?'[3,1,2]':'[1,2,3]')
    if(!round){
      await view.getByLabel('Observed discrepancy').fill('Sorted unexpectedly')
      await view.getByLabel('Smallest fix').fill('Keep insertion order')
    }
    await hit(view.getByRole('checkbox'))
    await hit(view.getByRole('button',{name:'Record decision'}))
    await expect(view).toHaveCount(0)
    await p.evaluate(()=>{const w=window as any;w.work='IDs [3,1,3,2] → [3,1,2]';w.at=7})
  }
  const submitted=await calls(p)
  expect(submitted[0].node).not.toEqual(submitted[1].node)
  expect(submitted[0].prompt).not.toContain('private earlier chat')
  await show()
  await expect(view).toContainText('pass')
  await expect(view).toContainText('return')
  expect(await calls(p)).toHaveLength(2)
})
