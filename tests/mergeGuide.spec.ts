import {expect,test,type Page} from '@playwright/test'
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const guide=(p:Page)=>p.getByRole('region',{name:'Sprig merge guide'})
const toggle=(p:Page)=>guide(p).locator('.mg-toggle')
const panel=(p:Page)=>p.getByRole('dialog',{name:'Cloud branches'})
const review=(p:Page)=>p.getByRole('region',{name:'Review branch action'})

test('a proposed parent opens exactly one review while conflict details lead back to the correct branch',async({page:p})=>{
  await p.goto('/#branches')
  await expect(toggle(p)).toHaveAttribute('aria-expanded','false')
  await expect(toggle(p)).toContainText('Start with #41')
  await toggle(p).click()
  await expect(guide(p).locator('li')).toHaveCount(3)
  await expect(guide(p).locator('.mg-review')).toHaveCount(1)
  await expect(guide(p).locator('li').first()).toContainText('Review #41')
  const child=guide(p).locator('li').filter({has:button(p,'Inspect #42')})
  await expect(child).toContainText('conflict')
  await expect(child).toContainText('Target branch has PR #41')
  await expect(guide(p).locator('li').filter({has:button(p,'Inspect #43')})).toContainText('requires a review')
  await button(p,'Inspect #42').click()
  await expect(p.locator('[data-pr="42"]')).toBeFocused()
  await expect(button(p,'Review merge')).toBeDisabled()
  await toggle(p).click()
  await button(p,'Review #41').click()
  await expect(review(p)).toContainText('feat/session-graph')
  await expect(review(p)).toContainText('main')
  await expect(review(p)).toContainText('a5802cd3'.repeat(5))
  await expect(review(p)).toContainText('4ef350d2'.repeat(5))
  await expect(button(p,'Cancel')).toBeFocused()
  await p.keyboard.press('Escape')
  await expect(button(p,'Review #41')).toBeFocused()
  await button(p,'Review #41').click()
  await button(p,'Confirm merge pull request').click()
  await expect(guide(p).locator('li')).toHaveCount(2)
  await expect(guide(p).locator('.mg-review')).toHaveCount(0)
  await expect(guide(p)).not.toContainText('#41')
  await expect(panel(p)).toContainText('Simulated')
  await p.getByLabel('Git platform').selectOption('gitlab.com')
  await expect(guide(p)).toHaveCount(0)
})

type Mode='drift'|'lost'|'partial'|'unknown'|'retry'
async function desktop(p:Page,mode:Mode){
  await p.addInitScript(mode=>{
    const calls:{name:string;args?:any}[]=[]
    const branches=['main','parent','child'].map((name,i)=>({name,sha:String(i+1).repeat(40)}))
    const pull=(n:number)=>({number:n,head:branches[n].name,sha:branches[n].sha,base:branches[n-1].name,baseSha:branches[n-1].sha,
      title:'Synthetic request',draft:false,review:mode==='unknown'?'UNKNOWN':'APPROVED',state:'CLEAN'})
    Object.assign(window,{isTauri:true,calls,__TAURI_INTERNALS__:{async invoke(name:string,args:any){
      if(name==='snapshot')return {agents:[],spaces:[],relations:[],scanned:Date.now(),warning:null}
      if(!name.startsWith('forge_'))throw Error('Unavailable in this test')
      calls.push({name,args})
      if(name==='forge_accounts')return [{login:'alex',active:true},{login:'jamie',active:false}]
      if(name==='forge_local')return null
      if(name==='forge_read')return {key:'github:demo',snapshot:{branches,pulls:[pull(2),pull(1)],defaultBranch:'main',private:true,truncated:mode==='partial',ownerType:'User'}}
      if(name==='forge_preview'){
        if(mode==='retry')throw 'Check approval again.'
        const intent=structuredClone(args.intent)
        if(mode==='drift')intent.pr.baseSha='d'.repeat(40)
        return {id:'one-time',intent,path:''}
      }
      if(name==='forge_cancel')return
      if(name==='forge_apply')throw 'Result unconfirmed. Check GitHub.'
      throw Error('Unexpected command')
    }}})
    localStorage.setItem('canvas.auto-setup.v1','off')
  },mode)
  await p.goto('/')
  await button(p,'Cloud branches').click()
  await button(p,'Check GitHub accounts').click()
  await p.getByLabel('Repository',{exact:true}).fill('Studio/Relay')
  await button(p,'Load branches').click()
  await toggle(p).click()
  await expect(guide(p).locator('li')).toHaveCount(2)
}
const calls=(p:Page)=>p.evaluate(()=>Reflect.get(window,'calls').map((c:{name:string})=>c.name))
for(const mode of ['partial','unknown'] as const){
  test('withhold suggestions for '+mode+' and clear data on account switch',async({page:p})=>{
    await desktop(p,mode)
    await expect(guide(p)).toContainText(mode==='partial'?'Incomplete list':'Verify approval')
    await expect(guide(p).locator('.mg-review')).toHaveCount(0)
    await p.getByLabel('GitHub account').selectOption('jamie')
    await expect(guide(p)).toHaveCount(0)
    expect(await calls(p)).not.toContain('forge_preview')
    expect(await calls(p)).not.toContain('forge_apply')
  })
}

for(const mode of ['drift','retry','lost'] as const){
  test('Sprig never retries writes and drops stale advice · '+mode,async({page:p})=>{
    await desktop(p,mode)
    await expect(guide(p)).toContainText('Target branch has PR #1')
    expect(await calls(p)).not.toContain('forge_preview')
    await button(p,'Review #1').click()
    if(mode==='lost'){
      await expect(review(p)).toContainText('studio/relay')
      await expect(review(p)).toContainText('alex')
      expect(await calls(p)).not.toContain('forge_apply')
      await button(p,'Confirm merge pull request').evaluate(b=>{(b as HTMLButtonElement).click();(b as HTMLButtonElement).click()})
    }
    await expect(panel(p).getByRole('alert')).toContainText(mode==='drift'?'action changed':mode==='retry'?'Check approval':'unconfirmed')
    await expect(review(p)).toHaveCount(0)
    await expect(guide(p)).toHaveCount(0)
    const log:string[]=await calls(p)
    expect(log.filter(x=>x==='forge_preview')).toHaveLength(1)
    expect(log.filter(x=>x==='forge_cancel')).toHaveLength(mode==='drift'?1:0)
    expect(log.filter(x=>x==='forge_apply')).toHaveLength(mode==='lost'?1:0)
  })
}

test('the guide sees the whole repository while preserving the branch filter',async({page:p})=>{
  await p.goto('/#branches')
  const search=p.getByRole('searchbox',{name:'Find a branch or pull request'})
  await search.fill('export')
  await expect(button(p,'feat/session-graph')).toHaveCount(0)
  await toggle(p).click()
  await expect(button(p,'Review #41')).toBeVisible()
  await button(p,'Back to branches').click()
  await expect(toggle(p)).toBeFocused()
  await expect(search).toHaveValue('export')
  await expect(button(p,'feat/export')).toBeVisible()
  await expect(button(p,'feat/session-graph')).toHaveCount(0)
})
