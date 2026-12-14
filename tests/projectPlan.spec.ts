import {test,expect,type Page} from '@playwright/test'
const dialog=(p:Page)=>p.getByRole('dialog',{name:'Next up'})
const button=(p:Page,name:string)=>dialog(p).getByRole('button',{name,exact:true})
const overview=(p:Page)=>p.getByRole('region',{name:'Task overview'})
const goal='Build an API and write documentation, then integrate changes.'
const sample=async(p:Page)=>{
  await p.goto('/#tasks')
  await overview(p).locator('.task-recommend').click()
  await dialog(p).getByLabel('Project brief').fill(goal)
  await expect(button(p,'Assign 3 tasks')).toBeEnabled()
}
test('saved projects have next steps, a single click dispatches a parallel wave and dependencies and receipt ratings survive closing',async({page:p})=>{
  await sample(p)
  const panel=dialog(p)
  await expect(panel.locator('.nu-row')).toHaveCount(4)
  await expect(panel.locator('.pp-assignment > .pp-piece')).toHaveCount(3)
  await expect(panel.locator('.pp-assignment > .pp-piece').nth(0)).toContainText('Codex')
  await expect(panel.locator('.pp-assignment > .pp-piece').nth(1)).toContainText('Claude')
  await expect(panel.locator('.pp-assignment > .pp-piece').nth(2)).toContainText('After 1 + 2')
  await button(p,'Assign 3 tasks').evaluate(node=>{(node as HTMLButtonElement).click();(node as HTMLButtonElement).click()})
  await expect(panel.locator('article[data-state=running]')).toHaveCount(2)
  await button(p,'Pause queue').click()
  await expect(panel.getByRole('region',{name:'Project results'}).getByText('Queue paused',{exact:true})).toBeVisible()
  await expect(panel.locator('article[data-state=queued]')).toHaveCount(1)
  await button(p,'Close next up').click()
  await p.getByRole('button',{name:'Next up',exact:true}).click()
  await button(p,'Resume queue').click()
  await expect(panel.getByRole('region',{name:'Project results'}).getByText('3/3 replies')).toBeVisible()
  await panel.locator('article summary').last().click()
  await expect(panel.locator('article pre').last()).toContainText('Prior replies')
  await button(p,'Accept all replies').click()
  await expect(panel.getByText('3/3 accepted')).toBeVisible()
  await button(p,'Rework step 2').click()
  await expect(panel.getByText('2/3 accepted')).toBeVisible()
  await expect(panel.locator('.pp-feedback small').first()).toHaveText('Rated locally')
  await button(p,'Plan another round').click()
  await expect(panel.getByLabel('Project brief')).toBeVisible()
})

test('a blocked project shows its reason and cannot assign, chat opens project review',async({page:p})=>{
  await p.goto('/#tasks')
  await p.getByRole('button',{name:'Canvas chat',exact:true}).click()
  await p.getByLabel('Message Canvas').fill('自动拆解任务：Validate data exports')
  await p.getByLabel('Message Canvas').press('Enter')
  await expect(dialog(p).locator('.pp-detail h2')).toHaveText('Validate data exports')
  await expect(dialog(p).locator('.nu-reason')).toContainText('Resolve the blocker')
  await expect(dialog(p).getByLabel('Project brief')).toHaveCount(0)
  await dialog(p).locator('.nu-row').filter({hasText:'Approve the layout'}).click()
  await expect(dialog(p).locator('.nu-reason')).toContainText('Project complete')
  await expect(dialog(p).getByLabel('Project brief')).toHaveCount(0)
})
test('optional planner must be reviewed before a worker runs and a stop holds the last step',async({page:p})=>{
  await sample(p)
  await dialog(p).getByLabel('Plan priority').selectOption('local')
  await dialog(p).getByText('Planning options',{exact:true}).click()
  await button(p,'Ask a model to plan').click()
  await expect(button(p,'Review proposed steps')).toBeVisible()
  await expect(dialog(p).locator('article')).toHaveCount(1)
  await button(p,'Review proposed steps').click()
  await expect(dialog(p).getByText('Proposed by planner',{exact:false})).toBeVisible()
  await expect(dialog(p).getByLabel('Plan priority')).toHaveValue('local')
  await expect(dialog(p).locator('.pp-assignment > .pp-piece').first()).toContainText('Ollama')
  await button(p,'Assign 3 tasks').click()
  await expect(dialog(p).locator('article[data-state=running]')).toHaveCount(2)
  await button(p,'Stop plan').click()
  await expect(dialog(p).locator('article[data-state=held]')).toHaveCount(1)
  await expect(dialog(p).getByRole('alert')).toContainText('Stopped')
  await expect(button(p,'Plan another round')).toHaveCount(0)
})

async function native(p:Page){
  await p.addInitScript(goal=>{
    const w=window as any
    w.isTauri=true
    const key='canvas.main-tasks.v1'
    const task={name:'Empty project',goal,refs:[],id:'a'.repeat(32)}
    localStorage.setItem(key,JSON.stringify([task]))
    w.calls=[]
    w.__TAURI_INTERNALS__={async invoke(name:string,args:any){
      if(name==='snapshot')return {spaces:[],agents:[],scanned:Date.now(),relations:[],warning:null}
      if(name==='runtime_detect')return ['ollama']
      if(name==='ollama_models')return ['qwen3-coder:30b']
      if(name==='runtime_turn'){
        const r=args.request
        w.calls.push(r)
        if(w.change&&w.calls.length===2)localStorage.setItem(key,JSON.stringify([{...task,done:true}]))
        return {text:'Reply #'+w.calls.length,model:r.model,effort:null,input:21,output:12,cached:0,costUsd:null,cacheWrite:null}
      }
      throw Error('Unexpected IPC')
    }}
  },goal)
  await p.goto('/')
  await overview(p).locator('.task-recommend').click()
  await button(p,'Check models').click()
  await expect(button(p,'Assign 3 tasks')).toBeEnabled()
  expect(await p.evaluate(()=>(window as any).calls)).toHaveLength(0)
}
for(const change of [false,true])test('standalone project revalidates before dependent turns, changed='+change,async({page:p})=>{
  await native(p)
  await p.evaluate(flag=>{(window as any).change=flag},change)
  await button(p,'Assign 3 tasks').click()
  if(change)await expect(dialog(p).getByRole('alert')).toContainText('changed')
  else await expect(dialog(p).getByRole('region',{name:'Project results'}).getByText('3/3 replies')).toBeVisible()
  const calls=await p.evaluate(()=>(window as any).calls)
  expect(calls).toHaveLength(change?2:3)
  expect(calls.every((r:any)=>!r.history.length&&r.harness==='ollama')).toBe(true)
  if(!change){
    expect(calls[2].prompt).toContain('Reply #1')
    expect(calls[2].prompt).toContain('Reply #2')
  }
})

test('a project protects its source session and shows only the assigned agents in its graph',async({page:p})=>{
  await sample(p)
  const panel=dialog(p)
  await button(p,'Assign 3 tasks').click()
  await expect(panel.locator('article[data-state=running]')).toHaveCount(2)
  await panel.getByRole('button',{name:/^Sessions ·/}).click()
  await expect(panel.locator('.nu-row').filter({hasText:'Check the project plan'}).first()).toBeVisible()
  await panel.getByRole('button',{name:/^Projects ·/}).click()
  await expect(panel.getByRole('region',{name:'Project results'}).getByText('3/3 replies')).toBeVisible()
  await button(p,'Open project').click()
  await expect(p.locator('[data-id^="agent:managed:"] .canvas-card')).toHaveCount(3)
})
