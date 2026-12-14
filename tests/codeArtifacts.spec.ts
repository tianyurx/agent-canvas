import { test,expect,type Page } from '@playwright/test'
const by=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const rows=(p:Page)=>p.locator('.shelf-link')
const cards=(p:Page)=>p.locator('.canvas-card[data-kind=artifact]')
const actions=(p:Page)=>p.evaluate(()=>JSON.parse(sessionStorage.getItem('events')??'[]'))
async function desktop(page:Page){
  await page.addInitScript(()=>{
    const selected='/fixture/App & Docs/src/[page].tsx'
    const agents=['first','second'].map(id=>({id,space:'w',title:id,parent:null,provider:'Codex',linked:true,
      sid:id,updated:1,status:'working',kind:'session',history:false,context:null,model:'',total:null}))
    localStorage.setItem('canvas.auto-setup.v1','off')
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{async invoke(cmd:string,args:Record<string,unknown>){
      if(cmd==='snapshot')return {agents,spaces:[{id:'w',name:'Workspace',source:'conductor',project:'UI',branch:'main'}],
        scanned:Date.now(),relations:[],warning:null,artifactDiscovery:true}
      if(cmd==='artifact_sources')return agents.map(a=>({id:a.id,items:[
        {address:selected,kind:'output',at:10},
        {address:'/fixture/main.py',kind:a.id==='first'?'reference':'output',at:9},
        {address:'/fixture/index.html',kind:'output',at:8},
        {address:'https://canvas.invalid/preview.js',kind:'reference',at:7},
      ]}))
      if(cmd==='detail')return {events:[],before:null,source:'fixture',output:null,warning:null}
      if(cmd==='code_editors')return sessionStorage.getItem('missing')?[]:[{id:'vscode',name:'VS Code'},{id:'zed',name:'Zed'}]
      if(['edit_source','open_artifact'].includes(cmd)){
        const list=JSON.parse(sessionStorage.getItem('events')??'[]')
        sessionStorage.setItem('events',JSON.stringify([...list,{cmd,args}]))
        if(sessionStorage.getItem('reject'))throw 'The editor is unavailable'
        return
      }
      throw Error('Unavailable')
    }}})
  })
  await page.goto('/')
  await expect(rows(page)).toHaveCount(4)
}
test('source sample links two writers, filters both views and never launches an editor',async({page:p})=>{
  await p.goto('/#code')
  await expect(p.locator('.source-caution')).toContainText('2 agents')
  await expect(p.locator('.artifact-info .node-jump')).toHaveCount(2)
  await expect(p.locator('.artifact-address')).toHaveText('/demo/relay/src/Canvas.tsx')
  await by(p,'Try opening').click()
  await expect(p.locator('.source-editor [role=status]')).toContainText('Demo only')
  await p.locator('.artifact-kinds button').filter({hasText:'Code'}).click()
  await expect(rows(p)).toHaveCount(3)
  await expect(cards(p)).toHaveCount(3)
  await expect(cards(p).filter({hasText:'Source code'})).toHaveCount(3)
  await by(p,'Other').click()
  await expect(cards(p)).toHaveCount(2)
  await expect(rows(p)).toHaveCount(2)
  await expect(p.locator('.source-editor')).toHaveCount(0)
  await by(p,'All').click()
  await expect(rows(p)).toHaveCount(5)
  expect(await p.evaluate(()=>localStorage.getItem('canvas.source-editor.v1'))).toBeNull()
})
test('file inspection never dispatches, explicit choice passes the unchanged path and one editor ID, saved locally',async({page:p})=>{
  await desktop(p)
  await by(p,'Edit source [page].tsx').click()
  await expect(p.getByLabel('Choose editor')).toHaveValue('vscode')
  await p.getByLabel('Choose editor').selectOption('zed')
  await expect(p.locator('.source-caution')).toBeVisible()
  await expect(by(p,'Open file')).toHaveCount(0)
  expect(await actions(p)).toEqual([])
  await by(p,'Open in editor').click()
  await expect(p.locator('.source-editor [role=status]')).toContainText('Open request sent to Zed')
  expect(await actions(p)).toEqual([{cmd:'edit_source',args:{address:'/fixture/App & Docs/src/[page].tsx',editor:'zed'}}])
  expect(await p.evaluate(()=>localStorage.getItem('canvas.artifacts.v1'))).toBeNull()
  await p.reload()
  await rows(p).filter({hasText:'main.py'}).click()
  await expect(p.getByLabel('Choose editor')).toHaveValue('zed')
  await expect(p.locator('.source-caution')).toHaveCount(0)
  await expect(p.locator('.artifact-proof').filter({hasText:'Mentioned'})).toHaveCount(1)
  await expect(p.locator('.artifact-proof').filter({hasText:'File change'})).toHaveCount(1)
  await p.locator('.node-jump').first().click()
  await by(p,'Edit linked source main.py').click()
  await expect(p.locator('.artifact-address')).toHaveText('/fixture/main.py')
  expect(await actions(p)).toHaveLength(1)
})
test('missing editors and a failed launch never fall back to running the file',async({page:p})=>{
  await desktop(p)
  await p.evaluate(()=>sessionStorage.setItem('missing','true'))
  await rows(p).filter({hasText:'main.py'}).click()
  await expect(p.locator('.source-editor')).toContainText('No supported editor')
  await expect(by(p,'Open in editor')).toHaveCount(0)
  await p.evaluate(()=>{sessionStorage.removeItem('missing');sessionStorage.setItem('reject','true')})
  await by(p,'Refresh editors').click()
  await by(p,'Open in editor').click()
  await expect(p.locator('.source-editor [role=alert]')).toBeVisible()
  expect(await actions(p)).toEqual([{cmd:'edit_source',args:{address:'/fixture/main.py',editor:'vscode'}}])
  expect(await p.evaluate(()=>localStorage.getItem('canvas.source-editor.v1'))).toBeNull()
})
test('local HTML supports both preview and source editing, remote JS stays a website',async({page:p})=>{
  await desktop(p)
  await rows(p).filter({hasText:'index.html'}).click()
  await by(p,'Open file').click()
  await by(p,'Open in editor').click()
  await rows(p).filter({hasText:'preview.js'}).click()
  await expect(p.locator('.source-editor')).toHaveCount(0)
  await by(p,'Open website').click()
  expect(await actions(p)).toEqual([
    {cmd:'open_artifact',args:{address:'/fixture/index.html'}},
    {cmd:'edit_source',args:{address:'/fixture/index.html',editor:'vscode'}},
    {cmd:'open_artifact',args:{address:'https://canvas.invalid/preview.js'}},
  ])
})
test('manual code links survive restart without inventing a write or opening a file',async({page:p})=>{
  await desktop(p)
  await by(p,'Add artifact').click()
  await p.getByLabel('URL or absolute file path').fill('C:\\Code\\src\\app.rs')
  await p.locator('.artifact-options input').first().check()
  await p.locator('.artifact-dialog button[type=submit]').click()
  await p.reload()
  await rows(p).filter({hasText:'app.rs'}).click()
  await expect(p.locator('.artifact-address')).toHaveText('C:/Code/src/app.rs')
  await expect(p.locator('.artifact-proof')).toContainText('Linked manually')
  await expect(by(p,'Open in editor')).toBeEnabled()
  expect(await actions(p)).toHaveLength(0)
})
