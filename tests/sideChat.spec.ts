import { expect, test } from '@playwright/test'

test('same-title side chat links only to its own main chat and keeps its own draft', async ({page}, info)=>{
  const main='11111111-1111-4111-8111-111111111111'
  const side='22222222-2222-4222-8222-222222222222'
  await page.addInitScript(({main,side})=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    localStorage.setItem('canvas.details.width.v1','458')
    const spaces=[{id:'local:codex',name:'Codex',project:'Local',source:'codex',branch:''}]
    const rows=[main,side,'33333333-3333-4333-8333-333333333333'].map((sid,i)=>({
      id:'l:codex:'+sid,space:'local:codex',kind:'local',parent:null,provider:'codex',sid,linked:true,history:false,
      title:'Demo · Release',model:'',sideOf:sid===side?main:undefined,status:i?'quiet':'working',
      updated:Date.now()-i*180000,total:null,context:null,
    }))
    const chat={main:'Checking the release build.',own:'',warn:false}
    Object.assign(window,{rows,chat,isTauri:true,__TAURI_INTERNALS__:{
      async invoke(name:string,args:{id:string}) {
        if (name==='snapshot') return {spaces,agents:structuredClone(rows),scanned:Date.now(),warning:null,relations:[],artifactDiscovery:false}
        if (name==='pending_questions'||name==='artifact_sources') return []
        if (name==='detail') {
          const text=args.id.endsWith(side)?chat.own:args.id.endsWith(main)?chat.main:'Unrelated conversation.'
          const events=text?[{kind:'assistant',at:rows[0].updated,name:'',error:false,text}]:[]
          const warning=chat.warn && args.id.endsWith(main)?'Source changed':null
          return {events,source:'codex',warning,before:null}
        }
        if (name==='runtime_detect') return ['codex']
        throw Error('Unexpected fixture command: '+name)
      }
    }})
  },{main,side})
  await page.goto('/')
  await page.locator('.filter-button').click()
  await page.getByLabel('Standalone sessions').check()
  await page.keyboard.press('Escape')
  const card=page.locator('[data-id="agent:l:codex:'+side+'"] .canvas-card')
  await expect(card).toContainText('Side chat')
  await card.click()
  await expect(page.locator('.canvas-counts')).toContainText('1 working')
  const state=page.locator('.inspector .agent-status')
  await expect(state).toHaveText('Quiet')
  await expect(page.getByText(/No messages in this side chat yet/)).toBeVisible()
  const preview=page.getByRole('region',{name:'Main chat preview'})
  await expect(preview).toContainText('Checking the release build.')
  await expect(preview).not.toContainText('Unrelated conversation.')
  const go=page.locator('.side-origin button')
  await expect(go).toContainText('View main chat · Working')
  const draft=page.locator('#session-message')
  await expect(draft).toHaveAttribute('placeholder','Write a message…')
  await page.screenshot({path:info.outputPath('side-chat.png')})
  await draft.fill('Private side note')
  await go.click()
  await expect(state).toHaveText('Working')
  await expect(page.locator('.report-chat')).toContainText('Checking the release build.')
  await expect(draft).toHaveValue('')
  await expect(page.locator('[data-id="agent:l:codex:'+main+'"] .canvas-card--selected')).toBeVisible()
  await expect(card).not.toHaveClass(/canvas-card--selected/)
  await page.screenshot({path:info.outputPath('main-chat.png')})
  await card.click()
  await expect(draft).toHaveValue('Private side note')
  await page.evaluate(()=>{Reflect.get(window,'chat').main='The build passed.'})
  await expect(preview).toContainText('The build passed.',{timeout:8000})
  await page.evaluate(()=>{Reflect.get(window,'chat').warn=true})
  await expect(preview).toContainText('Preview unavailable',{timeout:8000})
  await expect(preview).not.toContainText('The build passed.')
  await page.evaluate(()=>{Object.assign(Reflect.get(window,'chat'),{own:'Side conversation only.',warn:false})})
  await expect(page.locator('.inspector .report-chat')).toContainText('Side conversation only.',{timeout:8000})
  await expect(preview).toHaveCount(0)
  await expect(draft).toHaveValue('Private side note')
  await page.evaluate(()=>Reflect.get(window,'rows').shift())
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await expect(page.locator('.side-origin')).toContainText('Main chat unavailable')
  await expect(go).toHaveCount(0)
  await expect(preview).toHaveCount(0)
  await expect(page.locator('.canvas-counts')).toContainText('0 working')
})
