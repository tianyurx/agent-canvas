import {test,expect,type Page} from '@playwright/test'
const dialog=(p:Page)=>p.getByRole('dialog',{name:'Next up'})
async function example(page:Page) {
  await page.addInitScript(()=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const now=Date.now()
    const spaces=[{id:'design',name:'网站改版',project:'产品开发',branch:'release/mobile',source:'conductor'}]
    const agent=(id:string,title:string,status:string,n:number,parent:string|null=null)=>({
      id,title,status,parent,sid:'sid-'+id,space:'design',provider:n%2?'Claude Code':'Codex',kind:parent?'child':'session',
      linked:true,history:false,model:'',total:null,context:null,updated:now-1000*n
    })
    const titles=['检查导航栏','验证移动端布局','核对浅色模式','检查表单输入','测试键盘操作']
    const agents=[agent('main','优化移动端首页','idle',1),
      ...Array.from({length:82},(_,i)=>agent('child-'+i,titles[i]??'页面检查 '+(i+1),'done',i+10,'main')),
      agent('other','检查链接','waiting',3),agent('late','修复站点地图','error',5),
      agent('quiet','整理设计规范','idle',6),agent('run','同步英文文案','working',7)]
    const file=(n:number,name:string,ids:string[])=>({id:'artifact:'+String(n).padStart(32,'0'),name,
      address:'https://example.invalid/preview/'+n,links:ids.map(id=>({key:'agent:'+id,at:1}))})
    localStorage.setItem('canvas.artifacts.v1',JSON.stringify([
      file(1,'首页预览',['main','child-0']),file(2,'测试报告',['main']),file(3,'移动端截图',['child-1'])
    ]))
    const reads:string[]=[]
    const event=(kind:string,text:string,report?:string)=>({kind,text,report,at:now,name:'',error:false})
    Object.assign(window,{reads,isTauri:true,__TAURI_INTERNALS__:{async invoke(name:string,args:{id:string}){
      if(name==='snapshot')return {spaces,agents,relations:[],scanned:now,warning:null}
      if(name==='pending_questions'||name==='artifact_sources')return []
      if(name!=='detail') throw Error('Unexpected command')
      const id=args.id
      reads.push(id)
      if(id==='late')await new Promise(resolve=>setTimeout(resolve,450))
      const events=id==='main'?[event('user','Please check the mobile layout.'),event('tool','synthetic private input'),
        event('assistant','short reply','已完成 **首页布局调整**，修复了导航栏在小屏幕上遮挡搜索框的问题。\n\n- 已验证三种屏幕尺寸。\n- 深色模式下的按钮对比度仍需确认。'),
        event('result','synthetic private output')]:id==='other'?[event('assistant','obsolete'),event('user','new question')]:
        [event('assistant',id==='late'?'late response':'页面检查完成 · '+id+'\n\n:codex-file-citation{path="/demo/页面检查.docx" purpose="source"}')]
      return {events,before:null,source:'conductor',output:null,warning:null}
    }}})
  })
  await page.goto('/')
  await page.getByRole('button',{name:'Next up',exact:true}).click()
  await expect(dialog(page).locator('.nu-detail>h2')).toHaveText('优化移动端首页')
}
test('a large family reads the selected report only, filters children and de-duplicates shared links',async({page})=>{
  await example(page)
  const d=dialog(page)
  await expect(d.locator('.report-markdown strong')).toHaveText('首页布局调整')
  await expect(d).not.toContainText('synthetic private')
  const tools=d.getByRole('button',{name:/1 tool call/})
  await expect(tools).toHaveAttribute('aria-expanded','false')
  await tools.click()
  await expect(d.locator('.report-trace')).toContainText('synthetic private output')
  await tools.click()
  await expect(d.locator('.nu-child')).toHaveCount(3)
  await expect(d.getByRole('region',{name:'Agent artifacts'})).toContainText('Linked to this agent')
  await expect(d.locator('.report-files button')).toHaveCount(2)
  await expect(d.getByLabel('Assignment message')).toHaveCount(0)
  expect(await page.evaluate(()=>(window as any).reads.filter((id:string)=>id.startsWith('child-')))).toEqual([])
  await d.getByRole('button',{name:'View all 82'}).click()
  await expect(d.locator('.nu-child')).toHaveCount(20)
  await d.getByRole('button',{name:'Show more · 62'}).click()
  await expect(d.locator('.nu-child')).toHaveCount(40)
  await d.getByLabel('Find a subagent').fill('页面检查 82')
  await d.locator('.nu-child-name').click()
  await expect(d.locator('.nu-child-report')).toContainText('页面检查完成 · child-81')
  await expect(d.locator('.nu-child-report .reply-file')).toHaveText('页面检查.docx')
  await expect(d.locator('.nu-child-report')).not.toContainText('/demo/')
  await d.getByRole('button',{name:'Artifacts 3',exact:true}).click()
  await expect(d.locator('.nu-files button')).toHaveCount(3)
  await expect(d.locator('.nu-files button').first()).toContainText('优化移动端首页 · 检查导航栏')
  await d.locator('.nu-files button').first().click()
  await expect(d).toHaveCount(0)
  await expect(page.locator('.canvas-card--artifact.canvas-card--selected')).toContainText('首页预览')
})
test('a delayed report cannot cross tasks or replace a newer request',async({page})=>{
  await example(page)
  const d=dialog(page)
  await d.locator('.nu-row').filter({hasText:'修复站点地图'}).click()
  await expect.poll(()=>page.evaluate(()=>(window as any).reads.includes('late'))).toBe(true)
  await d.locator('.nu-row').filter({hasText:'检查链接'}).click()
  await expect(d.locator('.nu-no-reply')).toHaveText('No agent reply in the latest exchange.')
  await page.waitForTimeout(530)
  await expect(d).not.toContainText('obsolete')
  await expect(d).not.toContainText('late response')
  await d.getByRole('button',{name:'Prepare assignment'}).click()
  await expect(d.getByLabel('Assignment message')).not.toHaveValue(/obsolete|new question|late response/)
})
test('compact preview keeps the report and assignment draft separate',async({page})=>{
  await page.setViewportSize({width:970,height:640})
  await example(page)
  const d=dialog(page)
  const prepare=d.getByRole('button',{name:'Prepare assignment'})
  await expect(prepare).toBeInViewport()
  await expect(d.locator('.report-markdown')).toBeInViewport()
  await d.locator('.nu-child-name').first().click()
  await expect(d.locator('.nu-child-report')).toContainText('页面检查完成 · child-0')
  await prepare.click()
  const field=d.getByLabel('Assignment message')
  await expect(field).not.toHaveValue(/首页布局调整|页面检查完成|synthetic private/)
  await field.fill('Check the two screenshots')
  await d.getByRole('button',{name:'Overview'}).click()
  await expect(field).toBeHidden()
  await d.getByRole('button',{name:'Assignment',exact:true}).click()
  await expect(field).toHaveValue('Check the two screenshots')
  expect(await d.locator('.nu-session').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2)
})
