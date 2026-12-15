import { expect, test, type Page } from '@playwright/test'

const card = (page: Page, id: string) => page.locator('.react-flow__node[data-id="' + id + '"]')
const daily = (page: Page) => card(page,'workbench:project:daily')
const development = (page: Page) => card(page,'workbench:github:dev')
const button = (page:Page, name:string) => page.getByRole('button',{name,exact:true})
async function setup(page:Page, extra = 0) {
  await page.addInitScript(extra=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const titles=['旅行安排','读书笔记','课程复习','交通费用','每周计划']
    const spaces=[
      ...Array.from({length:5+extra},(_,i)=>({id:'d'+i, name:titles[i]||'计划 '+i, project:'日常',
        branch:'day/plan-'+i, repository:'project:daily',source:'conductor'})),
      {id:'code',name:'网站改版',project:'程序开发',branch:'feat/home',repository:'github:dev',source:'conductor'},
      {id:'api',name:'接口测试',project:'程序开发',branch:'feat/api',repository:'github:dev',source:'conductor'},
      {id:'local',name:'Codex',project:'Local',branch:'',source:'local'}
    ]
    const now=Date.now()
    const agents=spaces.map((s,i)=>({
      id:'a-'+s.id, space:s.id, parent:null, kind:s.id==='local'?'local':'session', provider:i%2?'Codex':'Claude',
      title:['确认行程','整理本周笔记','检查学习计划'][i]||'Review '+s.name, model:'', sid:s.id,
      status:i===0?'waiting':'idle', total:null,context:null, updated:now-i*1000,linked:true,history:false
    }))
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      async invoke(command:string) {
        if(command==='snapshot')return {spaces,agents,relations:[],scanned:Date.now(),warning:null}
        if(command==='pending_questions'||command==='artifact_sources')return []
        if(command==='detail')return {events:[],before:null,source:'conductor',warning:null}
        throw Error('Unexpected command')
      }
    }})
  },extra)
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('/')
  await expect(daily(page)).toBeVisible()
}
test('All workspaces shows the same workbenches as the sidebar and keeps local sessions independent',async ({page})=>{
  await setup(page)
  await page.locator('.filter-button').click()
  await page.getByLabel('Standalone sessions').check()
  await page.keyboard.press('Escape')
  await expect(daily(page)).toBeInViewport({ratio:0.98})
  await expect(daily(page)).toContainText('日常')
  await expect(development(page)).toContainText('程序开发')
  await expect(daily(page).locator('.canvas-card__branch')).toHaveText('5')
  await expect(page.locator('.canvas-membership')).toHaveCount(7)
  await expect(page.locator('.canvas-membership [marker-end]')).toHaveCount(0)
  await expect(page.locator('.canvas-card--root')).toHaveCount(8)
  await expect(page.locator('.canvas-counts')).toContainText('18 nodes')
  await expect(page.locator('.all-spaces .space-count')).toHaveText('18')
  await expect(page.locator('.interaction-button b')).toHaveText('0')
  await expect(page.getByTestId('rf__edge-space:local')).toHaveCount(0)
  await expect(card(page,'space:d0')).toContainText('旅行安排')
  await button(page,'Collapse 日常 workspaces').click()
  await expect(card(page,'space:d0')).toHaveCount(0)
  await expect(development(page)).toBeVisible()
  await expect(card(page,'space:local')).toBeVisible()
  await expect(page.locator('.canvas-membership')).toHaveCount(2)
  await expect(page.locator('h1')).toHaveText('All workspaces')
  await button(page,'Expand 日常 workspaces').click()
  await expect(card(page,'space:d0')).toBeVisible()
  await daily(page).locator('.canvas-card__title').click()
  await expect(page.locator('h1')).toHaveText('日常')
  await expect(page.locator('.canvas-card--workbench')).toHaveCount(1)
  await expect(page.locator('.canvas-membership')).toHaveCount(5)
  await expect(card(page,'space:d0')).toContainText('day/plan-0')
  await button(page,'Close workbench').click()
  await expect(daily(page)).toBeVisible()
  await development(page).press('Enter')
  await expect(page.locator('h1')).toHaveText('程序开发')
  await button(page,'Close workbench').click()
  await button(page,'Show workspace map').click()
  await expect(page.locator('.canvas-card--workbench')).toHaveCount(0)
  await expect(page.locator('.canvas-membership')).toHaveCount(0)
})
test('workbench pages are independent and search shows only matching members', async ({page})=>{
  await setup(page, 6)
  await expect(card(page,'space:d10')).toHaveCount(0)
  await expect(card(page,'space:code')).toBeVisible()
  await expect(daily(page).locator('.canvas-card__branch')).toHaveText('11')
  await button(page,'Fit visible nodes').click()
  const more = card(page,'more:workbench:project:daily')
  await expect(more).toContainText('More workspaces')
  const position=()=>more.evaluate(node=>node.style.transform)
  const start=await position()
  const count=more.locator('.canvas-card__remaining')
  await count.hover()
  await page.mouse.down()
  const box=(await count.boundingBox())!
  await page.mouse.move(box.x-64,box.y-32,{steps:8})
  await page.mouse.up()
  await expect.poll(position).not.toBe(start)
  await expect(card(page,'space:d10')).toHaveCount(0)
  await more.locator('button').click()
  await expect(card(page,'space:d10')).toBeVisible()
  await expect(more).toHaveCount(0)
  const search=page.getByLabel('Search workspaces or sessions')
  await search.fill('计划 10')
  await search.press('Enter')
  await expect(daily(page).locator('.canvas-card__branch')).toHaveText('1')
  await expect(development(page)).toHaveCount(0)
  await expect(page.locator('.canvas-counts')).toContainText('3 nodes')
  await expect(card(page,'space:d10')).toBeInViewport()
  await search.fill('Codex local only missing')
  await search.press('Enter')
  await expect(page.locator('.canvas-card--workbench')).toHaveCount(0)
  await expect(page.locator('.canvas-empty')).toBeVisible()
})
test('a dragged workbench keeps its identity and membership across refresh and reload', async ({page})=>{
  await setup(page)
  const board=daily(page)
  const position=()=>board.evaluate(node=>node.style.transform)
  const start=await position()
  const box=(await board.boundingBox())!
  await page.mouse.move(box.x+32,box.y+24)
  await page.mouse.down()
  await page.mouse.move(box.x+72,box.y+102,{steps:10})
  await expect(page.locator('.canvas-membership')).toHaveCount(7)
  await page.mouse.up()
  await expect.poll(position).not.toBe(start)
  const end=await position()
  await button(page,'Refresh').click()
  await expect.poll(position).toBe(end)
  await page.reload()
  await expect.poll(position).toBe(end)
  await expect(page.locator('.canvas-membership')).toHaveCount(7)
  await expect(page.locator('h1')).toHaveText('All workspaces')
})
