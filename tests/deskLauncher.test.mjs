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

// The minimum version is written once, in the launcher. Every version below is worked out
// from it, so changing the release that first ships the desk tools means changing that line
// and the documents this file names.
const MIN=/^MIN=(\d+\.\d+\.\d+)$/m.exec(source)?.[1]
assert.ok(MIN,'the launcher states its minimum version as MIN=x.y.z')
const [major,minor,patch]=MIN.split('.').map(Number)
assert.ok(minor>0)
const later=`${major}.${minor+1}.1`,before=`${major}.${minor-1}.9`,short=`${major}.${minor}`,started=version=>`Agent Canvas ${version} mcp --desk`
const mentions=MIN.replaceAll('.','\\.')

test('the minimum version is one constant used for the check and the messages',()=>{
  assert.equal(source.split(MIN).length,2)
  for(const file of ['../docs/DESK.md','../integrations/chat-plugin/plugins/agent-canvas-desk/skills/agent-canvas-desk/SKILL.md']){
    assert.match(readFileSync(new URL(file,import.meta.url),'utf8'),new RegExp(`Agent Canvas ${mentions} or later`),file)
  }
  assert.match(readFileSync(new URL('../docs/DESK.md',import.meta.url),'utf8'),new RegExp(`Agent Canvas ${mentions} 或更高版本`))
})

test('the newest app with the desk tools starts, wherever it is installed',{skip},t=>{
  assert.equal(run([['Agent Canvas',MIN]],t).out,started(MIN))
  assert.equal(run([['Universal Agent Canvas',before],['Agent Canvas',MIN,'system']],t).out,started(MIN))
  assert.equal(run([['Agent Canvas',MIN],['Universal Agent Canvas',before,'system']],t).out,started(MIN))
  assert.equal(run([['Universal Agent Canvas',later],['Agent Canvas',MIN]],t).out,'Universal '+started(later))
  assert.equal(run([['Agent Canvas',`${short}.${patch+10}`],['Universal Agent Canvas',`${short}.${patch+9}`,'system']],t).out,started(`${short}.${patch+10}`))
  assert.equal(run([['Universal Agent Canvas',`${major+1}.0.0`]],t).out,'Universal '+started(`${major+1}.0.0`))
})

test('two-part versions, leading zeros and a bare major version are read correctly',{skip},t=>{
  // A version of two parts ends in .0: it is older than x.y.1 and is not read as x.y.y.
  assert.equal(run([['Agent Canvas',`${major}.${minor+1}`],['Universal Agent Canvas',`${major}.${minor+1}.1`,'system']],t).out,'Universal '+started(`${major}.${minor+1}.1`))
  assert.equal(run([['Agent Canvas',`${major}.${minor+1}`]],t).out,started(`${major}.${minor+1}`))
  // 08 is eight, not an octal error.
  assert.equal(run([['Agent Canvas',`${major}.${minor+1}.08`],['Universal Agent Canvas',`${major}.${minor+1}.7`,'system']],t).out,started(`${major}.${minor+1}.08`))
  assert.equal(run([['Agent Canvas',`${major}.${minor+1}.08`],['Universal Agent Canvas',`${major}.${minor+1}.9`,'system']],t).out,'Universal '+started(`${major}.${minor+1}.9`))
  assert.equal(run([['Agent Canvas',`${major+1}`]],t).out,started(`${major+1}`))
  const two=run([['Agent Canvas',`${major}.${minor-1}`]],t)
  assert.equal(two.code,1)
  assert.ok(two.err.includes(`Agent Canvas ${major}.${minor-1} is installed`),two.err)
})

test('a Remix build starts whatever else is installed',{skip},t=>{
  assert.equal(run([['Agent Canvas',later],['Agent Canvas Remix','0.1.0']],t).out,'Agent Canvas Remix 0.1.0 mcp --desk')
})

test('an app older than the minimum is never started, and the message names the version and the download page',{skip},t=>{
  // A release just under the minimum has the earlier tools and is refused like any older one.
  const under=patch>0?[`${major}.${minor}.${patch-1}`,short]:[]
  for(const version of [...under,before,`${major}.${minor-1}.0`,'0.42.20']){
    const old=run([['Agent Canvas',version]],t)
    assert.equal(old.code,1,version)
    assert.equal(old.out,'',version)
    assert.ok(old.err.includes(`Agent Canvas ${version} is installed`),old.err)
    assert.ok(old.err.includes(`${MIN} or later`),old.err)
    assert.match(old.err,/https:\/\/canvas\.playrill\.app\/#downloads/)
  }
  const unknown=run([['Agent Canvas','']],t)
  assert.equal(unknown.code,1)
  assert.match(unknown.err,/of unknown version is installed/)
  const none=run([],t)
  assert.equal(none.code,1)
  assert.ok(none.err.includes(`Install Agent Canvas ${MIN} or later first: https://canvas.playrill.app/#downloads`),none.err)
})
