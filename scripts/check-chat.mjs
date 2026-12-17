// Read-only installation check. Run only after verifying the installed application.
// node scripts/check-chat.mjs <absolute-executable-path> [focus] [zh-CN|en]
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'

// The host may select one broad topic locally. No profile, notes or query go to MCP.
const choices = new Map(Object.entries({
  general: ['research-brief','creative-team','code-review'],
  research: ['research-brief','research-lab','daily-intel'],
  software: ['super-dev','code-review','gstack'],
  web: ['web-team','code-review','digital-studio'],
  product: ['gstack','creative-team','research-brief'],
  commerce: ['shop-daily','creative-team','web-team'],
  finance: ['us-stock','invest-team','research-brief'],
  creative: ['creative-team','digital-studio','web-team'],
  news: ['daily-intel','research-brief','creative-team']
}))

export function shortlist(templates, focus='general', lang='en') {
  assert.ok(choices.has(focus), 'Choose a topic from '+[...choices.keys()].join(', '))
  assert.ok(['en','zh-CN'].includes(lang))
  const pick = pair => pair[lang==='zh-CN'?1:0] || pair[0]
  const available = new Map(templates.map(t=>[t.code,t]))
  const order = new Set([...choices.get(focus), ...choices.get('general'), ...[...choices.values()].flat()])
  const selected = [...order].filter(code=>available.has(code)).slice(0,3)
  assert.equal(selected.length,3,'Fewer than three known templates are available')
  return selected.map(code=>{
    const {title,about,needs,roles} = available.get(code)
    return {code, name:pick(title), purpose:pick(about), inputs:pick(needs), roles}
  })
}

export async function check(binary,focus='general',lang='en') {
  assert.ok(binary && isAbsolute(binary),'Supply the absolute path of the verified Agent Canvas executable')
  const home=mkdtempSync(join(tmpdir(),'canvas-ready-'))
  const server=spawn(binary,['mcp','--home',home],{stdio:['pipe','pipe','pipe'],windowsHide:true})
  server.stderr.resume()
  const closed=once(server,'close')
  closed.catch(()=>{})
  const timer=setTimeout(()=>server.kill(),15000)
  const reader=createInterface({input:server.stdout})
  const lines=reader[Symbol.asyncIterator]()
  let id=0
  const send = body => server.stdin.write(JSON.stringify({jsonrpc:'2.0',...body})+'\n')
  async function request(method, params) {
    send({id:++id,method,params})
    for (;;) {
      const response=await lines.next()
      assert.ok(!response.done,'MCP closed before replying to '+method)
      const rpc=JSON.parse(response.value)
      if (rpc.id===undefined) continue
      assert.equal(rpc.id,id)
      assert.ok(!rpc.error && rpc.result && !rpc.result.isError,'MCP failed on '+method)
      return rpc.result
    }
  }
  try {
    await once(server,'spawn')
    const init=await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'canvas-ready',version:'1'}})
    assert.equal(init.serverInfo.name,'agent-canvas')
    send({method:'notifications/initialized'})
    const {tools}=await request('tools/list',{})
    for (const name of ['canvas_template_search','canvas_workflow_preview','canvas_workflow_run_here','canvas_workflow_report','canvas_workflow_status']) {
      assert.ok(tools.some(t=>t.name===name),'Missing '+name)
    }
    const reply=await request('tools/call',{name:'canvas_template_search',arguments:{}})
    const templates=reply.structuredContent.templates
    assert.deepEqual(readdirSync(home),[],'Catalog check wrote to the test library')
    server.stdin.end()
    const [code]=await closed
    assert.equal(code,0,'MCP did not exit cleanly')
    return {server:'agent-canvas',tools:tools.length,templates:templates.length,
      clientRegistration:'check separately in the chosen client', focus, suggestions:shortlist(templates,focus,lang)}
  } finally {
    clearTimeout(timer)
    reader.close()
    if (server.exitCode===null) server.kill()
    await closed.catch(()=>{})
    rmSync(home,{recursive:true,force:true,maxRetries:3})
  }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {console.log(JSON.stringify(await check(...process.argv.slice(2)),null,2))}
  catch(e){console.error('Agent Canvas check failed.',e.message);process.exitCode=1}
}
