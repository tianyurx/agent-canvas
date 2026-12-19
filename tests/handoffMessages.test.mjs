import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {handoffMessage,handoffMessages} from '../src/handoffMessages.ts'

// Sentences in the Rust files that never reach the window: test names and a file path.
const notShown=new Set(['Synthetic draft','Opened after a failed copy','Overwrote clipboard without a draft','Copied oversized draft','Opened oversized draft'])
test('every sentence the Mac side can answer a handoff or a send with has a Chinese version',()=>{
  const seen=new Set()
  for(const file of ['handoff.rs','conductor_send.rs']){
    const source=readFileSync(new URL('../src-tauri/src/'+file,import.meta.url),'utf8')
    for(const [,text] of source.matchAll(/"((?:[^"\\]|\\.)*)"/g)){
      if(!/^[A-Z][a-z]/.test(text)||!text.includes(' ')||/^(SELECT|UPDATE|INSERT|Library\/)/.test(text)||notShown.has(text))continue
      // One message names the side of the handoff it is about.
      for(const sentence of text.includes('{side}')?['source','target'].map(side=>text.replace('{side}',side)):[text])seen.add(sentence)
    }
  }
  assert.ok(seen.size>=45,'the Rust files were read')
  const missing=[...seen].filter(s=>!(s in handoffMessages))
  assert.deepEqual(missing,[])
  for(const [en,zh] of Object.entries(handoffMessages)){
    assert.match(zh,/[一-鿿]/,en)
    assert.equal(/[.!]$/.test(en),/[。！]$/.test(zh),en)
  }
})
test('English stays as it came, and so does a sentence that is not listed',()=>{
  assert.equal(handoffMessage('Choose two different Conductor chats.',false),'Choose two different Conductor chats.')
  assert.equal(handoffMessage('Choose two different Conductor chats.',true),'请选两个不同的 Conductor 聊天。')
  assert.equal(handoffMessage('The target chat or workspace changed. Refresh and review the draft.',true),'目标聊天或它的工作区有变化。请刷新后再检查草稿。')
  assert.equal(handoffMessage('Something new.',true),'Something new.')
})
