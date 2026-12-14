import {expect,test,type Page} from '@playwright/test'

const hub=(p:Page)=>p.getByRole('dialog',{name:'Connections'})
const button=(p:Page,name:string)=>hub(p).getByRole('button',{name,exact:true})
const draft=(p:Page)=>hub(p).getByLabel('Your draft')
const calls=(p:Page)=>p.evaluate(()=>Reflect.get(window,'actions'))
const base='https://github.com/tianyurx/agent-canvas/'
const text='A private draft? #42 & 中文\nSecond line'

async function start(p:Page,mode:'native'|'denied'|'demo'){
  await p.addInitScript(mode=>{
    const actions:unknown[]=[]
    Object.defineProperty(navigator,'clipboard',{value:{async writeText(value:string){
      if(mode==='denied')throw Error('private error')
      actions.push(['copy',value])
    }}})
    Object.assign(window,{actions})
    if(mode==='demo')return
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      async invoke(command:string,args:unknown){
        if(command==='snapshot')return {agents:[],spaces:[],relations:[],scanned:1,warning:null}
        if(command==='pending_questions'||command==='runtime_detect')return []
        if(command==='open_artifact'||command==='runtime_turn'||JSON.stringify(args)?.includes('private draft')){
          actions.push([command,args])
          if(mode==='denied')throw Error('private error')
          return
        }
        throw Error('Unexpected command')
      }
    }})
  },mode)
  await p.goto('/')
  await p.getByRole('button',{name:'Settings',exact:true}).click()
  const search=hub(p).getByRole('searchbox',{name:'Search settings'})
  await search.fill('意见反馈')
  await search.press('Enter')
  await expect(draft(p)).toBeVisible()
}

test('manual feedback copies only the reviewed draft and opens fixed public destinations',async({page:p})=>{
  await start(p,'native')
  await expect(button(p,'Copy draft')).toBeDisabled()
  await draft(p).fill(text)
  await draft(p).press('Enter')
  await expect(draft(p)).toHaveValue(text+'\n')
  await button(p,'General').click()
  await hub(p).getByRole('button',{name:/^Feedback Suggest/}).click()
  await expect(draft(p)).toHaveValue(text+'\n')
  expect(await calls(p)).toEqual([])
  await button(p,'Copy draft').click()
  await expect(hub(p)).toContainText('Nothing sent')
  const wanted:unknown[]=[['copy',text+'\n']]
  for(const [choice,where,path] of [
    ['Suggest a feature','Open GitHub Ideas','discussions/new?category=ideas'],
    ['Report a bug','Open GitHub Issues','issues/new'],
    ['Ask a question','Open GitHub Q&A','discussions/new?category=q-a'],
    ['','Report a security issue privately','blob/main/SECURITY.md'],
  ]){
    if(choice)await button(p,choice).click()
    await hub(p).getByRole('button',{name:where}).click()
    wanted.push(['open_artifact',{address:base+path}])
    await expect.poll(()=>calls(p)).toEqual(wanted)
    await expect(draft(p)).toHaveValue(text+'\n')
  }
  await button(p,'Close connections').click()
  expect(await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).not.toContain('private draft')
  await p.getByRole('button',{name:'Settings',exact:true}).click()
  await button(p,'Feedback').click()
  await expect(draft(p)).toHaveValue('')
})

test('clipboard and opener failures keep the draft with manual fallbacks',async({page:p})=>{
  await start(p,'denied')
  await draft(p).fill(text)
  await button(p,'Copy draft').click()
  await expect(hub(p)).toContainText('copy it manually')
  await button(p,'Open GitHub Ideas').click()
  await expect(hub(p)).toContainText('Open this link manually')
  await expect(hub(p).locator('.feedback-pane code')).toHaveText(base+'discussions/new?category=ideas')
  await expect(hub(p)).not.toContainText('private error')
  await expect(draft(p)).toHaveValue(text)
  await button(p,'Report a bug').click()
  await expect(hub(p).locator('.feedback-pane code')).toHaveCount(0)
  expect(await calls(p)).toEqual([['open_artifact',{address:base+'discussions/new?category=ideas'}]])
})

test('narrow offline demo shows destinations without leaving the app or storing a draft',async({page:p})=>{
  await p.setViewportSize({width:390,height:780})
  await start(p,'demo')
  await draft(p).fill(text)
  await button(p,'Preview GitHub Ideas').click()
  await expect(hub(p)).toContainText('No website opened')
  expect(await hub(p).locator('.feedback-pane').evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true)
  expect(await calls(p)).toEqual([])
  expect(p.context().pages()).toHaveLength(1)
  await p.keyboard.press('Escape')
  await expect(hub(p)).toHaveCount(0)
})
