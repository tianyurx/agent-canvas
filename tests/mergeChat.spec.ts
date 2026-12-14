import { expect, test, type Page } from '@playwright/test'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const branches=(p:Page)=>p.getByRole('dialog',{name:'Cloud branches'})
const ask=async(p:Page,text:string)=>{
  const input=p.getByLabel('Message Canvas')
  await input.fill(text)
  await input.press('Enter')
}

for(const [prompt,label,limits] of [
  ['Which PRs can I merge?','Review merge order','You confirm each merge separately'],
  ['现在的版本合并是不是sprig 也会尽量自动做','查看合并顺序','每次合并都需要你单独确认'],
]){
  test('chat offers a read-only preview with explicit navigation · '+label,async({page:p})=>{
    await p.goto('/#chat')
    await ask(p,prompt)
    const log=p.getByRole('log',{name:'Conversation'})
    await expect(log).toContainText('GitHub')
    await expect(log).toContainText(limits)
    await expect(branches(p)).toHaveCount(0)
    await expect(button(p,'Send message')).toBeDisabled()
    await button(p,label).click()
    await expect(p.getByLabel('Message Canvas')).toHaveCount(0)
    await expect(branches(p).getByRole('region',{name:'Sprig merge guide'})).toBeVisible()
    await expect(p.locator('.fg-review')).toHaveCount(0)
    await expect(button(p,'Confirm merge pull request')).toHaveCount(0)
  })
}

test('a new turn retires the previous guide and a recurring request still previews a playbook',async({page:p})=>{
  await p.goto('/#chat')
  const action=button(p,'Review merge order')
  await ask(p,'Review merges')
  await expect(action).toBeVisible()
  await ask(p,'Do not review merges')
  await expect(action).toHaveCount(0)
  await ask(p,'合并全部 PR')
  await expect(button(p,'查看合并顺序')).toHaveCount(0)
  await ask(p,'每天早上检查合并冲突')
  await expect(p.getByLabel('Playbook goal')).toHaveValue('检查合并冲突')
  await expect(branches(p)).toHaveCount(0)
})

test('desktop chat and guide entry leave the forge and model untouched even if schedules fail',async({page:p})=>{
  await p.addInitScript(()=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const calls:string[]=[]
    Object.assign(window,{isTauri:true,mergeCalls:calls,__TAURI_INTERNALS__:{
      async invoke(name:string){
        if(name==='snapshot')return {agents:[],spaces:[],relations:[],scanned:Date.now(),warning:null}
        if(name.startsWith('forge_')||name.startsWith('runtime_')||name==='pause_schedules')calls.push(name)
        throw Error('Fixture unavailable')
      },
    }})
  })
  await p.goto('/')
  await button(p,'Canvas chat').click()
  await ask(p,'帮我看看合并顺序')
  await button(p,'查看合并顺序').click()
  await expect(branches(p)).toBeVisible()
  await expect(p.locator('.fg-review')).toHaveCount(0)
  expect(await p.evaluate(()=>Reflect.get(window,'mergeCalls'))).toEqual([])
})
