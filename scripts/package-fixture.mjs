// Package diagnostics use a disposable home containing only synthetic session data.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const manifestName = 'fixture.json'
const appId = 'dev.tianyurx.agentcanvas'
const claudeId = '11111111-1111-4111-8111-111111111111'
const codexId = '22222222-2222-4222-8222-222222222222'
const hash = contents => createHash('sha256').update(contents).digest('hex')
const lines = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n'

function layout() {
  const appData = process.platform === 'darwin' ? 'Library/Application Support'
    : process.platform === 'win32' ? 'AppData/Local' : '.local/share'
  const workspace = process.platform === 'win32' ? 'C:\\canvas-fixture\\project' : '/canvas-fixture/project'
  const fixtureFiles = {
    '.claude/settings.json': '{}\n',
    '.codex/config.toml': '# Synthetic package fixture configuration\n',
    [`.claude/projects/-canvas-fixture-project/${claudeId}.jsonl`]: lines([
      { type: 'user', message: { role: 'user', content: 'Synthetic Claude package check' } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Synthetic Claude fixture reply' }] } },
    ]),
    [`.codex/sessions/2026/12/13/rollout-${codexId}.jsonl`]: lines([
      { type: 'session_meta', payload: { id: codexId, cwd: workspace } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Synthetic Codex package check' }] } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Synthetic Codex fixture reply' }] } },
    ]),
    [`${appData}/${appId}/package-canary.json`]: '{"synthetic":true,"purpose":"package lifecycle"}\n',
  }
  const dirs = new Map([['', new Set()]])
  const files = new Map()

  function addPath(path, contents) {
    const parts = path.split('/')
    let parent = ''
    for (const [index, part] of parts.entries()) {
      dirs.get(parent).add(part)
      parent = parent ? `${parent}/${part}` : part
      if (index < parts.length - 1 || contents === undefined) {
        if (!dirs.has(parent)) dirs.set(parent, new Set())
      }
    }
    if (contents !== undefined) files.set(path, Buffer.from(contents))
  }

  for (const dir of ['.config', '.local/share', '.local/state', '.cache', '.runtime', 'tmp']) addPath(dir)
  if (process.platform === 'win32') addPath('AppData/Roaming')
  for (const [path, contents] of Object.entries(fixtureFiles)) addPath(path, contents)

  const manifest = JSON.stringify({
    version: 1, platform: process.platform,
    files: Object.fromEntries([...files].map(([path, bytes]) => [path, hash(bytes)])),
  }, null, 2) + '\n'
  return { dirs, files, manifest }
}

function requireEntries(path, children, label) {
  if (!lstatSync(path).isDirectory()) throw Error(`Fixture directory is invalid: ${label}`)
  if (JSON.stringify(readdirSync(path).sort()) !== JSON.stringify([...children].sort())) {
    throw Error(`Fixture directory entries changed: ${label}`)
  }
}

function requireFile(path, expected, label) {
  const info = lstatSync(path)
  if (!info.isFile() || info.nlink !== 1 || info.size !== Buffer.byteLength(expected)
    || hash(readFileSync(path)) !== hash(expected)) throw Error(`Fixture file changed: ${label}`)
}

export function seedFixture(directory) {
  const root = resolve(directory)
  const { dirs, files, manifest } = layout()
  mkdirSync(root, { mode: 0o700 })
  const home = join(root, 'home')
  for (const path of dirs.keys()) mkdirSync(join(home, path), { mode: 0o700 })
  for (const [path, contents] of files) writeFileSync(join(home, path), contents, { flag: 'wx', mode: 0o600 })
  writeFileSync(join(root, manifestName), manifest, { flag: 'wx', mode: 0o600 })
  return { ok: true, fixtures_seeded: true }
}

export function verifyFixture(directory) {
  const root = resolve(directory)
  const home = join(root, 'home')
  const { dirs, files, manifest } = layout()
  requireEntries(root, ['home', manifestName], '.')
  requireFile(join(root, manifestName), manifest, manifestName)
  for (const [path, children] of dirs) requireEntries(join(home, path), children, path || 'home')
  for (const [path, contents] of files) requireFile(join(home, path), contents, path)
  return { ok: true, fixtures_unchanged: true }
}

function isolatedEnvironment(home) {
  const tmp = join(home, 'tmp')
  const env = {
    HOME: home, USERPROFILE: home, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'),
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_STATE_HOME: join(home, '.local', 'state'), XDG_CACHE_HOME: join(home, '.cache'),
    XDG_RUNTIME_DIR: join(home, '.runtime'), TMPDIR: tmp, TMP: tmp, TEMP: tmp, PATH: tmp,
  }
  if (process.platform === 'win32') {
    const drive = parse(home).root
    env.HOMEDRIVE = drive.endsWith('\\') ? drive.slice(0, -1) : drive
    env.HOMEPATH = home.slice(drive.length - 1)
    env.APPDATA = join(home, 'AppData', 'Roaming')
    env.LOCALAPPDATA = join(home, 'AppData', 'Local')
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  }
  return env
}

export function checkFixture(directory, absoluteExecutable, run = spawnSync) {
  verifyFixture(directory)
  if (!isAbsolute(absoluteExecutable)) throw Error('Pass an absolute installed executable path.')
  const root = realpathSync(directory)
  const executable = realpathSync(absoluteExecutable)
  const location = relative(root, executable)
  if (!location || (!isAbsolute(location) && location !== '..' && !location.startsWith(`..${sep}`))) {
    throw Error('The installed executable must be outside the fixture directory.')
  }
  if (!lstatSync(executable).isFile()) throw Error('The installed executable path must name a file.')
  accessSync(executable, process.platform === 'win32' ? constants.F_OK : constants.X_OK)

  const home = join(root, 'home')
  let result
  try {
    result = run(executable, ['--check'], {
      cwd: home, env: isolatedEnvironment(home), encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 45_000, maxBuffer: 128 * 1024,
    })
  } finally {
    verifyFixture(root)
  }
  if (result.error || result.status !== 0) throw Error('The installed executable did not complete --check.')
  let report
  try {
    report = JSON.parse(result.stdout)
  } catch {
    throw Error('The installed executable did not return a JSON diagnostic report.')
  }
  if (report?.standalone !== 2 || report.nonempty_details !== 2) {
    throw Error('Expected two standalone sessions and two nonempty details from the installed executable.')
  }
  return { ok: true, fixtures_unchanged: true, standalone: 2, nonempty_details: 2 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [action, directory, executable, ...extra] = process.argv.slice(2)
  if (!directory || extra.length || !((action === 'check' && executable)
    || (['seed', 'verify'].includes(action) && executable === undefined))) {
    console.error('Usage: node scripts/package-fixture.mjs seed|verify <directory> or check <directory> <absolute-installed-executable>')
    process.exitCode = 2
  } else {
    try {
      const report = action === 'seed' ? seedFixture(directory)
        : action === 'verify' ? verifyFixture(directory) : checkFixture(directory, executable)
      console.log(JSON.stringify(report))
    } catch (error) {
      console.error(error.message)
      process.exitCode = 1
    }
  }
}
