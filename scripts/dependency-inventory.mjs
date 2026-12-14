// Run from the locked project checkout. Generated CSV contains public package metadata only.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { build } from 'vite'

const { values } = parseArgs({ options: {
  'target': { type: 'string' },
  'link-map': { type: 'string' },
  'build-json': { type: 'string' },
  'notices': { type: 'string' },
  'windows-notices': { type: 'string' },
  'verify-mpl': { type: 'boolean' },
} })
const root = fileURLToPath(new URL('../', import.meta.url))
const target = values.target ?? 'aarch64-apple-darwin'
const crossWindows = target === 'x86_64-pc-windows-gnullvm'
if (!crossWindows && !['aarch64-apple-darwin', 'x86_64-pc-windows-msvc', 'x86_64-unknown-linux-gnu'].includes(target)) {
  throw new Error('Unsupported inventory target.')
}
if (crossWindows !== Boolean(values['windows-notices'])) throw new Error('Only the Windows GNU LLVM pilot requires --windows-notices.')
if (values['link-map'] && target !== 'aarch64-apple-darwin') throw new Error('Only Apple arm64 link maps are supported.')
const manifest = 'src-tauri/Cargo.toml'
const cargoArgs = ['--offline', '--locked', '--manifest-path', manifest]
const run = (binary, args) => execFileSync(binary, args, {
  cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
})
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const key = (name, version) => name + '@' + version

const metadata = JSON.parse(run('cargo', [
  'metadata', ...cargoArgs, '--filter-platform', target, '--format-version', '1',
]))
const runtimeTree = run('cargo', [
  'tree', ...cargoArgs, '--target', target, '-e', 'normal,no-proc-macro', '--prefix', 'none',
])
const runtimeCandidates = new Set(
  [...runtimeTree.matchAll(/^([^\s]+) v([^\s]+)/gm)].map(match => key(match[1], match[2])),
)

function linkedPackages(linkMap, buildJson) {
  if (Boolean(linkMap) !== Boolean(buildJson)) throw new Error('Provide both --link-map and --build-json.')
  if (!linkMap) return new Set()
  const artifacts = new Map()
  for (const line of readFileSync(buildJson, 'utf8').trim().split('\n')) {
    const row = JSON.parse(line)
    if (row.reason !== 'compiler-artifact') continue
    for (const file of row.filenames.filter(file => file.endsWith('.rlib'))) {
      artifacts.set(basename(file), row.package_id)
    }
  }
  const map = readFileSync(linkMap, 'utf8')
  const [objects, symbols] = map.split(/^# Symbols:\s*$/m)
  if (!/^# Arch: arm64$/m.test(map) || !symbols) throw new Error('Expected an arm64 Apple linker map.')
  const linked = new Set()
  const liveObjects = new Set(
    [...symbols.split(/^# Dead Stripped Symbols:/m)[0].matchAll(/\t\[\s*(\d+)\]/g)].map(match => match[1]),
  )
  for (const match of objects.matchAll(/^\[\s*(\d+)\] (.*[/\\])([^/\\()]+\.rlib)\(/gm)) {
    if (!liveObjects.has(match[1])) continue
    const packageId = artifacts.get(match[3])
    if (packageId) linked.add(packageId)
    else if (!match[2].endsWith('/rustlib/' + target + '/lib/')) {
      throw new Error('Cargo build JSON is missing an archive in the linker map: ' + match[3])
    }
  }
  if (!linked.size) throw new Error('Cargo artifacts did not match the live archives in the linker map.')
  return linked
}

const frontend = new Set()
const lock = readJson(join(root, 'package-lock.json'))
const installedDirs = Object.keys(lock.packages).filter(path => path).sort((a, b) => b.length - a.length)
await build({
  root, logLevel: 'silent', build: { write: false },
  plugins: [{
    name: 'dependency-inventory',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue
        for (const [id, module] of Object.entries(chunk.modules)) {
          if (!module.renderedLength && !/\.css(?:\?|$)/.test(id)) continue
          const dir = installedDirs.find(dir => id.replaceAll('\\', '/').startsWith(resolve(root, dir).replaceAll('\\', '/') + '/'))
          if (dir) frontend.add(dir)
        }
      }
    },
  }],
})

if (!frontend.has('node_modules/react') || !frontend.has('node_modules/@tauri-apps/api')) {
  throw new Error('No production frontend module evidence. Check path normalization.')
}
const linked = linkedPackages(values['link-map'], values['build-json'])
const rows = []
for (const dir of installedDirs) {
  const info = lock.packages[dir]
  const name = info.name || dir.split('node_modules/').at(-1)
  const bundled = frontend.has(dir)
  const available = existsSync(join(root, dir, 'package.json'))
  const scope = bundled ? 'frontend-bundled'
    : !available ? 'not-installed'
    : name.startsWith('@types/') || name === 'csstype' ? 'frontend-types-only'
    : info.dev ? 'npm-build-test' : 'npm-not-emitted'
  if (bundled && readJson(join(root, dir, 'package.json')).version !== info.version) {
    throw new Error('Installed package differs from the lockfile: ' + name)
  }
  const routerCore = name === '@blockrun/router-core'
  rows.push({
    ecosystem: 'npm', name, version: info.version, scope, include: bundled,
    license: name === 'lucide-react' ? 'ISC AND MIT (Feather portions)' : info.license,
    upstream: routerCore ? info.resolved : 'https://www.npmjs.com/package/' + name + '/v/' + info.version,
    ...(routerCore ? { noticeFiles: ['LICENSE'], citeUpstream: true } : {}),
    directory: join(root, dir),
  })
}
for (const pkg of metadata.packages) {
  if (pkg.id === metadata.resolve.root) continue
  const live = linked.has(pkg.id)
  const candidate = runtimeCandidates.has(key(pkg.name, pkg.version))
  rows.push({
    ecosystem: 'Cargo', name: pkg.name, version: pkg.version,
    scope: live ? 'native-linked' : candidate ? 'native-runtime-candidate' : 'native-build-only',
    include: live || candidate, license: pkg.license, licenseFile: pkg.license_file,
    upstream: 'https://crates.io/crates/' + pkg.name + '/' + pkg.version,
    directory: dirname(pkg.manifest_path), repository: pkg.repository,
  })
}
// Both loaders ship inside the Rust crate. SDK notices are separate from the bindings.
if (crossWindows || target === 'x86_64-pc-windows-msvc') {
  const binding = metadata.packages.find(pkg => pkg.name === 'webview2-com-sys' && pkg.version === '0.39.1')
  const loader = binding && join(dirname(binding.manifest_path), 'x64', crossWindows ? 'WebView2Loader.dll' : 'WebView2LoaderStatic.lib')
  const expected = crossWindows ? '86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5'
    : '89c6b872783b8f6c3cedbff618adb42082d455c615453ae10cfc753f1e8f25d8'
  if (!loader || createHash('sha256').update(readFileSync(loader)).digest('hex') !== expected) {
    throw new Error('Review the Windows loader and update its SDK notices before bundling.')
  }
  rows.push({
    ecosystem: 'Native SDK', name: 'Microsoft.Web.WebView2 (x64 ' + (crossWindows ? 'dynamic' : 'static') + ' loader)', version: '1.0.3800.47',
    scope: 'native-runtime-candidate', include: true, license: 'BSD-3-Clause', citeUpstream: true,
    upstream: 'https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47',
    directory: join(root,'docs/webview2'), noticeFiles: ['LICENSE.txt','NOTICE.txt'],
  })
}
if (crossWindows) {
  const directory = resolve(values['windows-notices'])
  const add = (name, version, license, upstream, pins, scope = 'native-runtime-candidate') => {
    const entries = Object.entries(pins).map(([file, digest]) => {
      const bytes = readFileSync(join(directory, file))
      if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('Unexpected notice ' + file)
      return [file, bytes.toString('utf8')]
    })
    rows.push({ ecosystem: 'Windows', name, version, license, scope, upstream, include: true, citeUpstream: true, entries })
  }
  add('LLVM MinGW', '20261202', 'Apache-2.0 WITH LLVM-exception', 'https://github.com/mstorsjo/llvm-mingw/releases/tag/20261202', {
    'LLVM.txt': '8d85c1057d742e597985c7d4e6320b015a9139385cff4cbae06ffc0ebe89afee',
  })
  const ref = '44440eafbd82db5accf0d0adb7ae07caf405a816'
  add('MinGW-w64', ref, 'Mixed (see runtime notices)', 'https://github.com/mingw-w64/mingw-w64/tree/' + ref, {
    'COPYING.MinGW-w64-runtime.txt': '1db8da07b436c68833c0673ffee3d9fcb2526047f3820b81661865dfedc79a1f',
    'COPYING.MinGW-w64.txt': 'f38e6194bd3bfa1b654f118e5acefe0aead437bbe669eee43957ccc65a7127f1',
  })
  add('NSIS', '3.09-4', 'Mixed (see package copyright)', 'https://packages.ubuntu.com/noble/nsis', {
    'NSIS.txt': 'd2b03d11801736ff4fda2a1e215a13c324dca7fd76eb948ae7d835000fe339d3',
  }, 'installer')
  add('nsis-tauri-utils', '0.6.1', 'MIT OR Apache-2.0', 'https://github.com/tauri-apps/nsis-tauri-utils/releases/tag/nsis_tauri_utils-v0.6.1', {
    'LICENSE_APACHE-2.0': 'eb3d7b5485466acbd81f2b496f595ab637d2792e268206b27d99e793bdb67549',
    'LICENSE_MIT': '29ac80422dbee6104256b5ce1d45950511fc2a17536f230936daf4c6ac05be39',
  }, 'installer')
}
// The baseline checkout in installer comparisons predates this data.
if (existsSync(join(root, 'vendor/skills/roots.rs'))) {
  rows.push({
    ecosystem: 'Vendored data', name: 'Vercel skills paths', version: '1.10.1',
    scope: 'native-data', include: true, license: 'MIT',
    upstream: 'https://www.npmjs.com/package/skills/v/1.10.1',
    directory: join(root, 'vendor/skills'), noticeFiles: ['LICENSE'], citeUpstream: true,
  })
}
const switchboardRevision = '0b899acb6b7c7b0d716127e1f6b162646dae7363'
const modelsDevRevision = '6844fe3e2066f5402010e808dd5398a5d82bddc4'
rows.push(
  {
    ecosystem: 'Vendored source', name: 'Switchboard', version: switchboardRevision,
    scope: 'frontend-bundled', include: true, license: 'Apache-2.0',
    upstream: 'https://github.com/ruban-24/switchboard/tree/' + switchboardRevision + '/src/core',
    directory: join(root, 'vendor/switchboard'), noticeFiles: ['LICENSE', 'NOTICE'], citeUpstream: true,
  },
  {
    ecosystem: 'Vendored data', name: 'Models.dev', version: modelsDevRevision,
    scope: 'frontend-bundled', include: true, license: 'MIT',
    upstream: 'https://github.com/anomalyco/models.dev/tree/' + modelsDevRevision,
    directory: join(root, 'docs'), noticeFiles: ['MODELS_DEV_LICENSE.txt'], citeUpstream: true,
  },
)
rows.sort((a, b) => (a.ecosystem + ' ' + key(a.name, a.version)).localeCompare(b.ecosystem + ' ' + key(b.name, b.version), 'en'))
const mpl = rows.filter(row => row.ecosystem === 'Cargo' && row.license === 'MPL-2.0')
const archive = row => `https://static.crates.io/crates/${row.name}/${row.name}-${row.version}.crate`
const hash = data => createHash('sha256').update(data).digest('hex')
if (values['verify-mpl']) {
  const blocks = readFileSync(join(root, 'src-tauri/Cargo.lock'), 'utf8').replaceAll('\r\n', '\n').split('[[package]]')
  await Promise.all(mpl.map(async row => {
    const block = blocks.find(text => text.includes(`name = "${row.name}"\n`) && text.includes(`version = "${row.version}"\n`))
    const expected = block?.match(/checksum = "([0-9a-f]{64})"/)?.[1]
    const response = await fetch(archive(row), { signal: AbortSignal.timeout(15_000) })
    if (!response.ok || !expected || hash(Buffer.from(await response.arrayBuffer())) !== expected) {
      throw new Error('MPL source archive differs from Cargo.lock: ' + row.name)
    }
    process.stderr.write(`Verified MPL source archive ${key(row.name, row.version)}\n`)
  }))
}

const quote = cell => '"' + String(cell ?? '').replaceAll('"', '""') + '"'
console.log('ecosystem,package,version,distribution_scope,reviewed_license,upstream,exact_mpl_source')
for (const row of rows) {
  console.log([
    row.ecosystem, row.name, row.version, row.scope, row.license || 'REVIEW', row.upstream,
    row.ecosystem === 'Cargo' && row.license === 'MPL-2.0' ? archive(row) : '',
  ].map(quote).join(','))
}

if (values.notices) {
  const read = path => readFileSync(path, 'utf8')
  const names = /^(?:LICENSE|LICENCE|COPYING|NOTICE|COPYRIGHT)(?:[._-][\w.-]+)?$/i
  const texts = new Map()
  const index = []
  const reviewed = rows.filter(row => row.include)
  const sqlite = metadata.packages.find(pkg => pkg.name === 'libsqlite3-sys'
    && reviewed.some(row => row.ecosystem === 'Cargo' && row.name === pkg.name && row.version === pkg.version)
    && metadata.resolve.nodes.find(node => node.id === pkg.id)?.features.includes('bundled'))
  const sqliteVersion = sqlite && read(join(dirname(sqlite.manifest_path), 'sqlite3/sqlite3.h'))
    .match(/^#define SQLITE_VERSION\s+"([^"]+)"/m)?.[1]
  function note(content) {
    const id = hash(content)
    if (!texts.has(id)) texts.set(id, { number: texts.size + 1, content })
    return 'Text ' + texts.get(id).number
  }
  const noticeRows = await Promise.all(reviewed.map(async row => {
    if (row.entries) return row.entries
    if (!row.license) throw new Error('Missing license metadata: ' + key(row.name, row.version))
    if (row.noticeFiles) return row.noticeFiles.map(name => [name, read(join(row.directory, name))])
    const files = readdirSync(row.directory, { withFileTypes: true })
      .filter(entry => entry.isFile() && names.test(entry.name))
      .map(entry => entry.name)
    if (row.licenseFile && !files.includes(row.licenseFile)) files.push(row.licenseFile)
    const local = files.sort().map(name => [name, read(join(row.directory, name))])
    if (local.length) return local
    // These exact crates omit a checkout-root license. Resolve the published source commit.
    const fallback = new Map([
      ['https://github.com/madsmtm/objc2', 'LICENSE.md'],
      ['https://github.com/OpenByteDev/dlopen2', 'LICENSE'],
      ['https://github.com/wravery/webview2-rs', 'LICENSE'],
      ['https://github.com/dropbox/rust-alloc-no-stdlib', 'LICENSE'],
    ]).get(row.repository)
    if (!fallback) throw new Error('Missing license text: ' + key(row.name, row.version))
    const sha = readJson(join(row.directory, '.cargo_vcs_info.json')).git.sha1
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Missing source commit: ' + row.name)
    const url = row.repository.replace('github.com', 'raw.githubusercontent.com') + '/' + sha + '/' + fallback
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (!response.ok) throw new Error('Unavailable upstream license: ' + url)
    return [[url, await response.text()]]
  }))
  for (const [i, row] of reviewed.entries()) {
    index.push(`${row.name} ${row.version} [${row.ecosystem}, ${row.scope}] — ${row.license}`)
    if (row.citeUpstream) index.push('  Upstream — ' + row.upstream)
    for (const [name, content] of noticeRows[i]) index.push('  ' + note(content) + ' — ' + name)
  }
  const sysroot = run('rustc', ['--print', 'sysroot']).trim()
  const rustDocs = join(sysroot, 'share/doc/rust')
  const rustReport = 'RUST_STANDARD_LIBRARY_NOTICES.html'
  const outfile = resolve(values.notices)
  const rustVersion = run('rustc', ['--version']).trim()
  const rustLicenses = ['Apache-2.0.txt', 'MIT.txt', 'Unicode-3.0.txt', 'LLVM-exception.txt', 'NCSA.txt']
  index.push('', rustVersion + ' — See ' + rustReport + ' for Rust Standard Library attributions.')
  for (const name of rustLicenses) index.push('  ' + note(read(join(rustDocs, 'licenses', name))) + ' — ' + name)
  copyFileSync(join(rustDocs, 'COPYRIGHT-library.html'), join(dirname(outfile), rustReport))
  writeFileSync(outfile, [
    'Universal Agent Canvas — Third-party notices', '',
    'This index also includes Rust runtime candidates conservatively. Each numbered section reproduces an upstream notice or license.',
    ...(sqliteVersion ? [`SQLite ${sqliteVersion} is dedicated to the public domain. https://www.sqlite.org/copyright.html`] : []), '',
    'MPL 2.0 source for the exact locked versions (the macOS linkage review is documented separately).',
    ...mpl.map(row => '  ' + key(row.name, row.version) + ' — ' + archive(row)), '',
    ...index, '',
    ...[...texts.values()].flatMap(({ number, content }) => [`--- Text ${number} ---`, content, '']),
  ].join('\n'))
}
