import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {verifyPayload, verifyNsis} from '../scripts/packaging/payload.mjs'

const data = kind => Buffer.from('fixture\0__TAURI_BUNDLE_TYPE_VAR_' + kind + '\0payload')
const hash = createHash('sha256').update(data('UNK')).digest('hex')
for (const format of ['msi','deb','nsis']) {
  test('validate a single ' + format + ' stamp without overlooking any other change', () => {
    const bytes = data(format === 'nsis' ? 'NSS' : format.toUpperCase())
    const copy = Buffer.from(bytes)
    const proof = verifyPayload(bytes, format, hash)
    assert.equal(proof.sha256, createHash('sha256').update(copy).digest('hex'))
    assert.deepEqual(bytes,copy)
    assert.throws(() => verifyPayload(data('UNK'), format, hash))
    assert.throws(() => verifyPayload(data(format === 'msi' ? 'DEB' : 'MSI'), format, hash))
    assert.throws(() => verifyPayload(Buffer.concat([bytes,bytes]), format, hash))
    bytes[bytes.length - 1] ^= 1
    assert.throws(() => verifyPayload(bytes, format, hash))
  })
}

test('NSIS inventory binds the setup, payload, loader and notices to the same build', t => {
  const folder = mkdtempSync(join(tmpdir(), 'canvas-nsis-'))
  t.after(() => rmSync(folder, {recursive: true, force: true}))
  const files = {}
  for (const name of ['candidate.exe', 'universal-agent-canvas.exe', 'WebView2Loader.dll',
    'THIRD_PARTY_NOTICES.txt', 'RUST_STANDARD_LIBRARY_NOTICES.html']) {
    const bytes = name === 'universal-agent-canvas.exe' ? data('NSS') : Buffer.from(name)
    writeFileSync(join(folder, name), bytes)
    files[name] = createHash('sha256').update(bytes).digest('hex')
  }
  const report = {cli: 'tauri-cli 2.13.1', target: 'x86_64-pc-windows-gnullvm', bundleStamp: 'NSS',
    files, candidateExe: hash, extractedExe: files['universal-agent-canvas.exe'], loader: files['WebView2Loader.dll']}
  const verify = () => verifyNsis(report, join(folder, 'candidate.exe'), folder)
  assert.equal(verify().sha256, report.extractedExe)
  for (const name of ['candidate.exe', 'THIRD_PARTY_NOTICES.txt', 'RUST_STANDARD_LIBRARY_NOTICES.html']) {
    const good = files[name]
    files[name] = files['WebView2Loader.dll']
    assert.throws(verify)
    files[name] = good
  }
  writeFileSync(join(folder, 'WebView2Loader.dll'), 'wrong loader')
  assert.throws(verify, /WebView2Loader/)
})
