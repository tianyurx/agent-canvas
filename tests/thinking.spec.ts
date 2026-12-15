import { test, expect, type Page } from '@playwright/test'

const chat = (p:Page)=>p.locator('.report-chat')
const choose = (p:Page,id:string)=>p.locator('[data-id="agent:'+id+'"] .canvas-card').click()
async function open(p:Page, mode:'full'|'hidden'|'progress'|'plain'|'active'|'two'|'paged'|'tools'|'untrusted'='full',zh=false) {
  await p.addInitScript(({mode,zh})=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    if (zh) localStorage.setItem('canvas.profile.v1',JSON.stringify({enabled:true,assignments:0,hidden:0,data:{v:1,language:'zh',axis:'topic',priority:'balanced',byTask:{}}}))
    const spaces=[{id:'w',name:'Studio',project:'Website',source:'conductor',branch:'release'}]
    const agents=['main','child'].map((id,i)=>({id,space:'w',parent:i?'main':null,provider:i?'claude':'codex',
      kind:i?'child':'session',title:i?'Check the copy':'Verify the preview',sid:id,model:'',total:null,context:null,linked:true,
      status:i?'done':mode==='active'?'working':'idle',updated:Date.now()-1000*i,history:false}))
    const row=(kind:string,text:string,n:number,name='')=>({kind,text,at:agents[0].updated+n*1000,name,error:false})
    const copies:string[]=[]
    Object.defineProperty(navigator,'clipboard',{value:{writeText:(v:string)=>copies.push(v)},configurable:true})
    Object.assign(window,{isTauri:true,copies,__TAURI_INTERNALS__:{
      async invoke(cmd:string,args:any){
        if (cmd==='snapshot') return {spaces,agents,relations:[],scanned:Date.now(),warning:null}
        if (cmd==='artifact_sources'||cmd==='pending_questions') return []
        if (cmd==='runtime_detect') return ['codex']
        if (cmd!=='detail') throw Error('Unexpected command '+cmd)
        const child=args.id==='child'
        const earlier=args.before===7
        const rows=[row('user',child?'Read the copy':'Check the preview',1)]
        if (earlier) rows.splice(0,1,row('user','Earlier request',-2),row('thinking','Earlier summary',-1,'Codex'),row('assistant','Earlier reply',0))
        else if(child) rows.push(row('thinking','Child summary',2,'Claude'),row('assistant','Copy checked',3))
        else {
          if(mode!=='progress'&&mode!=='plain') rows.push(row('thinking',mode==='hidden'||mode==='tools'?'':'Check mobile layout',2,'Codex'))
          if(mode!=='plain'&&mode!=='tools') rows.push({...row('assistant','Inspecting the preview',3),codexPhase:'commentary'} as any)
          rows.push(row('tool','internal tool arguments',4,'Read'),row('result','internal tool result',5))
          if(mode==='untrusted') rows.push(row('thinking','Check CSS <img src="https://no-fetch.invalid/x">',6,'Codex'))
          if(mode==='full'||mode==='paged') rows.push(row('thinking','Verify the tablet layout',6,'Codex'),
            row('thinking','Verify the tablet layout',7,'Codex'))
          if(mode!=='active'||Reflect.get(window,'finishNow')) rows.push(row('assistant','Ready for review',8))
          if(mode==='two') rows.push(row('user','Check the export',9),row('thinking','Check output size',10,'Codex'),row('assistant','Export checked',11))
        }
        const events=rows.filter(r=>r.kind!=='thinking'||(args.inspector&&!args.handoff))
        return {events,before:!earlier&&mode==='paged'?7:null,source:'conductor',output:null,warning:null}
      }
    }})
  },{mode,zh})
  await p.goto('/')
  await choose(p,'main')
  await expect(chat(p).locator('.event-user').first()).toBeVisible()
}

test('one turn has separate keyboard-accessible summaries and tool calls',async({page,browserName})=>{
  await open(page)
  const panel=chat(page).locator('.report-thinking')
  const toggle=panel.getByRole('button',{name:/Reasoning summary/})
  const tools=chat(page).getByRole('button',{name:'1 tool call',exact:true})
  await expect(toggle).toHaveAttribute('aria-expanded','false')
  await expect(toggle).toBeInViewport()
  await expect(panel).not.toContainText('Check mobile layout')
  if (process.env.STEPS_SCREEN && browserName==='webkit') await page.locator('.inspector').screenshot({path:process.env.STEPS_SCREEN+'/closed.png'})
  await toggle.press('Enter')
  await expect(panel.locator('.thinking-step p')).toHaveText(['Check mobile layout','Inspecting the preview','Verify the tablet layout'])
  await expect(panel.locator('img,a,script')).toHaveCount(0)
  await expect(tools).toHaveAttribute('aria-expanded','false')
  await expect(chat(page)).not.toContainText('internal tool arguments')
  if (process.env.STEPS_SCREEN && browserName==='webkit') await page.locator('.inspector').screenshot({path:process.env.STEPS_SCREEN+'/open.png'})
  await tools.click()
  await expect(chat(page)).toContainText('internal tool arguments')
  await toggle.press('Space')
  await expect(panel).not.toContainText('Check mobile layout')
  await expect(tools).toHaveAttribute('aria-expanded','true')
  await expect(chat(page).locator('[data-latest-reply]')).toContainText('Ready for review')
  await chat(page).getByRole('button',{name:'Copy reply',exact:true}).click()
  expect(await page.evaluate(()=>Reflect.get(window,'copies'))).toEqual(['Ready for review'])
  await page.locator('.inspector-tabs').getByText('Activity',{exact:true}).click()
  await expect(page.locator('.report-activity')).not.toContainText('Check mobile layout')
  await expect(page.locator('.report-activity')).toContainText('internal tool result')
})

test('encrypted-only turns explain the gap and label progress in Chinese',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  await open(page,'hidden',true)
  const panel=chat(page).locator('.report-thinking')
  await panel.getByRole('button',{name:/思考记录/}).click()
  await expect(panel).toContainText('平台未提供可读摘要')
  await expect(panel).toContainText('进度更新')
  await expect(panel).toContainText('Inspecting the preview')
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
})

test('progress without thinking is labelled as progress',async({page})=>{
  await open(page,'progress')
  const panel=chat(page).locator('.report-thinking')
  await panel.getByRole('button',{name:/Progress updates/}).click()
  await expect(panel).toContainText('Inspecting the preview')
  await expect(panel).not.toContainText(/Thinking|Reasoning/)
})
test('ordinary transcripts do not receive an invented step',async({page})=>{
  await open(page,'plain')
  await expect(chat(page).locator('[data-latest-reply]')).toContainText('Ready for review')
  await expect(chat(page).locator('.report-thinking')).toHaveCount(0)
})

test('independent turns, subagents and selection changes stay isolated',async({page})=>{
  await open(page,'two')
  const panels=chat(page).locator('.report-thinking')
  await expect(panels).toHaveCount(2)
  await panels.last().getByRole('button').click()
  await expect(panels.last()).toContainText('Check output size')
  await expect(panels.last()).not.toContainText('Check mobile layout')
  await expect(panels.first().getByRole('button')).toHaveAttribute('aria-expanded','false')
  await choose(page,'child')
  await expect(panels).toHaveCount(1)
  await expect(panels.getByRole('button')).toHaveAttribute('aria-expanded','false')
  await panels.getByRole('button').click()
  await expect(panels).toContainText('Child summary')
  await expect(panels).not.toContainText('Check output size')
})
test('loading earlier messages keeps the current summary open',async({page})=>{
  await open(page,'paged')
  const panels=chat(page).locator('.report-thinking')
  await panels.getByRole('button').click()
  await page.getByRole('button',{name:'Load earlier'}).click()
  await expect(panels).toHaveCount(2)
  await expect(panels.last()).toContainText('Check mobile layout')
  await expect(panels.first().getByRole('button')).toHaveAttribute('aria-expanded','false')
})
test('new replies do not collapse open summaries or become progress',async({page})=>{
  await open(page,'active')
  const panel=chat(page).locator('.report-thinking')
  await panel.getByRole('button').click()
  await expect(chat(page).locator('[data-latest-reply]')).toHaveCount(0)
  await page.evaluate(()=>Reflect.set(window,'finishNow',true))
  await expect(chat(page).locator('[data-latest-reply]')).toContainText('Ready for review',{timeout:11000})
  await expect(panel).toContainText('Check mobile layout')
  await expect(panel).not.toContainText('Ready for review')
})

test('unavailable summaries can show tool names without arguments',async({page})=>{
  await open(page,'tools')
  const panel=chat(page).locator('.report-thinking')
  await panel.getByRole('button',{name:/No summary/}).click()
  await expect(panel).toContainText('Recorded tools')
  await expect(panel).toContainText('Read')
  await expect(panel).not.toContainText('internal tool')
})
test('summary content is inert',async({page})=>{
  const network:string[]=[]
  page.on('request',req=>{if (req.url().includes('no-fetch.invalid')) network.push(req.url())})
  await open(page,'untrusted')
  const panel=chat(page).locator('.report-thinking')
  await panel.getByRole('button').click()
  await expect(panel).toContainText('Check CSS <img src="https://no-fetch.invalid/x">')
  await expect(panel.locator('img,a,script')).toHaveCount(0)
  expect(network).toEqual([])
})
