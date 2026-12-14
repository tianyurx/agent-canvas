import test from 'node:test'
import assert from 'node:assert/strict'
import { checkPortableExit } from '../scripts/portable-exit.mjs'

const events = ['Checked','Closing','Destroyed','LastWindow','Exited']
  .map(step => 'Portable close event=' + step + ' ordered=true')
const warning = String.raw`[1214/095420.918:ERROR:ui\gfx\win\window_impl.cc:172] Failed to unregister class Chrome_WidgetWin_0. Error = 1412`
const passed = 'Portable WebView passed\r\n'
const result = { signal:null, status:0, stdout:'Portable last window closed\r\n'+passed, stderr:events.join('\r\n')+'\r\n' }
const windows = {windows:true}

test('Windows requires a single complete close sequence and clean process exit',()=>{
  assert.deepEqual(checkPortableExit(result,windows),{verified:true,warnings:0})
  for(const changed of [{status:2},{signal:'SIGTERM'},{error:Error('timeout')},{stderr:null},
    {stdout:passed},{stdout:result.stdout+passed},{stdout:''}]){
    assert.throws(()=>checkPortableExit({...result,...changed},windows))
  }
  for (const event of events) {
    for (const replacement of ['',event+'\n'+event,event.replace('true','false')]){
      assert.throws(()=>checkPortableExit({...result,stderr:result.stderr.replace(event,replacement)},windows))
    }
  }
})

test('late diagnostics veto a successful candidate and remain visible on earlier installers',()=>{
  const noisy = {...result,stderr:result.stderr+warning+'\r\n'}
  assert.throws(()=>checkPortableExit(noisy,windows),/Chromium/)
  assert.deepEqual(checkPortableExit({...noisy,stdout:passed},{windows:true,baseline:true}),{verified:false,warnings:1})
  assert.throws(()=>checkPortableExit({...noisy,status:1},{windows:true,baseline:true}))
  assert.throws(()=>checkPortableExit({...noisy,stdout:''},{windows:true,baseline:true}))
})

test('a Mac or GTK probe can stream progress while still needing the last-window receipt',()=>{
  assert.equal(checkPortableExit({...result,stderr:null}).verified,true)
  assert.throws(()=>checkPortableExit({...result,stderr:null,stdout:passed}))
})
