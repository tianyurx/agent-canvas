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
        if(command==='detail'&&args.id===a&&args.handoff&&w.older&&args.before===41)
          return {source:'history',before:null,warning:null,events:w.older,handoff:{writes:w.writes,root:'/work/Studio'}}
        if(command==='detail')return {source:'history',before:args.id===a&&args.handoff&&w.older?41:null,warning:null,
          handoff:args.id===a&&args.handoff&&w.older?{root:'/work/Studio',writes:[]}:undefined,events:[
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
  await expect(context(p)).toHaveValue(/Initial request · Check the version first\.[\s\S]+Previous turn[\s\S]+The build passed/)
  await expect(p.locator('.nh-card').last()).toContainText('bbbbbbbb')
  await button(p,'Latest only').click()
  await expect(context(p)).toHaveValue('Request\nReview the release checklist.\n\nReply\nThe build passed. Two labels need review.')
  await button(p,'Project brief').click()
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
  await p.locator('.nh-files summary').click()
  await expect(p.locator('.nh-files input')).not.toBeChecked()
  await p.locator('.nh-files input').check()
  await button(p,'Preview full message').click()
  await expect(p.locator('.nh-review pre')).toContainText('https://example.com/notes')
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

async function earlierPage(p:Page) {
  await desktop(p)
  await p.evaluate(()=>{
    const w=window as any
    w.older=[
      {kind:'user',at:0,text:'Publish a two-language guide for the design team.'},
      {kind:'assistant',at:0,text:'[Plan](/work/Studio/docs/Plan%20v2.md)'},
      {kind:'user',at:0,text:'Do not publish before the final review.'},
      {kind:'assistant',at:0,text:'Draft ready. :codex-file-citation{path="/work/Studio/Draft v2.docx" purpose="source"}'},
    ]
    w.writes=['/work/Studio/output/guide.pdf']
  })
  await begin(p)
  await select(p,c)
  await expect(p.locator('.nh-files input')).toHaveCount(3)
}

test('an older plan, file citations and structured outputs reach the exact preview and confirmed Conductor payload',async({page:p})=>{
  await earlierPage(p)
  await expect(context(p)).toHaveValue(/Source directory · \/work\/Studio[\s\S]+two-language guide[\s\S]+Do not publish[\s\S]+The build passed/)
  await expect(p.locator('.nh-files summary')).toContainText('3 / 3')
  await p.locator('.nh-files label').filter({hasText:'Draft v2.docx'}).locator('input').uncheck()
  await button(p,'Latest only').click()
  await expect(p.locator('.nh-files')).toHaveCount(0)
  await button(p,'Preview full message').click()
  await expect(p.locator('.nh-review pre')).not.toContainText('/work/Studio')
  await button(p,'Edit').click()
  await button(p,'Project brief').click()
  await expect(p.locator('.nh-files summary')).toContainText('2 / 3')
  await button(p,'Preview full message').click()
  const text=await p.locator('.nh-review pre').innerText()
  expect(text).toContain('/work/Studio/docs/Plan v2.md')
  expect(text).toContain('/work/Studio/output/guide.pdf')
  expect(text).not.toMatch(/\/work\/Studio\/Draft|codex-file-citation|Plan%20|Private tool/)
  expect(await calls(p)).toEqual([])
  await button(p,'Confirm handoff').click()
  await expect.poll(()=>calls(p)).toEqual([{command:'conductor_send',args:{id:c,revision:'a'.repeat(64),text}}])
})

test('changed evidence on an older source page invalidates the handoff before dispatch',async({page:p})=>{
  await earlierPage(p)
  await p.evaluate(()=>{(window as any).writes=['/work/Studio/output/replacement.pdf']})
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.nh-review [role=alert]')).toContainText('changed')
  expect(await calls(p)).toEqual([])
})

test('a missing detail can be found locally and added to the project brief without changing Latest only',async({page:p})=>{
  await desktop(p)
  await p.evaluate(()=>{
    const w=window as any
    w.older=[{kind:'user',at:0,text:'Prepare the guide.'},
      {kind:'assistant',at:1,text:'Use the indigo version. '+'Sample details. '.repeat(16)},
      ...Array.from({length:32},(_,i)=>({kind:'user',at:2+i,text:'Review '+i+' '+ 'first draft '.repeat(12)}))]
    w.writes=[]
  })
  await begin(p)
  await select(p,c)
  await expect(context(p)).not.toHaveValue(/indigo/)
  await p.locator('.nh-history summary').click()
  await p.getByRole('searchbox',{name:'Find earlier messages'}).fill('INDIGO')
  await button(p,'Add to brief').click()
  await expect(context(p)).toHaveValue(/Additional background\nA · Use the indigo version\./)
  await button(p,'Latest only').click()
  await expect(context(p)).not.toHaveValue(/indigo/)
  await button(p,'Project brief').click()
  await button(p,'Preview full message').click()
  await expect(p.locator('.nh-review .forward-preview')).toContainText('Use the indigo version.')
  await button(p,'Cancel').click()
  expect(await calls(p)).toEqual([])
})


const menuItem=(p:Page,name:string)=>p.getByRole('menuitem',{name,exact:true})
const newBranch=(p:Page)=>p.getByRole('dialog',{name:'New branch'})
const fork=(p:Page)=>newBranch(p).getByRole('button',{name:'Create branch'})
const managedCard=(p:Page)=>p.locator('.react-flow__node[data-id^="agent:managed:"]')

test('branch menu captures the right target, allows edits, keeps drafts separate and continues independently',async({page:p},info)=>{
  await desktop(p)
  await select(p,b)
  await p.locator('#session-message').fill('Do not copy this draft')
  await card(p,a).locator('.canvas-card').click({button:'right'})
  await expect(menuItem(p,'Hand off')).toBeVisible()
  await p.screenshot({path:info.outputPath('node-menu.png')})
  await menuItem(p,'Branch').click()
  const dialog=newBranch(p)
  await expect(dialog).toContainText('Release checklist (2)')
  await expect(dialog.getByLabel('Branch agent',{exact:true})).toHaveValue('codex')
  const body=dialog.locator('textarea')
  await expect(body).toHaveValue(/Check the version first\.[\s\S]+The build passed/)
  await expect(body).not.toHaveValue(/Private tool trace|Other conversation|Do not copy/)
  await p.screenshot({path:info.outputPath('branch-review.png')})
  await body.fill('Approved excerpt only')
  await fork(p).click()
  await expect(dialog).toHaveCount(0)
  await expect(managedCard(p)).toContainText('Release checklist (2)')
  await expect(managedCard(p)).toContainText('Branch')
  await expect(p.locator('.branch-snapshot')).toContainText('Approved excerpt only')
  await expect(p.locator('.runtime-composer textarea')).toHaveValue('')
  expect(await calls(p)).toEqual([])
  await p.screenshot({path:info.outputPath('branch-node.png')})
  await p.locator('.runtime-composer textarea').fill('Try a different approach')
  await p.locator('.runtime-composer button[type=submit]').click()
  await expect(p.locator('.report-chat')).toContainText('Canvas answer 1')
  const actions=await calls(p)
  expect(actions).toHaveLength(1)
  expect(actions[0].command).toBe('runtime_turn')
  const sent=actions[0].args.request
  expect(sent.harness).toBe('codex')
  expect(sent.node).toMatch(/^managed:/)
  expect(sent.prompt).toMatch(/> Approved excerpt only[\s\S]+Try a different approach$/)
  expect(sent.prompt).not.toMatch(/Previous turn|Do not copy|The build passed/)
  await expect(p.locator('.report-chat .event-user')).not.toContainText('Approved excerpt only')
  await expect(p.locator('.branch-snapshot pre')).toBeHidden()
  await expect(p.locator('.report-chat .event-user')).toContainText('Try a different approach')
  await p.locator('.runtime-composer textarea').fill('Compare the alternatives')
  await p.locator('.runtime-composer button[type=submit]').click()
  await expect(p.locator('.report-chat')).toContainText('Canvas answer 2')
  const second=(await calls(p))[1].args.request
  expect(second.node).toEqual(sent.node)
  expect(second.prompt).toBe('Compare the alternatives')
  expect(second.history).toEqual([{input:sent.prompt,output:'Canvas answer 1'}])
  await p.getByRole('button',{name:'View source',exact:true}).click()
  await expect(card(p,a).locator('.canvas-card--selected')).toBeVisible()
  await expect(p.locator('.report-chat')).not.toContainText('Canvas answer')
  await select(p,b)
  await expect(p.locator('#session-message')).toHaveValue('Do not copy this draft')
})

test('menu handoff starts on the right-clicked node, keyboard dismissal and cancel do not send',async({page:p})=>{
  await desktop(p)
  await select(p,b)
  await card(p,a).press('Shift+F10')
  await expect(menuItem(p,'Branch')).toBeFocused()
  await p.keyboard.press('ArrowDown')
  await expect(menuItem(p,'Hand off')).toBeFocused()
  await p.keyboard.press('Escape')
  await expect(p.locator('.agent-actions')).toHaveCount(0)
  await card(p,a).locator('.canvas-card').click({button:'right'})
  await menuItem(p,'Hand off').click()
  await expect(p.locator('.nh-pick')).toBeVisible()
  await card(p,b).locator('.canvas-card').click()
  await expect(context(p)).toHaveValue(/The build passed/)
  await expect(p.locator('.nh-card').last()).toContainText('bbbbbbbb')
  await button(p,'Cancel').click()
  expect(await calls(p)).toEqual([])
})

test('branch snapshot remains independent across repeats and nested branches',async({page:p})=>{
  await desktop(p)
  await select(p,a)
  await p.locator('.branch-trigger').click()
  await expect(fork(p)).toBeEnabled()
  await fork(p).click()
  await expect(managedCard(p)).toHaveCount(1)
  await p.locator('.branch-trigger').click()
  await expect(newBranch(p)).toContainText('Release checklist (3)')
  await expect(newBranch(p).locator('textarea')).toHaveValue(/The build passed/)
  await fork(p).click()
  await expect(managedCard(p)).toHaveCount(2)
  await select(p,a)
  await p.locator('.branch-trigger').click()
  await expect(newBranch(p)).toContainText('Release checklist (4)')
  await p.keyboard.press('Escape')
  await expect(newBranch(p)).toHaveCount(0)
  await expect(managedCard(p)).toHaveCount(2)
  expect(await calls(p)).toEqual([])
})

test('branch review works on Conductor, explicit removal, changed source and non-agent cards',async({page:p})=>{
  await desktop(p)
  await p.locator('.canvas-card--root').first().click({button:'right'})
  await expect(p.locator('.agent-actions')).toHaveCount(0)
  await select(p,c)
  await p.locator('.branch-trigger').click()
  await expect(newBranch(p).getByLabel('Branch agent',{exact:true})).toHaveValue('claude')
  await expect(fork(p)).toBeEnabled()
  await newBranch(p).locator('textarea').fill('')
  await fork(p).click()
  await expect(p.locator('.branch-snapshot')).toContainText('Starting without history')
  await select(p,b)
  await p.locator('.branch-trigger').click()
  await expect(fork(p)).toBeEnabled()
  await p.evaluate(()=>{(window as any).agents[1].sid='changed'})
  await expect(fork(p)).toBeDisabled({timeout:8000})
  await expect(newBranch(p)).toContainText('source changed')
  expect(await calls(p)).toEqual([])
})

test('branch review never silently redirects a missing CLI or bypasses project rules',async({page:p})=>{
  await desktop(p)
  await p.evaluate(()=>{(window as any).clients=['codex']})
  await select(p,c)
  await p.locator('.branch-trigger').click()
  const picker=newBranch(p).getByLabel('Branch agent',{exact:true})
  await expect(picker).toBeVisible()
  await expect(picker).toHaveValue('')
  await expect(fork(p)).toBeDisabled()
  await picker.selectOption('codex')
  await expect(fork(p)).toBeEnabled()
  await fork(p).click()
  const composer=p.locator('.runtime-composer')
  const input=composer.locator('textarea')
  await input.fill('Keep the draft')
  await p.evaluate(()=>localStorage.setItem('canvas.project-models.v1',JSON.stringify([{repository:'project:conductor',allow:[]}])))
  await composer.locator('button[type=submit]').click()
  await expect(composer.getByRole('alert')).toContainText('Project rules')
  await expect(input).toHaveValue('Keep the draft')
  await expect(p.locator('.branch-snapshot')).toContainText('Other conversation')
  expect(await calls(p)).toEqual([])
})

const batchAction=(p:Page,name:string)=>p.locator('.batch-bar').getByRole('button',{name,exact:true})
const multiButton=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
async function multiPick(p:Page){
  await card(p,a).click({modifiers:['Meta']})
  await expect(batchAction(p,'Hand off')).toBeVisible()
  await card(p,b).click()
  await expect(p.locator('.batch-picked')).toHaveCount(2)
  await expect(p.locator('.batch-bar')).toContainText('2 selected')
}
async function combine(p:Page){
  await multiPick(p)
  await batchAction(p,'Hand off (combine)').click()
  await expect(p.getByRole('dialog',{name:'Hand off (combine)',exact:true})).toBeVisible()
  await p.getByRole('button',{name:/Choose destination/}).click()
  await select(p,c)
  await expect(context(p)).toHaveValue(/The build passed/)
}

test('batch handoff reviews two same-name sources and sends a single edited message',async({page:p},info)=>{
  await desktop(p)
  await combine(p)
  await expect(p.getByRole('heading',{name:'Review combined handoff'})).toBeVisible()
  await expect(context(p)).toHaveValue(/Other conversation/)
  await expect(button(p,'Confirm handoff')).toBeDisabled()
  await p.locator('.nh-review textarea[rows="2"]').fill('Compare these reports.')
  await button(p,'Preview full message').click()
  const message=await p.locator('.nh-review .forward-preview').innerText()
  expect(message).toContain('A1 · Release checklist')
  expect(message).toContain('A2 · Release checklist')
  expect(message).toContain('Compare these reports.')
  expect(message).not.toContain('Private tool trace')
  await p.screenshot({path:info.outputPath('combined.png')})
  await button(p,'Confirm handoff').dblclick()
  await expect.poll(()=>calls(p)).toEqual([{command:'conductor_send',args:{id:c,revision:'a'.repeat(64),text:message}}])
})

test('a double click cannot open the client underneath the confirmation at minimum size',async({page:p})=>{
  await p.setViewportSize({width:970,height:640})
  await desktop(p)
  await combine(p)
  await button(p,'Preview full message').click()
  await button(p,'Confirm handoff').dblclick({delay:60})
  await expect(p.locator('.nh-review')).toHaveCount(0)
  await expect.poll(async()=>(await calls(p)).map((call:{command:string})=>call.command)).toEqual(['conductor_send'])
})

test('batch review checks every source again and refuses a changed chat',async({page:p})=>{
  await desktop(p)
  await combine(p)
  await button(p,'Preview full message').click()
  await p.evaluate(()=>{(window as any).agents[1].updated++})
  await button(p,'Confirm handoff').click()
  await expect(p.locator('.nh-review [role=alert]')).toBeVisible()
  expect(await calls(p)).toEqual([])
})

test('batch archive and restore persist on reload, cancel and unsupported pause have no side effects',async({page:p},info)=>{
  await desktop(p)
  await multiPick(p)
  await p.screenshot({path:info.outputPath('selected.png')})
  await batchAction(p,'Pause').click()
  await expect(p.getByText('External session · no queue control')).toHaveCount(2)
  await expect(p.getByRole('button',{name:/Confirm Pause/})).toBeDisabled()
  await p.keyboard.press('Escape')
  await batchAction(p,'Archive').click()
  await p.keyboard.press('Escape')
  await expect(p.locator('.batch-picked')).toHaveCount(2)
  await batchAction(p,'Archive').click()
  await p.screenshot({path:info.outputPath('archive.png')})
  await p.getByRole('button',{name:/Confirm Archive/}).click()
  await expect(card(p,a)).toHaveCount(0)
  await expect(card(p,b)).toHaveCount(0)
  await expect(card(p,c)).toBeVisible()
  expect(await calls(p)).toEqual([])
  await p.reload()
  await p.locator('.filter-button').click()
  await p.getByLabel('Standalone sessions').check()
  await p.keyboard.press('Escape')
  await expect(multiButton(p,'Archived agents')).toBeVisible()
  await expect(card(p,a)).toHaveCount(0)
  await multiButton(p,'Archived agents').click()
  await multiButton(p,'Restore').first().click()
  await expect(card(p,a)).toBeVisible()
  await expect(card(p,b)).toHaveCount(0)
  await multiButton(p,'Restore all').click()
  await expect(card(p,b)).toBeVisible()
  expect(await calls(p)).toEqual([])
})

test('batch box selection and keyboard toggle work without selecting workspaces',async({page:p})=>{
  await desktop(p)
  await multiButton(p,'Select agents').click()
  const one=(await card(p,a).boundingBox())!,two=(await card(p,b).boundingBox())!
  await p.mouse.move(Math.min(one.x,two.x)-10,Math.min(one.y,two.y)-6)
  await p.mouse.down()
  await p.mouse.move(Math.max(one.x+one.width,two.x+two.width)+8,Math.max(one.y+one.height,two.y+two.height)+5,{steps:10})
  await p.mouse.up()
  await expect(card(p,a)).toHaveClass(/batch-picked/)
  await expect(card(p,b)).toHaveClass(/batch-picked/)
  await expect(p.locator('.batch-picked[data-id^="space:"]')).toHaveCount(0)
  await select(p,a)
  await expect(card(p,a)).not.toHaveClass(/batch-picked/)
  await p.keyboard.press('Escape')
  await expect(p.locator('.batch-bar')).toHaveCount(0)
})

test('batch pause and resume report results for two managed agents',async({page:p})=>{
  await p.goto('/')
  for(let i=0;i<2;i++){
    await multiButton(p,'Settings').click()
    const settings=p.getByRole('dialog',{name:'Connections'})
    await settings.getByLabel('Harness',{exact:true}).selectOption('codex')
    await settings.getByRole('button',{name:'Create managed agent',exact:true}).click()
    await expect(settings).toHaveCount(0)
  }
  const managed=p.locator('.react-flow__node[data-id^="agent:managed:"]')
  await expect(managed).toHaveCount(2)
  for(const name of ['Pause','Resume']){
    await multiButton(p,'Select agents').click()
    await managed.first().press('Enter')
    await managed.last().press('Enter')
    await batchAction(p,name).click()
    await p.getByRole('button',{name:'Confirm '+name+' · 2'}).click()
    await expect(p.locator('.batch-row').filter({hasText:name==='Pause'?'Queue paused':'Queue resumed'})).toHaveCount(2)
    await p.keyboard.press('Escape')
  }
})

test('batch Shift-drag from the normal canvas, reject self and cancel before delivery',async({page:p})=>{
  await desktop(p)
  const one=(await card(p,a).boundingBox())!,two=(await card(p,b).boundingBox())!
  await p.keyboard.down('Shift')
  await p.mouse.move(Math.min(one.x,two.x)-10,Math.min(one.y,two.y)-6)
  await p.mouse.down()
  await p.mouse.move(Math.max(one.x+one.width,two.x+two.width)+8,Math.max(one.y+one.height,two.y+two.height)+5,{steps:10})
  await p.mouse.up()
  await p.keyboard.up('Shift')
  await expect(p.locator('.batch-picked')).toHaveCount(2)
  await batchAction(p,'Hand off (combine)').click()
  await p.getByRole('button',{name:/Choose destination/}).click()
  await select(p,b)
  await expect(p.locator('.nh-pick')).toContainText('Select a different agent')
  await select(p,c)
  await expect(context(p)).toHaveValue(/The build passed/)
  await button(p,'Preview full message').click()
  await button(p,'Cancel').click()
  await expect(p.locator('.nh-review')).toHaveCount(0)
  expect(await calls(p)).toEqual([])
})

test('batch handoff switches back to a single source when the Chinese selection shrinks',async({page:p},info)=>{
  await p.addInitScript(()=>{
    localStorage.setItem('canvas.profile.v1',JSON.stringify({enabled:true,assignments:0,hidden:0,data:{v:1,language:'zh',axis:'topic',priority:'balanced',byTask:{}}}))
  })
  await desktop(p)
  const hit=(target:ReturnType<typeof batchAction>)=>info.project.name==='webkit'?target.tap():target.click()
  await hit(multiButton(p,'多选 Agent'))
  await hit(card(p,a))
  await expect(batchAction(p,'交接')).toBeVisible()
  await hit(card(p,b))
  await expect(batchAction(p,'交接（合并上下文）')).toBeVisible()
  await p.locator('.batch-bar').screenshot({path:info.outputPath('combine-zh.png')})
  await hit(batchAction(p,'交接（合并上下文）'))
  const dialog=p.getByRole('dialog')
  await expect(dialog).toHaveAccessibleName('交接（合并上下文）')
  await expect(dialog).toContainText('合并成一条消息')
  await hit(dialog.locator('.batch-row').first().locator('button'))
  await expect(dialog).toHaveAccessibleName('交接')
  await expect(dialog).not.toContainText('合并')
  await hit(dialog.getByRole('button',{name:'取消',exact:true}))
  await expect(batchAction(p,'交接')).toBeVisible()
  expect(await calls(p)).toEqual([])
})

test('batch Chinese selection keeps the other same-name chat and reports local archive failures',async({page:p},info)=>{
  await p.addInitScript(()=>{
    localStorage.setItem('canvas.profile.v1',JSON.stringify({enabled:true,assignments:0,hidden:0,data:{v:1,language:'zh',axis:'topic',priority:'balanced',byTask:{}}}))
    const set=Storage.prototype.setItem
    Storage.prototype.setItem=function(k,v){
      if(k==='canvas.archived-agents.v1')throw Error('quota')
      set.call(this,k,v)
    }
  })
  await desktop(p)
  await multiButton(p,'多选 Agent').click()
  await card(p,a).click()
  await card(p,b).click()
  await batchAction(p,'归档').click()
  await expect(p.locator('.batch-row')).toHaveCount(2)
  await p.screenshot({path:info.outputPath('archive-zh.png')})
  await p.locator('.batch-row').first().locator('button').click()
  await p.getByRole('button',{name:'确认归档 · 1'}).click()
  await expect(p.getByRole('dialog')).toContainText('无法更新本机归档')
  await p.keyboard.press('Escape')
  await expect(card(p,a)).not.toHaveClass(/batch-picked/)
  await expect(card(p,b)).toHaveClass(/batch-picked/)
  expect(await calls(p)).toEqual([])
})
