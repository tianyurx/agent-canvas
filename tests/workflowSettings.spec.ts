import {expect,test,type Page} from '@playwright/test'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {workflowFiles} from './support/workflowFiles'

// The Mac app honours a role's exact client and model, and never replaces one it cannot use.
let home=''
test.beforeEach(()=>{home=mkdtempSync(join(tmpdir(),'canvas-settings-'))})
test.afterEach(()=>rmSync(home,{recursive:true,force:true}))
const studio=(p:Page)=>p.locator('.wf-dialog')
async function open(p:Page,setup:object){
  const files=workflowFiles(home)
  const doc=structuredClone(JSON.parse(readFileSync('tests/fixtures/workflows.json','utf8')).base)
  doc.roles[0].setup=setup;doc.inputs=[]
  files('workflow_save',{id:'settings',base:0,note:'',workflow:doc})
  await p.exposeFunction('workflowFiles',files)
  await p.addInitScript(()=>{
    localStorage.setItem('canvas.auto-setup.v1','off')
    localStorage.setItem('canvas.profile.v1',JSON.stringify({enabled:true,assignments:0,hidden:0,data:{v:1,language:'en',priority:'balanced',axis:'topic',byTask:{}}}))
    const w=window as any
    w.isTauri=true;w.turns=[]
    w.__TAURI_INTERNALS__={async invoke(name:string,args:any){
      if(name.startsWith('workflow_'))return w.workflowFiles(name,args??{})
      if(name==='snapshot')return {spaces:[],agents:[],scanned:Date.now(),relations:[],warning:null}
      if(name==='task_record')return 'f'.repeat(40)
      if(name==='runtime_detect')return ['claude','gemini']
      if(name==='ollama_models')return []
      if(name==='connector_status')return {method:'subscription',state:'signed-in',at:Date.now(),identity:'a'.repeat(64)}
      if(name==='runtime_turn'){w.turns.push(args.request);return {text:'Simulated reply',model:args.request.model,input:1,output:1,cached:0,effort:null,costUsd:null,cacheWrite:null}}
      throw Error('Unexpected IPC')
    }}
  })
  await p.goto('/')
  await p.getByRole('button',{name:'Workflows',exact:true}).first().click()
}
test('a client library is separate in the Mac app and leaves the own library alone',async({page:p},info)=>{
  await open(p,{provider:'codex',model:'model-not-here',effort:'high',tools:[],memory:''})
  await p.evaluate(()=>localStorage.setItem('synthetic-marker','own'))
  const pick=studio(p).getByLabel('Library',{exact:true}),items=studio(p).locator('.wf-item')
  await expect(items).toHaveText([/Evidence review/])
  await expect(studio(p).getByRole('button',{name:'Executors',exact:true})).toBeVisible()
  await pick.selectOption('+')
  await studio(p).getByLabel('Client name').fill('Synthetic Shop')
  await studio(p).getByRole('button',{name:'Add',exact:true}).click()
  await expect(items).toHaveCount(0)
  await studio(p).getByRole('button',{name:'Template library'}).click()
  await studio(p).locator('.wf-library button',{hasText:'research-brief'}).click()
  await studio(p).getByRole('button',{name:'Save as my copy'}).click()
  await expect(items).toHaveText([/Research brief/])
  // Nothing here uses records shared by the whole app.
  for(const name of ['Executors','Save as template'])await expect(studio(p).getByRole('button',{name,exact:true})).toHaveCount(0)
  await studio(p).getByRole('button',{name:'Run',exact:true}).click()
  await expect(studio(p).getByRole('button',{name:'Review and run'})).toHaveCount(0)
  await studio(p).getByPlaceholder('Paste the question, abstracts and data').fill('CLIENT MATERIAL')
  await studio(p).getByRole('button',{name:'Run in a chat'}).click()
  await expect(studio(p).locator('.wf-live .wf-copy pre')).toContainText('First choose the client “Synthetic Shop” with canvas_client_use.')
  await p.screenshot({path:info.outputPath('client.png')})
  await pick.selectOption('')
  await expect(items).toHaveText([/Evidence review/])
  expect(await p.evaluate(()=>JSON.stringify(localStorage))).not.toContain('CLIENT MATERIAL')
  expect(await studio(p).innerText()).not.toContain('Research brief')
})
test('a model this computer cannot use is shown and never replaced',async({page:p},info)=>{
  await open(p,{provider:'codex',model:'model-not-here',effort:'high',tools:['browser'],memory:'Use metric units.'})
  await studio(p).getByRole('button',{name:'Executors',exact:true}).click()
  await studio(p).getByRole('button',{name:'Check what is available'}).click()
  const row=studio(p).locator('.wf-executor').first()
  await expect(row.locator('option').first()).toContainText('From the workflow: ')
  await expect(row).toContainText('Not available here. It will not be replaced for you.')
  await studio(p).getByRole('button',{name:'Run',exact:true}).click()
  await expect(studio(p)).toContainText('kept but not applied: Evidence reader · tools, memory')
  await studio(p).getByRole('button',{name:'Review and run'}).click()
  await p.getByRole('button',{name:'Check models',exact:true}).click()
  const pieces=p.locator('.pp-assignment > .pp-piece')
  await expect(pieces).toHaveCount(3)
  await p.screenshot({path:info.outputPath('models.png')})
  await expect(pieces.first()).toContainText('No eligible model')
  expect(await p.evaluate(()=>(window as any).turns)).toEqual([])
})
