import { test, expect, type Page } from '@playwright/test'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const storage=(p:Page)=>p.evaluate(()=>localStorage.getItem('canvas.main-tasks.v1'))
async function ask(p:Page,text:string){
  await p.getByLabel('Message Canvas').fill(text)
  await p.getByLabel('Message Canvas').press('Enter')
}
async function native(p:Page){
  await p.addInitScript(()=>{
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      async invoke(command:string){
        if(command==='task_record'||command==='task_archive')return 'f'.repeat(40)
        if(command==='snapshot'){
          const mode=localStorage.getItem('mode')
          if(mode==='delay'){
            localStorage.setItem('refreshing','yes')
            while(localStorage.getItem('mode')==='delay')await new Promise(r=>setTimeout(r,25))
          }
          if(mode==='fail')throw Error('offline')
          const spaces=['blue','green','red'].map((id,i)=>({id,source:'conductor',project:'Fixture',name:id,repository:'project:abcd',
            branch:mode==='checkout' && !i?'new':id}))
          const agents=spaces.map(({id})=>({id,space:id,title:'Private '+id,provider:'Codex',status:'working',kind:'session',parent:null,
            history:false,sid:'secret-'+id,model:'demo',linked:false,total:null,context:null,updated:1}))
          const relations=['green','red'].map(id=>({source:'agent:blue',target:'agent:'+id,kind:'message',count:1,at:1,evidence:'received'}))
          return {spaces,agents,relations,scanned:1,warning:null}
        }
        throw Error('Unavailable')
      },
    }})
  })
  await p.goto('/')
  await expect(p.locator('.stream-dot')).toBeVisible()
  await button(p,'Canvas chat').click()
  await button(p,'Review groups').click()
  await expect(button(p,'Apply · save 1 task')).toBeEnabled()
}

test('crowding invites review, simulates one local task and keeps branch drilldown reversible',async({page:p})=>{
  await p.goto('/')
  const view=p.locator('.react-flow__viewport')
  const before=await view.evaluate(el=>el.style.transform)
  await button(p,'Canvas chat').click()
  await button(p,'Review groups').click()
  await expect(p.locator('.stream-total')).toHaveText('7threads1group')
  await expect(p.locator('.stream-save code')).toHaveCount(3)
  await expect(p.locator('.stream-card')).toContainText('Build the session canvas')
  await p.locator('.stream-card summary').first().click()
  await expect(p.locator('.stream-card')).toContainText('Review release checklist → Design release exports')
  await expect(button(p,'Coordination 1')).toHaveCount(0)
  await button(p,'Apply · simulate 1 task').click()
  await expect(button(p,'Show all · 4/7')).toBeVisible()
  await button(p,'Show done').click()
  await expect(button(p,'Show all · 7/7')).toBeVisible()
  await p.getByLabel('Focus thread').selectOption('orbit-main')
  await expect(p.locator('[data-id="space:atlas"]')).toHaveCount(0)
  await expect(p.locator('[data-id="space:orbit"]')).toHaveCount(1)
  await p.getByLabel('Focus thread').selectOption('')
  await button(p,'Open contact').click()
  await expect(p.locator('.summary-title h2')).toHaveText('Build the session canvas')
  await button(p,'Show all · 7/7').click()
  await expect.poll(()=>view.evaluate(el=>el.style.transform)).toBe(before)
  await button(p,'Undo organization').click()
  await expect(button(p,'Coordination 1')).toHaveCount(0)
  expect(await storage(p)).toBeNull()
})

test('Chinese intent previews only and permits grouping without saving even at phone width',async({page:p})=>{
  await p.goto('/#chat')
  await ask(p,'agent之间关系比较乱，线程比较多，怎么优化架构？')
  await expect(p.locator('.stream-review')).toBeVisible()
  await button(p,'返回').click()
  await expect(p.locator('.stream-bar')).toHaveCount(0)
  await p.setViewportSize({width:390,height:780})
  await ask(p,'整理协作')
  await p.locator('.stream-footer input').uncheck()
  await expect(button(p,'应用分组')).toBeInViewport()
  await button(p,'应用分组').click()
  await expect(p.locator('.stream-bar')).toBeVisible()
  await expect(p.locator('.task-list')).not.toContainText('Coordination')
  await button(p,'Close workstreams').click()
  await expect(p.locator('.stream-bar')).toHaveCount(0)
})

test('desktop approval persists only minimal branch references, closing groups keeps the task',async({page:p})=>{
  await native(p)
  expect(await storage(p)).toBeNull()
  await button(p,'Apply · save 1 task').click()
  await button(p,'Close workstreams').click()
  const raw=await storage(p)
  expect(raw).not.toMatch(/secret|Private|title|sid|message/)
  expect(JSON.parse(raw!)).toEqual([{name:'Coordination 1',id:expect.stringMatching(/^[0-9a-f]{32}$/),
    refs:['blue','green','red'].map(branch=>({repository:'project:abcd',branch}))}])
  await p.reload()
  await button(p,'Coordination 1').click()
  await expect(p.locator('.canvas-membership')).toHaveCount(3)
})

test('changes during approval trigger a new review and undo only removes verified tasks',async({page:p})=>{
  await native(p)
  await p.evaluate(()=>localStorage.setItem('mode','checkout'))
  await p.locator('.stream-apply').click()
  await button(p,'Review changes').click()
  await expect(p.locator('.stream-save')).toContainText('project:abcd / new')
  expect(await storage(p)).toBeNull()
  await p.locator('.stream-apply').click()
  await button(p,'Coordination 1').click()
  await expect(p.locator('.canvas-membership')).toHaveCount(3)
  await button(p,'Undo organization').click()
  await expect(p.locator('.stream-bar,.board-bar')).toHaveCount(0)
  expect(await storage(p)).toBeNull()
})

test('standalone sessions becoming quiet require a fresh grouping approval',async({page:p})=>{
  await p.addInitScript(()=>{
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      async invoke(command:string){
        if(command!=='snapshot')throw Error('Unavailable')
        const quiet=localStorage.getItem('aged')==='yes'
        const spaces=['claude','codex'].map(source=>({id:'local:'+source,source,name:source,project:'Local · 48h',branch:''}))
        const agents=spaces.map(({id,source})=>({space:id,id:'l:'+source,sid:source,title:source,provider:source,
          kind:'local',status:quiet?'quiet':'recent',history:false,updated:1000,parent:null,model:'',linked:false,total:null,context:null}))
        return {spaces,agents,relations:[],scanned:quiet?92000:1000,warning:null}
      },
    }})
  })
  await p.goto('/')
  await p.locator('.filter-button').click()
  await p.getByLabel('Standalone sessions').check()
  await p.keyboard.press('Escape')
  await expect(p.locator('.canvas-card[data-kind="session"]')).toHaveCount(2)
  await button(p,'Canvas chat').click()
  await ask(p,'Organize agents')
  await expect(p.locator('.stream-card h3')).toContainText('Independent work')
  await p.evaluate(()=>localStorage.setItem('aged','yes'))
  await button(p,'Apply grouping').click()
  await expect(p.locator('.stream-footer [role=alert]')).toContainText('Activity changed')
  await expect(p.locator('.stream-bar,.stream-save,.stream-apply')).toHaveCount(0)
  await button(p,'Review changes').click()
  await expect(p.locator('.stream-card h3')).toContainText('Other threads')
  await expect(p.locator('.stream-bar')).toHaveCount(0)
  await button(p,'Apply grouping').click()
  await expect(p.locator('.stream-bar select').first()).toBeVisible()
  await button(p,'Undo organization').click()
  await expect(p.locator('.stream-bar')).toHaveCount(0)
  expect(await storage(p)).toBeNull()
})

test('external edits block rollback, fresh storage is never overwritten',async({page:p})=>{
  await native(p)
  await p.locator('.stream-apply').click()
  await expect(p.locator('.stream-bar')).toBeVisible()
  await p.evaluate(()=>{
    const k='canvas.main-tasks.v1'
    localStorage.setItem(k,localStorage.getItem(k)!.replace('Coordination 1','Renamed'))
  })
  await button(p,'Undo organization').click()
  await expect(p.locator('.stream-bar [role=alert]')).toContainText('Undo unconfirmed')
  expect(await storage(p)).toContain('Renamed')
})

test('cancel while verifying cannot save after the dialog closes',async({page:p})=>{
  await native(p)
  await p.evaluate(()=>localStorage.setItem('mode','delay'))
  await p.locator('.stream-apply').click()
  await expect.poll(()=>p.evaluate(()=>localStorage.getItem('refreshing'))).toBe('yes')
  await p.keyboard.press('Escape')
  await expect(p.locator('.stream-review')).toHaveCount(0)
  await p.evaluate(()=>localStorage.removeItem('mode'))
  await expect(p.locator('.sync-label')).toContainText('Live')
  await expect(p.locator('.spin')).toHaveCount(0)
  expect(await storage(p)).toBeNull()
  await expect(p.locator('.stream-bar')).toHaveCount(0)
})

test('a failed re-read cannot apply an old branch list',async({page:p})=>{
  await native(p)
  await p.evaluate(()=>localStorage.setItem('mode','fail'))
  await p.locator('.stream-apply').click()
  await expect(p.locator('.stream-footer [role=alert]')).toBeVisible()
  expect(await storage(p)).toBeNull()
  await expect(p.locator('.stream-bar')).toHaveCount(0)
})
