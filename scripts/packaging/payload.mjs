import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// Tauri CLI 2.13.1 stamps one bundle-type value before packaging and restores the compiler
// output afterwards. Reproduce exactly that change in memory for the unsigned 0.9 previews.
// See https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.13.1/crates/tauri-bundler/src/bundle.rs
export function verifyPayload(bytes, format, compilerDigest) {
  assert.ok(format === 'deb' || format === 'msi', 'Unknown package format')
  const marker = Buffer.from('__TAURI_BUNDLE_TYPE_VAR_' + format.toUpperCase())
  const unknown = Buffer.from('__TAURI_BUNDLE_TYPE_VAR_UNK')
  const offset = bytes.indexOf(marker)
  assert.ok(offset >= 0 && bytes.lastIndexOf(marker) === offset, 'Expected one bundle marker')
  const unpacked = Buffer.from(bytes)
  unknown.copy(unpacked, offset)
  assert.equal(digest(unpacked), compilerDigest, 'Installed program differs from the expected build')
  return { sha256: digest(bytes), stamp: format, compilerDigest }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [label, file] = process.argv.slice(2)
  assert.ok(label === 'candidate' || label === 'baseline')
  const report = JSON.parse(readFileSync('package-output/manifest.json','utf8'))
  assert.equal(report.cli, 'tauri-cli 2.13.1')
  const format = process.platform === 'win32' ? 'msi' : 'deb'
  console.log(JSON.stringify(verifyPayload(readFileSync(file), format, report[label + 'Exe'])))
}
