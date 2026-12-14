import { expect, test, type Page } from '@playwright/test'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
async function show(p:Page){
  await button(p,'Settings').click()
  await button(p,'Accounts & usage').click()
  await button(p,'Account profiles').click()
}

for(const provider of ['codex','claude'] as const){
  for(const scenario of ['same','changed','missing'] as const){
    test(provider+' checks a saved Auto choice on reload with '+scenario+' login evidence',async({page:p})=>{
      await p.setViewportSize({width:970,height:640})
      await p.addInitScript(({provider,scenario})=>{
        const key='canvas.provider-profiles.v1'
        const restored=!!localStorage.getItem(key)
        localStorage.setItem('canvas.auto-setup.v1','off')
        if(!restored)localStorage.setItem(key,JSON.stringify([{
          harness:provider,profile:'a'.repeat(32),label:'Studio',auto:true
        }]))
        const turns:unknown[]=[]
        const method=provider==='codex'?'account':'subscription'
        const info={models:[{id:'gpt-5.4',default:true,efforts:['low','medium','high']}],windows:[]}
        Object.assign(window,{isTauri:true,turns,__TAURI_INTERNALS__:{
          async invoke(name:string,args:any){
            if(name==='snapshot')return {agents:[],spaces:[],relations:[],scanned:Date.now(),warning:null}
            if(name==='runtime_detect')return [provider]
            if(name==='connector_status')return {state:'signed-out',method:'unknown'}
            if(name==='account_check'){
              if(args.profile==='default')return {state:'signed-out',method:'unknown',info:null}
              const binding=restored&&scenario==='changed'?'d':'c'
              return {state:'signed-in',method,info:provider==='codex'?info:null,
                ...((!restored||scenario!=='missing')?{identity:(restored?'2':'1').repeat(64),autoBinding:binding.repeat(64)}:{})}
            }
            if(name==='runtime_turn'){turns.push(args.request);return {text:'Accepted test turn'}}
            throw Error('Unused fixture call')
          }
        }})
      },{provider,scenario})
      await p.goto('/')
      await show(p)
      const label=provider==='codex'?'Codex':'Claude Code'
      const row=p.getByRole('group',{name:label+' · Studio',exact:true})
      const auto=row.getByLabel('Allow in Auto')
      const refresh=button(p,'Refresh '+label+' Studio')
      await expect(auto).not.toBeChecked()
      await expect(row).toContainText('again to use Auto')
      await refresh.click()
      await auto.check()
      await expect(auto).toBeChecked()
      await p.reload()
      await show(p)
      await expect(row).toContainText('will verify')
      await refresh.click()
      await expect(row).toContainText('Signed in')
      const same=scenario==='same'
      await expect(auto).toBeChecked({checked:same})
      if(!same)await expect(row).toContainText('Auto turned off')
      const saved=await p.evaluate(()=>[localStorage.getItem('canvas.provider-profiles.v1'),
        localStorage.getItem('canvas.provider-auto.v1'),JSON.stringify(Reflect.get(window,'turns'))])
      expect(JSON.parse(saved[0]!)[0].auto).toBe(false)
      expect(JSON.parse(saved[1]!)).toHaveLength(same?1:0)
      expect(saved[2]).toBe('[]')
      for(const c of ['1','2','c','d']){
        expect(await p.locator('body').innerHTML()).not.toContain(c.repeat(64))
        if(c!=='c')expect(saved.join('')).not.toContain(c.repeat(64))
      }
      await button(p,'New agent').click()
      await button(p,'Plan a task').click()
      await p.getByLabel('Task to plan').fill('Fix a sorting bug in a local fixture')
      await button(p,'Check available models').click()
      const start=button(p,'Start with '+label)
      if(same){
        await expect(p.locator('.tp-chosen').last()).toContainText('Studio')
        await start.click()
        await expect(p.getByText('Accepted test turn',{exact:true})).toBeVisible()
        const sent=await p.evaluate(()=>Reflect.get(window,'turns'))
        expect(sent).toHaveLength(1)
        expect(sent[0].account).toEqual({profile:'a'.repeat(32),method:provider==='codex'?'account':'subscription',
          identity:'2'.repeat(64)})
        expect(JSON.stringify(sent)).not.toContain('c'.repeat(64))
      }else{
        await expect(p.getByText(/No eligible model for this task/)).toBeVisible()
        await expect(p.locator('button:enabled').filter({hasText:new RegExp('^Start with '+label+'$')})).toHaveCount(0)
        expect(await p.evaluate(()=>Reflect.get(window,'turns'))).toHaveLength(0)
      }
    })
  }
}
