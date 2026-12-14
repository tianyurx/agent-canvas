import assert from 'node:assert/strict'
import test from 'node:test'
import extensions from '../src/codeExtensions.json' with { type: 'json' }
import { addressOf, codeAddress, joinArtifacts, projectArtifacts, restoreArtifacts, saveArtifact } from '../src/artifacts.ts'

test('source extensions are shared and local only, including Windows and bracketed route names', () => {
  assert.equal(new Set(extensions).size, extensions.length)
  for (const ext of extensions) {
    assert.match(ext, /^[a-z]+(?:\+\+)?$/)
    assert.equal(codeAddress('/src/code.' + ext), true, ext)
    assert.equal(codeAddress('https://sample.invalid/src/code.' + ext), false, ext)
  }
  for (const valid of ['/repo/.context/src/[...slug]/page.tsx', '/one dir/函数.py', '/src/lib.rs', '/src/cli.sh', '/web/{id}/view.Svelte', 'C:\\work\\project\\main.c++']) {
    assert.equal(codeAddress(valid), true, valid)
  }
  assert.deepEqual(addressOf('D:\\my repo\\src\\Main.KT'), { value: 'D:/my repo/src/Main.KT', label: 'Main.KT', local: true })
  for (const path of ['/tmp/readme.md', '/repo/index.html', '/tmp/preview.gif', '/tmp/a.txt', '/tmp/docs.pdf', 'https://site.invalid/show?name=x.ts']) {
    assert.ok(addressOf(path), path)
    assert.equal(codeAddress(path), false, path)
  }
})

test('source paths reject dangerous or unsupported addresses before saving or restoring', () => {
  const good = saveArtifact([], { name: 'Code', address: '/src/file.ts', keys: [] })[0]
  for (const path of [
    'file:///src/a.py', 'src/lib.rs', '//server/public/run.ts', '\\\\host\\share\\run.ts', '/tmp/x/../source.ts',
    '/src/a//run.py', '/src/a./run.js', '/src/.git/main.rs', '/src/.env.ts', '/.context/.ssh/key.py', '/src/.py',
    '/src/path.ts:other.js', '/src/*.js', '/src/output?token=a.ts', '/src/x#x.ts', '/src/\u202Emain.py', '/src/\u2067main.go',
    '/src/x\nfile.js', '/tmp/file.js\n', '/tmp/raw\u0085.js', 'C:source.py', 'C:/temp/file:other.ts', 'C:/NUL.ts',
    'D:/COM¹.go', 'D:/aux .d.ts', 'D:/CONOUT$.ts', 'D:/tmp/s|rc/main.rs', '/src/run.bat', '/src/run.cmd', '/src/run.ps1',
    '/src/run.vbs', '/src/tree.svg', '/src/secrets.json', '/src/cloud.yaml', '/src/lib.dylib', '/src/keys.pem', '/src/index.ts.exe',
  ]) {
    assert.equal(addressOf(path), null, path)
    assert.equal(codeAddress(path), false, path)
    assert.throws(() => saveArtifact([], { name: '', address: path, keys: [] }))
    assert.throws(() => restoreArtifacts(JSON.stringify([{ ...good, address: path }])))
  }
})

test('agents share one code card with separate evidence and portable bookmarks retain no proof', () => {
  const address = 'C:/work/src/lib.ts'
  const saved = saveArtifact([], { address, name: 'Library', keys: ['space:app'] })
  const groups = [
    { id: 'one', items: [{ address: 'C:\\work\\src\\lib.ts', kind: 'output', at: 1 }] },
    { id: 'two', items: [{ address, kind: 'reference', at: 2 }] },
  ]
  const merged = joinArtifacts(saved, groups, new Map(), new Set())
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, saved[0].id)
  assert.equal(merged[0].name, 'Library')
  assert.equal(saved[0].links.length, 1)
  const { roots, links } = projectArtifacts(merged)
  assert.equal(roots[0].branch, 'Source code')
  assert.deepEqual(links.map(l => l.source), ['space:app', 'agent:two', 'agent:one'])
  assert.ok(links.every(l => l.kind === 'artifact' && l.target === 'space:' + roots[0].id))
  assert.match(links[1].evidence, /Referenced/)
  assert.match(links[2].evidence, /completed file change/)
  assert.ok(restoreArtifacts(JSON.stringify(merged))[0].links.every(l => !('kind' in l)))
  assert.deepEqual(joinArtifacts(saved, groups, new Map(), new Set([address])), saved)
})

test('each owner has separate quotas for eight distinct sources and twelve other artifacts', () => {
  const files = (ext, start) => Array.from({length:15}, (_,n) => ({ address:'/work/'+n+'.'+ext, kind:'reference', at:n+start }))
  for (const [codeStart,imageStart] of [[20,1],[1,20]]) {
    const groups = [
      { id:'a', items: files('tsx',codeStart) },
      { id:'a', items: files('png',imageStart) },
      { id:'a', items: [{address:'/work/14.tsx', at:0, kind:'output'}] },
      { id:'b', items: files('go',1) },
    ]
    const merged = joinArtifacts([], groups, new Map(), new Set())
    assert.equal(merged.length, 28)
    const paths = merged.map(a => a.address)
    assert.equal(paths.filter(codeAddress).length, 16)
    assert.ok(paths.includes('/work/3.png'))
    assert.ok(!paths.includes('/work/2.png'))
    assert.ok(paths.includes('/work/7.tsx'))
    assert.ok(!paths.includes('/work/6.tsx'))
    assert.deepEqual(merged.find(a => a.address === '/work/14.tsx').links, [{key:'agent:a',at:0,kind:'output'}])
  }
})
