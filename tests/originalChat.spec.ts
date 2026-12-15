import { test, expect, type Page } from '@playwright/test'

test.use({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'})

const a='11111111-1111-4111-8111-aaaaaaaaaaaa'
const b='22222222-2222-4222-8222-aaaaaaaaaaaa'
const local=(client:string,sid=a)=>'l:'+client+':'+sid
const button=(p:Page,name:string)=>p.locator('.inspector-bar').getByRole('button',{name,exact:true})
const calls=(p:Page)=>p.evaluate(()=>(window as any).calls)
const select=(p:Page,id:string)=>p.locator('.react-flow__node[data-id="agent:'+id+'"]').press('Enter')

async function desktop(p:Page,source='codex',child=false){
  await p.addInitScript(({source,a,b,child})=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const w=window as any
    const conductor=source==='conductor'
    const provider=conductor?'claude':source.split(':')[0]
    const space=conductor?'studio':'local:'+provider
    const spaces=[{id:space,source:conductor?source:provider,name:conductor?'Website':provider,project:conductor?'Studio':'Local',branch:''}]
    const agents=[a,b].map((sid,i)=>({
      sid,id:conductor?(i?'report':'root'):'l:'+source+':'+sid,
      space,kind:conductor?(i?'child':'session'):'local',provider,
      parent:conductor&&i?'root':null,title:conductor?(i?'Review report':'Website team'):'Release checklist',
      status:conductor?(i?'done':'idle'):'quiet',linked:true,history:false,total:null,context:null,model:'',updated:Date.now()-150000
    }))
    if(child)Object.assign(agents[1],{id:'cx:'+b,parent:agents[0].id,kind:'child'})
    Object.assign(w,{isTauri:true,calls:[],__TAURI_INTERNALS__:{async invoke(command:string,args:any){
      if(command==='snapshot')return {spaces,agents,relations:[],scanned:Date.now(),warning:null}
      if(command==='pending_questions'||command==='artifact_sources')return []
      if(command==='runtime_detect')return ['claude','codex']
      if(command==='detail')return {source:'history',before:null,warning:null,events:[
        {kind:'user',text:'Review the release checklist.',at:800},
        {kind:'assistant',text:'The checks passed. No changes were published.',at:1000},
      ]}
      if(['open_original','handoff','session_message','runtime_turn','conductor_send'].includes(command)){
        w.calls.push({command,args})
        if(w.fail)throw 'No unique active Claude Desktop chat found.'
        if(w.wait)return new Promise(resolve=>{w.finish=resolve})
        return 'Requested'
      }
      throw Error('Unexpected service '+command)
    }}})
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text:string)=>{w.copied=text}}})
  },{source,a,b,child})
  await p.emulateMedia({reducedMotion:'reduce'})
  await p.goto('/')
  if(source!=='conductor'){
    await p.locator('.filter-button').click()
    await p.getByLabel('Standalone sessions').check()
    await p.keyboard.press('Escape')
  }
  await select(p,source==='conductor'?'root':local(source))
}

test('same-title Codex sessions use their own full ID and leave the draft untouched',async({page:p})=>{
  await desktop(p)
  const draft=p.locator('.session-compose textarea')
  await draft.fill('Unsent notes')
  await p.locator('.inspector-summary').getByRole('button',{name:'Locate on canvas'}).click()
  expect(await calls(p)).toEqual([])
  await p.evaluate(()=>{(window as any).wait=true})
  const launch=button(p,'Open in Codex')
  await launch.click()
  await expect(launch).toBeDisabled()
  await expect(draft).toHaveValue('Unsent notes')
  await p.evaluate(()=>{const w=window as any;w.wait=false;w.finish()})
  await select(p,local('codex',b))
  await button(p,'Session details').click()
  await launch.click()
  expect(await calls(p)).toEqual([a,b].map(sid=>({command:'open_original',args:{id:local('codex',sid),reveal:false}})))
  expect(await p.evaluate(()=>(window as any).copied)).toBeUndefined()
  await select(p,local('codex'))
  await expect(draft).toHaveValue('Unsent notes')
})

test('a Codex child with a thread opens its own session',async({page:p})=>{
  await desktop(p,'codex',true)
  await select(p,'cx:'+b)
  await button(p,'Open in Codex').click()
  expect(await calls(p)).toEqual([{command:'open_original',args:{id:'cx:'+b,reveal:false}}])
})

test('an unmapped Claude session offers explicit resume and log actions without sending',async({page:p})=>{
  await desktop(p,'claude')
  await p.evaluate(()=>{(window as any).fail=true})
  await button(p,'Open in Claude').click()
  await expect(p.locator('.original-options [role=status]')).toContainText('No unique active')
  await button(p,'Copy resume command').click()
  expect(await p.evaluate(()=>(window as any).copied)).toBe('claude --resume '+a)
  await p.evaluate(()=>{(window as any).fail=false})
  await button(p,'Show in Finder').click()
  expect(await calls(p)).toEqual([false,true].map(reveal=>({command:'open_original',args:{id:local('claude'),reveal}})))
})

test('Conductor uses the exact parent with an empty handoff even with a draft',async({page:p})=>{
  await desktop(p,'conductor')
  const draft=p.locator('#draft-text')
  await draft.fill('Do not copy')
  await button(p,'Open in Conductor').click()
  await expect(draft).toHaveValue('Do not copy')
  await select(p,'report')
  await button(p,'Open parent in Conductor').click()
  await button(p,'Original session options').click()
  await button(p,'Show in Finder').click()
  const parent={command:'handoff',args:{id:'root',text:''}}
  expect(await calls(p)).toEqual([parent,parent,{command:'open_original',args:{id:'report',reveal:true}}])
})

test('app-only targets do not promise thread selection and fit a narrow inspector',async({page:p})=>{
  await desktop(p,'antigravity:ide')
  await p.locator('.details-pane').evaluate(node=>{(node as HTMLElement).style.width='274px'})
  const app=button(p,'Open Antigravity IDE')
  await expect(app).toHaveAttribute('title',/app only/)
  await app.click()
  await button(p,'Original session options').click()
  await button(p,'Copy session ID').click()
  expect(await p.evaluate(()=>(window as any).copied)).toBe(a)
  await p.locator('.original-options').evaluate(node=>{
    const rect=node.getBoundingClientRect(),pane=node.closest('.inspector')!.getBoundingClientRect()
    if(rect.right>pane.right||rect.left<pane.left)throw Error('Overflow')
  })
  await p.keyboard.press('Escape')
  await expect(p.locator('.original-options')).toHaveCount(0)
  expect(await calls(p)).toEqual([{command:'open_original',args:{id:local('antigravity:ide'),reveal:false}}])
})

test('other local clients can locate the selected log and the browser preview never invokes a native opener',async({page:p})=>{
  await p.goto('/')
  await expect(p.locator('.original-chat')).toHaveCount(0)
  await desktop(p,'copilot')
  await button(p,'Show in Finder').click()
  expect(await calls(p)).toEqual([{command:'open_original',args:{id:local('copilot'),reveal:true}}])
})

test.describe('non-Mac desktop',()=>{
  test.use({userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'})
  test('provides a folder fallback for app-only integrations',async({page:p})=>{
    await desktop(p,'vscode:workspace')
    await expect(button(p,'Open VS Code')).toHaveCount(0)
    await button(p,'Show log folder').click()
    expect(await calls(p)).toEqual([{command:'open_original',args:{id:local('vscode:workspace'),reveal:true}}])
  })
})
