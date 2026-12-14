import assert from 'node:assert/strict'

// Old installers predate the last-window receipt. Preserve their diagnostics
// for the upgrade comparison without counting them as clean candidate exits.
export function checkPortableExit(result, { baseline = false, windows = false } = {}) {
  if (result.error) throw result.error
  assert.equal(result.signal, null, 'WebView probe was terminated')
  assert.equal(result.status, 0, 'WebView probe returned a failure status')
  const output = result.stdout.trim().split(/\r?\n/)
  assert.equal(output.at(-1), 'Portable WebView passed', 'Missing UI result')
  const diagnostics = result.stderr ?? ''
  const warnings = diagnostics.match(/failed to unregister class\s+Chrome_WidgetWin_\d+\b[^\r\n]*/gi) ?? []
  if (baseline) return { verified: false, warnings: warnings.length }
  assert.deepEqual(output, ['Portable last window closed', 'Portable WebView passed'],
    'Missing or ambiguous last-window close receipt')
  if (windows) {
    assert.equal(typeof result.stderr, 'string', 'Missing Windows diagnostics')
    const events = diagnostics.split(/\r?\n/).filter(line => line.startsWith('Portable close event='))
    assert.deepEqual(events, ['Checked','Closing','Destroyed','LastWindow','Exited'].map(
      step => 'Portable close event=' + step + ' ordered=true'), 'Incomplete Windows close sequence')
    assert.equal(warnings.length, 0, 'Windows reported a Chromium window class still registered on exit')
  }
  return { verified: true, warnings: warnings.length }
}
