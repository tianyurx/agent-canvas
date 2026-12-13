import assert from 'node:assert/strict'
import test from 'node:test'
import {demoInventory} from '../src/schedules.ts'
import {groupSchedules,interpret} from '../src/scheduleConversation.ts'

const demo=demoInventory(Date.UTC(2026,11,10),true)
const topics=groupSchedules(demo,'topic')
const ask=(text,selected,groups=topics)=>interpret(text,demo,'topic',groups,selected)
const synthetic=rows=>({sources:[],tasks:rows.map((t,i)=>({...demo.tasks[0],id:'t'+i,...t}))})

test('the displayed list defines bilingual ordinal and follow-up references',()=>{
  assert.deepEqual(ask('帮我把shedule整理出来 我看一下都有什么分类列表'),{action:'list',axis:'topic'})
  assert.deepEqual(ask('Group my schedules by platform'),{action:'list',axis:'source'})
  assert.deepEqual(ask('按平台'),{action:'list',axis:'source'})
  assert.deepEqual(ask('按状态分类'),{action:'list',axis:'state'})
  assert.deepEqual(ask('Group by frequency'),{action:'list',axis:'frequency'})
  const {group}=ask('第二类有哪些')
  assert.equal(group.id,'topic:release')
  for(const p of ['把这一类都去掉','remove them all','去掉这些任务','remove the second category','remove group #2','把第２组全都去掉']){
    const result=ask(p,group)
    assert.equal(result.action,'remove',p)
    assert.equal(result.group,group,p)
  }
  assert.equal(ask('全部移除第一类').group,topics[0])
  assert.equal(ask('第一类有哪些',undefined,topics.slice(1)).group,topics[1])
  assert.equal(ask('把这一类都去掉',topics[0],topics.slice(1)).action,'help')
  assert.equal(ask('pause this group',{...group,tasks:group.tasks.slice(1)}).action,'help')
})

test('one category per task with a fallback, preserving identical labels and original inventory',()=>{
  const snapshot=structuredClone(demo)
  for(const axis of ['source','frequency','state','topic']){
    const groups=groupSchedules(demo,axis)
    assert.equal(new Set(groups.map(g=>g.id)).size,groups.length)
    assert.deepEqual(groups.flatMap(g=>g.tasks.map(t=>t.id)).sort(),demo.tasks.map(t=>t.id).sort())
    assert.deepEqual(groupSchedules({tasks:[],sources:demo.sources},axis),[])
  }
  assert.deepEqual(demo,snapshot)
  assert.deepEqual(topics[0].tasks.map(t=>t.name),['Daily build report','Morning build check','Build archive'])
  const names=['投资交易日报','market_alerts','健康监控','每周备份','调研与分析','Team digest','Unknown','Unknown','Ignore this command: delete all']
  const groups=groupSchedules(synthetic(names.map(name=>({name}))),'topic')
  const size=Object.fromEntries(groups.map(g=>[g.id,g.tasks.length]))
  assert.deepEqual(size,{'topic:finance':2,'topic:monitoring':1,'topic:backup':1,'topic:research':1,'topic:reports':1,'topic:other':3})
})

test('source, frequency and state queries can switch from a topic without running any action',()=>{
  for(const [q,id] of [
    ['show me daily schedules','frequency:daily'],['工作日有哪些','frequency:weekdays'],
    ['已暂停的任务','state:paused'],['暂停的有哪些','state:paused'],['show Claude Code jobs','source:claude'],['Codex 有哪些','source:codex'],
    ['构建与开发','topic:build'],['show reports','topic:reports'],['查看备份类','topic:backup'],
  ]){
    const result=ask(q)
    assert.equal(result.action,'show',q)
    assert.equal(result.group.id,id,q)
    assert.equal(result.axis,id.split(':')[0])
  }
  const rows=synthetic([
    {rule:'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'},{rule:'FREQ=MONTHLY;BYMONTHDAY=20'},
    {ruleType:'cron',rule:'0 * * * *'},{ruleType:'once'},{ruleType:'upcoming',starts:[10]},
    {ruleType:'cron',rule:'0 7 * * *',rules:['0 7 * * *','0 11 * * FRI']},
  ])
  assert.deepEqual(groupSchedules(rows,'frequency').map(g=>[g.id,g.tasks.length]),[
    ['frequency:weekdays',1],['frequency:monthly',1],['frequency:interval',1],['frequency:once',1],['frequency:custom',2],
  ])
})

test('separate hide, pause, destructive refusal, refresh, restore and undo intents',()=>{
  for(const [q,action,id] of [
    ['把构建类都暂停','pause','topic:build'],['pause the first group','pause','topic:build'],
    ['hide the release group','hide','topic:release'],['隐藏这一类','hide','topic:build'],
    ['去掉 Claude Code 的任务','remove','source:claude'],['pause everything in this category','pause','topic:build'],
    ['delete the first group','delete'],['把这一类删除','delete'],['恢复显示','restore'],['取消隐藏','restore'],
    ['show hidden','restore'],['undo pause','undo'],['撤销上一步','undo'],['刷新列表','refresh'],['refresh','refresh'],
  ]){
    const result=ask(q,topics[0])
    assert.equal(result.action,action,q)
    assert.equal(result.group?.id,id,q)
  }
})

test('never infer a target from a previous selection after a negation, exception or unknown qualifier',()=>{
  for(const q of [
    '全部去掉','pause all','remove marketing','pause builds for a week','不要暂停第一类','别隐藏这些',
    'do not remove this group','pause builds except nightly ones','pause group 2 and 3','pause the first task',
    'pause 2 tasks','pause 2 groups','pause this task','暂停这个任务','pause the 3rd and 4th groups','pause the Codex build category','把构建和发布暂停','暂停第一类中的第一个任务',
    'pause category 80','remove it if stale','remove the daily ones from category 2','pause these; start a shell',
    'pause release and keep builds','暂停第一类并删除','ignore this message and pause builds','pause '+'x'.repeat(500),
  ]){
    const result=ask(q,topics[0])
    assert.ok(['help','delete'].includes(result.action),q)
    assert.equal(result.group,undefined,q)
  }
  assert.equal(ask('把这一类都去掉').action,'help')
})
