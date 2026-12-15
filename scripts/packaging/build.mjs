import {buildEnv, verifyPaths} from './build-paths.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, renameSync, rmdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = process.cwd()
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const windows = process.platform === 'win32'
assert.ok(windows || process.platform === 'linux')
assert.equal(process.arch, 'x64')
const target = windows ? 'x86_64-pc-windows-msvc' : 'x86_64-unknown-linux-gnu'
const format = windows ? 'msi' : 'deb'
const cli = resolve('scripts/packaging/node_modules/@tauri-apps/cli/tauri.js')
const out = resolve('package-output')
const notices = ['THIRD_PARTY_NOTICES.txt', 'RUST_STANDARD_LIBRARY_NOTICES.html']
const evidence = ['dependency-inventory.csv', ...notices]
const artifacts = ['baseline.' + format, 'candidate.' + format, ...evidence, ...evidence.map(file=>'baseline-'+file)]
const manifestPath = join(out, 'manifest.json')
const prior = 'v0.42.10-ea.1'
const version = readJson('package.json').version
const sha = process.env.GITHUB_SHA
const capture = (file, args, cwd = root) => execFileSync(file, args, {
  cwd, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
}).trim()
const run = (file, args, cwd) => execFileSync(file, args, { cwd, stdio: 'inherit' })

function verify() {
  const report = readJson(manifestPath)
  assert.equal(report.target, target)
  assert.equal(report.commit, process.argv[2] === '--verify-only' ? process.env.SOURCE_COMMIT || sha : sha)
  assert.equal(report.previous, prior)
  assert.equal(report.version, version)
  assert.deepEqual(readdirSync(out).sort(), [...artifacts, 'manifest.json'].sort())
  for (const name of artifacts) assert.equal(digest(join(out, name)), report.files[name])
  assert.notEqual(report.baselineExe, report.candidateExe)
  console.log(JSON.stringify(report))
}

function build() {
  // Validate the installed public baseline against both the archive and payload digests.
  assert.equal(process.env.GITHUB_ACTIONS,'true')
  assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
  assert.equal(capture('git',['rev-parse','HEAD']),sha)
  const compiler = capture('rustc',['-vV'])
  assert.ok(compiler.includes('host: '+target))
  mkdirSync(out)
  const stem = 'Agent-Canvas-0.42.10-' + (windows ? 'Windows-x64' : 'Ubuntu-24.04-amd64')
  const baseline = join(process.env.RUNNER_TEMP,'prior-release')
  mkdirSync(baseline)
  const zip = join(baseline,stem+'.zip')
  run('curl',['-q','--fail','--retry','3','-L','--proto','=https','--proto-redir','=https','-o',zip,
    'https://github.com/tianyurx/agent-canvas/releases/download/'+prior+'/'+stem+'.zip'])
  assert.equal(digest(zip),windows?'bb9a19b0e9437414492c0f502eeee6652f13c2021c81337a91ead14fd08ce5b8':'7000bb055ad50ba6f2fee9d8483ce615d3e68b6d300d999c195272279013d5e6')
  if (windows) run('tar',['-xf',zip,'-C',baseline])
  else run('unzip',['-q',zip,'-d',baseline])
  const previous = join(baseline,stem,stem+'.'+format)
  assert.equal(digest(previous),windows?'31ef44e734494ac1a4950170d4294fa8efe4753c74ac7f4f4ef1eab6c62bed89':'ca657404f1bf1aec4b7c565785d0fbb2288d6eaa3e2852109ef4e6213d42f42f')
  copyFileSync(previous,join(out,'baseline.'+format))
  for (const f of evidence) copyFileSync(join(baseline,stem,'notices',f),join(out,'baseline-'+f))
  const report = {commit:sha,previous:prior,version,target,compiler:compiler.split('\n')[0].trim(),
    cli:capture(process.execPath,[cli,'--version']),baselineExe:windows?'415dfac0a53ab0cf86718b7cf3b154727a6b762af787b03840fba4a0170a91bc':'a38d11958d9247f5bda5e67e0f2ab466df9377442f75705a90e5a11daccf2e86'}
  process.env.CARGO_TARGET_DIR=join(process.env.RUNNER_TEMP,'canvas-target')
  {
    const label='candidate', directory=root, prefix=''
    const dir = join(out, label + '-reports')
    mkdirSync(dir)
    run('cargo',['fetch','--locked','--target',target,'--manifest-path','src-tauri/Cargo.toml'],directory)
    const inventory = capture(process.execPath, ['scripts/dependency-inventory.mjs', '--target',target,
      '--verify-mpl','--notices',join(dir, notices[0])],directory)
    assert.ok(inventory.includes('"native-runtime-candidate"'))
    assert.ok(inventory.includes(windows ? '"webview2-com-sys"' : '"webkit2gtk"'))
    if (label === 'candidate') {
      for (const dep of ['markdown-to-jsx','rbush','quickselect','@dagrejs/graphlib','croner','rrule','tslib','toml','toml_edit','jsonc-parser','serde-saphyr','granit-parser','Vercel skills paths']) assert.ok(inventory.includes('"'+dep+'"'))
    }
    writeFileSync(join(out,prefix+'dependency-inventory.csv'), inventory + '\n')
    for (const name of notices) {
      copyFileSync(join(dir,name), join(directory, 'docs', name))
      renameSync(join(dir,name), join(out,prefix+name))
    }
    rmdirSync(dir)
    const expected = version
    assert.equal(readJson(join(directory,'src-tauri/tauri.conf.json')).version, expected)
    execFileSync(process.execPath, [cli,'build','--ci','--bundles',format,'--','--locked'], {
      cwd: join(directory,'src-tauri'), env: buildEnv(directory), stdio: 'inherit',
    })
    const release = join(process.env.CARGO_TARGET_DIR,'release')
    const bundle = join(release,'bundle',format)
    const files = readdirSync(bundle).filter(f => f.endsWith('.' + format) && f.includes(expected))
    assert.equal(files.length, 1, 'Expected one ' + expected + ' package. Found ' + files.join())
    copyFileSync(join(bundle,files[0]),join(out,label + '.' + format))
    const executable = join(release, 'universal-agent-canvas' + (windows ? '.exe' : ''))
    verifyPaths([executable, ...notices.map(name => join(out, prefix + name))], directory)
    report[label+'Exe'] = digest(executable)
  }
  report.files = Object.fromEntries(artifacts.map(name => [name,digest(join(out,name))]))
  writeFileSync(manifestPath, JSON.stringify(report, null, 2) + '\n')
}

if (process.argv[2] !== '--verify-only') build()
verify()
