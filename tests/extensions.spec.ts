import {test,expect,type Page} from '@playwright/test'
const panel=(page:Page)=>page.getByRole('dialog',{name:'Connections'})
const open=async(page:Page)=>{
  await page.goto('/')
  await page.getByRole('button',{name:'Settings',exact:true}).click()
  await panel(page).getByRole('button',{name:'Extensions',exact:true}).click()
}
test('follow a packaged skill to its plugin and MCP, compare tools and inspect sources',async({page})=>{
  await open(page)
  const p=panel(page)
  await expect(p.locator('.ex-row')).toHaveCount(7)
  await p.getByLabel('Search extensions').fill('release-notes')
  await expect(p.locator('.ex-card')).toHaveCount(2)
  await expect(p.locator('.ex-detail')).toContainText('different SKILL.md')
  await p.getByRole('button',{name:/From project-tools/}).click()
  await expect(p.locator('.ex-detail h3')).toHaveText('project-tools')
  await expect(p.locator('.ex-card')).toHaveCount(3)
  await expect(p.locator('.ex-state')).toHaveText(['Enabled','Cached','Enabled'])
  await expect(p.getByText('Disable…')).toHaveCount(1)
  await p.getByRole('button',{name:/MCP · issues/}).click()
  await expect(p.locator('.ex-detail')).toContainText('different connection types')
  await p.getByLabel('Extension host').selectOption('claude')
  await expect(p.locator('.ex-row')).toHaveCount(1)
  await expect(p.locator('.ex-card')).toHaveCount(2)
  await p.getByRole('button',{name:'Sources'}).click()
  await expect(p.locator('.ex-sources')).toContainText('~/.claude.json')
  await p.getByRole('button',{name:'Back to list'}).click()
  await p.getByLabel('Search extensions').fill('missing-server')
  await p.getByRole('button',{name:'Reset filters'}).click()
  await p.getByLabel('Compare only').check()
  await expect(p.locator('.ex-row')).toHaveCount(5)
  await expect(p.locator('.ex-list')).not.toContainText('Cache only')
  await p.getByLabel('Search extensions').press('Enter')
  await expect(p).toBeVisible()
})
test('preview requires explicit confirmation, offers inverse, and resets on close',async({page})=>{
  await open(page)
  const p=panel(page)
  await p.getByLabel('Search extensions').fill('design')
  await p.getByText('Enable…').click()
  await expect(p.locator('.ex-review')).toContainText('false → true')
  await p.getByText('Cancel',{exact:true}).click()
  await expect(p.locator('.ex-state').first()).toHaveText('Disabled')
  await p.getByText('Enable…').click()
  await p.getByText('Confirm change').click()
  await expect(p.locator('.ex-state').first()).toHaveText('Enabled')
  await p.getByText('Undo…').click()
  await expect(p.locator('.ex-review')).toContainText('true → false')
  await p.getByText('Confirm undo').click()
  await expect(p.locator('.ex-state').first()).toHaveText('Disabled')
  await p.getByText('Enable…').click()
  await p.getByText('Confirm change').click()
  await p.getByText('New agent',{exact:true}).click()
  await p.getByRole('button',{name:'Extensions',exact:true}).click()
  await p.getByLabel('Search extensions').fill('design')
  await expect(p.locator('.ex-state').first()).toHaveText('Disabled')
})

test('macOS bridge is demand-only and stale confirmation never retries or exposes an error payload',async({page})=>{
  await page.addInitScript(()=>{
    const events:string[]=[]
    Object.defineProperty(navigator,'userAgent',{value:'Macintosh'})
    // Isolate manual actions from the recurring startup inventory.
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    Object.assign(window,{events,isTauri:true,__TAURI_INTERNALS__:{async invoke(cmd:string,args:any){
      if(cmd==='snapshot')return {spaces:[],agents:[],scanned:Date.now(),relations:[],warning:null}
      if(cmd==='extension_inventory'){
        events.push(cmd)
        if(events.filter(e=>e===cmd).length>2)throw Error('private context')
        return {items:[{kind:'plugin',name:'build@studio',source:'$CODEX_HOME/config.toml',id:'sample',host:'codex',state:'enabled'}],
          sources:[{id:'x',status:'partial',label:'test',host:'codex',count:1}]}
      }
      if(cmd==='review_extension_switch'){events.push(cmd);return 'private review'}
      if(cmd==='apply_extension_switch'){
        events.push(cmd+' '+String(args.revision==='private review' && !args.enabled && args.name==='build@studio' && args.kind==='plugin'))
        await new Promise(r=>setTimeout(r,130))
        throw Error('secret message')
      }
      return []
    }}})
  })
  const recorded=()=>page.evaluate(()=>(window as any).events)
  await page.goto('/')
  await page.getByRole('button',{name:'Settings',exact:true}).click()
  const p=panel(page)
  expect(await recorded()).toEqual([])
  await p.getByText('Extensions',{exact:true}).click()
  await p.getByText('Disable…').click()
  await expect(p.locator('.ex-review')).toBeVisible()
  expect(await recorded()).toEqual(['extension_inventory','review_extension_switch'])
  await p.getByText('Confirm change').evaluate(b=>{(b as HTMLButtonElement).click();(b as HTMLButtonElement).click()})
  await expect(p.locator('.ex-notice')).toContainText('unconfirmed')
  expect(await recorded()).toEqual(['extension_inventory','review_extension_switch','apply_extension_switch true','extension_inventory'])
  await expect(p.locator('.ex-state')).toHaveText('Enabled')
  await p.getByLabel('Refresh extensions').click()
  await expect(p.getByRole('alert')).toContainText('Unable to read')
  await expect(p).not.toContainText(/private context|private review|secret message|build@studio/)
  await expect(p.locator('.ex-card')).toHaveCount(0)
})
test('settings keep the review and source list inside a narrow window',async({page})=>{
  await open(page)
  const p=panel(page)
  for(const width of [1260,970,692,390]){
    await page.setViewportSize({width,height:640})
    await expect(p.locator('.ex-row').first()).toBeVisible()
    const overflow=await p.evaluate(d=>[d,...d.querySelectorAll('.ex-root,.ex-list,.ex-detail,.ex-bar,.ex-body')].filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>x.className))
    expect(overflow).toEqual([])
  }
  await p.getByLabel('Search extensions').fill('design')
  await p.getByText('Enable…').click()
  await expect(p.getByText('Confirm change')).toBeInViewport()
})
