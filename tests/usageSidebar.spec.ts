import { test,expect,type Page } from '@playwright/test'

const b=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const open=(p:Page)=>b(p,'Organize sidebar').click()
const done=(p:Page)=>p.locator('.so-dialog').getByRole('button',{name:'Done',exact:true}).click()
const name=(p:Page)=>p.getByLabel('Group name',{exact:true})
const rows=(p:Page)=>p.locator('.ss-row > span:nth-child(2)')
const create=async(p:Page,label:string)=>{
  await name(p).fill(label)
  await b(p,'Create group').click()
}
test.beforeEach(async({page:p})=>{
  await p.addInitScript(()=>localStorage.setItem('canvas.auto-setup.v1','off'))
  await p.emulateMedia({reducedMotion:'reduce'})
})

test('an entire project, one workspace override, rename, collapse and dissolve survive reload',async({page:p})=>{
  await p.goto('/')
  await open(p)
  await create(p,'Priority')
  await create(p,'Later')
  await p.getByLabel('Project group for studio/relay').selectOption({label:'Priority'})
  await p.getByLabel('Workspace group for orbit').selectOption({label:'Later'})
  const project=p.getByLabel('Project group for studio/relay')
  await expect(project).toHaveValue('mixed')
  await project.selectOption({label:'Priority'})
  await expect(p.getByLabel('Workspace group for orbit').locator('option:checked')).toHaveText('Priority')
  await p.getByLabel('Workspace group for orbit').selectOption({label:'Later'})
  await b(p,'Rename Priority').click()
  await name(p).fill('Today')
  await b(p,'Save name').click()
  await done(p)
  const today=p.locator('.space-group').filter({has:b(p,'Collapse Today')})
  await expect(today.locator('.ss-row')).toHaveCount(1)
  await expect(today).toContainText('atlas')
  await b(p,'Collapse Today').click()
  await expect(p.locator('.ss-row').filter({hasText:'atlas'})).toHaveCount(0)
  await p.reload()
  await b(p,'Expand Today').click()
  await expect(today.locator('.ss-row')).toHaveCount(1)
  await expect(b(p,'Open workbench studio/relay')).toHaveCount(1)
  await open(p)
  await b(p,'Dissolve Later').click()
  await b(p,'Dissolve group').click()
  await done(p)
  await expect(today.locator('.ss-row')).toHaveCount(2)
  await open(p)
  await b(p,'Dissolve Today').click()
  await b(p,'Dissolve group').click()
  await done(p)
  await expect(b(p,'Collapse Today')).toHaveCount(0)
  await expect(p.locator('.ss-row').filter({hasText:/atlas|orbit/})).toHaveCount(2)
  await b(p,'Open workbench studio/relay').click()
  await expect(b(p,'Open workbench studio/relay')).toHaveAttribute('aria-pressed','true')
  await expect(p.locator('.canvas-card--member')).toHaveCount(2)
})

test('drag workspaces and groups, retain order through search and filters and reset',async({page:p})=>{
  await p.goto('/')
  await open(p)
  const drag=async(from:string,to:string)=>{
    const grip=p.locator('[title="Drag to reorder '+from+'"]')
    await grip.dragTo(p.locator('[title="Drag to reorder '+to+'"]'))
  }
  await drag('orbit','atlas')
  await expect(p.locator('.so-space strong').first()).toHaveText('orbit')
  await drag('Release Engine','studio/relay')
  await expect(p.locator('.so-head strong').first()).toHaveText('Release Engine')
  await done(p)
  await p.getByPlaceholder('Search workspaces or sessions').fill('atlas')
  await p.locator('.filter-button').click()
  await p.getByLabel('Standalone sessions').check()
  await p.keyboard.press('Escape')
  await b(p,'Refresh').click()
  await p.reload()
  await expect(rows(p).first()).toHaveText('signal')
  await expect(rows(p).nth(1)).toHaveText('orbit')
  await open(p)
  await b(p,'Reset order').click()
  await p.getByText('One list for ungrouped workspaces').click()
  await b(p,'Move signal up').click()
  await done(p)
  await expect(rows(p).first()).toHaveText('atlas')
  await expect(rows(p).nth(1)).toHaveText('signal')
  await expect(b(p,'Open workbench studio/relay')).toBeVisible()
})

test('small window, per-profile limits, unknowns and session usage share one reachable panel',async({page:p})=>{
  await p.setViewportSize({width:970,height:640})
  await p.goto('/#accounts')
  await p.locator('.space-button').first().waitFor({state:'attached'})
  await p.keyboard.press('Escape')
  await b(p,'Usage').click()
  await expect(p.locator('.up-dialog')).toContainText('simulated data')
  await expect(p.locator('.up-dialog')).toContainText('76% left')
  await expect(p.locator('.up-dialog')).toContainText('44% left')
  await expect(p.locator('.up-dialog')).toContainText('84% left')
  await expect(p.locator('.up-dialog')).toContainText('Limits unavailable')
  await expect(p.locator('.up-dialog table')).toContainText('79,920')
  await b(p,'Close usage').click()
  await p.locator('.ss-row').filter({hasText:'orbit'}).click()
  await p.locator('.react-flow__node[data-id="agent:orbit-main"]').press('Enter')
  await expect(p.locator('.report-usage summary')).toContainText('Context 14.2%')
  await p.locator('.report-usage summary').click()
  await b(p,'View platform usage').click()
  await expect(p.locator('.up-dialog')).toBeVisible()
  await b(p,'Accounts & usage settings').click()
  await expect(p.getByRole('region',{name:'Codex account'})).toBeVisible()
})

test('native counters never trigger a provider request until refresh and expired limits do not survive',async({page:p})=>{
  await p.addInitScript(()=>{
    const w=window as any
    const spaces=[{id:'x',name:'Reports',source:'conductor',project:'Lab',branch:'dev',repository:'project:lab'}]
    const agents=['working','waiting','error','waiting','quiet','idle'].map((status,i)=>({
      id:'s:'+i,sid:'test'+i,space:'x',status,title:'Report '+i,provider:i<2?'codex':'claude',
      parent:null,kind:'session',updated:Date.now(),model:'',history:false,linked:true,total:i===0?800:null,context:14.5,estimateUsd:1.86
    }))
    Object.assign(w,{isTauri:true,checks:0,expired:false,__TAURI_INTERNALS__:{invoke:async(cmd:string,args:any)=>{
      if(cmd==='snapshot')return {spaces,agents,relations:[],scanned:Date.now(),warning:null}
      if(cmd==='detail')return {before:null,source:'conductor',output:40,warning:null,events:[]}
      if(cmd==='usage_samples')return {'s:1':{total:2500},'s:3':{input:200,output:5,cached:80},'s:0':{total:9999}}
      if(cmd==='pending_questions'||cmd==='artifact_sources')return []
      if(cmd==='account_check'){
        w.checks++
        if(w.unavailable)throw Error('Test service unavailable')
        return args.harness==='codex'?{state:'signed-in',method:'account',
          info:{models:[],windows:[{durationMins:300,usedPercent:91,resetsAt:Math.floor(Date.now()/1000)+(w.expired?-5:900)}]}}
          :{state:'signed-in',method:'api-key',info:null}
      }
      throw Error('Unexpected service')
    }}})
  })
  await p.goto('/')
  const row=p.locator('.ss-row').first()
  await expect(row).toHaveAttribute('title',/Error · 1, Waiting for input · 2, Working · 1/)
  await expect(row.locator('[data-signal]')).toHaveCount(3)
  await b(p,'Collapse Lab').click()
  await expect(p.locator('.project-header [data-signal=waiting]')).toHaveText('2')
  await b(p,'Usage').click()
  const panel=p.locator('.up-dialog')
  await expect(panel).toContainText('3,300')
  await expect(panel).toContainText('In 200')
  await expect(panel).toContainText('Out 5')
  await expect(panel).not.toContainText('9,999')
  expect(await p.evaluate(()=>(window as any).checks)).toBe(0)
  await b(p,'Refresh limits').click()
  await expect(panel).toContainText('9% left')
  await expect(panel).toContainText('Metered API')
  await p.evaluate(()=>{(window as any).expired=true})
  await b(p,'Refresh limits').click()
  await expect(panel).toContainText('Expired')
  await expect(panel).not.toContainText('% left')
  await p.evaluate(()=>{(window as any).unavailable=true})
  await b(p,'Refresh limits').click()
  await expect(panel.getByText('Check unavailable',{exact:true})).toHaveCount(2)
  await expect(panel).not.toContainText('% left')
  await b(p,'Close usage').click()
  await b(p,'Expand Lab').click()
  await row.click()
  await p.locator('.react-flow__node[data-id="agent:s:0"]').press('Enter')
  await expect(p.locator('.report-usage summary')).toContainText('Est. $1.86')
})

test('corrupt preferences stay intact and do not hide the original projects',async({page:p})=>{
  await p.addInitScript(()=>localStorage.setItem('canvas.sidebar.layout.v1','invalid'))
  await p.goto('/')
  await expect(p.locator('.ss-issue')).toContainText('left untouched')
  await expect(b(p,'Open workbench studio/relay')).toBeVisible()
  await b(p,'Collapse studio/relay').click()
  expect(await p.evaluate(()=>localStorage.getItem('canvas.sidebar.layout.v1'))).toBe('invalid')
})
