import { expect, test, type Page } from '@playwright/test'

const key = 'canvas.conductor.handoffs.v1'
const code = '/fixture/apps/site.ts'
const clean = '<testsuites tests="2" failures="0" errors="0"><testsuite tests="2"><testcase name="one"/><testcase name="two"/></testsuite></testsuites>'
const failed = '<testsuite tests="3" failures="1" errors="1" skipped="1"><testcase name="one"><failure>PRIVATE TRACE</failure></testcase><testcase name="two"><error/></testcase><testcase name="three"><skipped/></testcase></testsuite>'
const verdict = (p:Page) => p.getByRole('button',{name:'Checks passed',exact:true})
const xml = (p:Page, data:string) => p.getByLabel('JUnit XML report').setInputFiles({
  name:'private.xml', mimeType:'application/xml', buffer:Buffer.from(data),
})
const calls = (p:Page) => p.evaluate(() => (window as any).checks)

async function setup(p:Page, mac = true) {
  await p.addInitScript(({key,code,mac}) => {
    Object.defineProperty(navigator,'userAgent',{value:mac?'AppleWebKit (Macintosh)':'Linux'})
    const now = Date.now()
    const source = 's:12345678-0000-4000-8000-000000000001'
    const target = 's:12345678-0000-4000-8000-000000000002'
    const third = 's:12345678-0000-4000-8000-000000000003'
    const rows = [target,third].map((id,index)=>({source,target:id,token:String(index+1).repeat(32),
      at:now-120000,posted:now-100000,replied:now-80000}))
    if (!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify(rows))
    localStorage.setItem('canvas.auto-setup.v1','off')
    localStorage.setItem('canvas.artifacts.v1',JSON.stringify([code,'/fixture/other/site.ts','/fixture/header.png'].map((address,i)=>({
      name:'Site',id:'artifact:'+String(i+1).repeat(32),address,links:[{at:now-35000,key:'agent:'+(i===1?third:target)}]
    }))))
    const checks:unknown[]=[]
    const w=window as any
    Object.assign(window,{isTauri:true,disk:'edited',checks,__TAURI_INTERNALS__:{
      async invoke(cmd:string,args:any) {
        if (cmd==='snapshot') return {
          spaces:[{id:'workspace',name:'Web',source:'conductor',project:'Studio',branch:'main'}],
          agents:[source,target,third].map(id=>({id,space:'workspace',provider:id===source?'Claude':'Codex',
            kind:'session',title:id===source?'Brief':'Implementation',status:'idle',updated:now-9000,history:false,
            linked:true,parent:null,total:null,context:null,sid:'',model:'test'})),
          relations:[],scanned:Date.now(),warning:null,
        }
        if (cmd==='detail') return {events:[],before:null,source:'test',output:null,warning:null}
        if (cmd==='handoff_status') return []
        if (cmd.startsWith('code_')) checks.push({cmd,args})
        if (cmd==='code_snapshot') return args.revision===w.disk ? null : {
          revision:w.disk,exists:true,history:[
            {id:w.disk,kind:'external',at:now-20000},
            {id:'midway',kind:'external',at:now-95000},
            {id:'base',kind:w.missing?'missing':'external',at:now-110000},
            {id:'older',kind:'baseline',at:now-150000},
          ],
        }
        if (cmd==='code_review_diff' && args.commit==='base' && args.address===code && args.revision===w.disk)
          return '--- before\n+++ after\n@@ -1 +1 @@\n-old value\n+new value'
        throw Error('Unsupported fixture action')
      },
    }})
  },{key,code,mac})
  await p.goto('/')
  await p.locator('.relay-trigger').click()
  await expect(p.locator('.relay-row')).toHaveCount(2)
  await p.locator('.relay-row').first().click()
  await p.getByText('Review files & tests').click()
}

test('a failing report stays separate from a reply and cannot leak into a new review',async({page})=>{
  await setup(page)
  await xml(page,failed)
  await expect(page.getByText(/0\/3 passed/)).toContainText('1 failed · 1 error · 1 skipped')
  await expect(page.getByText('Failed · one')).toBeVisible()
  await expect(page.locator('.relay-review')).not.toContainText('PRIVATE TRACE')
  await expect(verdict(page)).toBeDisabled()
  await page.getByText(/Review files & tests/).click()
  await expect(verdict(page)).toBeDisabled()
  await page.getByRole('button',{name:'Needs rework'}).click()
  await page.getByRole('button',{name:'All handoffs'}).click()
  await page.locator('.relay-row').last().click()
  await expect(verdict(page)).toBeEnabled()
  await expect(page.getByText('Failed · one')).toHaveCount(0)
  const saved=await page.evaluate(key=>localStorage.getItem(key),key)
  expect(JSON.parse(saved!)[0].review.result).toBe('rework')
  expect(saved).not.toMatch(/PRIVATE TRACE|private\.xml|skipped|failure|fixture/)
})

test('an all-pass report needs explicit confirmation and the user makes the final decision',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  await setup(page,false)
  await expect(page.getByLabel('Linked source file')).toHaveCount(0)
  await xml(page,clean)
  await expect(page.getByText(/2\/2 passed/)).toBeVisible()
  await expect(verdict(page)).toBeDisabled()
  await page.getByLabel(/I checked this report/).check()
  await expect(verdict(page)).toBeEnabled()
  expect(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)!)[0].review,key)).toBeUndefined()
  await xml(page,failed)
  await expect(verdict(page)).toBeDisabled()
  await xml(page,clean)
  await expect(page.getByLabel(/I checked this report/)).not.toBeChecked()
  await page.getByLabel(/I checked this report/).check()
  await verdict(page).click()
  await expect(page.locator('.relay-review')).toContainText('Checks passed')
  await expect(page.getByText('Review files & tests')).toHaveCount(0)
  expect(await calls(page)).toEqual([])
  const saved = await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))
  expect(saved).not.toMatch(/private\.xml|testcase|skipped|PRIVATE TRACE/)
})

test('empty, contradictory, unknown, malformed, external and stale reports never enable a positive review',async({page})=>{
  await setup(page)
  const requests:string[]=[]
  await page.route('https://example.invalid/**',route=>{requests.push(route.request().url());return route.abort()})
  for (const report of [
    '<testsuite/>',clean.replace('tests="2"','tests="3"'),clean.replace('errors="0"','errors="1"'),
    '<testsuite><testcase name="case"><unexpected/></testcase></testsuite>',
    '<testsuite><testcase name="case" status="failed"/></testsuite>',
    '<testsuite success="false"><testcase name="case"/></testsuite>',
    '<testsuite><testcase name="case"><failure/><skipped/></testcase></testsuite>',
    '<testsuite><testcase name="case">not a valid result</testcase></testsuite>',
    clean.slice(0,-4),'<!DOCTYPE testsuites SYSTEM "https://example.invalid/dtd">'+clean,
    '<?xml-stylesheet href="https://example.invalid/file"?>'+clean,'x'.repeat(1024*1024+1),
  ]) {
    await xml(page,report)
    await expect(page.locator('.work-checks [role=alert]')).toBeVisible()
    await expect(verdict(page)).toBeDisabled()
    await page.getByRole('button',{name:'Clear report'}).click()
  }
  await page.getByLabel('JUnit XML report').evaluate((input:HTMLInputElement,data)=>{
    const transfer=new DataTransfer()
    transfer.items.add(new File([data],'old.xml',{type:'application/xml',lastModified:1000}))
    input.files=transfer.files
    input.dispatchEvent(new Event('change',{bubbles:true}))
  },clean)
  await expect(page.getByText(/predates this turn/)).toBeVisible()
  await expect(verdict(page)).toBeDisabled()
  expect(requests).toEqual([])
  await page.getByRole('button',{name:'Clear report'}).click()
  await expect(verdict(page)).toBeEnabled()
})

test('Git compares the recipient file from the last save before posting, then invalidates the stale preview',async({page})=>{
  await page.clock.install()
  await setup(page)
  const select = page.getByLabel('Linked source file')
  await expect(select.locator('option')).toHaveCount(2)
  await select.selectOption(code)
  expect(await calls(page)).toEqual([])
  await page.getByRole('button',{name:'Load Git history'}).click()
  await page.getByRole('button',{name:'Compare changes'}).click()
  await expect(page.getByLabel('Diff preview')).toContainText('+new value')
  expect((await calls(page)).filter((r:any)=>r.cmd==='code_review_diff')).toEqual([
    {cmd:'code_review_diff',args:{address:code,revision:'edited',commit:'base'}},
  ])
  await xml(page,clean)
  await page.getByLabel(/I checked this report/).check()
  await expect(verdict(page)).toBeEnabled()
  await page.evaluate(()=>{(window as any).disk='changed'})
  await page.clock.fastForward(5500)
  await expect(page.getByText(/File changed. Compare again/)).toBeVisible()
  await expect(page.getByLabel('Diff preview')).toHaveCount(0)
  await expect(verdict(page)).toBeDisabled()
  await page.getByRole('button',{name:'Compare changes'}).click()
  await expect(page.getByLabel('Diff preview')).toBeVisible()
  await expect(page.getByLabel(/I checked this report/)).not.toBeChecked()
  expect((await calls(page)).some((r:any)=>r.cmd==='code_restore' || r.cmd==='code_compare')).toBeFalsy()
  expect(await page.locator('.relay-review').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
})

test('a deletion before a handoff cannot be silently replaced with an older baseline',async({page})=>{
  await setup(page)
  await page.evaluate(()=>{(window as any).missing=true})
  await page.getByLabel('Linked source file').selectOption(code)
  await page.getByRole('button',{name:'Load Git history'}).click()
  await expect(page.getByText(/No saved contents before the turn/)).toBeVisible()
  await expect(page.getByRole('button',{name:'Compare changes'})).toHaveCount(0)
  await expect(verdict(page)).toBeDisabled()
  await page.getByRole('button',{name:'Clear file'}).click()
  await expect(verdict(page)).toBeEnabled()
})

test('acceptance rechecks the same revision between background polls',async({page})=>{
  await page.clock.install()
  await setup(page)
  await page.getByLabel('Linked source file').selectOption(code)
  await page.getByRole('button',{name:'Load Git history'}).click()
  await page.getByRole('button',{name:'Compare changes'}).click()
  await expect(page.getByLabel('Diff preview')).toBeVisible()
  await page.evaluate(()=>{(window as any).disk='changed'})
  await verdict(page).click()
  await expect(page.getByText(/File changed. Refresh history/)).toBeVisible()
  await expect(verdict(page)).toBeDisabled()
  expect(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)!)[0].review,key)).toBeUndefined()
  await page.getByRole('button',{name:'Refresh history'}).click()
  await page.getByRole('button',{name:'Compare changes'}).click()
  await verdict(page).click()
  await expect(page.getByRole('button',{name:'Undo review'})).toBeVisible()
  expect((await calls(page)).filter((r:any)=>r.cmd==='code_review_diff')).toHaveLength(4)
})

test('a new file snapshot makes a once valid report too old',async({page})=>{
  await setup(page)
  await page.getByLabel('JUnit XML report').evaluate((input:HTMLInputElement,data)=>{
    const transfer=new DataTransfer()
    transfer.items.add(new File([data],'earlier.xml',{type:'application/xml',lastModified:Date.now()-55000}))
    input.files=transfer.files
    input.dispatchEvent(new Event('change',{bubbles:true}))
  },clean)
  await page.getByLabel(/I checked this report/).check()
  await page.getByLabel('Linked source file').selectOption(code)
  await page.getByRole('button',{name:'Load Git history'}).click()
  await page.getByRole('button',{name:'Compare changes'}).click()
  await expect(page.getByLabel('Diff preview')).toBeVisible()
  await expect(page.getByText(/newer file snapshot/)).toBeVisible()
  await expect(verdict(page)).toBeDisabled()
})

test('leaving a pending final disk check cannot accept a different handoff',async({page})=>{
  await setup(page)
  await page.getByLabel('Linked source file').selectOption(code)
  await page.getByRole('button',{name:'Load Git history'}).click()
  await page.getByRole('button',{name:'Compare changes'}).click()
  await expect(page.getByLabel('Diff preview')).toBeVisible()
  await page.evaluate(()=>{
    const w=window as any
    const invoke=w.__TAURI_INTERNALS__.invoke
    w.__TAURI_INTERNALS__.invoke=async(cmd:string,args:any)=>{
      if(cmd==='code_review_diff') await new Promise(resolve=>{w.releaseRead=resolve})
      return invoke(cmd,args)
    }
  })
  await verdict(page).click()
  await expect(page.getByRole('button',{name:'Checking file…'})).toBeVisible()
  await page.getByRole('button',{name:'All handoffs'}).click()
  await page.locator('.relay-row').last().click()
  await page.evaluate(()=>(window as any).releaseRead())
  await expect(verdict(page)).toBeEnabled()
  await page.getByRole('button',{name:'All handoffs'}).click()
  await expect(page.locator('.relay-row').filter({hasText:'Checks passed'})).toHaveCount(0)
  expect(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)!).some((r:any)=>r.review),key)).toBe(false)
})

test('clearing a pending report cannot silently restore it after a late read',async({page})=>{
  await setup(page)
  await page.evaluate(()=>{
    const original=File.prototype.arrayBuffer
    File.prototype.arrayBuffer=async function() {
      await new Promise(resolve=>{ (window as any).releaseReport=resolve })
      return original.call(this)
    }
  })
  await xml(page,failed)
  await expect(page.getByText('Reading report…')).toBeVisible()
  await expect(verdict(page)).toBeDisabled()
  await page.getByRole('button',{name:'Clear report'}).click()
  await page.evaluate(()=>(window as any).releaseReport())
  await page.getByText(/Review files & tests/).click()
  await expect(verdict(page)).toBeEnabled()
  await expect(page.locator('.work-checks')).not.toContainText('Failed · one')
})
