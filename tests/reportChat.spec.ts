import { expect, test, type Page } from '@playwright/test'

async function openReport(page:Page, mode:'normal'|'long'|'empty'|'tail'|'untrusted'='normal') {
  await page.addInitScript(mode=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    localStorage.setItem('canvas.details.width.v1','458')
    const spaces=[{id:'w',name:'Studio',project:'Website',source:'conductor',branch:'release'}]
    const agents=['release','review'].map((id,index)=>({
      id,space:'w',parent:index?'release':null,provider:index?'Codex':'Claude',kind:index?'child':'session',
      title:index?'Review the export':'Prepare the release',model:'',sid:id,total:null,context:null,
      status:index?'done':'idle',updated:Date.now()-60000,linked:true,history:false,
    }))
    const event=(kind:string,text:string,at:number)=>({kind,text,at:agents[0].updated+at,name:'',error:false})
    const actions:string[]=[]
    Object.defineProperty(navigator,'clipboard',{value:{writeText:(s:string)=>actions.push(s)}, configurable:true})
    Object.assign(window,{actions,isTauri:true,__TAURI_INTERNALS__:{
      async invoke(command:string,args:{id:string;ids:string[];address:string;before:number|null}) {
        if (command==='snapshot') return {agents,spaces,scanned:Date.now(),warning:null,relations:[],artifactDiscovery:true}
        if (command==='artifact_sources') return args.ids.map(id=>({id,items:id==='release'?[
          {address:'/demo/home.html',at:4,kind:'output'},
          {address:'http://127.0.0.1:7312/',at:3,kind:'reference'},
          {address:'/demo/theme.css',at:2,kind:'output'},
          {address:'/demo/logo.png',at:1,kind:'reference'},
        ]:[{address:'/demo/review.md',at:2,kind:'output'}]}))
        if (command==='open_artifact') {actions.push(args.address);return}
        if (command==='pending_questions') return []
        if (command!=='detail') throw Error('Unexpected fixture command')
        const child=args.id==='review'
        const full = mode==='long' ? '## 汇报开头\n\n'+('验证通过。'.repeat(44)+'\n\n').repeat(42)+'末尾记录 ✅'
          :mode==='untrusted'?'[unsafe](javascript:alert(1)) [file](file:///tmp/example.txt) [private](https://user:pass@example.com) <script>alert(1)</script>\n\n![External](https://no-fetch.invalid/asset.png)\n\n**打开 http://127.0.0.1:7312/**'
          :child?'## Review complete\n\nAll 12 samples passed. **No blockers.**\n\n| Device | Status |\n| --- | --- |\n| Mobile | Passed |\n| Desktop | Passed |'
          :'## Ready for review\n\nThe preview is ready. **All 12 checks passed.**\n\n- Updated the homepage and styles.\n- Verified layout on desktop and mobile.\n\n[Open the preview](http://127.0.0.1:7312/)'
        const events = [
          event('user',child?'Check the export on both screen sizes.':'Prepare a preview and run the checks.',0),
          event('assistant','Checking files…',1),
          event('tool','Inspect the local source',2),event('result','Technical details',3),
          event('tool','Verify the build',4),event('result','Build passed',5),
          {...event('assistant',full.length>6000?'## 汇报开头…':full,6),report:full.length>6000?full:undefined},
        ]
        if (mode==='tail' && args.before===null) return {
          events:[event('result','Late output',8)],before:7,source:'conductor',output:null,warning:null,
        }
        return {events:mode==='empty'?events.slice(2,6):events,before:null,source:'conductor',output:null,warning:null}
      }
    }})
  },mode)
  await page.goto('/')
  await page.locator('[data-id="agent:release"] .canvas-card').click()
  await expect(page.locator('.report-files')).toContainText('home.html')
}
const log=(page:Page)=>page.evaluate(()=>Reflect.get(window,'actions') as string[])
const chat=(page:Page)=>page.locator('.report-chat')
const jump=(page:Page)=>page.locator('[data-id="agent:review"] .canvas-card').click()
test('a parent and child open on their own formatted replies and deliverables',async({page})=>{
  await openReport(page)
  await expect(chat(page).getByRole('heading',{name:'Ready for review'})).toBeInViewport()
  await expect(chat(page).locator('.event-assistant')).toHaveCount(1)
  await expect(chat(page).locator('strong').filter({hasText:'All 12 checks'})).toBeVisible()
  const group=chat(page).getByRole('button',{name:/2 tool calls/})
  await expect(group).toHaveAttribute('aria-expanded','false')
  await expect(chat(page)).not.toContainText('Technical details')
  await group.click()
  await expect(chat(page)).toContainText('Technical details')
  await group.click()
  await page.getByRole('button',{name:'Copy reply'}).click()
  expect((await log(page))[0]).toContain('**All 12 checks passed.**')
  await chat(page).getByRole('button',{name:'View all'}).click()
  await expect(page.locator('.report-artifacts')).toContainText('logo.png')
  await expect(page.locator('.report-artifacts')).toContainText('Mentioned')
  await expect(page.locator('[data-id="agent:release"] .canvas-card__branch')).toHaveAttribute('aria-expanded','true')
  await page.getByRole('button', {name:'Fit visible nodes'}).click()
  await jump(page)
  await expect(chat(page).locator('table')).toContainText('Mobile')
  await expect(chat(page)).not.toContainText('home.html')
  await expect(chat(page).locator('.report-files')).toContainText('review.md')
  await expect(chat(page).locator('.report-work button')).toHaveAttribute('aria-expanded','false')
  await chat(page).locator('.report-files button').click()
  await expect(page.getByRole('complementary',{name:'Artifact details'})).toContainText('review.md')
})
test('full Unicode report starts at the heading, copies the tail and does not widen a forward',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  await openReport(page,'long')
  await expect(chat(page).getByRole('heading',{name:'汇报开头'})).toBeInViewport()
  await expect(chat(page)).toContainText('末尾记录 ✅')
  await page.getByRole('button',{name:'Copy reply'}).click()
  expect((await log(page))[0]).toMatch(/末尾记录 ✅$/)
  await page.getByRole('button',{name:'Forward',exact:true}).click()
  await page.getByRole('button',{name:'Include latest reply'}).click()
  await expect(page.getByLabel('Message draft')).not.toHaveValue(/末尾记录/)
})
test('HTML and images stay inert and only reviewed links open',async({page})=>{
  const requests:string[]=[]
  page.on('request', r=>{if(r.url().includes('no-fetch.invalid'))requests.push(r.url())})
  await openReport(page,'untrusted')
  await expect(chat(page).locator('img,script,iframe,a')).toHaveCount(0)
  await expect(chat(page).locator('button.report-link')).toHaveCount(2)
  expect(requests).toEqual([])
  expect(await log(page)).toEqual([])
  await chat(page).getByRole('button',{name:'External'}).click()
  expect(await log(page)).toEqual(['https://no-fetch.invalid/asset.png'])
  await chat(page).locator('button.report-link[title="http://127.0.0.1:7312/"]').click()
  await expect(page.getByRole('complementary',{name:'Artifact details'})).toContainText('127.0.0.1:7312')
})
test('tools alone never become an invented report',async({page})=>{
  await openReport(page,'empty')
  await expect(chat(page)).toContainText('No agent reply')
  await expect(chat(page).locator('.event-assistant')).toHaveCount(0)
  await page.locator('.inspector-tabs').getByText('Activity',{exact:true}).click()
  await expect(page.locator('.report-activity')).toContainText('Technical details')
})

test('a late tool-only page reveals the earlier report and keeps the result folded',async({page})=>{
  await openReport(page,'tail')
  await expect(chat(page).getByRole('heading',{name:'Ready for review'})).toBeInViewport()
  await expect(chat(page)).not.toContainText('Late output')
  await chat(page).getByRole('button',{name:'1 tool result'}).click()
  await expect(chat(page)).toContainText('Late output')
})
