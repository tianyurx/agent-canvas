import {expect,test,type Page} from '@playwright/test'
import {createServer,type Server} from 'node:http'
import {mkdtempSync,rmSync} from 'node:fs'
import type {AddressInfo} from 'node:net'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {chat} from './support/mcpClient'

// The real program reads a stand-in for GitHub on this computer.
const binary=process.env.CANVAS_MCP_BINARY??''
test.skip(!binary,'Set CANVAS_MCP_BINARY')
const commit='b'.repeat(40),role=(n:string,body='Review the synthetic material as '+n)=>`---\nname: ${n}\ndescription: Use when: needed\ntools: Read\n---\n${body}\n`
const meta=(full_name:string,stargazers_count:number,license:string|null)=>({full_name,stargazers_count,description:'Synthetic <b>project</b>',license:license&&{spdx_id:license},pushed_at:'2026-12-16T00:00:00Z',created_at:'2026-12-01T00:00:00Z'})
const projects=[meta('synthetic/roles',900,'MIT'),meta('synthetic/nolicense',800,null),meta('synthetic/framework',700,'Apache-2.0')]
const trees:Record<string,string[]>={'synthetic/roles':['README.md','agents/critic.md','agents/writer.md','agents/huge.md'],'synthetic/nolicense':['agents/a.md'],'synthetic/framework':['src/main.py','README.md']}
let round=0, detailFailure=false
let server:Server,seen:string[]=[],limited=false,home='',client:any
test.beforeEach(async()=>{
  seen=[];limited=false;round=0;detailFailure=false
  server=createServer((q,r)=>{
    const url=decodeURIComponent(q.url!);seen.push(url+' '+(q.headers.authorization??''))
    const send=(v:unknown,code=200)=>{r.statusCode=code;r.end(typeof v==='string'?v:JSON.stringify(v))}
    if(limited)return send({},403)
    const type='@n8n/n8n-nodes-langchain.agent'
    if(url.startsWith('/templates/search?')){
      const ids=round===0?[1,2,3,4,5,6]:[7,8,9,10,11,12]
      if(url.includes('search=empty&'))return send({workflows:[]})
      return send({workflows:ids.map(id=>({id,totalViews:100-id,nodes:[{name:type}]}))})
    }
    if(url.startsWith('/templates/workflows/')){
      const id=Number(url.split('/').pop())
      if(detailFailure&&id===9)return send({},429)
      const node=(name:string,t:string)=>({name,type:t,parameters:{code:'NOT_FOR_CHAT'},credentials:{id:'PRIVATE_ID'}})
      const edge=(node:string)=>({node,type:'main',index:0})
      return send({workflow:{id,status:'published',name:'Case '+id,createdAt:'2026-01-'+String(id).padStart(2,'0')+'T00:00:00Z',
        totalViews:100-id,recentViews:id,workflow:{
          nodes:[node('Read','start'),node('Choose',type),node('Send','end'),node('Hold','end')],
          connections:{Read:{main:[[edge('Choose')]]},Choose:{main:[[edge('Send')],[edge(id===12?'absent':'Hold')]]}}
        }}})
    }
    if(url.startsWith('/api/search/'))return send({items:projects})
    const repo=/^\/api\/repos\/([^/]+\/[^/?]+)/.exec(url)?.[1]
    if(repo&&url.includes('/commits'))return send([{sha:commit}])
    if(repo&&url.includes('/git/trees/'))return send({truncated:false,tree:[...trees[repo].map(path=>({path,type:'blob',mode:'100644',size:100})),{path:'agents/link.md',type:'blob',mode:'120000',size:9}]})
    if(repo)return send(projects.find(p=>p.full_name===repo)??{},200)
    const file=/\/raw\/synthetic\/roles\/b{40}\/agents\/(\w+)\.md$/.exec(url)?.[1]
    return file?send(file==='huge'?role('huge','x'.repeat(9000)):role(file)):send('',404)
  })
  await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok))
  process.env.CANVAS_WEB_DIST=resolve('dist')
  process.env.CANVAS_GITHUB_TEST='http://127.0.0.1:'+(server.address() as AddressInfo).port
  process.env.CANVAS_WORKFLOW_TEST_PORT=String((server.address() as AddressInfo).port)
  home=mkdtempSync(join(tmpdir(),'canvas-online-'));client=await chat(binary,home)
})
test.afterEach(()=>{client.close();server.close();delete process.env.CANVAS_GITHUB_TEST;delete process.env.CANVAS_WORKFLOW_TEST_PORT;rmSync(home,{recursive:true,force:true})})
const studio=(p:Page)=>p.locator('.wf-dialog')

for(const zh of [true,false])test('live projects are listed, previewed and imported with their source · '+(zh?'zh':'en'),async({page:p})=>{
  const l=(en:string,cn:string)=>zh?cn:en
  await p.addInitScript(zh=>localStorage.setItem('canvas.profile.v1',JSON.stringify({enabled:true,assignments:0,hidden:0,data:{v:1,language:zh?'zh':'en',priority:'balanced',axis:'topic',byTask:{}}})),zh)
  await client.call('canvas_template_use',{code:'research-brief'})
  await p.goto((await client.call('canvas_workflow_open',{id:'research-brief',view:'web'})).page.url)
  await studio(p).getByRole('button',{name:l('Template library','模板库')}).click()
  await expect(studio(p).locator('.wf-library button').first()).toBeVisible()
  expect(seen).toEqual([])
  await studio(p).getByRole('button',{name:l('Live from GitHub','GitHub 实时')}).click()
  const cards=studio(p).locator('.wf-online .wf-library button')
  await expect(cards).toHaveCount(3)
  await expect(cards.first()).toContainText('<b>project</b>')
  await cards.filter({hasText:'synthetic/roles'}).click()
  const choose=(n:string)=>studio(p).locator('.wf-picks label',{hasText:n}).click()
  await expect(studio(p).locator('.wf-picks label')).toHaveText([/critic/,/huge/,/writer/])
  await choose('writer');await choose('huge')
  const preview=studio(p).getByRole('button',{name:l('Preview 2 roles','预览 2 个角色')})
  await preview.click()
  await expect(studio(p).getByRole('alert')).toContainText('9000')
  await choose('huge');await choose('critic');await preview.click()
  await expect(studio(p).locator('.wf-import:visible .react-flow__node')).toHaveCount(2)
  await studio(p).getByRole('button',{name:l('Back','返回')}).click()
  await expect(studio(p).locator('.wf-picks input:checked')).toHaveCount(2)
  await preview.click()
  await studio(p).getByRole('button',{name:l('Save as my copy','保存为我的副本')}).click()
  await expect(studio(p).locator('.wf-title')).toContainText('MIT')
  const saved=await client.call('canvas_workflow_get',{id:'roles'})
  expect(saved.workflow.roles.map((r:any)=>[r.id,r.after])).toEqual([['writer',[]],['critic',['writer']]])
  expect(saved.source.location).toContain(commit)
  // It runs in the chat like any other workflow.
  expect((await client.call('canvas_workflow_run_here',{id:'roles',requestId:'r1',inputs:{brief:'Synthetic job'}})).next[0].role).toBe('writer')
  expect(seen.every(s=>s.endsWith(' '))).toBe(true)
})
test('no licence, no role files and the rate limit are said plainly',async({page:p})=>{
  await client.call('canvas_template_use',{code:'research-brief'})
  await p.goto((await client.call('canvas_workflow_open',{id:'research-brief',view:'web'})).page.url)
  await studio(p).getByRole('button',{name:'Template library'}).click()
  await studio(p).getByRole('button',{name:'Live from GitHub'}).click()
  const cards=studio(p).locator('.wf-online .wf-library button')
  await cards.filter({hasText:'nolicense'}).click()
  await expect(studio(p).locator('.wf-online')).toContainText('do not copy its text')
  await expect(studio(p).locator('.wf-picks')).toHaveCount(0)
  await studio(p).locator('.wf-online').getByRole('button',{name:'Back'}).click()
  await cards.filter({hasText:'framework'}).click()
  await expect(studio(p).locator('.wf-online')).toContainText('has no role files')
  await studio(p).locator('.wf-online').getByRole('button',{name:'Back'}).click()
  await studio(p).getByLabel('Search GitHub').fill('https://github.com/synthetic/roles')
  await studio(p).getByRole('button',{name:'Search',exact:true}).click()
  await expect(studio(p).locator('.wf-picks label')).toHaveCount(3)
  await studio(p).locator('.wf-online').getByRole('button',{name:'Back'}).click()
  limited=true
  await studio(p).getByRole('button',{name:'Refresh'}).click()
  await expect(studio(p).getByRole('alert')).toContainText('GitHub limits')
  await expect(cards).toHaveCount(3)
})

test('MCP reads fresh workflow graphs, never repositories or execution settings',async()=>{
  const search=(args:object)=>client.call('canvas_template_online',args)
  const before=await search({query:'daily report'})
  expect(before.found.workflows.map((w:any)=>w.id)).toEqual([6,5,4])
  expect(before.found).not.toHaveProperty('projects')
  expect(JSON.stringify(before)).not.toMatch(/NOT_FOR_CHAT|PRIVATE_ID/)
  const graph=before.found.workflows[0]
  expect(graph.nodes).toHaveLength(4)
  expect(graph.mermaid).toContain('n1["Choose"]')
  expect(graph.mermaid).toContain('n1 --> n3')
  expect(graph.edges).toEqual([{from:'n0',to:'n1',port:0},{from:'n1',to:'n2',port:0},{from:'n1',to:'n3',port:1}])
  round=1
  const now=await search({query:'daily report'})
  expect(now.found.workflows.map((w:any)=>w.id)).toEqual([11,10,9])
  expect(seen.filter(x=>x.startsWith('/templates/search?search=daily report&'))).toHaveLength(2)
  expect(now.found.workflows[0].source).toBe('https://n8n.io/workflows/11/')
  for(const kind of ['trending','systems','roles','new','']){
    const {found}=await search({kind})
    expect(found.workflows.map((w:any)=>w.id)).toEqual([8,7])
    expect(found.problem).toBe('')
  }
  expect(seen.every(x=>x.startsWith('/templates/')&&x.endsWith(' '))).toBe(true)
  expect((await client.call('list')).workflows).toHaveLength(0)
})

test('MCP handles private input, partial data, empty results and a failed refresh',async()=>{
  const search=(query:string)=>client.call('canvas_template_online',{query})
  await expect(search('/private/file')).rejects.toThrow('public topic')
  expect(seen).toHaveLength(0)
  expect((await search('empty')).found.workflows).toEqual([])
  round=1;detailFailure=true
  const partial=await search('reports')
  expect(partial.found.workflows.map((w:any)=>w.id)).toEqual([11,10,8])
  expect(partial.found.problem).toContain('rate limited')
  limited=true
  await expect(search('reports')).rejects.toThrow('rate limited')
  expect((await client.call('list')).workflows).toHaveLength(0)
})
