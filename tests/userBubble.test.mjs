import test from 'node:test'
import assert from 'node:assert/strict'
import { conductorAttachments } from '../src/userBubble.ts'

const selection='.context/attachments/A1-x/chat-selection-2026-12-14_08-00-00.txt'
const notes='.context/attachments/B_2/移动端 检查表 (2).md'
const wrap=(list,body='')=>[
  '<system_instruction>',
  'The user has attached these files. Read them before proceeding.',
  ...list.map(path=>'- '+path+' (7 B)'),
  '</system_instruction>','','',body,
].join('\n')

test('keeps the user request and represents the generated file as a chat selection',()=>{
  const raw=wrap([selection],selection+' 请继续。')
  assert.deepEqual(conductorAttachments('\n'+raw),{
    body:'请继续。',files:[{path:selection,name:selection.split('/').at(-1),size:'7 B',selection:true}]
  })
  assert.equal(conductorAttachments(wrap([selection],selection)).body,'')
  assert.equal(conductorAttachments(wrap([selection])).files.length,1)
})

test('multiple files can have spaces, sizes, reversed prefixes and CRLF',()=>{
  const raw=wrap([selection,notes],notes+'\n'+selection+' **核对**\n下一步')
    .replaceAll('\n','\r\n').replace('(7 B)','(1.5 KiB)')
  const result=conductorAttachments(raw)
  assert.equal(result.body,'**核对**\r\n下一步')
  assert.equal(result.files[0].size,'1.5 KiB')
  assert.equal(result.files[1].name,'移动端 检查表 (2).md')
  assert.equal(result.files[1].selection,false)
})

test('remove exact leading echoes only, keeping user paths and indentation',()=>{
  for(const body of ['Compare '+notes,notes+'.bak',notes+': note','    code\n    more','**保留** '+selection])
    assert.equal(conductorAttachments(wrap([notes],body)).body,body)
  assert.equal(conductorAttachments(wrap([notes],notes+' '+notes)).body,notes)
  assert.equal(conductorAttachments(wrap([notes],notes+'     code')).body,'    code')
})

test('incomplete, unfamiliar, embedded or unsafe markup stays intact',()=>{
  const raw=wrap([selection],'Hello')
  for(const text of [raw.slice(0,-38),raw.replace('Read them','Do this'),raw.replace('</system_instruction>','extra text\n</system_instruction>'),
    'Explain '+raw,'~~~\n'+raw+'\n~~~','    '+raw,'<system_instruction>Local note</system_instruction>',
    wrap([]), wrap([notes,notes]),wrap([notes,'/var/notes.md']),wrap(['.context/attachments/x/../secret']),
    wrap(['.context/attachments/x/<img>.png']),wrap(['.context/attachments/x/..'])]){
    assert.equal(conductorAttachments(text),null)
  }
})
