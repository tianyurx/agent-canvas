import { expect, test, type Page } from '@playwright/test'

const card = (page:Page, key:string) => page.locator('.react-flow__node[data-id="'+key+'"]')
const lead = (page:Page) => card(page,'agent:lead')
const sort = (page:Page) => page.getByRole('button',{name:'Sort nodes'})
const history = (page:Page) => page.evaluate(()=>JSON.parse(localStorage.getItem('canvas.branch-order.v1')!).visits)
const order = (page:Page) => page.locator('.react-flow__node[data-id^="agent:"]').evaluateAll(nodes=>
  nodes.filter(n=>n.getAttribute('data-id')!=='agent:lead')
    .sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top)
    .map(n=>n.getAttribute('data-id')!.slice(6)))
async function setup(page:Page) {
  await page.addInitScript(()=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const spaces=[{id:'w',name:'网站改版',directoryName:'alpine',project:'产品开发',source:'conductor',branch:'mobile'}]
    const now=Date.now()
    const agent=(id:string,title:string,status:string,index:number,parent:string|null='lead')=>({
      id,space:'w',parent,provider:index%2?'claude':'codex',kind:parent?'child':'session',
      title,sid:id,model:'',total:null,context:null,status,updated:now-index*1000,created:now-60000+1000*index,linked:true,history:false,
    })
    const agents=[agent('lead','改进移动端体验','idle',0,null),agent('review','验收导航布局','done',1),
      agent('idle','校对英文文案','idle',2),agent('run','验证窄屏布局','working',3),
      agent('wait','确认首页设计','waiting',4),agent('other','检查深色模式','idle',5),
      agent('fix','修复图片加载','error',6),agent('grand','核对间距','idle',7,'wait')]
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      async invoke(command:string){
        if(command==='snapshot') return {agents,spaces,relations:[],scanned:Date.now(),warning:null}
        if(command==='pending_questions'||command==='artifact_sources') return []
        if(command==='detail') return {events:[],source:'conductor',warning:null,before:null,output:null}
        throw Error('Unexpected fixture command')
      }
    }})
  })
  await page.goto('/')
  await expect(lead(page)).toBeVisible()
}
test('open only the next level, keep details and pagination, and collapse with the arrow',async({page})=>{
  await page.setViewportSize({width:980,height:680})
  await setup(page)
  const workspace=card(page,'space:w')
  const arrow=workspace.locator('.canvas-card__branch')
  await arrow.click()
  await expect(lead(page)).toHaveCount(0)
  await workspace.locator('.canvas-card__title').click()
  await expect(workspace.locator('.canvas-card')).toHaveClass(/canvas-card--selected/)
  await expect(lead(page)).toBeInViewport()
  await expect(lead(page).locator('.canvas-card__branch')).toHaveAttribute('aria-expanded','false')
  await workspace.locator('.canvas-card__title').click()
  await expect(arrow).toHaveAttribute('aria-expanded','true')
  await lead(page).press('Enter')
  await expect.poll(()=>order(page)).toEqual(['wait','fix','run','review'])
  await expect(lead(page).locator('.canvas-card')).toHaveClass(/canvas-card--selected/)
  await expect(card(page,'agent:wait')).toBeInViewport({ratio:0.95})
  await expect(card(page,'agent:review')).toBeInViewport({ratio:0.95})
  await expect(card(page,'agent:grand')).toHaveCount(0)
  await expect(page.locator('.canvas-card--more')).toBeInViewport({ratio:0.95})
  await page.locator('.canvas-card--more').click()
  await expect.poll(()=>order(page)).toHaveLength(6)
  await lead(page).locator('.canvas-card__title').click()
  await expect.poll(()=>order(page)).toHaveLength(6)
  await lead(page).locator('.canvas-card__branch').click()
  await expect.poll(()=>order(page)).toHaveLength(0)
  await lead(page).press('Space')
  await expect.poll(()=>order(page)).toEqual(['wait','fix','run','review'])
  await card(page,'agent:wait').locator('.canvas-card__title').click()
  await expect(card(page,'agent:grand')).toBeInViewport()
  // Drilling four levels deep in a narrow view pans the root offscreen.
  await page.getByRole('button',{name:'Fit visible nodes'}).click()
  await expect(arrow).toBeInViewport()
  await arrow.click()
  await workspace.locator('.canvas-card__title').click()
  await expect.poll(()=>order(page)).toHaveLength(0)
})
test('pin a sibling without opening it, keep stable on refresh, and change the sort explicitly',async({page})=>{
  await setup(page)
  await lead(page).locator('.canvas-card__title').click()
  const choose=async(name:string)=>{
    await sort(page).click()
    await page.getByRole('button',{name,exact:true}).click()
  }
  await expect(card(page,'space:w')).toBeInViewport()
  const fix=card(page,'agent:fix'),run=card(page,'agent:run')
  await run.hover()
  await run.locator('.card-pin').click()
  await expect.poll(()=>order(page)).toEqual(['run','wait','fix','review'])
  await expect(lead(page).locator('.canvas-card')).toHaveClass(/canvas-card--selected/)
  await page.reload()
  await lead(page).locator('.canvas-card__title').click()
  await expect(run.locator('.card-pin')).toHaveAttribute('aria-pressed','true')
  await run.locator('.card-pin').click()
  await expect.poll(()=>order(page)).toEqual(['wait','fix','run','review'])
  await run.locator('.canvas-card__title').click()
  await fix.locator('.canvas-card__title').click()
  await run.locator('.canvas-card__title').click()
  await card(page,'agent:review').locator('.canvas-card__title').click()
  const visits=await history(page)
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await expect.poll(()=>order(page)).toEqual(['wait','fix','run','review'])
  expect(await history(page)).toEqual(visits)
  await choose('Recently opened')
  await expect.poll(()=>order(page)).toEqual(['review','run','fix','wait'])
  await choose('Most opened · 7 days')
  await expect.poll(()=>order(page)).toEqual(['run','review','fix','wait'])
  await choose('Newest created')
  await expect.poll(()=>order(page)).toEqual(['fix','other','wait','run'])
  await sort(page).click()
  await page.getByLabel('Remember opens for 7 days').uncheck()
  await expect(page.getByRole('button',{name:'Recently opened'})).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(sort(page)).toBeFocused()
  await page.reload()
  await lead(page).locator('.canvas-card__title').click()
  await expect.poll(()=>order(page)).toEqual(['fix','other','wait','run'])
  expect(await history(page)).toEqual([])
})
test('drag without expanding, restore the position after reload and reset it with Layout',async({page})=>{
  await setup(page)
  const point=()=>lead(page).evaluate(el=>(el as HTMLElement).style.transform)
  const before=await point()
  const box=(await lead(page).boundingBox())!
  await page.mouse.move(box.x+10,box.y+10)
  await page.mouse.down()
  await page.mouse.move(box.x+60,box.y+135,{steps:10})
  await page.mouse.up()
  await expect.poll(point).not.toBe(before)
  await expect(lead(page).locator('.canvas-card__branch')).toHaveAttribute('aria-expanded','false')
  expect(await history(page)).toEqual([])
  const after=await point()
  await page.reload()
  await expect.poll(point).toBe(after)
  await page.getByRole('button',{name:'Auto layout'}).click()
  await expect.poll(point).toBe(before)
  await page.reload()
  await expect.poll(point).toBe(before)
})
