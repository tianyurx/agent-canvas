import {test,expect,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {parseTeam} from '../templates/tools/team.mjs'

const body=(p:Page)=>p.locator('.next-dialog')
const btn=(p:Page,name:string)=>body(p).getByRole('button',{name,exact:true})
const raw=readFileSync('templates/teams/canvas/feedback-triage/v1.en.json','utf8')
const local={...parseTeam(raw),title:'Test batch',description:'<img src="/unsafe"> **raw**',goal:'A local example'}
const file=(text:string)=>({name:'example.json',mimeType:'application/json',buffer:Buffer.from(text)})
const source=(p:Page)=>body(p).locator('.exchange-origin')
const fields=(p:Page)=>body(p).locator('.exchange-review article')
const failed=(p:Page)=>body(p).getByRole('alert')

async function start(p:Page,base:string,zh=false,native=false){
  const outgoing:string[]=[]
  await p.route('**/*',r=>{
    const url=new URL(r.request().url())
    if(url.origin===new URL(base).origin&&!url.pathname.includes('unsafe'))return r.continue()
    outgoing.push(url.hostname);return r.abort()
  })
  await p.addInitScript(({zh,native})=>{
    Object.defineProperty(navigator,'language',{value:zh?'zh-CN':'en-US'})
    localStorage.setItem('canvas.auto-setup.v1','off')
    if(!native)return
    const w=window as any
    w.isTauri=true;w.calls=[]
    w.__TAURI_INTERNALS__={async invoke(name:string){
      w.calls.push(name)
      if(name==='snapshot')return {spaces:[],agents:[],relations:[],warning:null,scanned:Date.now()}
      if(name==='runtime_detect')return []
      if(name==='ollama_models')return []
      throw Error('Unexpected IPC')
    }}
  },{zh,native})
  await p.goto(native?'/':'/#next')
  if(native)await p.locator('.nu-shortcut').click()
  await btn(p,zh?'团队模板库':'Team library').click()
  return outgoing
}

for(const zh of [false,true]){
  const l=(en:string,cn:string)=>zh?cn:en
  const lang=zh?'zh-CN':'en'
  const sample=parseTeam(readFileSync('templates/teams/canvas/feedback-triage/v1.'+lang+'.json','utf8'))
  test('official catalog and editable copy protect the current editor · '+lang,async({page:p,baseURL},info)=>{
    const outgoing=await start(p,baseURL!,zh)
    const root=body(p)
    const role=root.getByLabel(l('Role name','角色名称'))
    await role.fill('Draft only')
    await btn(p,l('New task from team','用模板新建任务')).click()
    const goal=root.getByLabel(l('New goal','新目标'))
    await goal.fill('Unrelated draft')
    await btn(p,l('Examples','官方示例')).click()
    const grid=root.locator('.exchange-grid > button')
    await expect(grid).toHaveCount(8)
    await expect(root.locator('.official')).toHaveCount(8)
    await p.screenshot({path:info.outputPath('gallery-'+lang+'.png')})
    const locale=root.getByLabel(l('Example language','示例语言'))
    await locale.selectOption(zh?'en':'zh-CN')
    await expect(grid.first()).toContainText(zh?'AI equity research team':'AI 美股研究团队')
    await locale.selectOption(lang)
    await grid.filter({hasText:sample.title}).click()
    await expect(fields(p)).toHaveCount(sample.parts.length)
    for(const [i,part] of sample.parts.entries()){
      for(const text of [part.title,part.kind,part.instruction,part.acceptance,...part.after]){
        await expect(fields(p).nth(i)).toContainText(text)
      }
    }
    const edit=btn(p,l('Open editable copy','打开可编辑副本'))
    await expect(edit).toBeDisabled()
    await root.getByRole('checkbox').check()
    await edit.click()
    await expect(role).toHaveValue(sample.parts[0].title)
    await expect(root.locator('.team-map .react-flow__node')).toHaveCount(sample.parts.length)
    await expect(root.getByLabel(l('Review each handoff before sharing replies','共享回复前逐次确认交接'))).toBeChecked()
    await btn(p,l('New task from team','用模板新建任务')).click()
    await expect(goal).toHaveValue(sample.goal)
    await btn(p,l('Save template','保存模板')).click()
    await expect(root.getByRole('status')).toContainText(l('Saved','保存'))
    await btn(p,l('Back to my draft','返回我的草稿')).click()
    await expect(role).toHaveValue('Draft only')
    await expect(goal).toHaveValue('Unrelated draft')
    await expect(root.getByLabel(l('Start from','模板来源')).locator('option').filter({hasText:sample.title})).toHaveCount(1)
    await expect(root.locator('.pp-run')).toHaveCount(0)
    expect(outgoing).toEqual([])
  })
  test('download an explicit portable copy, import and reuse it with no prior authority · '+lang,async({page:p,baseURL},info)=>{
    const outgoing=await start(p,baseURL!,zh)
    const root=body(p)
    await root.getByLabel(l('Template name','模板名称')).fill('Studio')
    await root.getByLabel(l('Review each handoff before sharing replies','共享回复前逐次确认交接')).uncheck()
    await btn(p,l('Save template','保存模板')).click()
    await expect(root.getByRole('status')).toContainText(l('Saved','保存'))
    await btn(p,l('Export JSON','导出 JSON')).click()
    const owner=root.getByLabel(l('Publisher ID','作者标识'))
    await owner.fill('canvas')
    await root.getByLabel(l('Template ID','模板标识')).fill('starter')
    await root.getByLabel(l('Description','简介')).fill('Example')
    await root.getByLabel(l('Example goal','示例目标')).fill(sample.goal)
    const preview=btn(p,l('Preview export','预览导出内容'))
    await preview.click()
    await expect(failed(p)).toBeVisible()
    await owner.fill('sample-lab')
    await preview.click()
    const out=root.locator('.exchange-output textarea')
    const parsed=parseTeam(await out.inputValue())
    await out.evaluate(node=>node.scrollIntoView({block:'center'}))
    await p.screenshot({path:info.outputPath('export-'+lang+'.png')})
    expect(parsed.language).toBe(lang)
    expect(parsed.permissions).toEqual([])
    expect(parsed.parts.length).toBe(4)
    await owner.fill('changed')
    await expect(out).toHaveCount(0)
    await owner.fill('sample-lab');await preview.click()
    const take=p.waitForEvent('download')
    await btn(p,l('Download JSON','下载 JSON')).click()
    const download=await take
    expect(download.suggestedFilename()).toBe('sample-lab.starter.v1.'+lang+'.json')
    const text=readFileSync(await download.path(),'utf8')
    expect(parseTeam(text)).toEqual(parsed)
    await btn(p,l('Back to editor','返回编辑器')).click()
    await btn(p,l('Import JSON','导入 JSON')).click()
    await root.getByLabel(l('Paste JSON','粘贴 JSON')).fill(text)
    await btn(p,l('Preview JSON','预览 JSON')).click()
    const save=btn(p,l('Add to library','添加到模板库'))
    await expect(save).toBeDisabled()
    await p.screenshot({path:info.outputPath('unverified-'+lang+'.png')})
    await expect(source(p)).toContainText(l('unverified','未核实'))
    await root.getByRole('checkbox').check()
    await save.click()
    await expect(root.getByText(l('Added to Imported on this device.','已保存到本机的“已导入”。'))).toBeVisible()
    await p.reload()
    await btn(p,l('Team library','团队模板库')).click()
    await btn(p,l('Imported','已导入')).click()
    await root.locator('.exchange-grid button').filter({hasText:'Studio'}).click()
    await root.getByRole('checkbox').check()
    await p.screenshot({path:info.outputPath('import-'+lang+'.png')})
    await btn(p,l('Open editable copy','打开可编辑副本')).click()
    await expect(btn(p,l('Save template','保存模板'))).toBeDisabled()
    await expect(root.getByLabel(l('Review each handoff before sharing replies','共享回复前逐次确认交接'))).toBeChecked()
    await btn(p,l('New task from team','用模板新建任务')).click()
    await btn(p,l('Create and review','创建并预览')).click()
    await expect(root.getByLabel(l('Project brief','项目目标'))).toHaveValue(sample.goal)
    await expect(root.locator('.pp-assignment > .pp-piece')).toHaveCount(4)
    await expect(root.getByLabel(l('Review before sharing replies','共享回复前逐次确认交接'))).toBeChecked()
    await expect(root.locator('.pp-run')).toHaveCount(0)
    expect(outgoing).toEqual([])
  })
}

test('untrusted canvas claim, file failures, cancellation, duplicate, removal and no native side effects',async({page:p,baseURL})=>{
  const outgoing=await start(p,baseURL!,false,true)
  const root=body(p)
  await btn(p,'Import JSON').click()
  const pick=root.getByLabel('JSON file')
  for(const text of ['invalid',raw+' '.repeat(32768),JSON.stringify({...local,permissions:['network']}),JSON.stringify({...local,account:'test'})]){
    await pick.setInputFiles(file(text))
    await expect(failed(p)).toBeVisible()
    await expect(btn(p,'Add to library')).toHaveCount(0)
  }
  const text=JSON.stringify(local)
  await pick.setInputFiles(file(text))
  await expect(source(p)).toContainText('canvas/feedback-triage')
  await expect(source(p)).toContainText('unverified')
  await expect(root.locator('.exchange-review')).toContainText(local.description)
  await expect(root.locator('.exchange-review img')).toHaveCount(0)
  await btn(p,'Cancel').click()
  await btn(p,'Imported').click()
  await expect(root.getByText(/No imports yet/)).toBeVisible()
  await btn(p,'Back to editor').click()
  await btn(p,'Import JSON').click()
  await pick.setInputFiles(file(text))
  await root.getByRole('checkbox').check()
  await btn(p,'Add to library').click()
  await expect(root.getByText('Added to Imported on this device.')).toBeVisible()
  await btn(p,'Back').click()
  await pick.setInputFiles(file(JSON.stringify({...local,goal:'Edited goal'})))
  await expect(failed(p)).toContainText('Nothing was replaced')
  await expect(btn(p,'Add to library')).toBeDisabled()
  await btn(p,'Cancel').click()
  await btn(p,'Imported').click()
  await root.locator('.exchange-grid button').click()
  await expect(root.locator('.exchange-review')).toContainText(local.goal)
  await btn(p,'Remove import').click()
  await btn(p,'Confirm removal').click()
  await expect(root.getByText(/No imports yet/)).toBeVisible()
  const calls:string[]=await p.evaluate(()=>(window as any).calls)
  expect(calls).toContain('snapshot')
  expect(calls.filter(n=>/turn|send|resume|message|deliver|prepare_handoff|schedule|dispatch|queue|task_record/.test(n))).toEqual([])
  expect(outgoing).toEqual([])
})


test('concurrent imports never update a reviewed version',async({page:p,context,baseURL})=>{
  const second=await context.newPage()
  const a=await start(p,baseURL!),b=await start(second,baseURL!)
  for(const page of [p,second]){
    await btn(page,'Import JSON').click()
    const doc={...local,goal:page===p?'Original':'Second version'}
    await body(page).getByLabel('JSON file').setInputFiles(file(JSON.stringify(doc)))
    await body(page).getByRole('checkbox').check()
  }
  await btn(p,'Add to library').click()
  await expect(body(p).getByText('Added to Imported on this device.')).toBeVisible()
  await btn(second,'Add to library').click()
  await expect(failed(second)).toBeVisible()
  await btn(second,'Cancel').click()
  await btn(second,'Imported').click()
  await body(second).locator('.exchange-grid button').click()
  await expect(body(second).locator('.exchange-review')).toContainText('Original')
  await expect(body(second).locator('.exchange-review')).not.toContainText('Second version')
  expect([...a,...b]).toEqual([])
})

test('late file reading cannot replace pasted input or an approved preview',async({page:p,baseURL})=>{
  const outgoing=await start(p,baseURL!)
  await btn(p,'Import JSON').click()
  await p.evaluate(()=>{
    const original=File.prototype.arrayBuffer
    File.prototype.arrayBuffer=async function(){
      await new Promise<void>(resolve=>{(window as any).finishRead=resolve})
      return original.call(this)
    }
  })
  await body(p).getByLabel('JSON file').setInputFiles(file(raw))
  await body(p).getByLabel('Paste JSON').fill(JSON.stringify(local))
  await btn(p,'Preview JSON').click()
  await expect(body(p).locator('.exchange-review')).toContainText(local.goal)
  await p.evaluate(()=>{(window as any).finishRead()})
  await body(p).getByRole('checkbox').check()
  await btn(p,'Add to library').click()
  await expect(body(p).getByText('Added to Imported on this device.')).toBeVisible()
  await expect(body(p).locator('.exchange-review')).toContainText(local.goal)
  expect(outgoing).toEqual([])
})
