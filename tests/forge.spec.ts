import {test,expect,type Page} from '@playwright/test'
const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const active=(p:Page)=>p.getByRole('dialog',{name:'Cloud branches'})
async function sample(p:Page){
  await p.goto('/#branches')
  await btn(p,'feat/session-graph').click()
}

test('PR links expose conflicts and agent evidence, cancelled operations leave the copy untouched',async({page:p})=>{
  await sample(p)
  await btn(p,'feat/export').click()
  await expect(active(p).locator('.fg-pull')).toContainText('Conflict')
  await expect(btn(p,'Review merge')).toBeDisabled()
  await p.locator('.fg-activity summary').click()
  await btn(p,'Check agent activity').click()
  await expect(active(p).locator('.fg-pull')).toContainText('in progress')
  await btn(p,'Check out locally').click()
  await expect(p.locator('.fg-review')).toContainText('679cd612'.repeat(5))
  await p.keyboard.press('Escape')
  await btn(p,'Check out locally').click()
  await btn(p,'Confirm checkout').click()
  await expect(p.getByLabel('Local checkout path')).toHaveValue(/feat\/export/)
  await btn(p,'feat/session-graph').click()
  await btn(p,'Review push').click()
  await expect(p.locator('.fg-review')).toContainText('fe237810'.repeat(5))
  await btn(p,'Confirm push commits').click()
  await expect(active(p)).toContainText('Matches remote')
  await expect(btn(p,'Review push')).toBeDisabled()
  await btn(p,'Review merge').click()
  await expect(p.locator('.fg-review')).toContainText('#41')
  await expect(btn(p,'Cancel')).toBeFocused()
  await btn(p,'Cancel').click()
  await expect(btn(p,'Review merge')).toBeFocused()
  await btn(p,'Review merge').click()
  await btn(p,'Confirm merge pull request').click()
  await expect(active(p)).toContainText('No open same-repository PR')
})

test('link an outside branch to a new task then recover it from the task view',async({page:p})=>{
  await sample(p)
  await btn(p,'docs/onboarding').click()
  await btn(p,'Create task').click()
  await p.getByLabel('Task name').fill('Local and cloud')
  await btn(p,'Save task').click()
  await expect(btn(p,'Local and cloud')).toBeVisible()
  await btn(p,'View repository branches').click()
  await expect(btn(p,'docs/onboarding')).toHaveAttribute('aria-pressed','true')
  await expect(btn(p,'Open task')).toBeVisible()
  await btn(p,'feat/export').click()
  await btn(p,'Link branch').click()
  await expect(p.locator('.board-bar')).toContainText('2 branches')
})

test('independent GitHub accounts, review PR and cloud agent drafts before simulated submission',async({page:p})=>{
  await sample(p)
  await p.getByLabel('GitHub account').selectOption('sam')
  await expect(p.locator('.fg-grid')).toHaveCount(0)
  await btn(p,'Browse repositories').click()
  await p.getByLabel('Your repositories').selectOption('sam/sample')
  await btn(p,'Load branches').click()
  await btn(p,'test/keyboard').click()
  await btn(p,'New pull request').click()
  await p.getByLabel('Pull request title').fill('Improve keyboard tests')
  await btn(p,'Review pull request').click()
  const review=active(p).locator('.fg-review')
  await expect(review).toContainText('github.com/sam/sample')
  await expect(review).toContainText('Improve keyboard tests')
  await btn(p,'Confirm create pull request').click()
  await expect(active(p).locator('.fg-pull')).toContainText('Improve keyboard tests')
  await btn(p,'GitHub agent').click()
  await p.getByLabel('GitHub task').fill('Add a regression test')
  await btn(p,'Review cloud task').click()
  await expect(review).toContainText('paid credits')
  await expect(review).toContainText('Add a regression test')
  await btn(p,'Cancel').click()
  await expect(p.getByLabel('GitHub task')).toHaveValue('Add a regression test')
  await btn(p,'Review cloud task').click()
  await btn(p,'Confirm start github agent').click()
  await expect(active(p).getByRole('status').first()).toContainText('Task queued')
})

test('non-GitHub branches never offer account credentials, PR mutation, paid agent or push',async({page:p})=>{
  await sample(p)
  for(const host of ['gitee.com','bitbucket.org','gitlab.com']){
    await p.getByLabel('Git platform').selectOption(host)
    await p.getByLabel('Repository',{exact:true}).fill('example/relay')
    await btn(p,'Load branches').click()
    await btn(p,'feat/export').click()
    await expect(p.getByLabel('GitHub account')).toHaveCount(0)
    for(const action of ['GitHub agent','Review push','New pull request','Review merge'])await expect(btn(p,action)).toHaveCount(0)
    await btn(p,'Check out locally').click()
    await expect(p.locator('.fg-review')).toContainText(host+'/example/relay')
    await btn(p,'Cancel').click()
  }
  await btn(p,'Plan in Canvas').click()
  await expect(p.getByLabel('Task to plan')).toHaveValue(/gitlab.com\/example\/relay\nBranch feat\/export\nReviewed commit 679cd612/)
})

async function native(p:Page,changed=false){
  await p.addInitScript(({changed})=>{
    const w=window as any
    w.isTauri=true
    localStorage.setItem('canvas.auto-setup.v1','off')
    const calls:any[]=w.calls=[]
    w.__TAURI_INTERNALS__={async invoke(name:string,args:any){
      if(name==='snapshot')return {agents:[],spaces:[],relations:[],scanned:Date.now(),warning:null}
      if(!name.startsWith('forge_'))throw Error()
      calls.push({name,args})
      if(name==='forge_accounts')return [{login:'alice',active:true},{login:'bob',active:false}]
      if(name==='forge_read')return {key:'github:demo',snapshot:{branches:[{name:'main',sha:'a'.repeat(40)},{name:'dev',sha:'b'.repeat(40)}],pulls:[],private:true,truncated:false,ownerType:'Organization',defaultBranch:'main'}}
      if(name==='forge_local')return null
      if(name==='forge_preview')return {id:'one-review',intent:{...args.intent,pr:null,base:null,message:null,localSha:null,target:{...args.intent.target,account:changed?'bob':'alice'}},path:'/demo'}
      if(name==='forge_cancel')return
      if(name==='forge_apply')throw 'The branch or review changed. Reload and review again.'
      throw 'Unexpected method'
    }}
  },{changed})
  await p.goto('/')
  await btn(p,'Cloud branches').click()
  expect(await p.evaluate(()=>(window as any).calls)).toEqual([])
  await btn(p,'Check GitHub accounts').click()
  await p.getByLabel('Repository',{exact:true}).fill('Studio/Relay')
  await btn(p,'Load branches').click()
  await btn(p,'dev').click()
  await btn(p,'Check out locally').click()
}
test('desktop checks nothing at open, consumes a single receipt even on double approval or delivery failure',async({page:p})=>{
  await native(p)
  const confirm=btn(p,'Confirm checkout')
  await expect(confirm).toBeVisible()
  await confirm.evaluate(b=>{(b as HTMLButtonElement).click();(b as HTMLButtonElement).click()})
  await expect(active(p).getByRole('alert')).toContainText('review changed')
  await expect(confirm).toHaveCount(0)
  const calls=await p.evaluate(()=>(window as any).calls)
  expect(calls.filter((c:any)=>c.name==='forge_apply')).toEqual([{name:'forge_apply',args:{id:'one-review'}}])
  expect(calls.find((c:any)=>c.name==='forge_preview').args.intent.target).toEqual({host:'github.com',repo:'studio/relay',account:'alice'})
})
test('a different account in the approval ticket is refused before execution',async({page:p})=>{
  await native(p,true)
  await expect(active(p).getByRole('alert')).toContainText('action changed')
  expect(await p.evaluate(()=>(window as any).calls.map((c:any)=>c.name))).not.toContain('forge_apply')
})
