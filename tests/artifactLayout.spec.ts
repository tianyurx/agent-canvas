import { test, expect, type Page } from '@playwright/test'

const node = (page: Page, id: string) => page.locator('.react-flow__node[data-id="' + id + '"]')
const badges = (page: Page) => page.locator('[data-relation-kind="artifact"]')

async function fixture(page: Page) {
  await page.setViewportSize({width:970,height:640})
  await page.addInitScript(() => {
    const spaces = Array.from({length:13},(_,i) => ({
      id:'w'+i, name:'Branch '+i, project:'Workshop', branch:'branch/'+i, source:'conductor'
    }))
    const agent = (id: string, space: string, parent: string | null, updated: number) => ({
      id, space, parent, title:id, status:'working', kind:parent?'child':'session', provider:'Codex', sid:id,
      updated, linked:true, history:false, model:'', total:null, context:null
    })
    const agents = spaces.map(({id},i)=>agent('session-'+i,id,null,100-i))
    agents.push(agent('reviewer','w0','session-0',1))
    for (let i=0; i<7; i++) agents.push(agent('other-'+i,'w12',null,85-i))
    agents.push(agent('artist','w12','other-6',10))
    const owner = {key:'agent:session-0', at:1}
    const records = Array.from({length:6},(_,i)=>({
      id:'artifact:'+String(i).padStart(32,'0'), name:i?'Image '+i:'Shared site',
      address:i?'/tmp/fixture-'+i+'.png':'https://fixture.invalid/',
      links:i?[owner]:[owner,{key:'agent:artist',at:2}]
    }))
    localStorage.setItem('canvas.artifacts.v1', JSON.stringify(records))
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{async invoke(command: string){
      if (command === 'snapshot') return {spaces,agents,scanned:Date.now(),relations:[],warning:null}
      if (command === 'detail') return {events:[],before:null,source:'fixture',output:null,warning:null}
      if (command === 'artifact_sources') return []
      throw new Error('Unsupported fixture command')
    }}})
  })
  await page.goto('/')
  await expect(badges(page)).toHaveCount(6)
}

test('a compact artifact count frames a group without covering the branch toggle or moving any cards', async ({page}) => {
  await fixture(page)
  const owner = node(page,'agent:session-0')
  const button = owner.getByRole('button',{name:'Show 6 linked artifacts for session-0'})
  const branch = owner.locator('.canvas-card__branch')
  await expect(button).toBeVisible()
  await expect(branch).toBeVisible()
  const b = (await button.boundingBox())!
  const t = (await branch.boundingBox())!
  expect(b.x+b.width <= t.x || b.y >= t.y+t.height).toBe(true)
  const cards = page.locator('.canvas-card--artifact')
  const transforms = () => page.locator('.react-flow__node').evaluateAll(nodes=>nodes.map(n=>(n as HTMLElement).style.transform))
  const before = await transforms()
  await button.click()
  await expect(owner).toBeInViewport({ratio:0.98})
  for (const card of await cards.all()) await expect(card).toBeInViewport({ratio:0.98})
  expect(await transforms()).toEqual(before)
  await expect(node(page,'agent:artist')).toHaveCount(0)
  const visible = await cards.evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect()))
  for (const [i, a] of visible.entries()) {
    for (const b of visible.slice(i+1)) {
      expect(a.right<=b.left || b.right<=a.left || a.bottom<=b.top || b.bottom<=a.top).toBe(true)
    }
  }
  const box = (await owner.boundingBox())!
  await page.mouse.move(box.x+10,box.y+10)
  await page.mouse.down()
  await page.mouse.move(box.x-36,box.y+105,{steps:9})
  await page.mouse.up()
  await expect.poll(transforms).not.toEqual(before)
  await expect(badges(page)).toHaveCount(6)
  const moved = await transforms()
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await expect.poll(transforms).toEqual(moved)
})

test('opening a shared artifact reveals an older collapsed subagent and fits both endpoints', async ({page}) => {
  await fixture(page)
  const artist = node(page,'agent:artist')
  const site = page.locator('.canvas-card--artifact').filter({hasText:'Shared site'})
  await expect(artist).toHaveCount(0)
  const close = page.getByRole('button',{name:'Hide details',exact:true}).first()
  if (await close.isVisible()) await close.click()
  await page.locator('.shelf-link').filter({hasText:'Shared site'}).click()
  await expect(badges(page)).toHaveCount(7)
  await expect(site).toHaveCount(1)
  await expect(artist).toBeInViewport({ratio:0.98})
  await expect(node(page,'agent:session-0')).toBeInViewport({ratio:0.98})
  await expect(site).toBeInViewport({ratio:0.98})
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await expect(badges(page)).toHaveCount(7)
  await expect(artist).toBeInViewport({ratio:0.98})
  await artist.locator('.canvas-card__title').click()
  await expect(artist.locator('.canvas-card')).toHaveClass(/canvas-card--selected/)
  await expect(badges(page)).toHaveCount(7)
})

test('opening an image uses the width remaining after the inspector opens', async ({page}) => {
  await fixture(page)
  const close = page.getByRole('button',{name:'Hide details',exact:true}).first()
  if (await close.isVisible()) await close.click()
  await page.locator('.shelf-link').filter({hasText:'Image 1'}).click()
  const image = page.locator('.canvas-card--artifact').filter({hasText:'Image 1'})
  await expect(image.locator('.lucide-image')).toHaveCount(1)
  await expect(image).toBeInViewport({ratio:0.98})
  await expect(node(page,'agent:session-0')).toBeInViewport({ratio:0.98})
  await expect(page.locator('.canvas-card--artifact .lucide-globe')).toHaveCount(1)
  await expect(node(page,'agent:artist')).toHaveCount(0)
})
