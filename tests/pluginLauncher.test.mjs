import test from 'node:test'
import assert from 'node:assert/strict'
import {chmodSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// The launcher is a POSIX shell script, so it runs wherever sh does. The test runs a copy
// whose second folder, /Applications, is a folder under a temporary HOME, and builds the
// app folders there.
const source=readFileSync(new URL('../integrations/chat-plugin/plugins/agent-canvas/bin/canvas.sh',import.meta.url),'utf8')
const folders='for dir in "$HOME/Applications" /Applications; do'
assert.ok(source.includes(folders))
// Each app is [name, version] in the person's folder, or [name, version, 'system'].
function run(apps,t){
  const dir=mkdtempSync(join(tmpdir(),'canvas-launcher-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  writeFileSync(join(dir,'canvas.sh'),source.replace(folders,'for dir in "$HOME/Applications" "$HOME/System"; do'))
  for(const [name,version,where] of apps){
    const at=join(dir,where==='system'?'System':'Applications',name+'.app','Contents')
    mkdirSync(join(at,'MacOS'),{recursive:true})
    writeFileSync(join(at,'Info.plist'),`<plist><dict>\n<key>CFBundleShortVersionString</key>\n<string>${version}</string>\n</dict></plist>\n`)
    writeFileSync(join(at,'MacOS','universal-agent-canvas'),`#!/bin/sh\necho "${name} ${version} $*"\n`)
    chmodSync(join(at,'MacOS','universal-agent-canvas'),0o755)
  }
  const r=spawnSync('sh',[join(dir,'canvas.sh'),'mcp'],{env:{...process.env,HOME:dir},encoding:'utf8'})
  return {out:r.stdout.trim(),err:r.stderr.trim(),code:r.status}
}
const skip=process.platform==='win32'?'Needs sh':false

test('the newest installed app starts, under either name',{skip},t=>{
  assert.equal(run([['Universal Agent Canvas','0.43.3'],['Agent Canvas','0.44.0']],t).out,'Agent Canvas 0.44.0 mcp')
  // An old copy in the person's folder does not hide a newer one in the system folder.
  assert.equal(run([['Universal Agent Canvas','0.43.3'],['Agent Canvas','0.44.0','system']],t).out,'Agent Canvas 0.44.0 mcp')
  assert.equal(run([['Agent Canvas','0.44.0'],['Universal Agent Canvas','0.43.3','system']],t).out,'Agent Canvas 0.44.0 mcp')
  assert.equal(run([['Universal Agent Canvas','0.45.1'],['Agent Canvas','0.44.0']],t).out,'Universal Agent Canvas 0.45.1 mcp')
  assert.equal(run([['Agent Canvas','0.43.10'],['Universal Agent Canvas','0.43.9']],t).out,'Agent Canvas 0.43.10 mcp')
  assert.equal(run([['Universal Agent Canvas','1.0.0']],t).out,'Universal Agent Canvas 1.0.0 mcp')
})
test('a version with two parts or a leading zero is still compared as a number',{skip},t=>{
  assert.equal(run([['Agent Canvas','0.44'],['Universal Agent Canvas','0.43.9']],t).out,'Agent Canvas 0.44 mcp')
  assert.equal(run([['Agent Canvas','0.44'],['Universal Agent Canvas','0.44.1']],t).out,'Universal Agent Canvas 0.44.1 mcp')
  assert.equal(run([['Agent Canvas','0.43.08'],['Universal Agent Canvas','0.43.9']],t).out,'Universal Agent Canvas 0.43.9 mcp')
  assert.equal(run([['Agent Canvas','0.044.09']],t).out,'Agent Canvas 0.044.09 mcp')
  assert.equal(run([['Agent Canvas','1']],t).out,'Agent Canvas 1 mcp')
  const old=run([['Universal Agent Canvas','0.42']],t)
  assert.equal(old.code,1)
  assert.match(old.err,/Universal Agent Canvas 0\.42 is installed/)
})
test('a Remix build starts whatever else is installed',{skip},t=>{
  assert.equal(run([['Agent Canvas','0.44.0'],['Agent Canvas Remix','0.1.0']],t).out,'Agent Canvas Remix 0.1.0 mcp')
})
test('a release before 0.43 is never started, and the message says what to do',{skip},t=>{
  const old=run([['Universal Agent Canvas','0.42.20']],t)
  assert.equal(old.code,1)
  assert.equal(old.out,'')
  assert.match(old.err,/Update Agent Canvas to 0\.43 or later.*Universal Agent Canvas 0\.42\.20 is installed/)
  const none=run([],t)
  assert.equal(none.code,1)
  assert.match(none.err,/Install Agent Canvas first/)
  assert.equal(run([['Universal Agent Canvas','0.42.20'],['Agent Canvas','0.44.0']],t).out,'Agent Canvas 0.44.0 mcp')
})

// The desk plugin has its own launcher, which needs 0.44, the first release with mcp --desk.
const deskSource=readFileSync(new URL('../integrations/chat-plugin/plugins/agent-canvas-desk/bin/canvas.sh',import.meta.url),'utf8')
assert.ok(deskSource.includes(folders))
function runDesk(apps,t){
  const dir=mkdtempSync(join(tmpdir(),'desk-launcher-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  writeFileSync(join(dir,'canvas.sh'),deskSource.replace(folders,'for dir in "$HOME/Applications" "$HOME/System"; do'))
  for(const [name,version,where] of apps){
    const at=join(dir,where==='system'?'System':'Applications',name+'.app','Contents')
    mkdirSync(join(at,'MacOS'),{recursive:true})
    writeFileSync(join(at,'Info.plist'),`<plist><dict>\n<key>CFBundleShortVersionString</key>\n<string>${version}</string>\n</dict></plist>\n`)
    writeFileSync(join(at,'MacOS','universal-agent-canvas'),`#!/bin/sh\necho "${name} ${version} $*"\n`)
    chmodSync(join(at,'MacOS','universal-agent-canvas'),0o755)
  }
  const r=spawnSync('sh',[join(dir,'canvas.sh'),'mcp','--desk'],{env:{...process.env,HOME:dir},encoding:'utf8'})
  return {out:r.stdout.trim(),err:r.stderr.trim(),code:r.status}
}
test('the desk launcher starts only 0.44 or later, the newest first',{skip},t=>{
  assert.equal(runDesk([['Universal Agent Canvas','0.43.3'],['Agent Canvas','0.44.0','system']],t).out,'Agent Canvas 0.44.0 mcp --desk')
  assert.equal(runDesk([['Agent Canvas','0.44'],['Universal Agent Canvas','0.45.1']],t).out,'Universal Agent Canvas 0.45.1 mcp --desk')
  assert.equal(runDesk([['Agent Canvas','0.44.0'],['Agent Canvas Remix','0.1.0']],t).out,'Agent Canvas Remix 0.1.0 mcp --desk')
  const old=runDesk([['Agent Canvas','0.43.3']],t)
  assert.equal(old.code,1)
  assert.equal(old.out,'')
  assert.match(old.err,/need Agent Canvas 0\.44 or later.*Agent Canvas 0\.43\.3 is installed/)
  assert.match(runDesk([],t).err,/Install Agent Canvas first/)
})
