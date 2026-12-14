import { test, expect } from '@playwright/test'

test('same-ID histories isolate questions, selected excerpts and the resulting forward', async ({page})=>{
  const sid='11111111-1111-4111-8111-111111111111'
  const turns:{prompt:string}[]=[]
  await page.exposeFunction('captureForward',(request:{prompt:string})=>{turns.push(request)})
  await page.addInitScript(sid=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const providers=['claude','codex']
    const now=Date.now()
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      async invoke(command:string,args:Record<string,string>){
        if(command==='snapshot')return {
          spaces:providers.map(p=>({id:'local:'+p,name:p,project:'Local',branch:'',source:p})),
          agents:providers.map(provider=>({id:'l:'+provider+':'+sid,sid,provider,space:'local:'+provider,kind:'local',
            title:'Review release',status:'quiet',updated:now,history:false,linked:true,parent:null,model:'',context:null,total:null})),
          scanned:Date.now(),relations:[],ambiguousLogs:2,warning:null,
        }
        if(command==='pending_questions')return [{
          node:'l:codex:'+sid,id:'codex-callback',harness:'codex',expiresAt:now+120000,
          prompt:{title:'Choose layout',detail:'',permission:false,fields:[{
            question:'Which layout?',options:[{label:'Compact',description:'',grant:false}],multi:false,free:false,
          }]},
        }]
        if(command==='detail'){
          const provider=providers.find(p=>args.id==='l:'+p+':'+sid)
          if(!provider)throw Error('Unscoped source')
          return {events:[{kind:'user',text:'Review',at:now},{kind:'assistant',text:provider+' reviewed',at:now+1}],
            before:null,source:provider,output:null,warning:null}
        }
        if(command==='runtime_detect')return ['codex']
        if(command==='runtime_turn'){
          await (window as Window & {captureForward:(r:unknown)=>Promise<void>}).captureForward(args.request)
          return {text:'Review received',input:null,output:null,cached:null,cacheWrite:null,costUsd:null,model:null,effort:null}
        }
        throw Error('Unexpected IPC')
      },
    }})
  },sid)
  await page.goto('/')
  await page.locator('.filter-button').click()
  await page.getByLabel('Standalone sessions').check()
  await page.locator('.filter-button').click()
  await expect(page.getByText(/Conflicting logs hidden for 2 session IDs/)).toBeVisible()
  const detail=page.getByLabel('Session details',{exact:true})
  for(const provider of ['codex','claude']){
    await page.locator(`.react-flow__node[data-id="agent:l:${provider}:${sid}"] .canvas-card`).first().click()
    await expect(detail.locator('.event-assistant')).toHaveText(new RegExp(provider+' reviewed'))
    await expect(detail.getByRole('button',{name:'Review request',exact:true})).toHaveCount(provider==='codex'?1:0)
  }
  await detail.getByRole('button',{name:'Forward',exact:true}).click()
  const draft=page.getByRole('dialog',{name:'Forward draft'})
  await draft.getByRole('button',{name:'Include latest reply'}).click()
  await expect(draft.getByLabel('Message draft')).toHaveValue('claude reviewed')
  await draft.getByRole('button',{name:'Open draft'}).click()
  const connections=page.getByRole('dialog',{name:'Connections'})
  await connections.getByRole('combobox',{name:'Harness',exact:true}).selectOption('codex')
  await connections.getByRole('button',{name:'Create managed agent'}).click()
  await expect(page.getByLabel('Managed agent message')).toHaveValue('claude reviewed')
  expect(turns).toEqual([])
  await page.getByRole('button',{name:'Start',exact:true}).click()
  await expect(page.getByText('Review received',{exact:true})).toBeVisible()
  expect(turns.map(t=>t.prompt)).toEqual(['claude reviewed'])
  const edge=page.locator('[data-relation-kind="forward"]')
  await expect(edge).toHaveAttribute('data-relation-source','agent:l:claude:'+sid)
})
