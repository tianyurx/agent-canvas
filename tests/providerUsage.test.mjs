import test from 'node:test'
import assert from 'node:assert/strict'
import {usageRows,sampleIds,managedMeter} from '../src/providerUsage.ts'

const session=(id,provider='codex',patch={})=>({id,sid:id,provider,kind:'local',updated:0,total:null,...patch})
test('provider totals, partial counters and unknown usage remain separate',()=>{
  const agents=[session('a','Codex',{total:125}),session('b'),session('c'),session('d','claude'),session('e','antigravity'),
    session('f','Claude',{kind:'child',total:800}),session('g','codex',{parent:'a',total:800}),
    session('h','codex',{history:true,total:800}),session('i','CODEX',{sid:'a',total:125}),session('j','muse'),
    session('k','codex',{status:'archived',total:900})]
  agents.unshift(session('early','codex',{sid:'a'}))
  const meters=new Map([['a',{total:600}],['b',{total:75,input:60,cached:40,output:15}],['d',{input:83,cached:81,output:1}],
    ['e',{output:45}],['c',{input:-1,output:Infinity}]])
  const rows=usageRows(agents,meters)
  const find=name=>rows.find(r=>r.provider===name)
  assert.deepEqual(find('Codex'),{provider:'Codex',sessions:3,total:200,totals:2,pages:0,input:null,output:null,cached:null})
  assert.equal(find('Claude Code').input,83)
  assert.equal(find('Claude Code').totals,0)
  assert.equal(find('Antigravity').output,45)
  assert.equal(find('Antigravity').input,null)
  assert.equal(find('Muse Code').pages,0)
  assert.deepEqual(sampleIds(agents),['b','c','d','e'])
})
test('take recent supported root sessions, never count a hidden subagent or request a managed chat',()=>{
  const agents=Array.from({length:90},(_,i)=>session(String(i),'claude',{updated:i}))
  assert.deepEqual(sampleIds([...agents,session('managed:test','claude',{updated:99})]),
    Array.from({length:48},(_,i)=>String(89-i)))
})
test('Codex reads are included in input and Claude cache counters are additional',()=>{
  const detail={events:[{usage:{input:80,output:10,cached:72,cacheWrite:2}},{usage:{input:10,output:3,cached:4,cacheWrite:0}}]}
  assert.deepEqual(managedMeter('codex',detail),{total:null,input:90,cached:76,output:13})
  assert.deepEqual(managedMeter('Claude',detail),{total:null,input:168,cached:76,output:13})
  assert.equal(managedMeter('claude',{events:[]}),undefined)
})
