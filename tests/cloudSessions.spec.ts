import {test,expect,type Page} from '@playwright/test'

const id='a0000000-0000-4000-8000-000000000001'
const other='b0000000-0000-4000-8000-000000000002'
const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const panel=(p:Page)=>p.locator('dialog.cs-window')
const calls=(p:Page)=>p.evaluate(()=>(window as any).calls)
async function fixture(p:Page,mode='ok',zh=false){
  await p.addInitScript(({mode,id,zh})=>{
    const w=window as any
    if(zh)Object.defineProperty(navigator,'language',{value:'zh-CN'})
    localStorage.setItem('canvas.auto-setup.v1','off')
    const agents=[{id:'local-one',sid:id,title:'Local thread',provider:'claude',kind:'session',space:'studio',parent:null,
      linked:true,status:'idle',model:'',history:false,total:null,context:null,updated:1000}]
    Object.assign(w,{isTauri:true,calls:[],__TAURI_INTERNALS__:{async invoke(name:string,args:any){
      if(name==='snapshot')return {agents,spaces:[{id:'studio',name:'Studio',project:'Lab',source:'conductor',branch:'main'}],relations:[],scanned:Date.now(),warning:null}
      if(name==='detail')return {events:[],warning:null,before:null,source:'conductor'}
      if(['pending_questions','artifact_sources','runtime_detect','ollama_models'].includes(name))return []
      if(name==='cloud_sessions_list'){
        w.calls.push([name,args])
        if(args.source==='codex'){
          if(mode==='missing')throw 'cli-unsupported'
          return {rows:[{id:'task_e_123',title:'Release QA',projectId:'env_sample',project:'App release',status:'ready'}],more:true}
        }
        if(mode==='missing')throw 'api-key-missing'
        if(args.source==='lookup'){
          if(args.parent==='sesn_old')throw 'not-found'
          return {rows:[{id:args.parent,title:'Earlier session',status:'idle',updated:'earlier'}],more:false}
        }
        if(args.parent&&args.source!=='lookup')return {rows:[{id:'sthr_p',parent:''},{id:'sthr_a',parent:'sthr_p',title:'Analyst',status:'idle'},
          {id:'sthr_b',parent:'sthr_a',title:'Verifier',status:'running'}],more:false}
        return {rows:[{id:'sesn_design',status:'idle',title:'Design review',updated:'2026-04-24T18:02:02Z',projectId:'env_design'},
          {id:'sesn_running',status:'running',title:'Prototypes',projectId:'env_design',updated:'time'}],more:false}
      }
      if(name==='cloud_code_queue'){
        w.calls.push([name,args])
        return mode==='mismatch'?'session_other':args.id
      }
      if(name==='cloud_sessions_send'||name==='open_artifact'){
        w.calls.push([name,args])
        if(mode==='failed')throw 'uncertain'
        return 'sevt_123'
      }
      throw Error('unavailable')
    }}})
  },{mode,id,zh})
  await p.setViewportSize({width:1040,height:700})
  await p.goto('/')
  await btn(p,zh?'云端会话':'Cloud sessions').click()
  await expect(panel(p)).toBeVisible()
}
async function proof(p:Page,name:string,engine:string){
  if(process.env.CANVAS_PROOF&&engine==='webkit')await panel(p).screenshot({path:process.env.CANVAS_PROOF+'/'+name+'.png'})
}
test('opt in, reopen, refresh and disconnect without local fallback',async({page:p},info)=>{
  await fixture(p)
  expect(await calls(p)).toEqual([])
  await proof(p,'sources',info.project.name)
  await btn(p,'Connect Codex').click()
  await panel(p).getByRole('button',{name:/^Release QA/}).click()
  await expect(panel(p)).toContainText('Recent only')
  await btn(p,'Open & reply in Codex').click()
  expect((await calls(p))[1]).toEqual(['open_artifact',{address:'https://chatgpt.com/codex/cloud/tasks/task_e_123'}])
  await btn(p,'Close cloud sessions').click()
  await btn(p,'Cloud sessions').click()
  await expect.poll(async()=>(await calls(p)).length).toBe(3)
  await btn(p,'Refresh cloud sessions').click()
  await expect.poll(async()=>(await calls(p)).length).toBe(4)
  await btn(p,'Sources').click()
  await btn(p,'Disconnect Codex').click()
  await expect(panel(p)).not.toContainText('Release QA')
  await btn(p,'Close cloud sessions').click()
  await btn(p,'Cloud sessions').click()
  expect(await calls(p)).toHaveLength(4)
})
test('manual link deduplication and local identity route',async({page:p})=>{
  await fixture(p)
  for(const title of ['Original link','Unwanted overwrite']){
    await btn(p,'Import session').click()
    await panel(p).getByLabel('Session link').fill('https://claude.ai/chat/'+id)
    await panel(p).getByLabel('Title (optional)').fill(title)
    await btn(p,'Import').click()
    await expect(panel(p)).toContainText('Also local')
  }
  await expect(panel(p)).not.toContainText('Unwanted overwrite')
  await expect(panel(p).locator('li')).toHaveCount(1)
  await btn(p,'View local node').click()
  await expect(panel(p)).toHaveCount(0)
  await expect(p.locator('.inspector')).toContainText('Local thread')
  expect(await calls(p)).toHaveLength(0)
})
for(const zh of [false,true])test('local selection, nested export, no transcript or network · '+(zh?'zh':'en'),async({page:p},info)=>{
  const t=(a:string,b:string)=>zh?b:a
  await fixture(p,'ok',zh)
  await btn(p,t('Import session','导入会话')).click()
  await btn(p,t('Export file','导出文件')).click()
  const file=(name:string,rows:any[])=>({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(rows))})
  await panel(p).locator('input[type=file]').setInputFiles([
    file('projects.json',[{uuid:'p1',name:t('Research','研究项目')}]),
    file('conversations.json',[{uuid:id,name:'Notebook',project_uuid:'p1',chat_messages:[{text:'PRIVATE'}]},
      {uuid:other,name:'Research brief',parent_conversation_uuid:id,project_uuid:'p1'},
      {uuid:other.replace('2','3'),name:'Unselected'}])])
  await panel(p).getByText('Notebook').click()
  await panel(p).getByText('Research brief').click()
  await btn(p,t('Import · 2','导入 · 2')).click()
  await expect(panel(p).locator('li li')).toContainText('Research brief')
  await panel(p).locator('li li button').click()
  await expect(panel(p)).toContainText(t('Child thread','子线程'))
  await expect(panel(p)).toContainText(t('Research','研究项目'))
  await expect(panel(p)).not.toContainText('Unselected')
  const storage=await p.evaluate(()=>JSON.stringify(localStorage))
  expect(storage).not.toMatch(/PRIVATE|Unselected|chat_messages/)
  expect(await calls(p)).toHaveLength(0)
  await proof(p,zh?'import-zh':'import-en',info.project.name)
  await btn(p,t('View parent','查看上级')).click()
  await btn(p,t('Remove from this device','从本机目录移除')).click()
  await panel(p).getByText('Research brief').click()
  await expect(panel(p)).toContainText(t('Parent not in this directory','目录中缺少上级会话'))
})
test('exact session lookup keeps recent results and removes a missing item',async({page:p})=>{
  await fixture(p)
  await btn(p,'Connect Claude Managed Agents').click()
  await btn(p,'Sources').click()
  await panel(p).getByLabel('Session ID').fill('sesn_old')
  await btn(p,'Look up').click()
  await expect(panel(p)).toContainText('Session not found')
  await panel(p).getByLabel('Session ID').fill('sesn_earlier')
  await btn(p,'Look up').click()
  await expect(panel(p)).toContainText('Earlier session')
  await expect(panel(p)).toContainText('Design review')
  await expect(panel(p)).toContainText('Prototypes')
  expect(await calls(p)).toHaveLength(3)
})
test('managed children are read only and sending requires primary review',async({page:p},info)=>{
  await fixture(p)
  await btn(p,'Connect Claude Managed Agents').click()
  await panel(p).getByRole('button',{name:/^Prototypes/}).click()
  await expect(p.getByLabel('Cloud reply')).toHaveCount(0)
  await panel(p).getByRole('button',{name:/^Design review/}).click()
  await btn(p,'Load child threads').click()
  await panel(p).getByRole('button',{name:/^Verifier/}).click()
  await expect(p.getByLabel('Cloud reply')).toHaveCount(0)
  await expect(panel(p).locator('li li li')).toHaveCount(1)
  await panel(p).locator('li').getByRole('button',{name:/^Design review/}).click()
  await p.getByLabel('Cloud reply').fill('Check the draft')
  await btn(p,'Review reply').click()
  await btn(p,'Back').click()
  expect(await calls(p)).toHaveLength(2)
  await btn(p,'Review reply').click()
  await proof(p,'managed',info.project.name)
  await btn(p,'Confirm send').click()
  await expect(panel(p)).toContainText('sevt_123')
  expect((await calls(p))[2]).toEqual(['cloud_sessions_send',{id:'sesn_design',updated:'2026-04-24T18:02:02Z',title:'Design review',message:'Check the draft'}])
  await expect(p.getByLabel('Cloud reply')).toHaveCount(0)
})
test('ambiguous delivery cannot be submitted a second time',async({page:p})=>{
  await fixture(p,'failed')
  await btn(p,'Connect Claude Managed Agents').click()
  await panel(p).getByRole('button',{name:/^Design review/}).click()
  await p.getByLabel('Cloud reply').fill('Check')
  await btn(p,'Review reply').click()
  await btn(p,'Confirm send').click()
  await expect(panel(p)).toContainText('Delivery unconfirmed')
  await expect(btn(p,'Confirm send')).toBeDisabled()
  expect(await calls(p)).toHaveLength(2)
})
for(const mode of ['ok','mismatch'])test('queue only to a reviewed Claude Code session · '+mode,async({page:p},info)=>{
  const codeId='cse_01HJKLMNOPQRSTUVWXYZ'
  await fixture(p,mode,true)
  await btn(p,'导入会话').click()
  await panel(p).getByLabel('会话链接').fill(mode==='ok'?codeId:'https://claude.ai/code/'+codeId+'?from=cli&m=0')
  await panel(p).getByLabel('标题（选填）').fill('资料核对')
  await btn(p,'导入').click()
  await p.getByLabel('云端回复').fill('请检查本周报告的引用')
  await btn(p,'检查回复').click()
  expect(await calls(p)).toEqual([])
  if(mode==='ok')await proof(p,'code-zh',info.project.name)
  await btn(p,'确认发送').click()
  await expect(panel(p)).toContainText(mode==='ok'?'已在 Claude Code 排队':'投递未确认')
  expect(await calls(p)).toEqual([['cloud_code_queue',{id:codeId,message:'请检查本周报告的引用'}]])
})
test('missing access is distinct from zero returned threads',async({page:p})=>{
  await fixture(p,'missing')
  await btn(p,'Connect Codex').click()
  await expect(panel(p)).toContainText('cannot list cloud tasks')
  await btn(p,'Sources').click()
  await btn(p,'Connect Claude Managed Agents').click()
  await expect(panel(p)).toContainText('ANTHROPIC_API_KEY')
  await expect(panel(p)).not.toContainText('No sessions returned')
})
