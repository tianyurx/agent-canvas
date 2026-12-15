import { expect, test } from '@playwright/test'

test('standalone Codex working count follows the node and inspector across refresh and filtering', async ({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const spaces=[{id:'local:codex',name:'Codex',project:'Local',source:'codex',branch:''}]
    const rows=['build','notes'].map((id,i)=>({
      id,space:'local:codex',kind:'local',parent:null,provider:'codex',sid:id,linked:true,history:false,
      title:i?'Review docs':'Prepare release',model:'',status:'recent',updated:Date.now()-8000,total:null,context:null,
    }))
    Object.assign(window,{rows,isTauri:true,__TAURI_INTERNALS__:{
      async invoke(name:string) {
        if (name==='snapshot') return {spaces,agents:structuredClone(rows),scanned:Date.now(),warning:null,relations:[],artifactDiscovery:false}
        if (name==='pending_questions'||name==='artifact_sources') return []
        if (name==='detail') return {events:[],source:'codex',warning:null,before:null}
        throw Error('Unexpected fixture command')
      }
    }})
  })
  await page.goto('/')
  await page.locator('.filter-button').click()
  await page.getByLabel('Standalone sessions').check()
  await page.keyboard.press('Escape')
  const card=page.locator('[data-id="agent:build"] .canvas-card')
  const counts=page.locator('.canvas-counts')
  const state=page.locator('.inspector .agent-status')
  await card.click()
  await expect(state).toHaveText('Recent')
  await expect(counts).toContainText('0 working')
  const refresh=async (status:string)=>{
    await page.evaluate(value=>{Reflect.get(window,'rows')[0].status=value},status)
    await page.getByRole('button',{name:'Refresh',exact:true}).click()
  }
  await refresh('working')
  await expect(counts).toContainText('1 working')
  await expect(card.locator('[data-status=working]')).toHaveText('Working')
  await expect(state).toHaveText('Working')
  await expect(state).toHaveAttribute('title',/90 seconds/)
  await page.locator('.filter-button').click()
  const filter=page.getByLabel('Working only')
  await filter.check()
  await expect(card).toBeVisible()
  await expect(page.locator('[data-id="agent:notes"]')).toHaveCount(0)
  await filter.uncheck()
  await page.keyboard.press('Escape')
  await refresh('recent')
  await expect(counts).toContainText('0 working')
  await expect(card.locator('[data-status=recent]')).toHaveText('Recent')
  await expect(state).toHaveText('Recent')
})
