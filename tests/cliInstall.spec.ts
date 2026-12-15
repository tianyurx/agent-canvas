import {expect, test, type Page} from '@playwright/test'
import catalog from '../src/cliReleases.json' with {type:'json'}

async function fixture(page:Page,mac=true,session=false){
  await page.addInitScript(({mac,session})=>{
    if(session)localStorage.setItem('canvas.auto-setup.v1','off')
    Object.defineProperty(navigator,'userAgent',{value:mac?'Macintosh':'Linux'})
    const w=window as any
    const f=w.fixture={installed:[] as string[],calls:[] as string[],installs:[] as any[],error:''}
    const sid='11111111-1111-4111-8111-111111111111'
    const updated=Date.now()-300000
    const spaces=session?[{id:'local:codex',name:'Codex',project:'Local',source:'codex',branch:''}]:[]
    const agents=session?[{id:'l:codex:'+sid,space:'local:codex',kind:'local',parent:null,provider:'codex',sid,linked:true,history:false,
      title:'Local example',model:'',status:'quiet',updated,total:null,context:null}]:[]
    w.isTauri=true
    w.__TAURI_INTERNALS__={async invoke(name:string,args:any){
      f.calls.push(name)
      if(name==='snapshot')return {spaces,agents,relations:[],scanned:Date.now(),warning:null,artifactDiscovery:false}
      if(name==='detail')return {source:'codex',warning:null,before:null,events:[{kind:'assistant',text:'Reviewed.',at:updated}]}
      if(name==='pending_questions'||name==='artifact_sources')return []
      if(name==='runtime_detect')return [...f.installed]
      if(name==='runtime_install_cli'){
        f.installs.push(args)
        if(f.error)throw f.error
        f.installed.push(args.tool)
        return
      }
      if(name==='connector_status')return {state:'signed-out'}
      throw new Error('Unavailable in fixture')
    }}
  },{mac,session})
  await page.goto('/')
  if(session)return
  await page.getByRole('button',{name:'Automatic setup',exact:true}).click()
}
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})

test('CLI installation needs explicit confirmation and refreshes the hardware inventory',async({page},info)=>{
  await fixture(page)
  const codex=button(page,'Install Codex CLI')
  await codex.click()
  const approval=page.getByRole('dialog',{name:'Install Codex CLI',exact:true})
  await expect(approval).toContainText('~/.local/bin/codex')
  await expect(approval).toContainText(catalog.codex.version)
  await page.screenshot({path:info.outputPath('install-review.png')})
  await button(page,'Cancel').click()
  await expect(approval).toHaveCount(0)
  expect(await page.evaluate(()=>(window as any).fixture.installs)).toEqual([])
  await codex.click()
  await button(page,'Confirm install').click()
  await expect(approval).toHaveCount(0)
  await expect(codex).toHaveCount(0)
  await page.locator('.settings-hub').getByRole('button',{name:'New agent',exact:true}).click()
  await expect(page.locator('select[aria-label="Harness"]')).toHaveValue('codex')
  await expect(button(page,'Install Claude Code CLI')).toBeVisible()
  const f=await page.evaluate(()=>(window as any).fixture)
  expect(f.installs).toEqual([{tool:'codex',version:catalog.codex.version,confirmed:true}])
  expect(f.calls.filter((x:string)=>/provider_login|runtime_turn|session_message/.test(x))).toEqual([])
})

test('bad verification stays visible and requires another review',async({page})=>{
  await fixture(page)
  await page.locator('.settings-hub').getByRole('button',{name:'New agent',exact:true}).click()
  await button(page,'Install Claude Code CLI').click()
  await page.evaluate(()=>{(window as any).fixture.error='signature'})
  await button(page,'Confirm install').click()
  await expect(page.locator('.cli-review [role="alert"]')).toContainText('verification failed')
  await page.keyboard.press('Escape')
  await expect(page.locator('.cli-review')).toHaveCount(0)
  await expect(page.locator('.settings-hub')).toBeVisible()
  await page.locator('.settings-hub').getByRole('button',{name:'Accounts & usage',exact:true}).click()
  await page.evaluate(()=>{(window as any).fixture.error=''})
  await button(page,'Install Claude Code CLI').click()
  await button(page,'Confirm install').click()
  await expect(button(page,'Install Claude Code CLI')).toHaveCount(0)
  expect(await page.evaluate(()=>(window as any).fixture.installs.length)).toEqual(2)
})

test('other platforms do not expose the Mac installer',async({page})=>{
  await fixture(page,false)
  await expect(page.locator('.auto-panel')).toContainText('CLI not found')
  await expect(page.locator('.cli-install')).toHaveCount(0)
})

test('installing from a session keeps the message unsent and restores Send',async({page})=>{
  await fixture(page,true,true)
  await page.locator('.filter-button').click()
  await page.getByLabel('Standalone sessions').check()
  await page.keyboard.press('Escape')
  await page.locator('[data-id^="agent:l:codex:"] .canvas-card').click()
  const draft=page.locator('#session-message')
  await draft.fill('Keep this private until I press Send')
  await button(page,'Install Codex CLI').click()
  await button(page,'Confirm install').click()
  await expect(page.locator('.session-compose').getByRole('button',{name:'Send',exact:true})).toBeEnabled()
  await expect(draft).toHaveValue('Keep this private until I press Send')
  const f=await page.evaluate(()=>(window as any).fixture)
  expect(f.installs).toHaveLength(1)
  expect(f.calls.filter((x:string)=>/provider_login|runtime_turn|session_message/.test(x))).toEqual([])
})

test('adding another CLI preserves the selected agent',async({page})=>{
  await fixture(page)
  await page.evaluate(()=>{(window as any).fixture.installed=['claude']})
  await page.locator('.settings-hub').getByRole('button',{name:'New agent',exact:true}).click()
  const harness=page.locator('select[aria-label="Harness"]')
  await expect(harness).toHaveValue('claude')
  await button(page,'Install Codex CLI').click()
  await button(page,'Confirm install').click()
  await expect(button(page,'Install Codex CLI')).toHaveCount(0)
  await expect(harness).toBeEnabled()
  await expect(harness).toHaveValue('claude')
})
