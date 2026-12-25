import { test,expect,type Page } from '@playwright/test'

// These chats live in the Conductor app on a Mac.
test.use({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'})

const row=(page:Page,id:string)=>page.locator('.ss-agent[data-tree-key="agent:'+id+'"]')
const root=(page:Page)=>page.locator('.ss-row').filter({hasText:'Claude Code'})
const selected=(page:Page,id:string)=>expect(page.locator('.react-flow__node.selected')).toHaveAttribute('data-id','agent:'+id)

async function fixture(p:Page,zh=false){
  await p.addInitScript(zh=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    if(zh)localStorage.setItem('canvas.profile.v1',JSON.stringify({enabled:true,assignments:0,hidden:0,data:{v:1,language:'zh',axis:'topic',priority:'balanced',byTask:{}}}))
    const w=window as any
    const spaces=['Claude Code','Codex'].map((name,i)=>{
      const source=i?'codex':'claude'
      return zh?{id:'local:'+source,name,source,project:'Local · 48h',branch:''}:
        {id:i?'other':'lab',name,source:'conductor',project:'Studio',branch:'main',repository:'project:lab'}
    })
    const names:Record<string,string>={main:'调研报告',otherRoot:'调研报告',child:'对比结果',leaf:'核对数据',last:'复核单位',sibling:'收集资料'}
    const add=(id:string,title:string,parent:string|null=null,space=spaces[0].id)=>({
      id,space,title:zh?names[id]??title:title,parent,sid:'fixture-'+id,status:parent?'done':'recent',provider:space===spaces[0].id?'claude':'codex',
      kind:parent?'child':'session',model:'',history:false,linked:true,total:null,context:null,updated:Date.now()
    })
    const agents=[
      add('main','Research'), add('child','Compare results','main'), add('leaf','Check figures','child'),
      add('last','Review units','leaf'),add('sibling','Collect sources','main'),add('hidden','Archived','main'),
      add('otherRoot','Research',null,spaces[1].id),add('unrelated','Cross workspace','main',spaces[1].id),
      ...Array.from({length:7},(_,i)=>add('sample'+i,'Experiment '+(i+1)))
    ]
    const hidden=JSON.stringify(['agent','claude',spaces[0].id,'hidden','fixture-hidden'])
    localStorage.setItem('canvas.archived-agents.v1',JSON.stringify([hidden]))
    Object.assign(w,{isTauri:true,calls:[],__TAURI_INTERNALS__:{invoke:async(cmd:string,args:any)=>{
      if(cmd==='snapshot')return {spaces,agents,scanned:Date.now(),warning:null,relations:[]}
      if(cmd==='pending_questions'||cmd==='artifact_sources')return []
      if(cmd==='runtime_detect')return ['claude','codex']
      if(cmd==='detail')return {source:'history',before:null,events:[{kind:'assistant',at:100,text:'Report for '+args.id}]}
      if(cmd==='runtime_turn'||cmd==='session_message'||cmd==='post_conductor')w.calls.push(cmd)
      throw Error('Unexpected service')
    }}})
  },zh)
  await p.emulateMedia({reducedMotion:'reduce'})
  await p.goto('/')
  if(zh){
    // With discovery off, a local workspace must stay hidden until the user opts in.
    await p.locator('.filter-button').click()
    await expect(p.getByLabel('Standalone sessions')).not.toBeChecked()
    await expect(root(p)).toHaveCount(0)
    await p.getByLabel('Standalone sessions').check()
    await p.keyboard.press('Escape')
  }
  await expect(root(p)).toBeVisible()
}
test('workspace opens all direct nodes and follows children, grandchildren and deeper nodes',async({page:p},info)=>{
  await fixture(p)
  await expect(root(p)).toHaveAttribute('aria-expanded','false')
  await root(p).click()
  await expect(p.locator('.ss-agent')).toHaveCount(8)
  await expect(row(p,'child')).toHaveCount(0)
  await row(p,'sample6').click()
  await selected(p,'sample6')
  await expect(p.locator('.inspector h2')).toHaveText('Experiment 7')
  await row(p,'main').click()
  await expect(row(p,'main').locator('.ss-count')).toHaveText('2')
  await expect(row(p,'child')).toBeVisible()
  await expect(row(p,'leaf')).toHaveCount(0)
  await row(p,'child').click()
  await expect(row(p,'leaf')).toBeVisible()
  await expect(row(p,'last')).toHaveCount(0)
  await row(p,'leaf').click()
  await selected(p,'leaf')
  await expect(row(p,'last')).toBeVisible()
  await expect(p.locator('.inspector h2')).toHaveText('Check figures')
  await expect(row(p,'hidden')).toHaveCount(0)
  await expect(row(p,'unrelated')).toHaveCount(0)
  await p.screenshot({path:info.outputPath('workspace-en.png')})
  await p.getByRole('button',{name:'Collapse children of Research',exact:true}).click()
  await expect(row(p,'child')).toHaveCount(0)
  await selected(p,'leaf')
  await p.getByRole('button',{name:'Refresh',exact:true}).first().click()
  await expect(row(p,'child')).toHaveCount(0)
  await p.getByRole('button',{name:'Expand children of Research',exact:true}).click()
  await expect(row(p,'leaf')).toHaveAttribute('aria-current','true')
  await root(p).click()
  await expect(p.locator('.ss-agent')).toHaveCount(0)
  expect(await p.evaluate(()=>(window as any).calls)).toEqual([])
})

test('Chinese disclosures, keyboard navigation and same-name isolation on a narrow sidebar',async({page:p},info)=>{
  await p.setViewportSize({width:990,height:720})
  await fixture(p,true)
  await expect(p.locator('.sidebar-nav')).toContainText('Local · 48h')
  await expect(root(p).locator('.space-count')).toHaveText('8')
  await p.getByRole('button',{name:'展开子节点 · Claude Code',exact:true}).click()
  await row(p,'main').press('ArrowRight')
  await expect(row(p,'child')).toBeVisible()
  await row(p,'child').press('ArrowRight')
  await row(p,'child').press('ArrowRight')
  await expect(row(p,'leaf')).toBeFocused()
  await row(p,'leaf').press('ArrowLeft')
  await expect(row(p,'child')).toBeFocused()
  await row(p,'child').press('Enter')
  await selected(p,'child')
  await expect(p.locator('.inspector h2')).toHaveText('对比结果')
  await expect(row(p,'leaf')).toBeVisible()
  await p.screenshot({path:info.outputPath('workspace-zh.png')})
  await p.locator('.ss-row').filter({hasText:'Codex'}).click()
  await row(p,'otherRoot').click()
  await selected(p,'otherRoot')
  await expect(row(p,'main')).not.toHaveAttribute('aria-current','true')
  await expect(row(p,'unrelated')).toBeVisible()
  await expect(p.locator('.sidebar-nav')).toHaveJSProperty('scrollLeft',0)
  expect(await p.locator('.sidebar-nav').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
})

test('a canvas selection reveals its path after the workspace list was collapsed',async({page:p})=>{
  await fixture(p)
  await root(p).click()
  await row(p,'main').click()
  await p.getByRole('button',{name:'Collapse children of Claude Code',exact:true}).click()
  await expect(row(p,'main')).toHaveCount(0)
  await p.locator('.react-flow__node[data-id="agent:child"]').click()
  await selected(p,'child')
  await expect(row(p,'child')).toHaveAttribute('aria-current','true')
  await expect(row(p,'leaf')).toBeVisible()
  await expect(row(p,'last')).toHaveCount(0)
  await expect(row(p,'otherRoot')).toHaveCount(0)
})
