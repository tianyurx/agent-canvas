import { expect, test, type Page } from '@playwright/test'

const dock = (p:Page)=>p.locator('.canvas-dock')
const input = (p:Page)=>dock(p).getByRole('textbox')
const send = (p:Page)=>dock(p).locator('button[type=submit]')
const editor = (p:Page)=>p.getByRole('dialog',{name:'New main task'})
const expanded = (p:Page)=>p.getByLabel('Message Canvas')

test('Next up still works without a sidebar and keeps the agent and Canvas drafts separate',async({page:p})=>{
  await p.setViewportSize({width:970,height:640})
  await p.goto('/')
  const agent=p.getByLabel('Instruction draft')
  await agent.fill('Agent only')
  await input(p).fill('Canvas only')
  await expect(dock(p).locator('.dock-next b')).toHaveText(await p.locator('.nu-shortcut b').innerText())
  await p.getByRole('button',{name:'Hide sidebar'}).click()
  await dock(p).getByRole('button',{name:/Next up/}).click()
  const list=p.getByRole('dialog',{name:'Next up'})
  await expect(list.locator('.nu-detail h2')).toHaveText('Design release exports')
  await p.getByRole('button',{name:'Prepare assignment'}).click()
  await expect(list.getByLabel('Assignment message')).not.toHaveValue(/Canvas only|Agent only/)
  await p.keyboard.press('Escape')
  await expect(input(p)).toHaveValue('Canvas only')
  await dock(p).locator('.dock-expand').click()
  await expect(expanded(p)).toBeFocused()
  await expect(expanded(p)).toHaveValue('Canvas only')
  await expect(p.locator('.chat-user')).toHaveCount(0)
  await expanded(p).fill('Still editing')
  await p.keyboard.press('Escape')
  await expect(input(p)).toHaveValue('Still editing')
  await expect(agent).toHaveValue('Agent only')
  await p.reload()
  await expect(input(p)).toHaveValue('')
})

test('the suggestion needs two Enter presses, or one explicit send, and stays scoped to the project',async({page:p})=>{
  await p.goto('/')
  await expect(input(p)).toHaveAttribute('placeholder','Create a task')
  await input(p).press('Enter')
  await expect(input(p)).toHaveValue('Create a task')
  await input(p).dispatchEvent('keydown',{key:'Enter',repeat:true})
  await expect(editor(p)).toHaveCount(0)
  await input(p).press('Enter')
  await expect(editor(p)).toBeVisible()
  await editor(p).getByRole('button',{name:'Cancel'}).click()
  await expect(input(p)).toHaveValue('')
  await send(p).click()
  await editor(p).getByLabel('Task name').fill('Homepage')
  await editor(p).getByRole('button',{name:'Save task'}).click()
  await expect(input(p)).toHaveAttribute('placeholder','Add a deliverable')
  await send(p).click()
  await expect(p.getByLabel('URL or absolute file path')).toBeVisible()
})

test('IME and Shift+Enter are safe, and a submitted request appears once with its follow-up',async({page:p})=>{
  await p.goto('/')
  const message='帮我分类定时任务'
  await input(p).fill(message)
  await input(p).dispatchEvent('compositionstart')
  await input(p).dispatchEvent('keydown',{key:'Enter',isComposing:true})
  await input(p).dispatchEvent('compositionend')
  await input(p).press('Shift+Enter')
  await expect(input(p)).toHaveValue(message+'\n')
  await input(p).fill('')
  await expect(send(p)).toBeDisabled()
  await input(p).fill(message)
  await input(p).press('Enter')
  await expect(p.locator('.chat-user')).toHaveText([message])
  await expect(expanded(p)).toHaveValue('')
  await expect(expanded(p)).toHaveAttribute('placeholder','第一类有哪些')
  await p.getByRole('button',{name:'Send message'}).click()
  await expect(p.locator('.chat-results')).toContainText('Daily build report')
  await p.keyboard.press('Escape')
  await expect(input(p)).toHaveValue('')
})

test('closing chat before inventory is ready cancels the send and reopening only restores text',async({page:p})=>{
  await p.addInitScript(()=>{
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{async invoke(command:string){
      if(command==='snapshot')return {spaces:[],agents:[],relations:[],scanned:Date.now(),warning:null}
      if(command==='schedule_inventory'){
        if(!document.body.dataset.ready)await new Promise<void>(resolve=>window.addEventListener('finish-inventory',()=>resolve(),{once:true}))
        return {tasks:[],sources:[]}
      }
      throw Error('Unexpected fixture call')
    }}})
  })
  await p.goto('/')
  const text='Create a task: Never replay'
  await input(p).fill(text)
  await input(p).press('Enter')
  await expect(expanded(p)).toBeDisabled()
  await p.keyboard.press('Escape')
  await expect(input(p)).toHaveValue(text)
  await p.evaluate(()=>{document.body.dataset.ready='1';window.dispatchEvent(new Event('finish-inventory'))})
  await dock(p).locator('.dock-expand').click()
  await expect(expanded(p)).toBeEnabled()
  await expect(expanded(p)).toHaveValue(text)
  await expect(editor(p)).toHaveCount(0)
  await expanded(p).press('Enter')
  await expect(editor(p).getByLabel('Task name')).toHaveValue('Never replay')
})

test('multiline chat stays below the graph and its controls at compact and desktop widths',async({page:p})=>{
  await p.goto('/')
  await input(p).fill('Check schedules\nThen review tasks\nAnd deliverables\nOne more line')
  for(const [width,height] of [[1440,900],[970,640]]){
    await p.setViewportSize({width,height})
    await expect.poll(()=>p.evaluate(()=>{
      const form=document.querySelector('.canvas-dock')!
      const frame=form.getBoundingClientRect()
      const bottom=(selector:string)=>document.querySelector(selector)!.getBoundingClientRect().bottom
      return frame.bottom<=innerHeight && form.scrollWidth<=form.clientWidth &&
        bottom('.canvas-controls')<frame.top && bottom('.graph-shell')<=frame.top+1
    })).toBe(true)
    await expect(dock(p).getByText('Next up')).toBeVisible()
    await expect(p.locator('.react-flow__edge-path')).toHaveCount(14)
  }
})

test('the task list keeps the dock and the chat language preference',async({page:p})=>{
  await p.goto('/#tasks')
  await expect(p.locator('.task-home')).toBeVisible()
  await dock(p).locator('.dock-expand').click()
  await p.getByRole('button',{name:'Switch chat language'}).click()
  await p.keyboard.press('Escape')
  await expect(input(p)).toHaveAttribute('placeholder','创建任务')
  await input(p).fill('创建任务 网站，目标：交付首页')
  await send(p).click()
  await expect(editor(p).getByLabel('Task name')).toHaveValue('网站')
  await expect(editor(p).getByLabel('Goal & expected deliverables')).toHaveValue('交付首页')
})
