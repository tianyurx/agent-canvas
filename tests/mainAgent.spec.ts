import { expect, test, type Page } from '@playwright/test'

const editor=(p:Page)=>p.getByRole('dialog',{name:'New main task'})
const message=(p:Page)=>p.getByLabel('Managed agent message')
const requests=(p:Page)=>p.evaluate(()=>JSON.parse(sessionStorage.getItem('requests')||'[]'))

async function desktop(p:Page,mode='normal'){
  await p.addInitScript(mode=>{
    Object.defineProperty(navigator,'userAgent',{value:'Macintosh'})
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{async invoke(command:string,args:any){
      if(command==='snapshot')return {spaces:[],agents:[],relations:[],scanned:Date.now(),warning:null}
      if(command==='schedule_inventory')return {tasks:[],sources:[]}
      if(command==='runtime_detect')return mode==='none'?[]:['ollama','codex','claude']
      if(command==='ollama_models')return mode==='none'?[]:['cloud:1','embed:1','local:latest']
      if(command==='task_record'){
        if(mode==='save-failed')throw Error('Git unavailable')
        return 'f'.repeat(40)
      }
      if(command==='runtime_stop'){sessionStorage.setItem('stopped',args.token);return}
      if(command==='runtime_turn'){
        const r=args.request
        const rows=JSON.parse(sessionStorage.getItem('requests')||'[]')
        sessionStorage.setItem('requests',JSON.stringify([...rows,r]))
        if(!r.parseIntent)return {text:'Received '+rows.length,model:null}
        if(mode==='delayed')await new Promise<void>(resolve=>window.addEventListener('reply',()=>resolve(),{once:true}))
        if(mode==='bad')return {model:r.model,text:'{"intent":"send","name":"","goal":""}'}
        const data=r.prompt.includes('你能创建task么')?{intent:'new',name:'',goal:''}:
          {intent:'create',name:'展览准备',goal:'整理展览清单'}
        return {model:r.model,text:JSON.stringify(data)}
      }
      throw Error('No other service')
    }}})
  },mode)
  await p.goto('/')
}

async function dock(p:Page,raw:string){
  const box=p.locator('.canvas-dock textarea')
  await box.fill(raw)
  await box.press('Enter')
}

test('a mixed-language question opens a main task, never schedule grouping or an automatic turn',async({page:p})=>{
  await desktop(p)
  await p.getByRole('button',{name:'Canvas chat',exact:true}).click()
  const chat=p.getByLabel('Message Canvas')
  await chat.fill('你能创建task么')
  await chat.press('Enter')
  const dialog=editor(p)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Task name')).toHaveValue('')
  await expect(dialog.getByLabel('Goal & expected deliverables')).toHaveValue('')
  await expect(dialog).toContainText('主 Agent')
  await expect(dialog).toContainText('local:latest')
  await dialog.getByRole('button',{name:'Cancel'}).click()
  expect(await requests(p)).toMatchObject([{harness:'ollama',model:'local:latest',parseIntent:true,history:[]}])
  await expect(p.locator('.task-list .shelf-row')).toHaveCount(0)
})

test('the agent interprets an informal request and the same task thread accepts follow-ups',async({page:p})=>{
  await desktop(p)
  await dock(p,'找个搭档帮我整理展览清单')
  const dialog=editor(p)
  await expect(dialog.getByLabel('Task name')).toHaveValue('展览准备')
  await dialog.getByLabel('Main agent',{exact:true}).selectOption('claude')
  await dialog.getByRole('button',{name:'创建并对话'}).click()
  await expect(message(p)).toHaveValue('展览准备\n\n整理展览清单')
  await expect(p.locator('[data-id=workbench]')).toContainText('展览准备')
  await expect(p.locator('.react-flow__node[data-id="space:managed"]')).toContainText('My agents')
  await expect(p.locator('.react-flow__node[data-id="space:managed"]')).not.toContainText('No branch')
  const nodes=p.locator('.react-flow__node[data-id^="agent:managed:"]')
  await expect(nodes).toHaveCount(1)
  expect(await requests(p)).toHaveLength(1)
  await message(p).fill('请给三点建议')
  await p.locator('.runtime-composer button[type=submit]').click()
  await expect(p.getByText('Received 1',{exact:true}).first()).toBeVisible()
  await message(p).fill('请展开第二点')
  await p.getByRole('button',{name:'All tasks',exact:true}).click()
  await p.getByRole('button',{name:'Open task 展览准备'}).click()
  await p.getByRole('button',{name:'Continue chat',exact:true}).click()
  await expect(message(p)).toHaveValue('请展开第二点')
  await p.locator('.runtime-composer button[type=submit]').click()
  await expect(p.getByText('Received 2',{exact:true}).first()).toBeVisible()
  const rows=await requests(p)
  expect(rows).toHaveLength(3)
  expect(rows[1]).toMatchObject({prompt:'请给三点建议',harness:'claude',history:[]})
  expect(rows[2]).toMatchObject({node:rows[1].node,prompt:'请展开第二点',history:[{input:'请给三点建议',output:'Received 1'}]})
  await expect(nodes).toHaveCount(1)
})

test('closing while the local agent reads cancels the job and ignores a late reply',async({page:p})=>{
  await desktop(p,'delayed')
  await dock(p,'找个搭档帮我整理展览清单')
  await expect.poll(()=>requests(p)).toHaveLength(1)
  await p.keyboard.press('Escape')
  const [job]=await requests(p)
  await expect.poll(()=>p.evaluate(()=>sessionStorage.getItem('stopped'))).toBe(job.token)
  await p.evaluate(()=>window.dispatchEvent(new Event('reply')))
  await expect(p.locator('.canvas-dock textarea')).toHaveValue('找个搭档帮我整理展览清单')
  await expect(editor(p)).toHaveCount(0)
})

test('a malformed proposal falls back to an editable task, never dispatches or groups jobs',async({page:p})=>{
  await desktop(p,'bad')
  await dock(p,'你能创建task么')
  await expect(editor(p).getByLabel('Task name')).toHaveValue('')
  expect(await requests(p)).toHaveLength(1)
})

test('a saved project can get a main agent later and keeps other project threads out',async({page:p})=>{
  await p.setViewportSize({width:970,height:640})
  await p.goto('/')
  await dock(p,'Create a task: First')
  await editor(p).getByRole('button',{name:'Create & chat'}).click()
  await expect(message(p)).toHaveValue('First')
  await dock(p,'Create a task: Second')
  await editor(p).getByRole('button',{name:'Save task'}).click()
  await p.locator('.project-strip').getByRole('button',{name:'Main agent'}).click()
  await p.getByRole('button',{name:'Open chat',exact:true}).click()
  await expect(message(p)).toHaveValue('Second')
  await expect(p.locator('.react-flow__node[data-id^="agent:managed:"]')).toHaveCount(1)
  await expect(p.locator('.react-flow__node[data-id^="agent:managed:"]')).toContainText('Second')
})

test('no local connection still allows task-only save and rechecking',async({page:p})=>{
  await desktop(p,'none')
  await dock(p,'Create a task: Offline')
  await expect(editor(p)).toContainText('No available agent')
  await expect(editor(p).getByRole('button',{name:'Create & chat'})).toBeDisabled()
  await editor(p).getByRole('button',{name:'Save task'}).click()
  await p.locator('.project-strip').getByRole('button',{name:'Main agent'}).click()
  await expect(p.getByRole('button',{name:'Check again',exact:true})).toBeVisible()
  expect(await requests(p)).toEqual([])
})

test('a failed task save does not leave a detached agent or send a first turn',async({page:p})=>{
  await desktop(p,'save-failed')
  await dock(p,'找个搭档帮我整理展览清单')
  await editor(p).getByRole('button',{name:'创建并对话'}).click()
  await expect(editor(p).getByRole('alert')).toContainText('Git unavailable')
  await expect(editor(p).getByLabel('Task name')).toHaveValue('展览准备')
  expect(await requests(p)).toHaveLength(1)
  await expect(p.locator('.react-flow__node[data-id^="agent:managed:"]')).toHaveCount(0)
})

test('a local model can also take the main thread, and Continue chat returns from Activity without another turn',async({page:p})=>{
  await desktop(p)
  await dock(p,'你能创建task么')
  const form=editor(p)
  await form.getByLabel('Task name').fill('展览准备')
  await form.getByLabel('Main agent',{exact:true}).selectOption('ollama')
  await expect(form.getByLabel('Main agent model')).toHaveValue('local:latest')
  await form.getByRole('button',{name:'创建并对话'}).click()
  await expect(message(p)).toHaveValue('展览准备')
  await p.getByRole('button',{name:'Activity',exact:true}).click()
  await p.getByRole('button',{name:'Continue chat',exact:true}).click()
  await expect(p.getByRole('button',{name:'Chat',exact:true})).toHaveAttribute('aria-pressed','true')
  expect(await requests(p)).toHaveLength(1)
})

test('without a local model, an informal request offers a task instead of grouping schedules',async({page:p})=>{
  await desktop(p,'none')
  await dock(p,'想让一个搭档和我一起推进这项任务')
  const answer=p.locator('.chat-answer').last()
  await expect(answer).toContainText('创建一个可以继续对话的主任务')
  await answer.getByRole('button',{name:'创建主任务'}).click()
  await expect(editor(p).getByLabel('Goal & expected deliverables')).toHaveValue('想让一个搭档和我一起推进这项任务')
  expect(await requests(p)).toHaveLength(0)
})
