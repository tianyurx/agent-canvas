import { expect, test, type Page } from '@playwright/test'

const card = (page: Page, id: string) => page.locator('.react-flow__node[data-id="agent:' + id + '"]')
const space = (page: Page, name: string) => page.getByRole('button', {name}).filter({has:page.locator('.space-count')})
const related = (page: Page) => page.locator('.canvas-card--related')
async function paths(page: Page, kind: string) {
  await page.locator('.path-toggle').click()
  await page.locator('[data-path="'+kind+'"]').click()
}

test('click shows children, another branch and a different workspace without switching scope', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('/')
  await space(page,'orbit').click()
  await expect(card(page,'signal-main')).toHaveCount(0)
  await card(page,'orbit-main').locator('.canvas-card__title').click()
  await expect(related(page)).toHaveCount(2)
  for (const id of ['atlas-main','orbit-main','orbit-csv','orbit-schema','signal-main']) {
    await expect(card(page,id)).toBeInViewport({ratio:0.99})
  }
  await expect(card(page,'atlas-main')).toContainText('feat/session-graph')
  await expect(card(page,'atlas-review')).toHaveCount(0)
  await expect(page.locator('.canvas-card--root')).toHaveCount(1)
  await expect(page.locator('[data-relation-kind=wait]')).toHaveCount(1)
  await expect(page.locator('[data-relation-kind=message]')).toHaveCount(2)
  if (process.env.SCR_DIR && test.info().project.name === 'chromium') {
    await page.screenshot({path:process.env.SCR_DIR+'/related.png'})
  }
  const pos = () => card(page,'signal-main').evaluate(el=>el.style.transform)
  const before = await pos()
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await expect.poll(pos).toEqual(before)
  await page.getByRole('button',{name:'Related 2'}).click()
  await expect(card(page,'atlas-main')).toHaveCount(0)
  await expect(card(page,'orbit-csv')).toBeVisible()
  await page.getByRole('button',{name:'Related 2'}).click()
  await paths(page,'wait')
  await expect(related(page)).toHaveCount(1)
  await expect(card(page,'atlas-main')).toHaveCount(0)
  await paths(page,'structure')
  await expect(related(page)).toHaveCount(0)
  await page.locator('.path-clear').click()
  await card(page,'signal-main').click()
  await expect(page.locator('.summary-title h2')).toHaveText('Review release checklist')
  await expect(card(page,'signal-main')).toHaveCount(1)
  await expect(page.locator('.react-flow__node[data-id="space:signal"]')).toHaveCount(1)
})

test('a repository keeps its memberships and hides unrelated branches',async ({page})=>{
  await page.goto('/')
  await page.getByRole('button',{name:'Open workbench studio/relay'}).click()
  await card(page,'orbit-main').click()
  await expect(card(page,'signal-main')).toHaveCount(1)
  await expect(card(page,'atlas-main')).toHaveCount(1)
  await expect(page.locator('.canvas-membership')).toHaveCount(2)
  await expect(page.locator('.react-flow__node[data-id="space:signal"]')).toHaveCount(0)
  await expect(page.locator('.interaction-button b')).toHaveText('2')
  await page.locator('.inspector [aria-label="Hide details"]').click()
  await expect(card(page,'signal-main')).toHaveCount(0)
})

test('page through hidden peers without opening their branches or claiming a transitive link',async ({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const now=Date.now()
    const spaces=['Release','Client','Design','Analytics','Docs','Support'].map((name,i)=>({
      id:'w'+i, name, project:'Studio', branch:'project/'+i, source:'conductor',
    }))
    const agents=spaces.map((s,i)=>({
      id:'a'+i,space:s.id,parent:null,provider:'Codex',kind:'session',title:'Check '+s.name,sid:s.id,
      model:'',total:null,context:null,status:'idle',updated:now-i*1000,linked:true,history:false,
    }))
    const relations=[1,2,3,4,5].map(i=>({
      source:i===5?'agent:a1':'agent:a0',target:'agent:a'+i,kind:'message',count:i,at:now-i*1000,evidence:'Example',
    }))
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      async invoke(command:string){
        if(command==='snapshot') return {agents,spaces,relations,scanned:Date.now(),warning:null}
        if(command==='pending_questions'||command==='artifact_sources') return []
        if(command==='detail') return {events:[],source:'conductor',warning:null,before:null,output:null}
        throw Error('Unexpected command')
      }
    }})
  })
  await page.goto('/')
  await space(page,'Release').click()
  await card(page,'a0').click()
  await expect(related(page)).toHaveCount(3)
  await expect(page.locator('[data-relation-kind=message]')).toHaveCount(3)
  await expect(card(page,'a4')).toHaveCount(0)
  await page.getByRole('button',{name:'Next related agents'}).click()
  await expect(related(page)).toHaveCount(1)
  await expect(card(page,'a4')).toBeInViewport()
  await expect(card(page,'a5')).toHaveCount(0)
  await expect(page.locator('[data-relation-kind=message]')).toHaveCount(1)
})

test('shared site connects through its own card, not an inferred message',async ({page})=>{
  await page.goto('/#artifacts')
  await space(page,'orbit').click()
  await card(page,'orbit-main').click()
  await paths(page,'artifact')
  await expect(card(page,'signal-main')).toHaveCount(0)
  await expect(related(page)).toHaveCount(2)
  await expect(page.locator('[data-relation-kind=message]')).toHaveCount(0)
  await expect(page.locator('[data-relation-kind=artifact]')).toHaveCount(5)
  await expect(page.locator('.canvas-card--artifact')).toHaveCount(2)
  await expect(card(page,'atlas-layout')).toHaveCount(1)
  await expect(card(page,'atlas-main')).toHaveCount(1)
  await card(page,'atlas-layout').click()
  await expect(page.locator('.summary-title h2')).toHaveText('Refine tree layout')
})

test('retain the saved location of a distant peer and offer a direct jump',async ({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.addInitScript(()=>{
    localStorage.setItem('canvas.card-positions.v1',JSON.stringify([
      [JSON.stringify([false,'orbit',null]),[['agent:signal-main',{x:5200,y:2500}]]],
    ]))
  })
  await page.goto('/')
  await space(page,'orbit').click()
  await card(page,'orbit-main').click()
  await expect(card(page,'orbit-main')).toBeInViewport({ratio:0.99})
  await expect(card(page,'signal-main')).not.toBeInViewport()
  await page.getByRole('button',{name:'Locate related agent'}).click()
  await expect(card(page,'signal-main')).toBeInViewport({ratio:0.99})
  await expect(card(page,'signal-main')).toHaveCSS('transform','matrix(1, 0, 0, 1, 5200, 2500)')
  await expect(page.locator('[data-relation-kind=wait]')).toHaveCount(1)
})

test('a collapsed branch stays closed until the user follows its related agent',async ({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('/')
  await page.locator('[data-id="space:signal"] .canvas-card__branch').click()
  await expect(card(page,'signal-main')).toHaveCount(0)
  await card(page,'orbit-main').click()
  const group = page.locator('[data-id="space:signal"] .canvas-card__branch')
  await expect(group).toHaveAttribute('aria-expanded','false')
  await expect(card(page,'signal-main')).toBeInViewport()
  await expect(page.getByTestId('rf__edge-agent:signal-main')).toHaveCount(0)
  await card(page,'signal-main').click()
  await expect(group).toHaveAttribute('aria-expanded','true')
  await expect(card(page,'signal-main')).toHaveCount(1)
  await expect(page.getByTestId('rf__edge-agent:signal-main')).toHaveCount(1)
  await expect(page.locator('.summary-title h2')).toHaveText('Review release checklist')
})

test('a search never pulls in a peer from outside its scope',async ({page})=>{
  await page.goto('/')
  await page.getByPlaceholder('Search workspaces or sessions').fill('Design release exports')
  await expect(card(page,'atlas-main')).toHaveCount(0)
  await card(page,'orbit-main').click()
  await expect(card(page,'signal-main')).toHaveCount(0)
  await expect(related(page)).toHaveCount(0)
  await expect(page.locator('.canvas-related')).toHaveCount(0)
})

test('an explicit task keeps outside peers out even though the repository view can show them',async ({page})=>{
  await page.goto('/')
  await page.getByRole('button',{name:'Open workbench studio/relay'}).click()
  await page.locator('[data-id=workbench] .canvas-card').click()
  await page.getByRole('dialog').getByLabel('Task name').fill('Task boundary')
  await page.getByRole('button',{name:'Save task'}).click()
  await expect(page.locator('[data-id=workbench] .canvas-card')).toContainText('Task boundary')
  await card(page,'orbit-main').click()
  await expect(card(page,'signal-main')).toHaveCount(0)
  await expect(card(page,'atlas-main')).toHaveCount(1)
  await expect(related(page)).toHaveCount(1)
})
