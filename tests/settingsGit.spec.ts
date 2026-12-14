import { expect, test, type Page } from '@playwright/test'

async function mac(page: Page, stale=false){
  await page.addInitScript(({stale})=>{
    Object.defineProperty(navigator,'userAgent',{value:'Macintosh'})
    localStorage.setItem('canvas.auto-setup.v1','off')
    const events:string[]=[]
    const task={id:'alpha', name:'Weekly checks', kind:'cron', state:'paused',source:'codex',
      profile:null,ruleType:'rrule',rule:'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',anchor:null,lastRun:null,
      timeZone:null,contentKey:null,scope:null}
    const result={tasks:[task],sources:[{id:'codex',label:'Codex',status:'ok',count:1}]}
    let state='enabled'
    Object.assign(window,{events,isTauri:true,__TAURI_INTERNALS__:{async invoke(cmd:string,args:any){
      if(cmd==='snapshot')return {spaces:[],agents:[],scanned:Date.now(),relations:[],warning:null}
      if(cmd==='schedule_inventory')return result
      if(cmd==='extension_inventory')return {
        items:[{kind:'plugin',name:'build@studio',source:'$CODEX_HOME/config.toml',id:'studio',host:'codex',state}],
        sources:[{id:'x',status:'ok',label:'test',host:'codex',count:1}]}
      if(cmd==='setting_versions'){
        events.push(cmd)
        if(args.kind==='plugin' && args.id==='build@studio' && args.enabled)
          return [{id:'old',value:'disabled',at:1000}]
        if(args.kind==='schedule' && args.id==='alpha')return {
          state:[{id:'previous',value:'active',at:1000}],time:[],revision:'checked',
          rule:task.rule,status:'paused',name:stale?'Renamed':task.name}
        throw Error('wrong item')
      }
      if(cmd==='restore_schedule_version'){
        if(args.id!=='alpha'||args.commit!=='previous'||args.clock!==false||args.revision!=='checked')throw Error('wrong input')
        events.push(cmd);task.state='active';return result
      }
      if(cmd==='review_extension_switch'){events.push(cmd);return 'reviewed'}
      if(cmd==='apply_extension_switch' && args.name==='build@studio' && !args.enabled && args.revision==='reviewed'){
        events.push(cmd);state='disabled';return 'undo'
      }
      return []
    }}})
  },{stale})
  await page.goto('/')
}
const calls=(p:Page)=>p.evaluate(()=>(window as any).events)
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})

test('schedule history restores only a chosen version after warning about charges',async({page})=>{
  await mac(page)
  await button(page,'Schedules').click()
  await page.getByRole('button',{name:/Paused 1/}).click()
  expect(await calls(page)).toEqual([])
  await button(page,'Git history').click()
  await expect(page.getByText(/incur charges/)).toBeVisible()
  expect(await calls(page)).toEqual(['setting_versions'])
  await button(page,'Confirm restore').click()
  await expect(page.getByText(/Local setting restored/)).toBeVisible()
  expect(await calls(page)).toEqual(['setting_versions','restore_schedule_version'])
})
test('a changed schedule cannot be restored from stale details',async({page})=>{
  await mac(page,true)
  await button(page,'Schedules').click()
  await page.getByRole('button',{name:/Paused 1/}).click()
  await button(page,'Git history').click()
  await expect(page.getByText(/History unavailable/)).toBeVisible()
  await expect(button(page,'Confirm restore')).toHaveCount(0)
})
test('plugin history uses the original change review and confirmation',async({page})=>{
  await mac(page)
  await button(page,'Settings').click()
  await page.getByText('Extensions',{exact:true}).click()
  await button(page,'Git history').click()
  await button(page,'Review restore…').click()
  expect(await calls(page)).toEqual(['setting_versions','review_extension_switch'])
  await button(page,'Confirm change').click()
  await expect(page.locator('.ex-state')).toHaveText('Disabled')
  expect(await calls(page)).toEqual(['setting_versions','review_extension_switch','apply_extension_switch'])
})
