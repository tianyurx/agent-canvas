import test from 'node:test'
import assert from 'node:assert/strict'
import {chmodSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// The desk plugin's launcher. It runs as a copy whose second folder, /Applications, is a folder
// under a temporary HOME, against fake app folders built there. An app without the desk tools
// would exit with a usage error, so the launcher must refuse it with a clear message.
const source=readFileSync(new URL('../integrations/chat-plugin/plugins/agent-canvas-desk/bin/canvas.sh',import.meta.url),'utf8')
const folders='for dir in "$HOME/Applications" /Applications; do'
assert.ok(source.includes(folders))
// Each app is [name, version] in the person's folder, or [name, version, 'system'].
function run(apps,t){
  const dir=mkdtempSync(join(tmpdir(),'canvas-desk-launcher-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  writeFileSync(join(dir,'canvas.sh'),source.replace(folders,'for dir in "$HOME/Applications" "$HOME/System"; do'))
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
const skip=process.platform==='win32'?'Needs sh':false

test('the minimum version is one constant used for the check and the messages',()=>{
  assert.match(source,/^MIN=0\.45\.0$/m)
  assert.equal(source.match(/0\.45/g).length,1)
})

test('the newest app with the desk tools starts, wherever it is installed',{skip},t=>{
  assert.equal(run([['Agent Canvas','0.45.0']],t).out,'Agent Canvas 0.45.0 mcp --desk')
  assert.equal(run([['Universal Agent Canvas','0.44.0'],['Agent Canvas','0.45.0','system']],t).out,'Agent Canvas 0.45.0 mcp --desk')
  assert.equal(run([['Agent Canvas','0.45.0'],['Universal Agent Canvas','0.44.9','system']],t).out,'Agent Canvas 0.45.0 mcp --desk')
  assert.equal(run([['Universal Agent Canvas','0.46.1'],['Agent Canvas','0.45.0']],t).out,'Universal Agent Canvas 0.46.1 mcp --desk')
  assert.equal(run([['Agent Canvas','0.45.10'],['Universal Agent Canvas','0.45.9','system']],t).out,'Agent Canvas 0.45.10 mcp --desk')
  assert.equal(run([['Universal Agent Canvas','1.0.0']],t).out,'Universal Agent Canvas 1.0.0 mcp --desk')
})

test('two-part versions, leading zeros and a bare major version are read correctly',{skip},t=>{
  // 0.45 is 0.45.0, not 0.45.45.
  assert.equal(run([['Agent Canvas','0.45'],['Universal Agent Canvas','0.45.1','system']],t).out,'Universal Agent Canvas 0.45.1 mcp --desk')
  assert.equal(run([['Agent Canvas','0.45']],t).out,'Agent Canvas 0.45 mcp --desk')
  // 08 is eight, not an octal error.
  assert.equal(run([['Agent Canvas','0.45.08'],['Universal Agent Canvas','0.45.7','system']],t).out,'Agent Canvas 0.45.08 mcp --desk')
  assert.equal(run([['Agent Canvas','0.45.08'],['Universal Agent Canvas','0.45.9','system']],t).out,'Universal Agent Canvas 0.45.9 mcp --desk')
  assert.equal(run([['Agent Canvas','1']],t).out,'Agent Canvas 1 mcp --desk')
  const two=run([['Agent Canvas','0.44']],t)
  assert.equal(two.code,1)
  assert.match(two.err,/Agent Canvas 0\.44 is installed/)
})

test('a Remix build starts whatever else is installed',{skip},t=>{
  assert.equal(run([['Agent Canvas','0.46.0'],['Agent Canvas Remix','0.1.0']],t).out,'Agent Canvas Remix 0.1.0 mcp --desk')
})

test('0.44.x and older are never started, and the message names the version and the download page',{skip},t=>{
  for(const version of ['0.44.0','0.44.9','0.43.3','0.42.20']){
    const old=run([['Agent Canvas',version]],t)
    assert.equal(old.code,1,version)
    assert.equal(old.out,'',version)
    assert.ok(old.err.includes(`Agent Canvas ${version} is installed`),old.err)
    assert.match(old.err,/0\.45\.0 or later/)
    assert.match(old.err,/https:\/\/canvas\.playrill\.app\/#downloads/)
  }
  const unknown=run([['Agent Canvas','']],t)
  assert.equal(unknown.code,1)
  assert.match(unknown.err,/of unknown version is installed/)
  const none=run([],t)
  assert.equal(none.code,1)
  assert.match(none.err,/Install Agent Canvas 0\.45\.0 or later first: https:\/\/canvas\.playrill\.app\/#downloads/)
})

test('the marketplaces do not offer the desk plugin before the release that ships it',()=>{
  for(const file of ['../.claude-plugin/marketplace.json','../.agents/plugins/marketplace.json']){
    assert.doesNotMatch(readFileSync(new URL(file,import.meta.url),'utf8'),/agent-canvas-desk/,file)
  }
})
