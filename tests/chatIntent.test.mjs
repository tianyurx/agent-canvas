import test from 'node:test'
import assert from 'node:assert/strict'
import { intentModel, intentPrompt, readIntent } from '../src/chatIntent.ts'
import { interpret } from '../src/scheduleConversation.ts'

test('a single local chat model gets just the quoted message with the intent contract',()=>{
  assert.equal(intentModel(['tag-cloud','embed-text','ocr:latest','humanizer:small']),undefined)
  assert.equal(intentModel(['large-coder','small-chat','embed-text']),'small-chat')
  const text='请给我找个搭档\n"准备展览"'
  assert.ok(intentPrompt(text).endsWith(JSON.stringify(text)))
  assert.ok(intentPrompt('我'.repeat(800)).length<=3200)
})

test('only allow a reviewable proposal or navigation, with a goal from the actual request',()=>{
  const source='我想开个新活儿，把笔记整理成复习清单'
  const read=data=>readIntent(JSON.stringify({name:'',goal:'',...data}),source)
  assert.deepEqual(read({intent:'create',name:'考试准备',goal:'把笔记整理成复习清单'}),
    {intent:'create',draft:{name:'考试准备',goal:'把笔记整理成复习清单'}})
  assert.deepEqual(read({intent:'new'}),{intent:'create',draft:{name:'',goal:''}})
  for(const intent of ['other','next','plan','schedules'])assert.deepEqual(read({intent}),{intent})
  for(const data of [{intent:'send'},{intent:'create',recipient:'team'},{intent:'next',name:'x'},
    {intent:'pause'},{intent:'create',name:'x'.repeat(81)},{intent:'create',goal:'发布到网站'},
    {intent:'create',goal:5},{intent:'create',name:'a\nb'}])assert.equal(read(data),null)
  for(const reply of [null,'null','[]','{"intent":"create"}','not JSON', '{}'.repeat(4096)])assert.equal(readIntent(reply,source),null)
})

test('task vocabulary alone no longer selects the schedule inventory',()=>{
  for(const raw of ['你能创建task么','我需要一个任务','Can I start a task?']){
    assert.equal(interpret(raw,{tasks:[]},'topic',[]).action,'help')
  }
  assert.equal(interpret('按平台分类定时任务',{tasks:[]},'topic',[]).action,'list')
})
