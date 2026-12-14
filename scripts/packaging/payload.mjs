import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// Tauri CLI 2.13.1 stamps one bundle-type value before packaging and restores the compiler
// output afterwards. Reproduce exactly that change in memory for unsigned previews.
// See https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.13.1/crates/tauri-bundler/src/bundle.rs
export function verifyPayload(bytes, format, compilerDigest) {
  assert.ok(['deb', 'msi', 'nsis'].includes(format), 'Unknown package format')
  const code = format === 'nsis' ? 'NSS' : format.toUpperCase()
  const marker = Buffer.from('__TAURI_BUNDLE_TYPE_VAR_' + code)
  const unknown = Buffer.from('__TAURI_BUNDLE_TYPE_VAR_UNK')
  const offset = bytes.indexOf(marker)
  assert.ok(offset >= 0 && bytes.lastIndexOf(marker) === offset, 'Expected one bundle marker')
  const unpacked = Buffer.from(bytes)
  unknown.copy(unpacked, offset)
  assert.equal(digest(unpacked), compilerDigest, 'Installed program differs from the expected build')
  return { sha256: digest(bytes), stamp: format, compilerDigest }
}

// Use a trusted build record from the repository. Read the selected files without
// starting either executable or using any paths supplied by the archive.
export function verifyNsis(report, installer, folder) {
  assert.equal(report.cli, 'tauri-cli 2.13.1')
  assert.equal(report.target, 'x86_64-pc-windows-gnullvm')
  assert.equal(report.bundleStamp, 'NSS')
  assert.equal(digest(readFileSync(installer)), report.files['candidate.exe'], 'Unexpected installer')
  const program = readFileSync(resolve(folder, 'universal-agent-canvas.exe'))
  const proof = verifyPayload(program, 'nsis', report.candidateExe)
  assert.equal(proof.sha256, report.extractedExe)
  for (const file of ['WebView2Loader.dll', 'RUST_STANDARD_LIBRARY_NOTICES.html', 'THIRD_PARTY_NOTICES.txt']) {
    const expected = file === 'WebView2Loader.dll' ? report.loader : report.files[file]
    assert.equal(digest(readFileSync(resolve(folder, file))), expected, 'Unexpected ' + file)
  }
  return proof
}

if (process.argv[2] === '--nsis' && process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assert.equal(process.argv.length, 6, 'Expected --nsis MANIFEST INSTALLER PAYLOAD_DIRECTORY')
  const [, , , manifest, installer, folder] = process.argv
  console.log(JSON.stringify(verifyNsis(JSON.parse(readFileSync(manifest, 'utf8')), installer, folder)))
} else if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [label, file] = process.argv.slice(2)
  assert.ok(label === 'candidate' || label === 'baseline')
  const report = JSON.parse(readFileSync('package-output/manifest.json','utf8'))
  assert.equal(report.cli, 'tauri-cli 2.13.1')
  const format = process.platform === 'win32' ? 'msi' : 'deb'
  console.log(JSON.stringify(verifyPayload(readFileSync(file), format, report[label + 'Exe'])))
}
