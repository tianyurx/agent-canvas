import { useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import type { Revision } from './agentFilesApi'
import { newIdentifier } from './identifier'

const native = isTauri()
export const supportsHistory = !native || /Macintosh|Mac OS/.test(navigator.userAgent)
export const watchLimit = 8
export type Snapshot = { revision: string; exists: boolean; history: Revision[] }
type Watch = { file?: Snapshot; issue?: string; loading?: boolean }
const listeners = new Set<() => void>()
let watches = new Map<string, Watch>()
const timers = new Map<string, number>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function useCodeWatches() {
  return useSyncExternalStore(subscribe, () => watches)
}

function publish(address: string, value?: Watch) {
  window.clearTimeout(timers.get(address))
  timers.delete(address)
  watches = new Map(watches)
  if (value?.loading) watches.delete(address) // Start a new watch at the end of the recent list.
  if (value) watches.set(address, value)
  else watches.delete(address)
  listeners.forEach(listener => listener())
}
export function stopWatching(address: string) {
  publish(address)
}

const reason = (cause: unknown) => typeof cause === 'string' ? cause :
  cause instanceof Error ? cause.message : 'Could not verify local history.'

// Only an editor launch or a deliberate history request enrolls a path.
// Keep these paths in memory. Closing the inspector does not stop the timer.
export function watchCode(address: string) {
  if (!supportsHistory) return
  const previous = watches.get(address)
  if (!previous && watches.size >= watchLimit) stopWatching(watches.keys().next().value!)
  const entry = { file: previous?.file, loading: true }
  publish(address, entry)
  void capture(address, entry)
}

function schedule(address: string, entry: Watch) {
  if (native) timers.set(address, window.setTimeout(() => void capture(address, entry), 5000))
}

async function capture(address: string, entry: Watch) {
  try {
    const revision = entry.loading ? undefined : entry.file?.revision
    const file = native ? await invoke<Snapshot | null>('code_snapshot', { address, revision })
      : entry.file ?? example(address)
    // Discard results from a stopped watch, a newer manual check or a restore.
    if (watches.get(address) !== entry) return
    if (file === null && revision) return schedule(address, entry)
    if (!file?.revision || !file.history.length) throw Error('No Git revision was recorded.')
    const next = { file }
    publish(address, next)
    schedule(address, next)
  } catch (cause) {
    if (watches.get(address) === entry) publish(address, { issue: reason(cause) })
  }
}

function target(address: string, file: Snapshot, commit: string, allowCurrent = false) {
  const current = watches.get(address)
  const row = file.history.find(r => r.id === commit)
  if (current?.file !== file || current.loading || !row || row.kind === 'missing' || (!allowCurrent && row === file.history[0])) {
    throw Error('The file changed. Refresh history and compare again.')
  }
  return { address, revision: file.revision, commit }
}
export async function compareCode(address: string, file: Snapshot, commit: string) {
  const args = target(address, file, commit)
  return native ? invoke<string>('code_compare', args) : exampleDiff(address, file, commit)
}
export async function restoreCode(address: string, file: Snapshot, commit: string) {
  const args = target(address, file, commit)
  // Invalidate any poll already in flight. The native command verifies the
  // live file against the exact revision used for the approved comparison.
  const entry = { file }
  publish(address, entry)
  try {
    const restored = native ? await invoke<Snapshot>('code_restore', args)
      : exampleRestore(file, commit)
    if (!restored?.exists || !restored.revision || !restored.history.length) {
      throw Error('Could not verify the restored file. Check the file on disk.')
    }
    if (watches.get(address) === entry) {
      const next = { file: restored }
      publish(address, next)
      schedule(address, next)
    }
  } catch (cause) {
    if (watches.get(address) === entry) publish(address, { issue: reason(cause) })
    throw cause
  }
}

// The offline demo uses only synthetic lines. Nothing touches the filesystem.
type ExampleRevision = Revision & { line: string }
function example(address: string): Snapshot {
  const missing = address === '/demo/relay/tools/export.py'
  const css = address.endsWith('.css')
  const now = Date.now()
  const history: ExampleRevision[] = [
    { id: newIdentifier(), at: now - 60000, kind: missing ? 'missing' : 'external',
      line: missing ? '' : css ? '.canvas { gap: 16px; }' : 'export const zoom = 2' },
    { id: newIdentifier(), at: now - 600000, kind: 'baseline',
      line: missing ? 'print("Export ready")' : css ? '.canvas { gap: 8px; }' : 'export const zoom = 1' },
  ]
  return { revision: history[0].id, history, exists: !missing }
}
function exampleDiff(address: string, file: Snapshot, commit: string) {
  const rows = file.history as ExampleRevision[]
  const before = rows[0].line
  const after = rows.find(r => r.id === commit)!.line
  if (before === after) return ''
  const name = address.split('/').pop()
  return (file.exists ? '--- a/' + name : 'Create file\n--- /dev/null') + '\n+++ b/' + name +
    (file.exists ? '\n@@ -1 +1 @@\n-' + before : '\n@@ -0,0 +1 @@') + '\n+' + after + '\n'
}
function exampleRestore(file: Snapshot, commit: string): Snapshot {
  const row = file.history.find(r => r.id === commit)!
  const revision = newIdentifier()
  return { revision, exists: true, history: [{ ...row, id: revision, at: Date.now(), kind: 'restore' }, ...file.history] }
}

// Reading a forward diff never creates a restore approval. The local Git
// archive must already contain a saved copy for this exact linked file.
export async function reviewCode(address: string, file: Snapshot, commit: string) {
  const args = target(address, file, commit, true)
  if (native) return invoke<string>('code_review_diff', args)
  const rows = file.history as ExampleRevision[]
  const before = rows.find(row => row.id === commit)!.line
  const after = rows[0].line
  if (before === after) return ''
  return '--- saved\n+++ current\n-' + before + '\n' + (file.exists ? '+' + after + '\n' : '')
}
