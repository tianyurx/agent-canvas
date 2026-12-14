import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync} from 'node:fs'
import {homedir, tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {test} from 'node:test'
import {buildEnv, verifyPaths} from '../scripts/packaging/build-paths.mjs'

test('remapping preserves existing compiler flags and paths containing spaces in one argument', () => {
  const cwd = join(homedir(), 'my build', 'canvas')
  const inherited = {RUSTFLAGS:'-C debuginfo=1', CARGO_HOME:join(cwd, 'cargo'), OTHER:'unrelated'}
  const result = buildEnv(cwd,inherited)
  const args = result.CARGO_ENCODED_RUSTFLAGS.split('\x1f')
  assert.deepEqual(args.slice(0,2),['-C','debuginfo=1'])
  assert.equal(result.OTHER, 'unrelated')
  assert.equal(result.RUSTFLAGS, undefined)
  assert.equal(inherited.RUSTFLAGS, '-C debuginfo=1')
  const position = path => args.findIndex(f=>f.startsWith('--remap-path-prefix='+path+'='))
  assert.ok(position(homedir()) >= 0)
  assert.ok(position(cwd)>position(homedir()))
  assert.ok(position(inherited.CARGO_HOME)>position(cwd))
  const encoded = buildEnv(cwd,{...inherited,CARGO_ENCODED_RUSTFLAGS:'--cfg\x1ffeature="space allowed"'})
  assert.deepEqual(encoded.CARGO_ENCODED_RUSTFLAGS.split('\x1f').slice(0,2),['--cfg','feature="space allowed"'])
  assert.throws(()=>buildEnv(join(cwd,'x=y')),/unambiguous/)
})

test('the preflight blocks local paths in binaries and nested resources without repeating the value', t=>{
  const temp=mkdtempSync(join(tmpdir(),'release-check-'))
  t.after(()=>rmSync(temp,{force:true,recursive:true}))
  const resource=join(temp,'Resources')
  mkdirSync(resource)
  const exe=join(temp,'executable'), notices=join(resource,'notices')
  assert.throws(()=>verifyPaths([temp]),/No release files/)
  writeFileSync(exe,'/builder/.cargo/registry/src/asset.rs')
  writeFileSync(notices,'License text')
  assert.deepEqual(verifyPaths([temp]),{checked:2})
  for (const encoding of ['utf8','utf16le']) {
    for (const path of ['/Users/example/.cargo','/home/example/.cargo','C:\\Users\\example\\.cargo','/private/var/folders/example',resolve('/work/review/.cargo')]) {
      writeFileSync(notices,Buffer.concat([Buffer.from([1]),Buffer.from(path,encoding),Buffer.from([0])]))
      assert.throws(()=>verifyPaths([temp],'/work/review'),e=>e.message.includes('Local build path')&&!e.message.includes(path))
    }
  }
  const plugin=join(resource,'libgsttauriasset.so')
  writeFileSync(plugin,'/home/runner/.cargo/registry/src/changed.so')
  assert.throws(()=>verifyPaths([plugin]),/Local build path/)
  if (process.platform !== 'win32') {
    const link=join(temp,'alias')
    symlinkSync(exe,link)
    assert.throws(()=>verifyPaths([link]),/regular files/)
  }
})
