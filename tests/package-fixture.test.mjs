import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkFixture, seedFixture, verifyFixture } from '../scripts/package-fixture.mjs'

const script = fileURLToPath(new URL('../scripts/package-fixture.mjs', import.meta.url))

function fixture(t) {
  const parent = mkdtempSync(join(realpathSync(tmpdir()), 'canvas-package-fixture-test-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  return join(parent, 'fixture with spaces')
}

test('seed and verify create exact synthetic files without overwriting an existing directory', t => {
  const directory = fixture(t)
  const seeded = spawnSync(process.execPath, [script, 'seed', directory], { encoding: 'utf8' })
  assert.equal(seeded.status, 0, seeded.stderr)
  assert.deepEqual(JSON.parse(seeded.stdout), { ok: true, fixtures_seeded: true })

  const manifest = JSON.parse(readFileSync(join(directory, 'fixture.json'), 'utf8'))
  assert.equal(manifest.platform, process.platform)
  assert.equal(Object.keys(manifest.files).filter(path => path.endsWith('.jsonl')).length, 2)
  assert.ok(Object.keys(manifest.files).includes('.codex/config.toml'))
  assert.ok(Object.keys(manifest.files).includes('.claude/settings.json'))
  assert.ok(Object.keys(manifest.files).some(path => path.endsWith('/dev.tianyurx.agentcanvas/package-canary.json')))
  const verified = spawnSync(process.execPath, [script, 'verify', directory], { encoding: 'utf8' })
  assert.equal(verified.status, 0, verified.stderr)
  assert.deepEqual(JSON.parse(verified.stdout), { ok: true, fixtures_unchanged: true })
  assert.throws(() => seedFixture(directory), { code: 'EEXIST' })
  assert.equal(verifyFixture(directory).fixtures_unchanged, true)

  const existing = join(directory, '..', 'existing')
  mkdirSync(existing)
  writeFileSync(join(existing, 'keep'), 'existing contents')
  assert.throws(() => seedFixture(existing), { code: 'EEXIST' })
  assert.throws(() => verifyFixture(existing), /directory entries changed/)
  assert.equal(readFileSync(join(existing, 'keep'), 'utf8'), 'existing contents')
})

test('verify detects changed bytes, unexpected entries and a modified manifest', t => {
  const directory = fixture(t)
  seedFixture(directory)
  const settings = join(directory, 'home', '.claude', 'settings.json')
  const expected = readFileSync(settings)
  writeFileSync(settings, '[]\n')
  assert.throws(() => verifyFixture(directory), /Fixture file changed: .claude\/settings\.json/)
  writeFileSync(settings, expected)

  const unexpected = join(directory, 'home', 'tmp', 'unexpected')
  writeFileSync(unexpected, 'unexpected file')
  assert.throws(() => verifyFixture(directory), /Fixture directory entries changed: tmp/)
  rmSync(unexpected)
  const manifestPath = join(directory, 'fixture.json')
  writeFileSync(manifestPath, readFileSync(manifestPath, 'utf8').replace('"version": 1', '"version": 2'))
  assert.throws(() => verifyFixture(directory), /Fixture file changed: fixture\.json/)
})

test('check invokes only the absolute executable diagnostic with an isolated environment', t => {
  const directory = fixture(t)
  seedFixture(directory)
  const report = { standalone: 2, nonempty_details: 2 }
  let calls = 0
  assert.deepEqual(checkFixture(directory, process.execPath, (exe, args, options) => {
    calls++
    assert.equal(exe, realpathSync(process.execPath))
    assert.deepEqual(args, ['--check'])
    const home = join(realpathSync(directory), 'home')
    assert.equal(options.cwd, home)
    assert.equal(options.env.HOME, home)
    assert.equal(options.env.USERPROFILE, home)
    assert.equal(options.env.CODEX_HOME, join(home, '.codex'))
    assert.equal(options.env.CLAUDE_CONFIG_DIR, join(home, '.claude'))
    assert.equal(options.env.PATH, join(home, 'tmp'))
    assert.equal(options.env.OPENAI_API_KEY, undefined)
    assert.equal(options.env.ANTHROPIC_API_KEY, undefined)
    assert.equal(options.env.HTTPS_PROXY, undefined)
    if (process.platform === 'win32') assert.equal(options.env.LOCALAPPDATA, join(home, 'AppData', 'Local'))
    assert.equal(options.timeout, 45_000)
    assert.deepEqual(options.stdio, ['ignore', 'pipe', 'pipe'])
    return { status: 0, stdout: JSON.stringify(report) }
  }), { ok: true, fixtures_unchanged: true, standalone: 2, nonempty_details: 2 })
  assert.equal(calls, 1)
})

test('check rejects bad diagnostic reports and still verifies files if execution fails', t => {
  const directory = fixture(t)
  seedFixture(directory)
  const run = () => { throw Error('must not run') }
  assert.throws(() => checkFixture(directory, 'relative-executable', run), /absolute installed executable/)
  assert.throws(() => checkFixture(directory, join(directory, 'fixture.json'), run), /outside the fixture/)
  assert.throws(() => checkFixture(directory, process.execPath, () => ({ status: 0, stdout: 'bad JSON' })), /JSON diagnostic report/)
  assert.throws(() => checkFixture(directory, process.execPath, () => ({ status: 0, stdout: '{"standalone":2,"nonempty_details":1}' })), /two nonempty details/)
  assert.throws(() => checkFixture(directory, process.execPath, () => ({ status: 1, stderr: 'private' })), /did not complete --check/)
  assert.throws(() => checkFixture(directory, process.execPath, (_exe, _args, options) => {
    writeFileSync(join(options.cwd, 'tmp', 'unexpected'), 'unexpected file')
    return { status: 1 }
  }), /Fixture directory entries changed: tmp/)
})
