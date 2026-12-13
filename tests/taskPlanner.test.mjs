import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyTask, planNote } from '../src/taskKinds.ts'
import { planTask, optionKey } from '../src/taskPlanner.ts'
import { makeRuntime } from '../src/runtime.ts'
import { createInsights, report } from '../src/canvasInsights.ts'
import { setSnapshot } from '../src/routing.ts'

const now=Date.now()
const availability={installed:['codex','claude','ollama'],auth:{codex:'signed-in',claude:'signed-in'},
  tags:['embedding:small','llama:7b','qwen3-coder:30b','cloud-only:latest'],checkedAt:now}
const model=(id,base=false)=>({id,default:base,efforts:['low','medium','high']})
const catalog={models:[model('gpt-5.4',true),model('gpt-5.4-mini')],windows:[],at:now}
const base={text:'Implement a function to parse CSV files',availability,catalog,now,rows:[],priority:'balanced'}
const result=(input={})=>planTask({...base,...input})

test('bilingual starting preferences are editable and risk takes precedence over speed',()=>{
  for(const [text,kind] of [
    ['排查偶发超时','debug'],['Implement a parser','code'],['审查代码的正确性','review'],['Review this PR','review'],
    ['设计一个分布式系统','design'],['Compare two results','analysis'],['润色这篇文章','writing'],['hello','general'],
  ]) assert.equal(classifyTask(text),kind)
  assert.equal(result().decision.record.selected,'codex')
  assert.equal(result({kind:'writing'}).decision.record.selected,'claude')
  const high=result({text:'Review the production migration',priority:'speed'}).decision
  assert.equal(high.route.effort,'high')
  assert.equal(high.route.model,'sonnet')
  assert.equal(result({text:'Summarize this paragraph',priority:'cost'}).decision.route.model,'haiku')
})

test('eligible coding variant, specialist tag and effort availability affect the suggested model',()=>{
  const first=result({catalog:{...catalog,models:[...catalog.models,model('gpt-5.3-codex')]}})
  assert.equal(first.decision.route.model,'gpt-5.3-codex')
  assert.equal(result({catalog:{...catalog,models:[{...model('gpt-5.4',true),efforts:[]}]}}).decision.route.effort,'')
  const local=result({priority:'local'})
  assert.deepEqual(local.options.map(o=>o.route.model),['qwen3-coder:30b','llama:7b'])
  assert.equal(local.decision.record.reason,'local-only')
  assert.equal(result({priority:'local',availability:{...availability,tags:[]}}).decision,null)
  const manual=result({chosen:optionKey(first.options.at(-1))})
  assert.equal(manual.decision.record.selected,'ollama')
  assert.equal(manual.decision.record.reason,'manual')
})

test('independent eligibility and explicit limitations prevent guessing or bypassing a closed path',()=>{
  for(const [fields,why] of [
    [{catalog:null},'catalog'],[{catalog:{...catalog,at:now-900000}},'catalog'],
    [{catalog:{...catalog,windows:[{usedPercent:100,resetsAt:null}]}},'quota'],
    [{availability:{...availability,installed:['claude']}},'missing'],
    [{availability:{...availability,auth:{...availability.auth,codex:'unknown'}}},'unknown'],
    [{availability:{...availability,auth:{...availability.auth,codex:'signed-out'}}},'signed-out'],
  ]){
    const plan=result(fields)
    assert.equal(plan.decision.record.reason,why)
    assert.equal(plan.decision.record.selected,'claude')
    assert.ok(plan.options.every(o=>o.provider!=='codex'))
    assert.match(planNote(plan.decision.record),/Codex/)
  }
  assert.equal(result({availability:{...availability,checkedAt:now-300000}}).decision,null)
  assert.equal(result({availability:{...availability,installed:[]}}).decision,null)
  assert.equal(result({text:'   '}).decision,null)
  assert.equal(result({text:'x'.repeat(8001)}).decision,null)
})

const group=(harness,extra={})=>Array.from({length:3},()=>({
  category:'chat',outcome:'replied',plan:{task:'code'},reported:true,check:'accepted',harness,effort:'medium',
  model:harness==='codex'?'gpt-5.4':'claude-sonnet-4-6',seconds:15,costUsd:0.08,...extra,
}))
test('use comparable rated outcomes only, then time or reported cost when the metric exists',()=>{
  const codex=group('codex'),claude=group('claude',{seconds:3,costUsd:0.01})
  const winner=(left,right,priority='balanced')=>result({rows:[...left,...right],priority}).decision.record.selected
  assert.equal(winner(group('codex',{check:'rework'}),claude),'claude')
  assert.equal(winner(codex,claude,'speed'),'claude')
  assert.equal(winner(codex,claude,'cost'),'claude')
  assert.equal(winner(codex,group('claude',{seconds:3,costUsd:null,estimate:0.001}),'cost'),'codex')
  assert.equal(winner(codex,claude.slice(0,2),'speed'),'codex')
  assert.equal(winner(codex,group('claude',{check:'rework',seconds:1}),'speed'),'codex')
  for(const field of [{reported:false},{check:null},{plan:{task:'writing'}},{outcome:'unconfirmed'},{effort:'high'},{category:'forward'}]){
    assert.equal(winner(codex,group('claude',{seconds:1,...field}),'speed'),'codex')
  }
})

test('planned start pins one approved route, stores only the first decision and excludes it from future prompts',async()=>{
  const meter=createInsights(null,true)
  meter.purge()
  const calls=[]
  const runtime=makeRuntime({turn:async request=>{calls.push(request);return 'done'}},undefined,meter)
  setSnapshot(catalog)
  const {decision}=result()
  const launch={...decision,prompt:'Private task 1093'}
  const setup={harness:'codex',model:decision.route.model,title:''}
  const harness={id:'codex',name:'Codex',model:'optional',installed:true,supported:true}
  assert.throws(()=>runtime.create({...setup,harness:'claude'},{...harness,id:'claude'},launch))
  setSnapshot({...catalog,windows:[{usedPercent:100,resetsAt:null}]})
  assert.throws(()=>runtime.create(setup,harness,launch),/limit/)
  assert.equal(runtime.read().length,0)
  setSnapshot(catalog)
  const id=runtime.create(setup,harness,launch)
  await Promise.resolve()
  assert.equal(runtime.read()[0].note.outcome,'replied')
  runtime.act(id,'send','follow up')
  await Promise.resolve()
  assert.equal(calls.length,2)
  assert.deepEqual(calls[1].history,[{input:launch.prompt,output:'done'}])
  assert.ok(!JSON.stringify(calls).includes('priority'))
  const rows=meter.read().rows
  assert.equal(rows[0].plan,undefined)
  assert.deepEqual(rows[1].plan,decision.record)
  assert.doesNotMatch(JSON.stringify(rows),/1093/)
  assert.doesNotMatch(report(rows),/balanced|priority|1093/)
  setSnapshot(null)
})

test('everyday task descriptions retain their intent in both languages',()=>{
  const pairs=[
    ['code','写个导出 CSV 的函数','Implement CSV export'],
    ['debug','排查接口超时','Fix a crash on startup'],
    ['review','审查这次提交的代码','Review changes in this PR'],
    ['design','设计一个缓存系统','Design a cache service'],
    ['writing','帮我润色发布说明','Write release notes'],
    ['analysis','对比这两个月的转化率','Analyze conversion metrics'],
    ['general','你好','Hello'],
  ]
  for (const [expected,zh,en] of pairs) {
    assert.equal(classifyTask(zh),expected,zh)
    assert.equal(classifyTask(en),expected,en)
  }
})
