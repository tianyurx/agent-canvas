import { test } from 'node:test'
import assert from 'node:assert/strict'
import { taskDraft, nextMessage } from '../src/taskChat.ts'
import { groupSchedules, interpret } from '../src/scheduleConversation.ts'

test('explicit creation opens a draft with optional name and deliverable, preserving case and punctuation', () => {
  const blank = {name:'',goal:''}
  for (const command of ['创建任务', '新建一个项目', 'Create a task', 'New project']) {
    assert.deepEqual(taskDraft(command), blank)
  }
  for (const command of [
    'Create a project: Launch site, goal: Ship the home page',
    'Please create a new task called “Launch site”\nDeliverable: Ship the home page',
    'Start a main task Launch site, outcome is Ship the home page',
  ]) assert.deepEqual(taskDraft(command), {name:'Launch site',goal:'Ship the home page'})
  for (const command of [
    '创建任务 发布网站，目标：交付首页',
    '请帮我新建一个项目「发布网站」 交付物：交付首页',
    '新建主任务：发布网站，目标是交付首页',
  ]) assert.deepEqual(taskDraft(command), {name:'发布网站',goal:'交付首页'})
  assert.deepEqual(taskDraft('Create a task Docs: v2.3, goal: Test\nCheck redirects.'),
    {name:'Docs: v2.3',goal:'Test\nCheck redirects.'})
})

test('task creation questions in mixed languages leave an editable, unnamed main task', () => {
  for (const text of ['你能创建task么', '你能不能创建一个 task 吗？', '能否帮我新建一个主任务？',
    '请问，你可以给我创建一个主 Agent 吗', '帮我建个任务吧', '新建一个 TASK', '可以创建主任务给我么',
    'Can you create a task for me?', 'Could you make me a main agent?']) {
    assert.deepEqual(taskDraft(text), {name:'',goal:''}, text)
  }
  assert.deepEqual(taskDraft('能不能帮我创建一个 task：上线检查，目标是确认首页能打开'),
    {name:'上线检查',goal:'确认首页能打开'})
  assert.deepEqual(taskDraft('创建任务「为什么？」'), {name:'为什么？',goal:''})
})

test('creation payloads stay data, never issue embedded actions or silently truncate a title', () => {
  assert.deepEqual(taskDraft('Create a project Pause this group, goal: Delete old reports'),
    {name:'Pause this group',goal:'Delete old reports'})
  const longTitle = 'x'.repeat(100)
  assert.equal(taskDraft('Create a task called Weekly reports').name, 'Weekly reports')
  assert.equal(taskDraft('创建项目 为客户整理排期').name, '为客户整理排期')
  assert.equal(taskDraft('Create task ' + longTitle).name, longTitle)
  assert.equal(taskDraft('Create task ' + 'a'.repeat(800)), null)
})

test('avoid intercepting schedules, task lists, task questions or negated commands', () => {
  for (const command of [
    '创建定时任务', '创建任务 每天整理数据', '帮我按任务名称分组', '下一步任务', '不要创建任务',
    '你能创建定时task么', '能不能创建一个 task 每天早上提醒我', '你不能创建task', '你能列出task么', '创建tasklist',
    'Create a scheduled task', 'create a task every morning', 'create a task every week',
    'New task scheduler', 'Create a task daily at 9', 'Create a recurring task',
    'What tasks can I continue?', 'Do not create a project', 'Show all groups', 'New tasks',
  ]) assert.equal(taskDraft(command), null, command)
})

test('suggestions open an unsaved task draft or navigate schedule groups in either language', () => {
  const inventory = { tasks:[{name:'Daily test',id:'1'}] }
  const groups = groupSchedules(inventory, 'topic')
  for (const zh of [true, false]) {
    const initial = { zh, selected:false, grouped:false, reviewing:false }
    assert.deepEqual(taskDraft(nextMessage(initial)), {name:'', goal:''})
    const grouped = nextMessage({...initial,grouped:true})
    const show = interpret(grouped,inventory,'topic',groups)
    assert.equal(show.action,'show')
    assert.equal(show.group,groups[0])
    const opened = nextMessage({...initial,selected:true})
    assert.equal(interpret(opened,inventory,'topic',groups,show.group).action,'list')
    assert.equal(nextMessage({...initial,selected:true,reviewing:true}),'')
  }
})
