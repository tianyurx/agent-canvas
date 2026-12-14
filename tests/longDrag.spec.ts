import { expect, test, type Locator, type Page } from '@playwright/test'

const card = (page: Page, id: string) => page.locator('.react-flow__node[data-id="' + id + '"]')
const canvas = (page: Page) => page.locator('.agent-canvas')
const lines = (page: Page) => page.locator('.react-flow__edge-path')
const viewport = (page: Page) => page.locator('.react-flow__viewport').evaluate(node => node.style.transform)
const box = async (node: Locator) => (await node.boundingBox())!

// Verify that real stroke pixels are painted between cards, not just that a path exists.
async function checkPaint(page: Page, path: Locator) {
  const zone = await box(canvas(page))
  const samples = await path.evaluate(node => {
    const p = node as SVGPathElement
    const matrix = p.getScreenCTM()!
    const length = p.getTotalLength()
    const color = getComputedStyle(p).stroke.match(/\d+/g)!.slice(0, 3).map(Number)
    const points = []
    for (let d = 4; d < length; d += 2) {
      const {x,y} = p.getPointAtLength(d).matrixTransform(matrix)
      if (document.elementFromPoint(x, y)?.closest('.react-flow__node,button,.canvas-controls')) continue
      points.push([x,y])
    }
    return {points, color}
  })
  const png = await canvas(page).screenshot({scale:'css'})
  const painted = await page.evaluate(async ({image, zone, samples}) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + image
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(img,0,0)
    const pixels = ctx.getImageData(0,0,c.width,c.height).data
    return samples.points.filter(([x,y]) => {
      for (let dy=-2;dy<=2;dy++) for (let dx=-2;dx<=2;dx++) {
        const i = 4 * ((Math.floor(y - zone.y)+dy)*c.width + Math.floor(x - zone.x)+dx)
        if (samples.color.every((v,k) => pixels[i+k] >= v * 0.59 && pixels[i+k] <= v + 18)) return true
      }
      return false
    }).length
  }, {image:png.toString('base64'),zone,samples})
  expect(painted).toBeGreaterThan(12)
}

for (const width of [1550, 1850]) test('a long drag to the screen edge keeps the opposite endpoint and painted links in view at ' + width, async ({page}) => {
  // Allow for the new workbench column and preserve the 640px drag threshold.
  await page.setViewportSize({width, height:930})
  await page.goto('/')
  await page.getByRole('button',{name:'Hide details',exact:true}).first().click()
  const node = card(page,'agent:atlas-main')
  const target = card(page,'agent:orbit-main')
  const parent = card(page,'space:atlas')
  const message = page.locator('.canvas-relation .react-flow__edge-path[id*="atlas-main"][id*="orbit-main"]')
  const branch = page.getByTestId('rf__edge-agent:atlas-main').locator('.react-flow__edge-path')
  await expect(lines(page)).toHaveCount(14)
  const bounds = await box(canvas(page))
  const start = await box(node)
  await page.mouse.move(start.x+45,start.y+31)
  // Hiding details resizes the canvas. React Flow can still be applying that
  // resize when the edges first mount. Measure immediately before pointer-down.
  const original = await viewport(page)
  await page.mouse.down()
  for (const [x,y] of [[730,320],[1040,540],[1300,630],[bounds.x+bounds.width-2,725]]) {
    await page.mouse.move(x,y,{steps:10})
    expect(await viewport(page)).toEqual(original)
    await expect(lines(page)).toHaveCount(14)
  }
  // Hold the pointer against the border for several animation frames.
  await page.evaluate(() => new Promise<void>(resolve => {
    let frames = 0
    const tick = () => ++frames >= 16 ? resolve() : requestAnimationFrame(tick)
    requestAnimationFrame(tick)
  }))
  await expect(parent).toBeInViewport({ratio:0.95})
  await expect(target).toBeInViewport({ratio:0.95})
  expect(await viewport(page)).toEqual(original)
  await expect(node).toBeInViewport({ratio:0.95})
  await checkPaint(page,branch)
  await checkPaint(page,message)
  await page.mouse.up()
  expect(await viewport(page)).toEqual(original)
  const end = await box(node)
  expect(end.x-start.x).toBeGreaterThan(width === 1850 ? 640 : 400)
  expect(bounds.x + bounds.width - (end.x + end.width)).toBeCloseTo(8,0)
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await expect(lines(page)).toHaveCount(14)
  await expect.poll(async () => (await box(node)).x).toBeCloseTo(end.x,0)
  await checkPaint(page,branch)
  await checkPaint(page,message)
  await page.getByRole('button',{name:'Fit visible nodes'}).click()
  await expect.poll(() => viewport(page)).not.toEqual(original)
  await node.hover()
  await expect(page.getByRole('button',{name:'Open message evidence (3)'})).toBeInViewport()
  await checkPaint(page,message)
})

test('fixed node anchors work even when WebView defers card measurement', async ({page}) => {
  await page.addInitScript(() => {
    const Native = window.ResizeObserver
    window.ResizeObserver = class extends Native {
      observe(target:Element, options?:ResizeObserverOptions) {
        if (!target.classList.contains('react-flow__node')) super.observe(target,options)
      }
    }
  })
  await page.goto('/')
  await expect(page.locator('.canvas-card')).toHaveCount(12)
  await expect(lines(page)).toHaveCount(14,{timeout:2000})
  await page.getByRole('button',{name:'Open workbench studio/relay'}).click()
  await expect(page.locator('.canvas-membership')).toHaveCount(2)
  await expect(page.getByTestId('graph-relation')).toHaveCount(2)
})
test('distant cards keep painted links at minimum zoom in a compact window', async ({ page }) => {
  await page.setViewportSize({width: 970, height: 640})
  await page.goto('/')
  await page.getByRole('button',{name:'Hide details',exact:true}).first().click()
  await expect(lines(page)).toHaveCount(14)
  const zoom = page.locator('.canvas-controls__zoom')
  for (let i = 0; i < 10 && await zoom.innerText() !== '18%'; i++) {
    await page.getByRole('button',{name:'Zoom out'}).click()
    await page.waitForTimeout(220)
  }
  await expect(zoom).toHaveText('18%')
  const zone = await box(canvas(page))
  const message = page.locator('.canvas-relation .react-flow__edge-path[id*="atlas-main"][id*="orbit-main"]')
  const branch = page.getByTestId('rf__edge-agent:atlas-main').locator('.react-flow__edge-path')
  const drag = async (id: string, x: number, y: number) => {
    const node = card(page, 'agent:' + id)
    const start = await box(node)
    await page.mouse.move(start.x+start.width/2,start.y+start.height/2)
    await page.mouse.down()
    await page.mouse.move(zone.x+x,zone.y+y,{steps:14})
    await checkPaint(page, message)
    await page.mouse.up()
    await expect(node).toBeInViewport({ratio:0.96})
  }
  await drag('atlas-main', zone.width-6, zone.height-10)
  await drag('orbit-main', 5, 14)
  const span = await message.evaluate(p => (p as SVGPathElement).getTotalLength())
  expect(span).toBeGreaterThan(3000)
  await checkPaint(page, branch)
  await checkPaint(page, message)
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await expect(lines(page)).toHaveCount(14)
  await checkPaint(page, message)
})
test('a branch held through an automatic refresh keeps its workbench and interaction paths painted', async ({page}) => {
  await page.setViewportSize({width:970,height:640})
  await page.addInitScript(() => {
    const spaces = Array.from({length:24}, (_,i) => ({
      id:'w'+String(i).padStart(2,'0'), name:'Branch '+i, branch:'topic/'+i,
      project:'Harbor', repository:'project:harbor', source:'conductor'
    }))
    const relations = [{source:'space:w13',target:'space:w14',kind:'message',count:3,at:1,evidence:'synthetic'}]
    let scans = 0
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{async invoke(command:string) {
      if (command !== 'snapshot') throw Error('Unexpected call')
      document.body.dataset.scans = String(++scans)
      return {spaces,agents:[],relations,scanned:scans,warning:null}
    }}})
  })
  await page.goto('/')
  await page.getByRole('button',{name:'Open workbench Harbor'}).click()
  for (const count of [16,24]) {
    const more = page.locator('.canvas-card--more')
    await expect(more).toBeInViewport({ratio:0.9})
    await more.click()
    await expect(page.locator('.canvas-membership')).toHaveCount(count)
  }
  await page.getByRole('button',{name:'Fit visible nodes'}).click()
  await expect(page.locator('.canvas-controls__zoom')).toHaveText('18%')
  const message = page.locator('.canvas-relation .react-flow__edge-path')
  const branch = page.getByTestId('rf__edge-space:w13').locator('.react-flow__edge-path')
  const node = card(page,'space:w13')
  await expect(node).toBeInViewport({ratio:0.96})
  const start = await box(node)
  const zone = await box(canvas(page))
  await page.mouse.move(start.x+start.width/2,start.y+start.height/2)
  await page.mouse.down()
  await page.mouse.move(zone.x+zone.width-9,zone.y+36,{steps:15})
  const scans = await page.locator('body').getAttribute('data-scans')
  await expect.poll(() => page.locator('body').getAttribute('data-scans'),{timeout:8000}).not.toBe(scans)
  await expect(lines(page)).toHaveCount(25)
  await checkPaint(page,branch)
  await checkPaint(page,message)
  await page.mouse.up()
  expect((await box(node)).x-start.x).toBeGreaterThan(180)
  await checkPaint(page,branch)
  await checkPaint(page,message)
})
