import { test, expect, type Page } from '@playwright/test'

test.use({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'})
const a='l:codex:11111111-1111-4111-8111-aaaaaaaaaaaa'
const b='l:claude:22222222-2222-4222-8222-bbbbbbbbbbbb'
const c='s:33333333-3333-4333-8333-cccccccccccc'
const card=(p:Page,id:string)=>p.locator('.react-flow__node[data-id="agent:'+id+'"]')
const select=(p:Page,id:string)=>card(p,id).press('Enter')
const button=(p:Page,name:string)=>p.locator('.nh-review').getByRole('button',{name,exact:true})
const context=(p:Page)=>p.locator('.nh-review textarea[rows="7"]')
const calls=(p:Page)=>p.evaluate(()=>(window as any).calls)

async function desktop(p:Page){
  await p.addInitScript(({a,b,c})=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    const w=window as any
    const spaces=['codex','claude','conductor'].map((source,i)=>({
      id:i===2?'studio':'local:'+source,source,name:['Web','Testing','Website'][i],
      project:i===2?'Studio':'Local',branch:'',repository:'project:'+source
    }))
    const agents=[a,b,c,'report'].map((id,i)=>({
      id,space:spaces[Math.min(i,2)].id,provider:i?'claude':'codex',kind:i<2?'local':i===2?'session':'child',
      title:['Release checklist','Release checklist','Design team','Accessibility review'][i],
      sid:id.split(':').pop(),parent:i===3?c:null,linked:true,history:false,total:null,model:'',context:null,
      updated:Date.now()-150000,status:i===3?'done':i===2?'idle':'quiet',routeRevision:i===2?'a'.repeat(64):undefined
    }))
    Object.assign(w,{isTauri:true,agents,clients:['claude','codex'],calls:[],reply:'The build passed. Two labels need review.',
      __TAURI_INTERNALS__:{async invoke(command:string,args:any){
        if(command==='snapshot')return {spaces,agents:structuredClone(agents),relations:[],scanned:Date.now(),warning:null}
        if(command==='pending_questions'||command==='artifact_sources')return []
        if(command==='runtime_detect')return w.clients
        if(command==='conductor_access')return true
        if(command==='detail')return {source:'history',before:null,warning:null,events:[
          {kind:'user',at:1,text:'Check the version first.'},
          {kind:'assistant',at:2,text:'Previous turn'},
          {kind:'user',at:3,text:'Review the release checklist.'},
          {kind:'tool',at:4,text:'Private tool trace'},
          {kind:'assistant',at:5,text:args.id===a?w.reply:'Other conversation'},
        ]}
        if(['session_message','conductor_send','runtime_turn','handoff','open_original'].includes(command)){
          w.calls.push({command,args})
          if(w.fail)throw {delivery:w.fail,message:'No receipt'}
          if(command==='runtime_turn')return {text:'Canvas answer '+w.calls.length,input:21,output:15}
          if(command==='conductor_send')return {state:'posted'}
          return 'Ready to continue'
        }
        throw Error('Unexpected service '+command)
      }}
    })
  },{a,b,c})
  await p.emulateMedia({reducedMotion:'reduce'})
  await p.goto('/')
  await p.locator('.filter-button').click()
  await p.getByLabel('Standalone sessions').check()
  await p.keyboard.press('Escape')
}
async function begin(p:Page){
  await select(p,a)
  await p.locator('.nh-trigger').click()
  await expect(p.locator('.nh-pick')).toBeVisible()
}

test('review and send once to the chosen same-name agent across workspaces, then continue there',async({page:p})=>{
  await desktop(p)
  await select(p,a)
  await p.locator('#session-message').fill('Private draft')
  await p.locator('.nh-trigger').click()
  await card(p,b).locator('.canvas-card').click()
  await expect(context(p)).toHaveValue('Request\nReview the release checklist.\n\nReply\nThe build passed. Two labels need review.')
  await expect(p.locator('.nh-card').last()).toContainText('bbbbbbbb')
  await button(p,'Add earlier turns').click()
  await expect(context(p)).toHaveValue(/Previous turn/)
  await p.locator('.nh-review textarea[rows="2"]').fill('Which label should we change first?')
  await button(p,'Preview full message').click()
  const message=await p.locator('.nh-review pre').innerText()
  expect(message).not.toMatch(/Private|Other conversation/)
  expect(message).toContain('Which label')
  expect(await calls(p)).toEqual([])
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.session-compose')).toContainText('Replied in the original chat')
  expect(await calls(p)).toEqual([{command:'session_message',args:expect.objectContaining({id:b,text:message})}])
  await p.locator('#session-message').fill('Please explain.')
  await p.locator('.session-compose .handoff-button').click()
  await expect.poll(()=>calls(p)).toHaveLength(2)
  expect((await calls(p))[1].args).toMatchObject({id:b,text:'Please explain.'})
  await select(p,a)
  await expect(p.locator('#session-message')).toHaveValue('Private draft')
})

test('self, escape, occupied B, choose another and cancel never send',async({page:p})=>{
  await desktop(p)
  await select(p,b)
  await p.locator('#session-message').fill('Do not replace')
  await begin(p)
  await select(p,a)
  await expect(p.locator('.nh-pick')).toContainText('different agent')
  await p.keyboard.press('Escape')
  await expect(p.locator('.nh-pick')).toHaveCount(0)
  await begin(p)
  await select(p,b)
  await expect(p.locator('.nh-review')).toContainText('unsent draft')
  await expect(button(p,'Confirm handoff')).toBeDisabled()
  await button(p,'Choose another').click()
  await select(p,c)
  await expect(context(p)).toBeVisible()
  await button(p,'Cancel').click()
  await select(p,b)
  await expect(p.locator('#session-message')).toHaveValue('Do not replace')
  expect(await calls(p)).toEqual([])
})

for(const change of ['source text','target identity']){
  test('re-check '+change+' on confirmation',async({page:p})=>{
    await desktop(p)
    await begin(p)
    await select(p,b)
    await expect(context(p)).toBeVisible()
    await p.evaluate(change=>{
      const w=window as any
      if(change==='source text')w.reply='Changed after review'
      else w.agents[1].sid='replaced'
    },change)
    await button(p,'Confirm handoff').click()
    await expect(p.locator('.nh-review [role=alert]')).toContainText('changed')
    await expect(button(p,'Confirm handoff')).toBeDisabled()
    expect(await calls(p)).toEqual([])
  })
}

test('a busy Codex target blocks confirmation and a later idle target accepts the edited question',async({page:p})=>{
  await desktop(p)
  await select(p,b)
  await p.locator('.nh-trigger').click()
  await select(p,a)
  await expect(p.locator('.nh-review')).toContainText('Original Codex thread')
  await p.evaluate(()=>{(window as any).agents[0].status='working'})
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.nh-review [role=alert]')).toContainText('busy')
  expect(await calls(p)).toEqual([])
  await button(p,'Cancel').click()
  await p.evaluate(()=>{(window as any).agents[0].status='quiet'})
  await p.getByRole('button',{name:'Refresh',exact:true}).first().click()
  await expect(card(p,a)).toContainText('Quiet')
  await select(p,b)
  await p.locator('.nh-trigger').click()
  await select(p,a)
  await context(p).fill('Final notes')
  await p.locator('.nh-review textarea[rows="2"]').fill('Any concerns?')
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.session-compose')).toContainText('Replied in the original chat')
  expect(await calls(p)).toEqual([{command:'session_message',args:expect.objectContaining({id:a,text:expect.stringMatching(/Final notes[\s\S]*Any concerns\?$/)})}])
})

test('linked addresses stay private until explicitly included in the handoff',async({page:p})=>{
  await desktop(p)
  await select(p,a)
  await p.getByRole('button',{name:'Link artifact',exact:true}).click()
  await p.getByLabel('URL or absolute file path').fill('https://example.com/notes')
  await p.getByRole('button',{name:'Save artifact'}).click()
  await expect(p.locator('.shelf-link').first()).toBeVisible()
  await begin(p)
  await select(p,b)
  await expect(context(p)).not.toHaveValue(/example.com/)
  await p.locator('.nh-extras summary').click()
  await p.locator('.nh-extras details button').first().click()
  await expect(context(p)).toHaveValue(/https:\/\/example\.com\/notes/)
  await button(p,'Cancel').click()
  expect(await calls(p)).toEqual([])
})

test('draft-only route stages exactly the reviewed text without claiming delivery',async({page:p})=>{
  await desktop(p)
  await p.evaluate(()=>{(window as any).clients=['codex']})
  await begin(p)
  await select(p,b)
  await context(p).fill('Edited context')
  await button(p,'Open draft in B').click()
  await expect(p.locator('#session-message')).toHaveValue(/> Edited context[\s\S]*wait for my next message/)
  expect(await calls(p)).toEqual([])
})

test('Conductor confirmation uses the selected tab revision and waits for a posted receipt',async({page:p})=>{
  await desktop(p)
  await begin(p)
  await select(p,c)
  await expect(p.locator('.nh-review')).toContainText('Send through Conductor')
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.conductor-compose')).toContainText('Recorded in this Conductor chat')
  expect(await calls(p)).toEqual([{command:'conductor_send',args:{id:c,revision:'a'.repeat(64),text:expect.stringContaining('The build passed')}}])
})

test('unconfirmed delivery holds the same B against a second send',async({page:p})=>{
  await desktop(p)
  await p.evaluate(()=>{(window as any).fail='unconfirmed'})
  await begin(p)
  await select(p,b)
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.session-compose')).toContainText('Delivery unconfirmed')
  await begin(p)
  await select(p,b)
  await expect(p.locator('.nh-review')).toContainText('previous delivery')
  expect(await calls(p)).toHaveLength(1)
})

test('a definitive refusal restores the exact message to B without retrying',async({page:p})=>{
  await desktop(p)
  await p.evaluate(()=>{(window as any).fail='not_sent'})
  await begin(p)
  await select(p,b)
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.session-compose')).toContainText('Not sent.')
  const log=await calls(p)
  expect(log).toHaveLength(1)
  await expect(p.locator('#session-message')).toHaveValue(log[0].args.text)
})

test('a report opens a dedicated conversation and a later handoff reuses it',async({page:p})=>{
  await desktop(p)
  await select(p,c)
  await begin(p)
  await select(p,'report')
  await expect(p.locator('.nh-review')).toContainText('separate Canvas chat')
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.child-followup')).toContainText('Canvas answer 1')
  await begin(p)
  await select(p,'report')
  await expect(p.locator('.nh-review')).toContainText('recent context')
  await p.locator('.nh-review textarea[rows="2"]').fill('Can you compare this with the previous request?')
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.child-followup')).toContainText('Canvas answer 2')
  const turns=await calls(p)
  expect(turns.map((t:any)=>t.command)).toEqual(['runtime_turn','runtime_turn'])
  expect(JSON.stringify(turns[1].args)).toContain('Canvas answer 1')
})
