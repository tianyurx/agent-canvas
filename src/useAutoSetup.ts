import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { detect } from './runtimeBridge'
import { examples, type ExtensionsData } from './extensions'
import { demoInventory, type Inventory } from './schedules'
import { summarizeExtensions, summarizeSchedules, taskProviders } from './setupSummary'
import { setSnapshot } from './routing'
import { validMarker } from './accountSelection'
import { accountPool } from './accountPool'
import { profiles } from './profileData'
import type { Agent } from './types'

const native = isTauri()
export const setupPreview = !native && location.hash === '#setup'
const preference = 'canvas.auto-setup.v1'
const welcomeKey = 'canvas.setup-welcome.v1'
export const welcomePreview = !native && location.hash === '#welcome'
const interval = 5 * 60_000
const clients = ['codex', 'claude'] as const
export type Client = typeof clients[number]
type Status = 'signed-in' | 'signed-out' | 'unknown'
type Method = 'account' | 'api-key' | 'subscription' | 'unknown'
type Auth = {identity?:string; state: Status; method: Method; at: number}
type Options = 'on' | 'without-sessions' | 'off' | 'off-without-sessions'
const isOn = (mode:Options) => mode === 'on' || mode === 'without-sessions'

function remembered(): {mode:Options; welcome:boolean; warning:string} {
  if (!native) return {mode:setupPreview || welcomePreview ? 'on' : 'off', welcome:welcomePreview, warning:''}
  try {
    // Older versions removed the key on opt-out. Only a missing key defaults on.
    const mode = localStorage.getItem(preference) ?? 'on'
    if (mode === 'on' || mode === 'without-sessions' || mode === 'off' || mode === 'off-without-sessions') {
      return {mode, welcome:isOn(mode) && localStorage.getItem(welcomeKey)!=='seen', warning:''}
    }
  } catch { /* Never start recurring probes on a failed preference read. */ }
  return {mode:'off', welcome:false, warning:'Could not read the automatic setup preference. Checks are off.'}
}

export function useSetupPreference(defaultLocal: boolean) {
  const [initial] = useState(remembered)
  const [mode, setMode] = useState(initial.mode)
  const [manual, setManual] = useState<boolean | null>(
    mode === 'without-sessions' || mode === 'off-without-sessions' ? false : null)
  const [warning, warn] = useState(initial.warning)
  const [welcome, showWelcome] = useState(initial.welcome)
  const enabled = isOn(mode)
  useEffect(() => {
    if (!native || !welcome) return
    function seen() {
      if (document.hidden) return
      try { localStorage.setItem(welcomeKey, 'seen') } catch { /* Repeat the hint if storage is unavailable. */ }
      document.removeEventListener('visibilitychange', seen)
    }
    document.addEventListener('visibilitychange', seen)
    seen()
    return () => document.removeEventListener('visibilitychange', seen)
  },[welcome])
  function save(next: Options) {
    setMode(next)
    if (!native) return
    try {
      localStorage.setItem(preference, next)
      if (localStorage.getItem(preference) !== next) throw Error()
      warn('')
    } catch { warn('This change applies to this window only. Check your preference after restarting.') }
  }
  return {
    enabled, warning, welcome, dismissWelcome:()=>showWelcome(false),
    local: enabled ? mode === 'on' : manual ?? defaultLocal,
    setLocal(value: boolean) {
      setManual(value)
      if (enabled) save(value ? 'on' : 'without-sessions')
      else if (mode === 'off-without-sessions' && value) save('off')
    },
    toggle() {
      showWelcome(false)
      if (enabled) save(manual === false ? 'off-without-sessions' : 'off')
      else save(manual === false ? 'without-sessions' : 'on')
    },
    restoreLocal: manual ?? defaultLocal,
  }
}

const unavailable = (): Auth => ({state:'unknown', method:'unknown', at:Date.now()})
export async function checkConnector(harness: Client, demo: Set<Client>): Promise<Auth> {
  if (!native) return demo.has(harness)
    ? {state:'signed-in', method:'account', at:Date.now()} : {...unavailable(), state:'signed-out'}
  try {
    const auth = await invoke<Auth>('connector_status', {harness})
    if (auth.state === 'signed-out') return {...unavailable(), state:'signed-out'}
    if (auth.state === 'signed-in') {
      const method = (['account','api-key','subscription'] as const).find(key => key === auth.method)
      if(!validMarker(auth.identity,method))return unavailable()
      return {state:'signed-in', method:method ?? 'unknown', at:Date.now(),identity:auth.identity}
    }
  } catch { /* Provider errors and account data never belong in the view. */ }
  return unavailable()
}

async function inspect(demo: Set<Client>, active: () => boolean) {
  const [connections, schedules, extensions, tags] = await Promise.all([
    detect().then(async found => {
      if (!active()) return null
      const installed = found.filter(item => item.installed && item.supported).map(item => item.id)
      const auth: Partial<Record<Client, Auth>> = {}
      await Promise.all(clients.map(async id => {
        if (installed.includes(id)) auth[id] = await checkConnector(id, demo)
      }))
      return { installed, auth }
    }).catch(() => null),
    (native ? invoke<Inventory>('schedule_inventory') : Promise.resolve(demoInventory(Date.now(),true)))
      .then(data => summarizeSchedules(data, Date.now())).catch(() => null),
    (native ? invoke<ExtensionsData>('extension_inventory') : Promise.resolve(examples()))
      .then(summarizeExtensions).catch(() => null),
    (native ? invoke<string[]>('ollama_models') : Promise.resolve(['demo-model:latest']))
      .then(rows => rows.filter(tag => typeof tag === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/.test(tag)))
      .catch(() => null),
  ])
  return {connections, schedules, extensions, tags, at:Date.now()}
}
type Report = Awaited<ReturnType<typeof inspect>>

export function useAutoSetup(enabled: boolean, agents: Agent[], scanned: boolean) {
  const [report, setReport] = useState<Report | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = useRef<() => void>(() => {})
  const demo = useRef(new Set<Client>(['codex']))
  const providers = taskProviders(agents)
  const key = providers.slice().sort().join(',')
  const observed = useRef<string | null>(null)

  useEffect(() => {
    if (!enabled) {
      setBusy(false)
      setReport(null)
      return
    }
    let active = true, running = false, queued = false, last = 0
    async function run(force = false) {
      if (!active || (!force && (document.hidden || Date.now() - last < interval))) return
      if (running) { if (force) queued = true; return }
      running = true
      setBusy(true)
      const initial=accountPool.read().rows.find(r=>r.harness==='claude'&&r.profile==='default')
      const result = await inspect(demo.current, () => active)
      if (!active) return
      // Keep default-only installations on the light status check. Additional
      // profiles require opt-in and a visible window for recurring probes.
      const canCheck=()=>active && native && !document.hidden && profiles.read().data.priority!=='local'
      if(canCheck()){
        const enabledProviders=new Set(accountPool.read().rows.filter(r=>r.auto&&r.profile!=='default').map(r=>r.harness))
        if(enabledProviders.size)await accountPool.checkAll(r=>canCheck()&&r.auto&&enabledProviders.has(r.harness)&&
          !!result.connections?.installed.includes(r.harness))
      }
      if(!active)return
      const claude=result.connections?.auth.claude
      if(claude&&initial&&(claude.identity||initial.identity)&&accountPool.read().rows.includes(initial)){
        accountPool.observe('claude',{...claude,info:null},claude.at)
      }
      running = false
      if (queued) { queued = false; void run(true); return }
      last = result.at
      if (result.connections?.auth.codex?.state === 'signed-out') setSnapshot(null)
      setReport(result)
      setBusy(false)
    }
    const tick = () => void run()
    refresh.current = () => void run(true)
    // Avoid starting a probe in a discarded React Strict Mode mount.
    void Promise.resolve().then(tick)
    const timer = window.setInterval(tick, 30_000)
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      active = false
      refresh.current = () => {}
      window.clearInterval(timer)
      window.removeEventListener('focus', tick)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [enabled])

  useEffect(() => {
    // The initial task scan and client inventory race on first launch. The
    // first snapshot establishes the baseline, even when it arrives second.
    if (!scanned) return
    const previous = new Set((observed.current ?? key).split(','))
    observed.current = key
    if (enabled && !document.hidden && !busy && report && key.split(',').some(id => id && !previous.has(id))) {
      refresh.current()
    }
  }, [key, enabled, busy, report, scanned])

  const result = enabled ? report : null
  const needed = [...new Set([...providers, ...(result?.schedules?.providers ?? [])])]
  const auth = result?.connections?.auth
  const missing = clients.filter(id => needed.includes(id) && auth?.[id]?.state === 'signed-out')
  const ready = clients.find(id => auth?.[id]?.state === 'signed-in')
  const localTag = result?.connections?.installed.includes('ollama') ? result.tags?.[0] : undefined
  const preset = ready ? {id:ready, model:''} : localTag ? {id:'ollama', model:localTag} : null
  return {
    enabled, busy, result, needed, missing, preset,
    refresh: () => refresh.current(),
    accountChecked(id: Client, state: Status) {
      if (!native && state === 'signed-in') demo.current.add(id)
      if (enabled) refresh.current()
    },
  }
}
export type SetupChecks = ReturnType<typeof useAutoSetup>
