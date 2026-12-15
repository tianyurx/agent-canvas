import { test, expect, type Page } from '@playwright/test'

const chat=(p:Page)=>p.locator('.scope-chat')
const box=(p:Page)=>chat(p).getByRole('textbox',{name:'Message',exact:true})
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const board=(p:Page)=>button(p,'Open workbench Studio').click()
const branch=(p:Page)=>p.locator('.react-flow__node[data-id="space:web"]').press('Enter')
const requests=(p:Page)=>p.evaluate(()=>(window as any).turns)

async function desktop(p:Page,mode='normal'){
  await p.addInitScript(mode=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const w=window as any
    const spaces=['web','qa','other'].map(id=>({id,source:'conductor',name:id==='web'?'Website':id==='qa'?'Checks':'Private',
      project:id==='other'?'Other':'Studio',repository:id==='other'?'project:other':'project:studio',branch:'feat/'+id}))
    const agents=spaces.map(s=>({id:'session-'+s.id,space:s.id,kind:'session',provider:'claude',title:'Review '+s.id,
      sid:'hidden-id-'+s.id,status:'idle',parent:null,linked:true,history:false,total:null,context:null,model:'',updated:1000}))
    Object.assign(w,{isTauri:true,turns:[],agents,otherCalls:[],__TAURI_INTERNALS__:{
      async invoke(command:string,args:any){
        if(command==='snapshot')return {spaces,agents:structuredClone(agents),relations:[],warning:null,scanned:Date.now()}
        if(command==='runtime_detect')return mode==='none'?[]:['codex','claude','unrelated']
        if(command==='artifact_sources'||command==='pending_questions')return []
        if(command==='detail')return {events:[{at:1000,kind:'assistant',text:'secret body'}],before:null,warning:null,source:'conductor'}
        if(command==='runtime_stop'){w.stop=args;w.finish();return}
        if(command==='runtime_turn'){
          const r=args.request
          w.turns.push(r)
          if(!r.prompt.startsWith('You are Canvas chat.'))return {text:'Worker reply'}
          if(mode==='slow')await new Promise<void>(resolve=>{w.finish=resolve})
          if(mode==='fail')throw {delivery:'unconfirmed',message:'Check the CLI before retrying.'}
          const {directory}=JSON.parse(r.prompt.split('\n').at(-1))
          const assignments=directory.map((s:any)=>({workspace:s.workspace,agent:s.agents[0]?.id??null,
            create:s.name==='Checks',title:s.name+' review',message:'Check '+s.name}))
          if(mode==='invalid')assignments.at(-1).workspace='w999'
          if(mode==='clarify')assignments.length=0
          return {text:JSON.stringify({answer:'Plan for review',assignments}),model:'reported',input:104,output:33}
        }
        if(command.includes('send')||command.includes('message')||command==='handoff')w.otherCalls.push(command)
        throw Error('No other service')
      }
    }})
  },mode)
  await p.emulateMedia({reducedMotion:'reduce'})
  await p.goto('/')
  await board(p)
  await expect(chat(p)).toBeVisible()
}
async function plan(p:Page){
  await expect(chat(p).locator('.scope-route')).toContainText('Codex')
  await box(p).fill('Review website and test plan')
  await button(p,'Plan').click()
}
test('Workbench plans across member branches and creates an editable Canvas child only after review',async({page:p})=>{
  await desktop(p)
  await expect(p.getByLabel('Workbench details')).toBeVisible()
  expect(await requests(p)).toEqual([])
  await chat(p).locator('.scope-route').click()
  await chat(p).getByLabel('Planning model',{exact:true}).selectOption('claude')
  await chat(p).getByLabel('Planning model ID').fill('sonnet')
  await box(p).fill('Review website and test plan')
  await button(p,'Plan').click()
  await expect(chat(p).locator('article')).toHaveCount(2)
  await expect(chat(p)).toContainText('104 / output 33 tokens')
  const [r]=await requests(p)
  expect(r).toMatchObject({harness:'claude',model:'sonnet',history:[]})
  expect(r.prompt).toContain('Website')
  expect(r.prompt).toContain('Checks')
  expect(r.prompt).not.toMatch(/hidden-id|Private|secret body|session-qa/)
  await expect(p.locator('.react-flow__node[data-id^="agent:managed:"]')).toHaveCount(0)
  await button(p,'Open draft').click()
  await expect(p.getByLabel('Instruction draft')).toHaveValue('Check Website')
  await p.locator('.react-flow__node[data-id=workbench]').press('Enter')
  await button(p,'Create and review draft').click()
  await expect(p.getByLabel('Managed agent message')).toHaveValue('Check Checks')
  await expect(p.locator('.react-flow__node[data-id^="agent:managed:"]')).toContainText('Checks review')
  await expect(p.locator('.react-flow__edge[data-id^="agent:managed:"]')).toHaveCount(1)
  expect(await requests(p)).toHaveLength(1)
  expect(await p.evaluate(()=>(window as any).otherCalls)).toEqual([])
  await p.locator('.react-flow__node[data-id=workbench]').press('Enter')
  await expect(chat(p).getByText('Open chat',{exact:true})).toHaveCount(2)
  await chat(p).getByText('Open chat',{exact:true}).last().click()
  await expect(p.getByLabel('Managed agent message')).toHaveValue('Check Checks')
  await p.getByLabel('Managed agent message').press('Control+Enter')
  await expect.poll(async()=> (await requests(p)).length).toBe(2)
  expect((await requests(p))[1]).toMatchObject({prompt:'Check Checks',history:[],model:'sonnet',harness:'claude'})
})
test('workspace isolation, no overwrite, late replies stay with their original scope',async({page:p})=>{
  await desktop(p,'slow')
  await box(p).fill('Workbench draft')
  await branch(p)
  await expect(box(p)).toBeEmpty()
  await p.locator('.react-flow__node[data-id="agent:session-web"]').press('Enter')
  await p.getByLabel('Instruction draft').fill('Keep this')
  await branch(p)
  await plan(p)
  await expect(button(p,'Stop')).toBeVisible()
  const [r]=await requests(p)
  expect(r.prompt).not.toMatch(/Checks|Private|Keep this|secret body|Workbench draft/)
  await p.locator('.react-flow__node[data-id=workbench]').press('Enter')
  await expect(box(p)).toHaveValue('Workbench draft')
  await p.evaluate(()=>(window as any).finish())
  await branch(p)
  await button(p,'Open draft').click()
  await expect(chat(p)).toContainText('already has a draft')
  await p.locator('.react-flow__node[data-id="agent:session-web"]').press('Enter')
  await expect(p.getByLabel('Instruction draft')).toHaveValue('Keep this')
  expect(await requests(p)).toHaveLength(1)
})
test('a changed session cannot be targeted by a stale plan',async({page:p})=>{
  await desktop(p)
  await plan(p)
  await expect(button(p,'Open draft')).toBeVisible()
  await p.evaluate(()=>{(window as any).agents[0].updated++})
  await button(p,'Refresh').click()
  await expect(chat(p)).toContainText('Destination changed')
  await expect(button(p,'Open draft')).toHaveCount(0)
})
for(const mode of ['invalid','slow','fail','none','clarify']){
  test('planner handles '+mode+' without automatic dispatch or retries',async({page:p})=>{
    await desktop(p,mode)
    if(mode==='none'){
      await expect(chat(p)).toContainText('Connect Codex')
      await box(p).fill('Unsent')
      await box(p).press('Enter')
      expect(await requests(p)).toHaveLength(0)
      return
    }
    await plan(p)
    if(mode==='slow'){
      await button(p,'Stop').click()
      expect(await p.evaluate(()=>(window as any).stop.token)).toBe((await requests(p))[0].token)
    }
    if(mode==='clarify'){
      await expect(chat(p)).toContainText('Plan for review')
      await button(p,'Edit request').click()
    }else await expect(chat(p).getByRole('alert')).toBeVisible()
    await expect(box(p)).toHaveValue('Review website and test plan')
    await expect(chat(p).locator('article')).toHaveCount(0)
    expect(await requests(p)).toHaveLength(1)
    expect(await p.evaluate(()=>(window as any).otherCalls)).toEqual([])
  })
}

test('prepare the whole plan once without starting workers or changing the dock',async({page:p})=>{
  await desktop(p)
  await p.locator('.canvas-dock textarea').fill('Private unsent dock draft')
  await plan(p)
  await button(p,'Prepare all drafts').click()
  await expect(chat(p)).toContainText('2 / 2 drafts prepared')
  await expect(button(p,'Prepare all drafts')).toHaveCount(0)
  await expect(p.locator('.canvas-dock textarea')).toHaveValue('Private unsent dock draft')
  const turns=await requests(p)
  expect(turns).toHaveLength(1)
  expect(turns[0].prompt).not.toContain('Private unsent')
  await chat(p).getByText('Open chat',{exact:true}).first().click()
  await expect(p.getByLabel('Instruction draft')).toHaveValue('Check Website')
  await p.locator('.react-flow__node[data-id=workbench]').press('Enter')
  await chat(p).getByText('Open chat',{exact:true}).last().click()
  await expect(p.getByLabel('Managed agent message')).toHaveValue('Check Checks')
  expect(await requests(p)).toHaveLength(1)
})
