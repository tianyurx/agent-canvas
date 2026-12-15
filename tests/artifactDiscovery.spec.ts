import { test, expect, type Page } from '@playwright/test'

const edges = (page: Page) => page.locator('[data-relation-kind="artifact"]')
const shelf = (page: Page, name: string) => page.locator('.shelf-link').filter({hasText:name})
const toggle = (page: Page) => page.getByRole('button',{name:'Auto-link outputs'})
async function fixture(page: Page) {
  await page.addInitScript(() => {
    const spaces = [{id:'w', name:'Branch', project:'Workshop', branch:'main', source:'conductor'}]
    const agents = ['designer','reviewer'].map(id=>({
      id, space:'w', parent:null, title:id, status:'working', kind:'session', provider:'Codex', sid:id,
      updated:10, linked:true, history:false, model:'', total:null, context:null,
    }))
    const calls: string[] = []
    // Isolate manual actions from the recurring startup inventory.
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    Object.assign(window,{isTauri:true, calls, __TAURI_INTERNALS__:{async invoke(command: string,args: {ids:string[]}) {
      if (command === 'snapshot') return {spaces,agents,scanned:Date.now(),relations:[],warning:null,artifactDiscovery:true}
      if (command === 'detail') return {events:[],before:null,source:'fixture',output:null,warning:null}
      if (command === 'artifact_sources') {
        calls.push(command)
        return args.ids.map(id=>({id,items:id===sessionStorage.getItem('excluded') ? [] : [
          {address:'/tmp/screen.png',kind:id==='designer'?'output':'reference',at:10},
          {address:'https://canvas.invalid/preview',kind:'reference',at:8},
        ]}))
      }
      if (command === 'open_artifact') { calls.push(command); return }
      if (command === 'preview_artifact') {
        calls.push(command)
        if (sessionStorage.getItem('missing')) throw 'The artifact file was not found.'
        const canvas=document.createElement('canvas')
        return Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),x=>x.charCodeAt(0)).buffer
      }
      throw new Error('Unsupported fixture command')
    }}})
  })
  await page.goto('/')
  await expect(edges(page)).toHaveCount(4)
}

const calls = (page:Page) => page.evaluate(()=>Reflect.get(window,'calls') as string[])
test('a stale detected image points to rescan and the editable path', async ({page}) => {
  await fixture(page)
  await page.evaluate(() => sessionStorage.setItem('missing', 'yes'))
  await shelf(page, 'screen.png').click()
  await page.getByRole('button', {name:'Preview image'}).click()
  const warning = page.locator('.artifact-info [role=alert]')
  await expect(warning).toContainText('Rescan outputs')
  await expect(warning).toContainText('Save and edit links')
  await page.getByRole('button', {name:'Save and edit links'}).click()
  await expect(page.getByLabel('URL or absolute file path')).toHaveValue('/tmp/screen.png')
  expect((await calls(page)).filter(x=>x!=='artifact_sources')).toEqual(['preview_artifact'])
})

test('shared artifact evidence is local and ephemeral until pinned, and previews require a click', async ({page})=>{
  await fixture(page)
  await expect(page.locator('.canvas-card--artifact')).toHaveCount(2)
  await expect(page.locator('.shelf-row')).toHaveCount(2)
  await expect(page.getByRole('button',{name:'Show 2 linked artifacts for designer'})).toBeVisible()
  await shelf(page,'screen.png').click()
  await expect(page.locator('.artifact-proof')).toHaveCount(2)
  await expect(page.locator('.artifact-proof').filter({hasText:'File change recorded'})).toHaveCount(1)
  await expect(page.locator('.artifact-proof').filter({hasText:'Mentioned in reply'})).toHaveCount(1)
  expect((await calls(page)).filter(x=>x!=='artifact_sources')).toEqual([])
  expect(await page.evaluate(()=>localStorage.getItem('canvas.artifacts.v1'))).toBeNull()
  await page.getByRole('button',{name:'Preview image'}).click()
  await expect(page.locator('.artifact-preview')).toHaveJSProperty('naturalWidth',300)
  await shelf(page,'canvas.invalid').click()
  await expect(page.locator('.artifact-preview')).toHaveCount(0)
  expect((await calls(page)).filter(x=>x!=='artifact_sources')).toEqual(['preview_artifact'])
  await page.getByRole('button',{name:'Open website'}).click()
  expect((await calls(page)).filter(x=>x!=='artifact_sources')).toEqual(['preview_artifact','open_artifact'])
  await page.getByRole('button',{name:'Keep in library'}).click()
  const stored=await page.evaluate(()=>localStorage.getItem('canvas.artifacts.v1'))
  expect(stored).toContain('https://canvas.invalid/preview')
  expect(stored).not.toMatch(/screen\.png|"kind"/)
  await toggle(page).click()
  await expect(page.locator('.shelf-row')).toHaveCount(1)
  await expect(edges(page)).toHaveCount(2)
  await expect(page.locator('.artifact-proof').filter({hasText:'Linked manually'})).toHaveCount(2)
  await page.reload()
  await expect(toggle(page)).toHaveAttribute('aria-pressed','false')
  await expect(edges(page)).toHaveCount(2)
  expect(await calls(page)).toEqual([])
})

test('hiding and rescanning restores valid owners only and retains the other card identity',async ({page})=>{
  await fixture(page)
  const image = page.locator('.react-flow__node').filter({hasText:'screen.png'})
  const id = await image.getAttribute('data-id')
  await shelf(page,'canvas.invalid').click()
  await page.getByRole('button',{name:'Hide until rescan'}).click()
  await expect(edges(page)).toHaveCount(2)
  await expect(shelf(page,'canvas.invalid')).toHaveCount(0)
  await page.evaluate(()=>sessionStorage.setItem('excluded','reviewer'))
  await page.getByRole('button',{name:'Rescan outputs'}).click()
  await expect(shelf(page,'canvas.invalid')).toHaveCount(1)
  await expect(page.getByRole('button',{name:'Show 2 linked artifacts for reviewer'})).toHaveCount(0)
  await expect(edges(page)).toHaveCount(2)
  await expect(image).toHaveAttribute('data-id',id!)
  await shelf(page,'screen.png').click()
  await expect(page.locator('.artifact-proof')).toHaveCount(1)
  await expect(page.locator('.artifact-proof')).toContainText('File change recorded')
})
test('selecting an older session adds its artifacts without evicting recent owners', async ({page})=>{
  await page.addInitScript(()=>{
    const spaces = [{id:'w', name:'Preview', project:'Design', branch:'main', source:'conductor'}]
    const agents = Array.from({length:1500},(_,i)=>({
      id:'n'+i, space:'w', parent:i<40?null:'n'+(i%40), title:'owner-'+i, status:'idle',
      kind:i<40?'session':'child', provider:'Codex', sid:'n'+i, updated:i,
      linked:true, history:false, model:'', total:null, context:null,
    }))
    const scanned: string[][] = []
    Object.assign(window,{isTauri:true,scanned,__TAURI_INTERNALS__:{async invoke(cmd:string,args:{ids:string[]}) {
      if (cmd==='snapshot') return {spaces,agents,scanned:Date.now(),relations:[],warning:null,artifactDiscovery:true}
      if (cmd==='detail') return {events:[],before:null,source:'fixture',output:null,warning:null}
      if (cmd==='artifact_sources') {
        scanned.push(args.ids)
        return args.ids.map(id=>({id,items:['n0','n4','n1499'].includes(id)
          ? [{address:'/tmp/'+id+'.png',kind:'reference',at:10}] : []}))
      }
      throw new Error('Unsupported fixture command')
    }}})
  })
  await page.goto('/')
  await expect(shelf(page,'n4.png')).toHaveCount(1)
  await expect(shelf(page,'n1499.png')).toHaveCount(1)
  await expect(shelf(page,'n0.png')).toHaveCount(0)
  const batches = () => page.evaluate(()=>Reflect.get(window,'scanned') as string[][])
  expect(new Set((await batches()).flat()).size).toBe(48)
  await page.getByLabel('Search workspaces or sessions').fill('owner-0')
  await page.locator('.react-flow__node[data-id="agent:n0"] .canvas-card').click()
  await expect(shelf(page,'n0.png')).toHaveCount(1)
  await expect(shelf(page,'n4.png')).toHaveCount(1)
  await expect(page.locator('.shelf-link')).toHaveCount(3)
  expect(new Set((await batches()).flat()).size).toBe(49)
  expect((await batches()).every(batch=>batch.length<=6)).toBe(true)
})

test('selecting a warmed session recovers both local pages without opening either or assigning the sibling',async({page})=>{
  await page.addInitScript(()=>{
    const spaces=[{id:'w',name:'Marketing',project:'Studio',branch:'main',source:'conductor'}]
    const agents=['dashboard','neighbor'].map(id=>({id,space:'w',parent:null,title:id,status:'idle',kind:'session',
      provider:'Claude',sid:id,updated:10,linked:true,history:false,model:'',total:null,context:null}))
    localStorage.setItem('canvas.auto-setup.v1','off')
    const calls:string[]=[]
    Object.assign(window,{isTauri:true,calls,__TAURI_INTERNALS__:{async invoke(command:string,args:{ids:string[],focused?:string}){
      if(command==='snapshot')return {spaces,agents,scanned:Date.now(),relations:[],warning:null,artifactDiscovery:true}
      if(command==='detail')return {events:[],before:null,source:'fixture',output:null,warning:null}
      if(command==='artifact_sources'){
        calls.push(args.focused??'background')
        return args.ids.map(id=>({id,items:args.focused===id && id==='dashboard'?[
          {address:'/project/.context/artifacts/analytics/index.html',kind:'output',at:10},
          {address:'/project/.context/site/board.html',kind:'reference',at:8},
        ]:[]}))
      }
      if(command.includes('artifact'))calls.push(command)
      return []
    }}})
  })
  await page.goto('/')
  await expect.poll(()=>calls(page)).toContain('background')
  await page.locator('[data-id="agent:dashboard"] .canvas-card').click()
  await expect(edges(page)).toHaveCount(2)
  await page.getByRole('button',{name:'Artifacts 2',exact:true}).click()
  const files=page.getByRole('region',{name:'Agent artifacts'})
  await expect(files.locator('button')).toHaveCount(2)
  await expect(files).toContainText('analytics · index.html')
  await expect(files).toContainText('board.html')
  await expect(files).toContainText('Mentioned')
  await expect(files).toContainText('File change')
  await page.locator('[data-id="agent:neighbor"] .canvas-card').click()
  await expect.poll(()=>calls(page)).toContain('neighbor')
  await expect(page.getByRole('button',{name:'Artifacts',exact:true}).filter({hasText:'Artifacts'}).first()).toBeVisible()
  await expect(files).toHaveCount(0)
  await expect(edges(page)).toHaveCount(2)
  expect((await calls(page)).filter(s=>s.includes('artifact'))).toEqual([])
})
