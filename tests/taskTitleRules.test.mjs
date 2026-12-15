import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardName, displayName, nameHint, nameKey } from '../src/nodeNames.ts'
import { assignment, canTitle, defaults, localModel, parseTitles, safeTitle, saveTitle, taskDisplay, taskKey, titleFor } from '../src/taskTitleRules.ts'

const agent={kind:'child',linked:true,parent:'root',space:'desk',provider:'codex',sid:'child',id:'cx:child',title:'Hume the 2nd',taskHint:'请检查安装包。不要上传'}
const cache=state=>new Map(state.entries.map(item=>[item.key,item]))

test('default task title is presentation only, preserving the nickname, identity and outbound name',()=>{
  const state=parseTitles(null)
  assert.equal(state.model,'')
  const result=titleFor(agent,cache(state),state.model)
  assert.equal(result.generate,undefined)
  const named=taskDisplay(agent,result.label,state.mode)
  assert.equal(cardName(named),'（检查安装包）Hume the 2nd')
  assert.equal(displayName(named),agent.title)
  assert.equal(nameKey(named),nameKey(agent))
  assert.equal(nameHint(named),'检查安装包 · Hume the 2nd')
  assert.equal(cardName(taskDisplay(agent,result.label,'task')),'检查安装包')
  assert.equal(cardName(taskDisplay(agent,result.label,'original')),agent.title)
  assert.equal(cardName(taskDisplay({...agent,title:''},result.label,'both')),'检查安装包')
})

test('only eligible children get a prefix, including Claude placeholders but never personal names or branches',()=>{
  for(const patch of [{kind:'session'},{kind:'local'},{canvasBranch:true},{sideOf:'main'},{parent:null},{previousTitle:'Hume'},{canvasName:'Custom'}]){
    const a={...agent,...patch}
    assert.equal(canTitle(a),false)
    assert.equal(titleFor(a,new Map(),'local'),undefined)
    assert.equal(taskDisplay(a,'Test','both'),a)
  }
  for(const title of ['Audit release bundle','已经命名','Reviewer','测试打包','（检查安装包）Hume the 2nd']){
    assert.equal(assignment({...agent,title}),undefined)
  }
  for(const title of ['Agent 2','general-purpose','Explore','child','aa932bf07']){
    assert.equal(assignment({...agent,provider:'claude',title,taskHint:'Please review documentation.'}).label,'review documentation')
  }
})

test('uncertain inputs keep the original, concrete long actions have a bounded local fallback',()=>{
  for(const taskHint of ['',undefined,'Untitled','Hume the 2nd','请检查 /private/a','file.pdf','access_token:DEMO','DB_PASSWORD=DEMO','email a@example.org','API key here','a\u202eb','x'.repeat(400)]){
    assert.equal(assignment({...agent,taskHint}),undefined)
  }
  for(const taskHint of ['Check that the desktop sidebar still responds correctly after a refresh','检查在一次批量选择和归档以后重新打开设置是否仍然显示本人填写的名称']){
    const result=titleFor({...agent,taskHint},new Map(),'')
    assert.ok(safeTitle(result.label))
    assert.ok(result.label.endsWith('…'))
    assert.equal(result.generate,undefined)
  }
  const vague={...agent,taskHint:'You are the reviewer'}
  assert.equal(titleFor(vague,new Map(),'').label,'')
  assert.equal(titleFor(vague,new Map(),'local').generate.text,vague.taskHint)
})

test('saved labels survive reload, follow the correct child and model, and respect Use original',()=>{
  const a={...agent,title:'Agent 2',taskHint:'You are the reviewer'}
  const job=titleFor(a,new Map(),'local').generate
  const saved=saveTitle(defaults,{key:job.key,label:'Review changes',model:'local'})
  const raw=JSON.stringify(saved)
  assert.ok(!raw.includes(a.taskHint))
  const entries=cache(parseTitles(raw))
  assert.deepEqual(titleFor(a,entries,'local'),{label:'Review changes'})
  assert.ok(titleFor(a,entries,'other').generate)
  for(const patch of [{parent:'another'},{provider:'other'},{space:'second'},{sid:'another'},{taskHint:'You are the designer'}]){
    assert.ok(titleFor({...a,...patch},entries,'local').generate)
  }
  const original=saveTitle(saved,{key:taskKey(a),label:'',model:''})
  assert.deepEqual(titleFor(a,cache(original),'local'),{label:''})
  const custom=saveTitle(original,{key:taskKey(a),label:'My task',model:''})
  assert.equal(titleFor(a,cache(custom),'local').label,'My task')
  assert.equal(custom.entries.length,2)
})
test('settings reject malformed cache records, controls and remote-looking model tags',()=>{
  for(const model of ['cloud:large','x:cloud','foo cloud',null,'','http://host?x=1','https://host'])assert.equal(localModel(model),false)
  assert.throws(()=>parseTitles('{"mode":"both","model":"remote-cloud","entries":[]}'))
  for(const label of ['\u200b','bad\nlabel','<tag>','DB_PASSWORD=DEMO','/etc/passwd','a '.repeat(9),'中'.repeat(21)]){
    assert.equal(safeTitle(label),false)
    assert.throws(()=>parseTitles(JSON.stringify({...defaults,entries:[{key:'demo',label,model:''}]})))
  }
})

test('paginated Codex metadata supplies a local fallback without a chat or model request',()=>{
  const a={...agent,taskHint:undefined,spawnName:'check_release'}
  const lookup=patch=>titleFor({...a,...patch},new Map(),'local')
  assert.deepEqual(lookup({}),{label:'Check release'})
  assert.deepEqual(lookup({spawnName:'test_ui42'}),{label:'Test UI 42'})
  assert.equal(lookup({taskHint:'Inspect installer'}).label,'Inspect installer')
  for(const patch of [{title:'A clear title'},{canvasName:'Custom'},{previousTitle:'Alias'},{provider:'claude'},
    {spawnName:'invalid/path'},{spawnName:'db_password'},{spawnName:'abc0123f'},{spawnName:'worker_3'}])
    assert.equal(lookup(patch),undefined)
})
