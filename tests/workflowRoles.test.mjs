import assert from 'node:assert/strict'
import {test} from 'node:test'
import {issues} from '../src/workflowDraft.ts'
import {askChat,readHead,readRoles} from '../src/workflowRoles.ts'

const source={repo:'synthetic/roles',commit:'a'.repeat(40),license:'MIT',about:''}
const file=(name,extra='',body='Do the work of '+name)=>({path:`agents/${name}.md`,text:`---\nname: ${name}\n${extra}---\n\n${body}\n`})
test('loose headers are read as plain text',()=>{
  const h=readHead('---\r\nname: "api: designer"\r\ndescription: Use when: things, break\r\ntools: Read, Bash, Read\r\nmodel: sonnet\r\n---\r\nBody\r\n---\r\nmore')
  assert.deepEqual([h.name,h.model,h.tools,h.body],['api: designer','sonnet',['Read','Bash'],'Body\n---\nmore'])
  assert.deepEqual(readHead('---\nname: x\ntools:\n  - A\n  - "B"\n---\nt').tools,['A','B'])
  assert.deepEqual(readHead('---\nname: x\ntools: [A, B]\n---\nt').tools,['A','B'])
  assert.equal(readHead('No header').body,'No header')
})
test('chosen files become roles in the chosen order, with source and guesses marked',async()=>{
  const w=await readRoles([file('Writer','tools: Read\nmodel: opus\n'),file('critic'),{path:'b/critic.md',text:file('critic','','Second opinion').text}],source)
  assert.deepEqual(w.roles.map(r=>[r.id,r.after]),[['writer',[]],['critic',['writer']],['critic-2',['critic']]])
  assert.equal(w.roles[0].marks.after,'inferred');assert.deepEqual(w.roles[0].setup.tools,['Read'])
  // A model named by a stranger's file never becomes the person's choice.
  assert.equal(w.roles[0].setup.model,'');assert.match(w.skipped.join(),/opus/)
  assert.equal(w.source.license,'MIT');assert.match(w.source.location,/synthetic\/roles\/tree\/a{40}$/)
  assert.deepEqual(issues(w,true),[])
})
test('oversized, empty and too many roles are refused, never shortened',async()=>{
  await assert.rejects(readRoles([file('a','','x'.repeat(8001))],source),/8001/)
  await assert.rejects(readRoles([file('a','',' ')],source))
  await assert.rejects(readRoles(Array.from({length:13},(_,i)=>file('r'+i)),source),/12/)
  await assert.rejects(readRoles([],source))
})
test('a project without a licence is described, not copied',()=>{
  assert.match(askChat('a/b',false,false),/do not copy/);assert.doesNotMatch(askChat('a/b',true,false),/do not copy/)
})
