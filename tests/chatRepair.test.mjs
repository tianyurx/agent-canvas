import test from 'node:test'
import assert from 'node:assert/strict'
import {chooseRepair,verifiedRepair,runCheck,readAutoRepair,setAutoRepair} from '../src/chatRepair.ts'
import {validBug,bugChannel} from '../src/bugReports.ts'

const view={nodes:4,offscreen:0,edges:3,drawn:3,available:true,filtered:false,warning:false,sources:4,overlap:false}
const event={v:1,build:'0.22.0',issue:'render',action:'remount',outcome:'verified'}
test('a general check preserves intentional views, only relevant local remedies can be chosen',()=>{
  for(const v of [view,{...view,offscreen:2},{...view,filtered:true,nodes:0,edges:0,drawn:0},{...view,overlap:true}]){
    assert.equal(chooseRepair('unknown',v),undefined)
    assert.equal(chooseRepair('privileged',v),undefined)
  }
  assert.equal(chooseRepair('unknown',{...view,offscreen:4}),'fit')
  assert.equal(chooseRepair('unknown',{...view,drawn:2}),'fit')
  assert.equal(chooseRepair('layout',view),undefined)
  assert.equal(chooseRepair('layout',{...view,overlap:true}),'layout')
  assert.equal(chooseRepair('layout',{...view,overlap:true,available:false}),undefined)
  assert.equal(chooseRepair('links',{...view,filtered:true}),'clear')
  assert.equal(chooseRepair('visibility',{...view,offscreen:3}),'fit')
  assert.equal(chooseRepair('discovery',view),'refresh')
  assert.equal(chooseRepair('unknown',{...view,warning:true}),'refresh')
})

test('no credit for unchanged geometry, new warnings, missing links or unrelated scan progress',()=>{
  assert.equal(verifiedRepair('links','fit',view,view),false)
  assert.equal(verifiedRepair('links','fit',{...view,drawn:0},view),true)
  assert.equal(verifiedRepair('links','fit',{...view,drawn:0},{...view,drawn:2}),false)
  assert.equal(verifiedRepair('links','refresh',view,{...view,sources:5}),false)
  assert.equal(verifiedRepair('discovery','refresh',view,{...view,sources:5}),true)
  assert.equal(verifiedRepair('discovery','refresh',view,{...view,warning:true,sources:6}),false)
  assert.equal(verifiedRepair('visibility','clear',{...view,nodes:0},view),true)
  assert.equal(verifiedRepair('layout','layout',{...view,overlap:true},view),true)
  assert.equal(verifiedRepair('layout','layout',{...view,overlap:true},{...view,nodes:2}),false)
})

test('failed and stale checks stop after one action, privileged, disabled and routine healthy checks stay local',async()=>{
  const calls=[]
  const runtime={
    inspect:()=>view,apply:()=>{calls.push('apply');return true},refresh:async()=>{calls.push('scan');return false},
    send:async b=>{calls.push(b.outcome);return 'local'},revision:()=>1,current:()=>undefined,
  }
  await runCheck('privileged',true,'0.22.0',true,runtime)
  await runCheck('visibility',true,'0.22.0',false,runtime)
  await runCheck('unknown',true,'0.22.0',true,runtime,true)
  assert.deepEqual(calls,[])
  const failed=await runCheck('discovery',true,'0.22.0',true,runtime)
  assert.equal(failed.report.outcome,'failed')
  const result=await runCheck('links',true,'0.22.0',true,runtime)
  assert.equal(result.report.outcome,'applied')
  assert.deepEqual(calls,['scan','failed','apply','applied'])
})

test('disabled or unreadable local preference fails closed',()=>{
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  try{
    let state=null
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>state,setItem:(_,v)=>{state=v}}})
    assert.equal(readAutoRepair().enabled,true)
    setAutoRepair(false)
    assert.deepEqual(readAutoRepair(),{enabled:false,error:false})
    state='oops'
    assert.deepEqual(readAutoRepair(),{enabled:false,error:true})
    Object.defineProperty(globalThis,'localStorage',{get(){throw Error()},configurable:true})
    assert.deepEqual(setAutoRepair(true),{enabled:false,error:true})
  }finally{
    if(old)Object.defineProperty(globalThis,'localStorage',old)
    else delete globalThis.localStorage
  }
})

test('reports have no free text, nested payloads, extensions or getters',()=>{
  assert.ok(validBug(event))
  for(const bad of [{log:'text'},{message:'private'},{build:'0.22.0-beta'},{build:'001.001.4567'},{issue:'private'},{v:'1'},
    {action:{}},{action:'run'},{outcome:'ok'},{[Symbol()]:''}])assert.equal(validBug({...event,...bad}),false)
  assert.equal(validBug({...event,get build(){throw Error()}}),false)
  assert.equal(validBug(Object.defineProperty({...event},'toJSON',{value(){return event}})),false)
})
function setup(){
  const store=new Map(), calls=[]
  const account={id:'a',send:async()=>{}}
  const channel=bugChannel({
    userId:()=>account.id, async shareBug(b){calls.push(b);await account.send()},async removeBug(){calls.push('remove')},
  },'host',false,()=>({getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}))
  return {store,channel,calls,account}
}
test('bug opt-in is independent, account-bound, revocable and never applies to a historical receipt',async()=>{
  const {store,channel,calls,account}=setup()
  store.set('canvas.sync.v1.host.a','on')
  assert.equal(channel.connect(),false)
  const earlier=channel.capture()
  channel.choose(true)
  assert.equal(await earlier(event),'local')
  assert.equal(await channel.capture()(event),'sent')
  assert.equal(await channel.capture()(event),'skipped')
  const stale=channel.capture()
  channel.disconnect()
  account.id='b'
  assert.equal(channel.connect(),false)
  account.id='a'
  assert.equal(channel.connect(),true)
  assert.equal(await stale(event),'local')
  const pending=channel.capture()
  await channel.remove()
  assert.equal(await pending(event),'local')
  assert.equal(channel.connect(),false)
  assert.deepEqual(calls,[event,'remove'])
  channel.choose(true)
  const captured=channel.capture()
  store.clear()
  assert.equal(await captured(event),'local')
  assert.equal(channel.revokeIfChanged(null),true)
})
test('a receipt in flight cannot leak into another account, delete over a pending send, or auto-retry',async()=>{
  const {channel,calls,account}=setup()
  channel.connect()
  channel.choose(true)
  let resume
  account.send=()=>new Promise(resolve=>{resume=resolve})
  const attempt=channel.capture()(event)
  assert.equal(await channel.capture()(event),'skipped')
  await assert.rejects(channel.remove(),/Wait/)
  resume()
  assert.equal(await attempt,'unconfirmed')
  await channel.remove()
  channel.choose(true)
  account.send=async()=>{throw Error('private')}
  const once=channel.capture()
  assert.equal(await once(event),'unconfirmed')
  assert.equal(await once(event),'local')
  assert.deepEqual(calls,[event,'remove',event])
})
