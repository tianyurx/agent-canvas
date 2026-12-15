import { expect, test, type Page } from '@playwright/test'

async function openReport(page:Page, mode:'normal'|'long'|'empty'|'tail'|'untrusted'='normal',request?:string,source='conductor',reply?:string) {
  await page.addInitScript(({mode,request,source,reply})=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    localStorage.setItem('canvas.details.width.v1','458')
    const spaces=[{id:'w',name:'Studio',project:'Website',source,branch:'release'}]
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
        const full = reply ?? (mode==='long' ? '## 汇报开头\n\n'+('验证通过。'.repeat(44)+'\n\n').repeat(42)+'末尾记录 ✅'
          :mode==='untrusted'?'[unsafe](javascript:alert(1)) [file](file:///tmp/example.txt) [private](https://user:pass@example.com) <script>alert(1)</script>\n\n![External](https://no-fetch.invalid/asset.png)\n\n**打开 http://127.0.0.1:7312/**'
          :child?'## Review complete\n\nAll 12 samples passed. **No blockers.**\n\n| Device | Status |\n| --- | --- |\n| Mobile | Passed |\n| Desktop | Passed |'
          :'## Ready for review\n\nThe preview is ready. **All 12 checks passed.**\n\n- Updated the homepage and styles.\n- Verified layout on desktop and mobile.\n\n[Open the preview](http://127.0.0.1:7312/)')
        const events = [
          event('user',child?'Check the export on both screen sizes.':request??'Prepare a preview and run the checks.',0),
          event('assistant','Checking files…',1),
          event('tool','Inspect the local source',2),event('result','Technical details',3),
          event('tool','Verify the build',4),event('result','Build passed',5),
          {...event('assistant',full.length>6000?'## 汇报开头…':full,6),report:full.length>6000?full:undefined},
        ]
        if (mode==='tail' && args.before===null) return {
          events:[event('result','Late output',8)],before:7,source:'conductor',output:null,warning:null,
        }
        return {events:mode==='empty'?events.slice(2,6):events,before:null,source,output:null,warning:null}
      }
    }})
  },{mode,request,source,reply})
  await page.goto('/')
  if (source!=='conductor') {
    await page.locator('.filter-button').click()
    await page.getByLabel('Standalone sessions').check()
    await page.keyboard.press('Escape')
  }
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

const selection='.context/attachments/EXample/chat-selection-2026-12-14_08-00-00.txt'
const withSelection=(body:string)=>[
  '<system_instruction>',
  'The user has attached these files. Read them before proceeding.',
  '- '+selection+' (7 B)',
  '</system_instruction>','','',selection+' '+body,
].join('\n')

test('You shows the request and attachment, with exact original and separate copy actions',async({page})=>{
  const body='请检查 **首页**\n先看移动端，再看桌面端。'
  const request=withSelection(body)
  await openReport(page,'normal',request)
  const user=chat(page).locator('.event-user')
  await expect(user.locator('.event-body strong')).toHaveText('首页')
  await expect(user.locator('.event-body p')).toHaveCSS('white-space','pre-wrap')
  await expect(user).not.toContainText('system_instruction')
  await expect(user).not.toContainText('.context/')
  const item=user.getByRole('list',{name:'Message attachments'}).getByRole('listitem')
  await expect(item).toContainText('Chat selection')
  await expect(item).toContainText('7 B')
  await expect(item).toHaveAttribute('title',selection)
  await user.getByRole('button',{name:'Copy message'}).click()
  await user.getByRole('button',{name:'Show original message'}).click()
  expect(await user.locator('.event-body').textContent()).toBe(request)
  await user.getByRole('button',{name:'Copy original message'}).click()
  expect(await log(page)).toEqual([body,request])
  await user.getByRole('button',{name:'Show formatted message'}).click()
  await expect(item).toBeVisible()
  await page.locator('.inspector-tabs').getByText('Activity',{exact:true}).click()
  expect(await page.locator('.report-activity .event-user .event-body').textContent()).toBe(request)
})

test('You supports Markdown without executing HTML or automatically opening media or local paths',async({page})=>{
  const network:string[]=[]
  page.on('request',r=>{if(r.url().includes('no-fetch.invalid'))network.push(r.url())})
  const body=['## Verify the preview','','- Keep **emphasis**','- Read notes','','| View | Result |','|---|---|','| Mobile | OK |',
    '','~~~js','const n = 42','~~~','','<script>window.bad = true</script>',
    '![Preview](https://no-fetch.invalid/image.png) [unsafe](javascript:alert(1)) [local](/tmp/private.md)'].join('\n')
  await page.setViewportSize({width:970,height:640})
  await openReport(page,'normal',body)
  const user=chat(page).locator('.event-user')
  await expect(user.getByRole('heading')).toHaveText('Verify the preview')
  await expect(user.locator('li strong')).toHaveText('emphasis')
  await expect(user.locator('table')).toContainText('Mobile')
  await expect(user.locator('pre code')).toHaveText('const n = 42')
  await expect(user.locator('img,script,iframe,a')).toHaveCount(0)
  await expect(user.locator('.report-link')).toHaveCount(1)
  expect(await user.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  expect(await log(page)).toEqual([])
  expect(network).toEqual([])
  await user.getByRole('button',{name:'Preview',exact:true}).click()
  expect(await log(page)).toEqual(['https://no-fetch.invalid/image.png'])
})

test('attachment-only messages stay readable and switching agents resets Original',async({page})=>{
  const request=withSelection('').trimEnd()
  await openReport(page,'normal',request)
  const user=chat(page).locator('.event-user')
  await expect(user.getByRole('listitem')).toContainText('Chat selection')
  await expect(user.getByRole('button',{name:'Copy message'})).toHaveCount(0)
  await user.getByRole('button',{name:'Show original message'}).click()
  await jump(page)
  await expect(user.locator('.report-markdown')).toContainText('Check the export')
  await expect(user).not.toContainText('Chat selection')
})

test('a Markdown definition cannot turn the whole message into a blank bubble',async({page})=>{
  const request='[preview]: https://example.com/preview'
  await openReport(page,'normal',request)
  await expect(chat(page).locator('.event-user .event-body')).toHaveText(request)
})

test('other sources keep literal attachment instructions',async({page})=>{
  await openReport(page,'normal',withSelection('Review'),'claude')
  const user=chat(page).locator('.event-user')
  expect(await user.locator('.event-body').textContent()).toBe(withSelection('Review'))
  await expect(user.locator('.message-attachments')).toHaveCount(0)
})

test('reply shows document names, optional paths and folded memory in both agent levels',async({page})=>{
  const first='移动端 页面验收 (1).docx', second='Web_交付清单 (2).docx'
  const file=(name:string)=>':codex-file-citation{path="/demo/export/'+name+'" purpose="source"}'
  const body=['**核对完成**','','- '+file(first),'- '+file(second),'','两份文件均已核对。'].join('\n')
  const full=body+'\n\n<oai-mem-citation>\n<citation_entries>\nMEMORY.md:1-3|note=[版式要求]\nrollout_summaries/demo.md:6-8|note=[复核记录]\n</citation_entries>\n<rollout_ids>\n01234567-89ab-cdef-0123-456789abcdef\n</rollout_ids>\n</oai-mem-citation>'
  await openReport(page,'normal','检查导出的文档','conductor',full)
  const reply=chat(page).locator('[data-latest-reply]')
  await expect(reply.locator('li .reply-file')).toHaveText([first,second])
  await expect(reply).not.toContainText(/citation|\/demo\/|01234567/)
  await expect(reply.locator('.reply-memory li').first()).not.toBeVisible()
  await reply.getByText('Memory sources · 2').click()
  await expect(reply.locator('.reply-memory')).toContainText('MEMORY.md:1-3')
  await expect(reply.locator('.reply-memory')).toContainText('复核记录')
  await reply.getByRole('button',{name:first}).click()
  await expect(reply.locator('.reply-path')).toContainText('/demo/export/'+first)
  expect(await log(page)).toEqual([])
  await reply.getByRole('button',{name:'Copy file path'}).click()
  await reply.getByRole('button',{name:'Copy reply'}).click()
  await reply.getByRole('button',{name:'Show original reply'}).click()
  expect(await reply.locator('.event-body').textContent()).toBe(full)
  await reply.getByRole('button',{name:'Copy original reply'}).click()
  expect(await log(page)).toEqual(['/demo/export/'+first,body.replace(file(first),first).replace(file(second),second),full])
  await reply.getByRole('button',{name:'Show formatted reply'}).click()
  await jump(page)
  await expect(reply.locator('.reply-file')).toHaveCount(2)
  await expect(reply.locator('.reply-path')).toHaveCount(0)
})

test('long filenames wrap, remain inert and do not change code examples',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  const name='文档'.repeat(40)+'_**literal**_[x](https:example).docx'
  const code=':codex-file-citation{path="/demo/example.txt"}'
  const full='| File | Status |\n|---|---|\n| A | OK |\n\n::codex-file-citation{path="/demo/'+name+'" purpose="source"}\n\n~~~\n'+code+'\n~~~'
  await openReport(page,'normal','Review','codex',full)
  const reply=chat(page).locator('[data-latest-reply]')
  await expect(reply.locator('table')).toContainText('OK')
  await expect(reply.locator('pre code')).toHaveText(code)
  await expect(reply.locator('.reply-file bdi')).toHaveText(name)
  await expect(reply.locator('img,script,iframe,a,.report-link')).toHaveCount(0)
  await reply.locator('.reply-file button').click()
  await expect(reply.locator('.reply-path')).toContainText(name)
  expect(await reply.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  expect(await log(page)).toEqual([])
})
