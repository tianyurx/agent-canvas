import { expect, test, type Page } from '@playwright/test'

const hub=(page:Page)=>page.getByRole('dialog',{name:'Connections'})
const tab=(p:Page,name:string)=>hub(p).getByRole('navigation').getByRole('button',{name,exact:true})
const button=(p:Page,name:string)=>hub(p).getByRole('button',{name,exact:true})
const open=(p:Page)=>p.getByRole('button',{name:'Settings',exact:true}).click()
const model=(p:Page)=>hub(p).getByLabel('Default model ID')
const input=(p:Page)=>hub(p).getByRole('searchbox',{name:'Search settings'})

test('keyboard and bilingual search reach actual settings and never submit the creation form',async({page:p})=>{
  await p.goto('/')
  await expect(p.getByRole("button",{name:"Settings",exact:true})).toBeVisible()
  await p.keyboard.press('Control+,')
  await expect(tab(p,'New agent')).toHaveAttribute('aria-pressed','true')
  await hub(p).getByLabel('Harness',{exact:true}).selectOption('codex')
  await p.keyboard.press('Control+f')
  await expect(input(p)).toBeFocused()
  await input(p).fill('not-a-setting')
  await input(p).press('Enter')
  await expect(hub(p)).toContainText('No matching settings')
  await input(p).press('Escape')
  await expect(input(p)).toHaveValue('')
  await input(p).fill('额度')
  await input(p).press('Enter')
  await expect(hub(p).getByRole('region',{name:'Codex account'})).toBeVisible()
  await p.keyboard.press('Meta+f')
  await input(p).fill('MCP')
  await input(p).press('Enter')
  await expect(hub(p).getByLabel('Search extensions')).toBeVisible()
  await tab(p,'General').click()
  await hub(p).getByLabel('Alerts',{exact:true}).selectOption('quiet')
  await tab(p,'Keyboard shortcuts').click()
  await expect(hub(p)).toContainText('Search settings in this window')
  await p.keyboard.press('Escape')
  await expect(hub(p)).toHaveCount(0)
  await open(p)
  await tab(p,'General').click()
  await expect(hub(p).getByLabel('Alerts',{exact:true})).toHaveValue('quiet')
})

test('defaults respect per-client capability, draft ownership, validation and scope',async({page:p})=>{
  await p.goto('/#settings')
  const d=hub(p), harness=d.getByLabel('Harness',{exact:true}), value=d.locator('.runtime-model input')
  await harness.selectOption('codex')
  await value.fill('keep-my-draft')
  await tab(p,'Default models').click()
  await model(p).fill('sk-example')
  await expect(button(p,'Save default')).toBeDisabled()
  await model(p).fill('example-v2')
  await button(p,'Save default').click()
  await d.locator('.hub-models button').filter({hasText:'Ollama'}).click()
  await expect(d.getByText('Auto-select model and effort')).toHaveCount(0)
  await model(p).fill('demo:mini')
  await button(p,'Save default').click()
  await d.locator('.hub-models button').filter({hasText:'Claude Code'}).click()
  await d.getByLabel('Auto-select model and effort').check()
  await button(p,'Save default').click()
  await tab(p,'New agent').click()
  await expect(value).toHaveValue('keep-my-draft')
  await harness.selectOption('ollama')
  await expect(value).toHaveValue('demo:mini')
  await harness.selectOption('claude')
  await expect(d.getByLabel('Auto-select model and effort')).toBeChecked()
  await harness.selectOption('codex')
  await expect(value).toHaveValue('example-v2')
  await value.fill('manual')
  await button(p,'Check again').click()
  await expect(harness).toBeEnabled()
  await expect(value).toHaveValue('manual')
  await button(p,'Close connections').click()
  await open(p)
  await harness.selectOption('codex')
  await expect(value).toHaveValue('example-v2')
  await p.reload()
  await harness.selectOption('codex')
  await expect(value).toHaveValue('')
})

test('appearance, version comparison, scoped restore and reset update the actual graph',async({page:p})=>{
  await p.goto('/#settings')
  const d=hub(p)
  await tab(p,'Appearance').click()
  await d.getByLabel('Show dot grid').uncheck()
  await d.getByLabel('Higher contrast').check()
  await expect(p.locator('.app')).toHaveAttribute('data-contrast','high')
  await expect(p.locator('.react-flow__background').first()).toHaveCSS('visibility','hidden')
  await tab(p,'Advanced').click()
  await d.getByLabel('Compare with').selectOption('session-1')
  await expect(d).toContainText('true → false')
  await expect(p.locator('.app')).toHaveAttribute('data-contrast','high')
  await button(p,'Confirm restore').click()
  await expect(p.locator('.app')).toHaveAttribute('data-contrast','normal')
  await expect(p.locator('.app')).toHaveAttribute('data-grid','off')
  await d.getByLabel('Compare with').selectOption('reset')
  await button(p,'Confirm restore').click()
  await expect(p.locator('.app')).toHaveAttribute('data-grid','on')
  await expect(d.getByLabel('Compare with').locator('option')).toHaveCount(5)
})

test('workspace links hand off to a single existing dialog without sending a task',async({page:p})=>{
  await p.goto('/#tasks')
  for(const [name,label,title] of [
    ['Projects','Create a project','New main task'],
    ['Projects','History','Task history'],
    ['Artifacts','Link a website or file','Link artifact'],
    ['Git & branches','Cloud branches','Cloud branches'],
    ['Schedules','Review schedules','Schedules'],
    ['Remote control','Open remote tasks','Device manager']
  ]){
    await open(p)
    await tab(p,name).click()
    await hub(p).locator('.hub-pane').getByRole('button',{name:new RegExp('^'+label)}).first().click()
    await expect(hub(p)).toHaveCount(0)
    await expect(p.getByRole('dialog',{name:title,exact:true})).toBeVisible()
    await expect(p.locator('dialog[open]')).toHaveCount(1)
    await p.keyboard.press('Escape')
    await expect(p.locator('dialog[open]')).toHaveCount(0)
  }
})

test('read and write only the local preference archive, keep a failed save pending and require review',async({page:p})=>{
  await p.addInitScript(()=>{
    const w=window as any
    Object.defineProperty(navigator,'userAgent',{value:'Macintosh'})
    localStorage.setItem('canvas.auto-setup.v1','off')
    w.isTauri=true
    w.checks=[]
    w.__TAURI_INTERNALS__={invoke:async(name:string,args:any)=>{
      if(name==='workflow_library')return null // Canvas reads only its own folder here.
      if(name==='snapshot')return {agents:[],spaces:[],relations:[],scanned:1,warning:null}
      if(name==='pending_questions')return []
      if(name==='runtime_detect')return ['codex','ollama']
      w.checks.push(name)
      if(name==='device_settings')return JSON.parse(sessionStorage.getItem('mockGit')!)
      if(name==='save_device_settings'&&!args.expected){
        const value={values:args.values,versions:[{id:'original',at:1,kind:'baseline'}]}
        sessionStorage.setItem('mockGit',JSON.stringify(value))
        return value
      }
      throw Error('private details should never appear')
    }}
  })
  await p.goto('/')
  await open(p)
  await tab(p,'Default models').click()
  await model(p).fill('demo-small')
  await button(p,'Save default').click()
  await expect(hub(p)).toContainText('Saved.')
  await p.reload()
  await open(p)
  await expect(hub(p).locator('.runtime-model input')).toHaveValue('demo-small')
  await tab(p,'Appearance').click()
  await hub(p).getByLabel('Higher contrast').click()
  await expect(hub(p).getByRole('alert')).toContainText('Save unconfirmed')
  await expect(hub(p)).not.toContainText('private details')
  await expect(p.locator('.app')).toHaveAttribute('data-contrast','normal')
  await button(p,'Reload settings').click()
  await expect(hub(p).getByLabel('Higher contrast')).toBeEnabled()
  expect(await p.evaluate(()=>(window as any).checks)).toEqual(['device_settings','save_device_settings','device_settings'])
})

test('every category remains reachable at narrow and desktop sizes',async({page:p})=>{
  await p.goto('/#settings')
  for(const [width,height] of [[390,780],[970,640],[1360,880]]){
    await p.setViewportSize({width,height})
    const buttons=hub(p).getByRole('navigation').getByRole('button')
    await expect(buttons).toHaveCount(17)
    for(const item of await buttons.all()){
      await item.click()
      await expect(item).toHaveAttribute('aria-pressed','true')
      expect(await hub(p).evaluate(el=>[el, ...el.querySelectorAll('.runtime-dialog-content,.runtime-settings-shell')].every(e=>e.scrollWidth<=e.clientWidth+1))).toBe(true)
    }
  }
})
