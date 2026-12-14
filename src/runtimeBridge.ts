import { accountPool } from './accountPool'
import { invoke, isTauri } from '@tauri-apps/api/core'
import type { PlannedStart } from './taskPlanner'
import { insights } from './canvasInsights.ts'
import { makeJournal } from './forwardJournal'
import entries from './harnesses.json' with { type: 'json' }
import { makeRuntime, type Harness, type Setup, type Transport, type ProjectInvocation } from './runtime'

const native = isTauri()
const simulated = new Map<string, () => void>()
const preview: Transport = {
  turn: ({ token, prompt, harness, model }) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      simulated.delete(token)
      const text = 'Demo reply · ' + prompt
      if (harness === 'codex' || harness === 'claude') {
        resolve({ text, input: 1200, cached: 400, output: 80, cacheWrite: harness === 'claude' ? 0 : null,
          costUsd: harness === 'claude' ? 0.0038 : null, model: model || null, effort: null })
      } else resolve(text)
    }, 1000)
    simulated.set(token, () => { clearTimeout(timer); simulated.delete(token); reject({ delivery: 'stopped', message: 'Demo turn stopped.' }) })
  }),
  stop: async (_node, token) => simulated.get(token)?.(),
}
const desktop: Transport = {
  turn: request => invoke<import('./routing').Reply>('runtime_turn', { request }),
  stop: (node, token) => invoke<void>('runtime_stop', { node, token }),
}
// Delay access to localStorage until inside the journal's error boundary.
const runtime = makeRuntime(native ? desktop : preview, makeJournal(native ? {
  getItem: key => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
  removeItem: key => window.localStorage.removeItem(key),
} : null), insights, ()=>accountPool.read().rows)
let catalog: Harness[] = []
export async function detect() {
  const installed = native ? await invoke<string[]>('runtime_detect') : ['codex','claude','ollama','pi','opencode','hermes',
    'antigravity','muse','trae','copilot','desktop:antigravity','desktop:workbuddy','desktop:vscode']
  catalog = entries.map(item => ({ ...item, model: item.model as Harness['model'], installed: installed.includes(item.id),
    desktopInstalled: installed.includes('desktop:' + item.id) }))
  return catalog
}

function checkedHarness(setup:Setup) {
  const found = catalog.find(item => item.id === setup.harness)
  if (!found) throw Error('Recheck local connections before creating this agent.')
  return found
}
export function createManaged(setup: Setup, plan?:PlannedStart, source?:string) {
  return runtime.create(setup, checkedHarness(setup), plan, source)
}
export function runPlanned(setup:Setup, plan:PlannedStart, source:string, reuse?:{id:string;at:number}, project?:ProjectInvocation) {
  return runtime.runPlanned(setup, checkedHarness(setup), plan, source, reuse, project)
}
export default runtime
