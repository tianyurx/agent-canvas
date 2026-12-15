import { test, expect, type Page } from '@playwright/test'

async function fixture(page:Page,zh=false) {
  await page.setViewportSize(zh ? {width:1080,height:780} : {width:1450,height:880})
  await page.addInitScript(zh=>{
    const save=(key:string,v:unknown)=>localStorage.setItem(key,JSON.stringify(v))
    localStorage.setItem('canvas.auto-setup.v1','off')
    const spaces=['studio','labs'].map(id=>({id,name:id==='studio'?'Studio':'Labs',source:'conductor',
      branch:id,project:'Demo',repository:'github:demo'}))
    const task=(n:string,name:string,branch:string)=>({id:n.repeat(32),name,refs:branch?[{repository:'github:demo',branch}]:[],
      goal:branch==='studio'?'Verify the mobile checkout before launch.':''})
    save('canvas.main-tasks.v1',[task('1','Checkout release','studio'),task('2','Other launch','labs'),task('3','Unassigned',''),task('4','Earlier run','')])
    const at=Date.UTC(2026,3,12,18,20)
    const session=(n:number,title:string,status:string,space='studio')=>{
      const id='s:00000000-0000-4000-8000-'+String(n).repeat(12)
      return {id,sid:id,space,title,status,provider:n%2?'codex':'claude',parent:null,kind:'session',model:'',
        total:null,context:null,linked:true,history:false,updated:at-n*1000}
    }
    const [lead,design,qa,outside]=[session(1,'Checkout lead','idle'),session(2,'Approve mobile layout','waiting'),
      session(3,'Test payment form','working'),session(4,'Separate assignment','error','labs')]
    const agents=[lead,design,qa,outside]
    const link=(kind:string,i:number,j:number,minutes:number,count=1)=>({kind,source:'agent:'+agents[i].id,
      target:'agent:'+agents[j].id,at:minutes?at-minutes*60000:0,count,evidence:'Sample evidence · '+kind})
    const relations=[link('request',0,1,8),link('message',1,0,6,3),link('wait',0,2,12),link('create',0,2,0),link('read',3,0,1)]
    save('canvas.conductor.handoffs.v1',[{source:lead.id,target:qa.id,at:at-240000,posted:at-210000,replied:at-180000,token:'f'.repeat(32)}])
    save('uac.forwardJournal.v1',{version:1,records:['1','2','4'].map(n=>({source:'agent:project:'+n.repeat(32)+':p1',
      target:'agent:managed:'+n.repeat(32),harness:n==='2'?'other-harness':'codex',token:n.repeat(32),
      steps:[{at:at-900000,state:'Queued'},{at:at-840000,state:'Submitted'},{at:at-780000,state:'Replied'}]}))})
    if (zh) save('canvas.profile.v1',{enabled:true,assignments:0,hidden:0,
      data:{v:1,language:'zh',axis:'topic',priority:'balanced',byTask:{}}})
    const calls:string[]=[]
    Object.assign(window,{isTauri:true,calls,__TAURI_INTERNALS__:{async invoke(command:string){
      calls.push(command)
      if(command==='snapshot')return {agents,spaces,relations,scanned:Date.now(),warning:null}
      if(command==='pending_questions'||command==='artifact_sources')return []
      if(command==='receipts')return {messages:[{index:1,text:'Sample original receipt',at}],before:null}
      if(command==='detail')return {events:[],source:'conductor',warning:null,before:null,output:null}
      throw Error('Unsupported sample command')
    }}})
  },zh)
  await page.goto('/')
  await page.locator('.shelf-link').filter({hasText:'Checkout release'}).click()
  await expect(page.locator('.collab-strip')).toContainText('Approve mobile layout')
}

test('task overview, original messages and handoff evidence stay in scope',async({page},info)=>{
  await fixture(page)
  const strip=page.locator('.collab-strip')
  await expect(strip).toContainText('Test payment form')
  await expect(strip).not.toContainText('Separate assignment')
  await expect(page.locator('.canvas-card').first()).toBeVisible()
  await page.screenshot({path:info.outputPath('overview.png')})
  await strip.getByText('At a glance').click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText('1 to check · 1 working · 3 sessions')
  await page.screenshot({path:info.outputPath('sessions.png')})
  await dialog.getByText('Collaboration timeline').click()
  await expect(dialog).not.toContainText(/Separate assignment|other-harness|Sample original receipt/)
  await expect(dialog).toContainText('Send requested · delivery unknown')
  await expect(dialog).toContainText('Grouped records × 3')
  await expect(dialog).toContainText('Past wait request')
  await expect(dialog).toContainText('Time unknown')
  await expect(dialog).toContainText('Assignment · Reply recorded')
  expect(await page.evaluate(()=>(window as any).calls.filter((c:string)=>['receipts','detail'].includes(c)))).toEqual([])
  await page.screenshot({path:info.outputPath('timeline.png')})
  await dialog.getByText('Assignment · Reply recorded').click()
  await expect(dialog.getByText(/Attempt · 11111111/).first()).toBeVisible()
  await dialog.getByText('Message received').click()
  await expect(page.getByLabel('Interaction details')).toContainText('Sample original receipt')
  await strip.getByText('Collaboration timeline').click()
  await dialog.getByText('Handoff posted in target').click()
  await expect(page.getByLabel('Handoff history')).toContainText('Posted in target')
  await page.locator('.shelf-link').filter({hasText:'Other launch'}).click()
  await expect(strip).toContainText('Separate assignment')
  await strip.getByText('Collaboration timeline').click()
  await expect(dialog).not.toContainText(/Checkout lead|Handoff posted|Test payment form/)
  await expect(dialog).toContainText('other-harness')
})

test('Chinese workspace summary opens the correct node and original wait evidence',async({page},info)=>{
  await fixture(page,true)
  await page.locator('.space-button').filter({hasText:'Studio'}).first().click()
  const strip=page.locator('.collab-strip')
  await expect(strip).toContainText('工作中')
  await expect(strip).toContainText('等待中')
  await expect.poll(()=>strip.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true)
  await page.screenshot({path:info.outputPath('workspace-zh.png')})
  await strip.getByText('协作时间线').click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText('已收到消息')
  await expect(dialog).not.toContainText(/分工|Separate assignment/)
  await page.screenshot({path:info.outputPath('timeline-zh.png')})
  await dialog.getByText('曾请求等待').click()
  await expect(page.getByLabel('Interaction details')).toContainText('Sample evidence · wait')
  await strip.getByText('当前概况').click()
  await dialog.getByText('Test payment form').click()
  await expect(page.getByLabel('Session details')).toContainText('Test payment form')
  await strip.getByText('查看等待状态').click()
  await expect(page.getByLabel('Session details')).toContainText('Approve mobile layout')
})

test('empty tasks have no global fallback',async({page})=>{
  await fixture(page)
  await page.locator('.shelf-link').filter({hasText:'Unassigned'}).click()
  const strip=page.locator('.collab-strip')
  await expect(strip).toContainText('No current sessions')
  await strip.getByText('Collaboration timeline').click()
  await expect(page.getByRole('dialog')).toContainText('No collaboration records')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('selecting a workspace narrows a task and a historical receipt does not create a live session',async({page})=>{
  await fixture(page)
  const strip=page.locator('.collab-strip')
  await page.locator('[data-id="space:studio"] .canvas-card__title').click()
  await strip.getByText('Collaboration timeline').click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText('Message received')
  await expect(dialog).not.toContainText('Assignment ·')
  await page.keyboard.press('Escape')
  await page.locator('.shelf-link').filter({hasText:'Earlier run'}).click()
  await expect(strip).toContainText('Assignment record · Reply recorded')
  await strip.getByText('Collaboration timeline').click()
  await dialog.getByText('Assignment · Reply recorded').click()
  await expect(dialog.getByText('Open target')).toHaveCount(0)
  await expect(dialog).not.toContainText('Checkout lead')
})
