import test from 'node:test'
import assert from 'node:assert/strict'
import { clientModels, suggestModel, modelClient } from '../src/clientModels.ts'
import { makeRuntime } from '../src/runtime.ts'
import { findManaged } from '../src/managedLibrary.ts'
import { readFileSync } from 'node:fs'

const harnesses=JSON.parse(readFileSync(new URL('../src/harnesses.json',import.meta.url)))
const harness=id=>({...harnesses.find(h=>h.id===id),installed:true})
const raw={configId:'model',current:'fixture-general(openai)',models:['fixture-general(openai)','fixture-coder(openai)','remote-coder(other)']}
const qwen=clientModels('qwen',raw)
test('launch profiles count includes alternate adapters and excludes observation-only cards',()=>{
  assert.equal(harnesses.filter(h=>h.supported).length,35)
  assert.equal(harnesses.filter(h=>h.supported&&h.protocol==='ACP').length,31)
  for (const id of ['workbuddy','vscode','codex','claude','openclaw'])assert.equal(modelClient(id,harness(id).protocol),false)
})
test('scope stays local or client-qualified and excludes ambiguous IDs and out-of-list overrides',()=>{
  assert.deepEqual(qwen.models,raw.models.slice(0,2))
  assert.equal(suggestModel(qwen,'请帮我写一个函数').model,raw.models[1])
  assert.equal(suggestModel(qwen,'Translate this email').model,raw.current)
  assert.equal(suggestModel(qwen,'Debug the crash',{model:raw.current}).model,raw.current)
  assert.throws(()=>suggestModel(qwen,'Debug the crash',{model:raw.models[2]}))
  for(const bad of [null,{}, {...raw,configId:'--x'}, {...raw,current:'absent'}, ...['sk-key','--model','a(b)(c)','a\n','https://example','invalid tag',raw.current].map(v=>({...raw,models:[...raw.models,v]}))]){
    assert.equal(clientModels('qwen',bad),null)
  }
  const list=clientModels('ollama',['a-embed','qwen-coder:7b','llama:8b','gemma:cloud','u-rerank','bad tag','sk-no'])
  assert.deepEqual(list.models,['llama:8b','qwen-coder:7b'])
  assert.equal(suggestModel(list,'review this patch').model,'qwen-coder:7b')
  assert.equal(suggestModel(list,'写一封邮件').model,'llama:8b')
  assert.equal(clientModels('ollama',['remote:cloud','rerank']),null)
})
test('a model suggestion is pinned after first approval, never sends sibling options and cannot run an unreviewed assignment',async()=>{
  const calls=[]
  const runtime=makeRuntime({turn:async req=>{calls.push(req);return 'done'}})
  const setup={harness:'qwen',model:'',title:'test',choices:qwen}
  for(const change of [{model:'other'},{auto:true},{choices:{...qwen,harness:'kimi'}},{effort:'low'}]) {
    assert.throws(()=>runtime.create({...setup,...change},harness('qwen')))
  }
  const id=runtime.create(setup,harness('qwen'))
  const view=()=>runtime.read()[0]
  assert.equal(findManaged('agent:source','code',runtime.read(),[],{}).match,null)
  assert.throws(()=>runtime.assign(id,'Debug','agent:source',view().at))
  runtime.act(id,'pause')
  runtime.act(id,'send','Review this code')
  assert.equal(view().model,raw.models[1])
  runtime.act(id,'clear')
  assert.equal(view().model,'')
  assert.equal(calls.length,0)
  runtime.act(id,'resume')
  runtime.act(id,'send','Write an email','',{model:raw.models[1]})
  await new Promise(r=>setImmediate(r))
  runtime.act(id,'send','Translate the message')
  assert.equal(calls.length,2)
  for (const request of calls) {
    assert.equal(request.modelConfigId,'model')
    assert.equal(request.model,raw.models[1])
    assert.equal(request.effort,'')
    assert.ok(!JSON.stringify(request).includes(raw.current))
  }
})
