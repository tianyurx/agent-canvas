import { CliInstall } from './CliInstall'
import type { SetupChecks } from './useAutoSetup'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Activity, KeyRound, LogIn, RefreshCw, Square } from 'lucide-react'
import type { Harness } from './runtime'
import { setSnapshot, getSnapshot, type RoutingInfo } from './routing'
import { AccountProfiles } from './AccountProfiles'
import { accountPool } from './accountPool'
import './accounts.css'

const providers = [
  { id: 'codex', name: 'Codex', login: 'codex login' },
  { id: 'claude', name: 'Claude Code', login: 'claude auth login' },
] as const

type Provider = typeof providers[number]['id']
type Status = 'signed-in' | 'signed-out' | 'unknown'
type Account = { status: Status; at: number | null; busy: 'check' | 'login' | 'cancel' | null; note: string }
type Action = { kind: 'check' | 'login' }
type Snapshot = RoutingInfo & { at: number }

const staleAfter = 15 * 60_000
const unchecked: Account = { status: 'unknown', at: null, busy: null, note: '' }
// Only status and timestamp survive a tab change, scoped to this window.
const recent: Record<Provider, Account> = { codex: unchecked, claude: unchecked }
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function asStatus(value: unknown): Status {
  return value === 'signed-in' || value === 'signed-out' ? value : 'unknown'
}

export function demoRouting(now: number): RoutingInfo {
  const seconds = Math.floor(now / 1000)
  return {
    models: [
      { id: 'gpt-5.4', default: true, efforts: ['low', 'medium', 'high'] },
      { id: 'gpt-5.4-mini', default: false, efforts: ['low', 'medium', 'high'] },
    ],
    windows: [
      { usedPercent: 24, durationMins: 300, resetsAt: seconds + 95 * 60 },
      { usedPercent: 56, durationMins: 10080, resetsAt: seconds + 3 * 24 * 60 * 60 },
    ],
  }
}

function Timestamp({ millis }: { millis: number }) {
  const date = new Date(millis)
  if (!Number.isFinite(date.getTime())) return <>Time unavailable</>
  return <time dateTime={date.toISOString()}>{dateFormat.format(date)}</time>
}

function windowLabel(minutes: number | null) {
  if (!minutes) return 'Usage window'
  if (minutes % 1440 === 0) return `${minutes / 1440}-day window`
  if (minutes % 60 === 0) return `${minutes / 60}-hour window`
  return `${minutes}-minute window`
}

export function Accounts({ preview, harnesses, setup, openSetup, detected }: { detected:boolean; openSetup:()=>void; setup:SetupChecks; preview: boolean; harnesses: Harness[] }) {
  const [manual, setAccounts] = useState<Record<Provider, Account>>(() => ({ ...recent }))
  const actions = useRef(new Map<Provider, Action>())
  const readTask = useRef<symbol | null>(null)
  const snapshotVersion = useRef(0)
  const [catalog, setVisibleSnapshot] = useState<Snapshot | null>(getSnapshot)
  const [reading, setReading] = useState(false)
  const [readError, setReadError] = useState('')
  const [, setNow] = useState(() => Date.now())
  const now = Date.now()
  const pool = useSyncExternalStore(accountPool.subscribe, accountPool.read)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000)
    const pending = actions.current
    return () => {
      window.clearInterval(timer)
      if (!preview) {
        for (const [harness, action] of pending) {
          if (action.kind === 'login') void invoke('provider_cancel', { harness }).catch(() => {})
        }
      }
      pending.clear()
      readTask.current = null
    }
  }, [preview])

  const auth = setup.result?.connections?.auth
  useEffect(() => {
    if (!auth) return
    const now = Date.now()
    setNow(now)
    setAccounts(previous => {
      const result = { ...previous }
      for (const {id} of providers) {
        const check = auth[id]
        if (!check || previous[id].busy || check.at <= (previous[id].at ?? 0)) continue
        result[id] = { ...unchecked, at:check.at, status:check.state }
      }
      return result
    })
    if (auth.codex?.state === 'signed-out') {
      snapshotVersion.current++
      setVisibleSnapshot(null)
    }
  },[auth])

  // Reconcile the two views of the default CLI. A named profile never
  // replaces the default session, its sign-in method or its usage windows.
  const accounts = { ...manual }
  let snapshot = catalog
  const rows = pool.rows.map(row => {
    if (row.profile !== 'default') return row
    const id = row.harness
    const local = manual[id]
    if (!local.busy && row.at > (local.at ?? 0)) {
      accounts[id] = { ...unchecked, status:row.state, at:row.at }
    }
    if (id === 'codex') {
      if (row.at && row.at >= (catalog?.at ?? 0)) snapshot = row.info
      if (row.busy || (row.note && !row.at) || (accounts[id].status === 'signed-out' && (accounts[id].at ?? 0) >= (snapshot?.at ?? 0))) snapshot = null
    }
    const current = accounts[id]
    const check = auth?.[id]
    const method = current.at === row.at ? row.method : check?.at === current.at ? check.method : 'unknown'
    const identity=current.at===row.at?row.identity:check?.at===current.at?check.identity:undefined
    return { ...row, identity, method, state:current.status, at:current.at ?? 0, info:id === 'codex' ? snapshot : null }
  })
  const profileBusy = pool.rows.some(row => !!row.busy)
  const installed = (id: Provider | 'ollama') => preview || harnesses.some(harness => harness.id === id && harness.installed)
  const stale = (at: number) => now < at || now - at >= staleAfter
  const loginPending = Object.values(accounts).some(account => account.busy === 'login' || account.busy === 'cancel')

  function update(harness: Provider, patch: Partial<Account>) {
    if (patch.status && patch.at) recent[harness] = { ...unchecked, status: patch.status, at: patch.at }
    if (patch.busy === 'login') recent[harness] = unchecked
    setAccounts(current => ({ ...current, [harness]: { ...current[harness], ...patch } }))
  }

  function invalidateSnapshot() {
    snapshotVersion.current++
    setSnapshot(null)
    setVisibleSnapshot(null)
    setReadError('')
  }

  async function checkStatus(harness: Provider) {
    if (!installed(harness) || actions.current.has(harness)) return
    const action: Action = { kind: 'check' }
    actions.current.set(harness, action)
    const initial=accountPool.read().rows.find(r=>r.harness===harness&&r.profile==='default')
    update(harness, { busy: 'check', note: '' })
    let status: Status = 'unknown'
    try {
      if (preview) {
        status = harness === 'codex' || accounts[harness].status === 'signed-in' ? 'signed-in' : 'signed-out'
      } else {
        status = asStatus(await invoke('provider_status', { harness }))
      }
    } catch {
      // The account row exposes a status only, even on IPC failure.
    }
    if (actions.current.get(harness) !== action) return
    actions.current.delete(harness)
    // A slower status-only probe cannot invalidate a newer profile check.
    if(initial&&!accountPool.read().rows.includes(initial)){
      update(harness,{busy:null})
      return
    }
    if (status !== 'signed-in') accountPool.invalidate(harness)
    if (harness === 'codex' && status === 'signed-out') invalidateSnapshot()
    const at = Date.now()
    setNow(at)
    setup.accountChecked(harness, status)
    update(harness, { status, at, busy: null, note: status === 'unknown' ? 'Could not confirm sign-in.' : '' })
  }

  async function signIn(harness: Provider) {
    const account = accounts[harness]
    if (!installed(harness) || account.status !== 'signed-out' || !account.at || Date.now() - account.at > staleAfter
      || actions.current.has(harness) || [...actions.current.values()].some(action => action.kind === 'login')) return
    const action: Action = { kind: 'login' }
    actions.current.set(harness, action)
    accountPool.invalidate(harness)
    if (harness === 'codex') invalidateSnapshot()
    update(harness, { busy: 'login', note: '' })
    let status: Status = 'unknown'
    try {
      status = preview ? 'signed-in' : asStatus(await invoke('provider_login', { harness }))
    } catch {
      // A canceled or failed attempt still needs a fresh status check.
    }
    if (actions.current.get(harness) !== action) return
    actions.current.delete(harness)
    const at = Date.now()
    setNow(at)
    setup.accountChecked(harness, status)
    update(harness, { status, at, busy: null, note: status === 'signed-in' ? '' : 'Sign-in remains unconfirmed.' })
  }

  async function cancel(harness: Provider) {
    const action = actions.current.get(harness)
    if (preview || action?.kind !== 'login' || accounts[harness].busy === 'cancel') return
    update(harness, { busy: 'cancel' })
    try {
      await invoke('provider_cancel', { harness })
    } catch {
      if (actions.current.get(harness) === action) {
        update(harness, { busy: 'login', note: 'Could not confirm cancellation.' })
      }
    }
  }

  async function readRouting() {
    if (!installed('codex') || readTask.current || actions.current.get('codex')?.kind === 'login') return
    const task = Symbol()
    const version = snapshotVersion.current
    readTask.current = task
    setReading(true)
    setReadError('')
    try {
      const at = Date.now()
      const initial=accountPool.read().rows.find(r=>r.harness==='codex'&&r.profile==='default')
      const info = preview ? demoRouting(at) : await invoke<RoutingInfo>('codex_routing_info')
      if (readTask.current !== task || snapshotVersion.current !== version) return

      // A catalog refresh cannot renew an older sign-in check.
      const row=accountPool.read().rows.find(r=>r.harness==='codex'&&r.profile==='default')
      if(row!==initial||row?.busy)return
      setSnapshot(info)
      const receivedAt = Date.now()
      if(row?.at && row.at<=at && row.state==='signed-in' && !row.busy){
        accountPool.observe('codex',{state:row.state,method:row.method,info},row.at)
      }
      setVisibleSnapshot({ ...info, at: receivedAt })
      setNow(receivedAt)
    } catch {
      if (readTask.current === task && snapshotVersion.current === version) {
        setReadError('Could not read Codex models and limits. Check the local Codex CLI and try again.')
      }
    } finally {
      if (readTask.current === task) {
        readTask.current = null
        setReading(false)
      }
    }
  }

  return <div className="accounts-panel">
    {preview && <p className="accounts-demo"><strong>Demo mode</strong> Sign-in, models, and usage are simulated.</p>}
    {!setup.enabled && <div className="auto-line">
      <small className="runtime-hint">Keep track of sign-ins, tasks and local tools on this device.</small>
      <button className="toolbar-button" type="button" onClick={openSetup}>Set up automatic checks</button>
    </div>}
    <div className="accounts-grid">
      {providers.map(({ id, name, login }) => {
        const account = accounts[id]
        const available = installed(id)
        const expired = account.at !== null && stale(account.at)
        const signingIn = account.busy === 'login' || account.busy === 'cancel'
        const label = !available ? 'CLI unavailable' : account.status === 'signed-in' ? 'Signed in'
          : account.status === 'signed-out' ? 'Signed out' : 'Status unknown'
        const tone = !available || expired || account.status === 'signed-out' ? 'notice'
          : account.status === 'signed-in' ? 'ready' : undefined
        return <section key={id} className="accounts-card" aria-label={`${name} account`}>
          <header className="accounts-heading">
            <h3><KeyRound size={14} aria-hidden="true" />{name}</h3>
            <span className="runtime-state" data-tone={tone} role="status"><span className="runtime-state-dot" aria-hidden="true" />{label}</span>
          </header>
          <p className="runtime-hint accounts-check-time">{available && account.at !== null
            ? <>Checked <Timestamp millis={account.at} />{expired && <span className="accounts-stale"> · Stale</span>}</>
            : available ? 'Check the local CLI for sign-in status.' : 'Install the CLI, then recheck harnesses.'}</p>
          {!available && detected && !preview && <CliInstall id={id}/>}
          <div className="accounts-actions">
            <button type="button" className="toolbar-button" disabled={profileBusy || !available || account.busy !== null}
              onClick={() => void checkStatus(id)}><RefreshCw size={13} aria-hidden="true" />{account.busy === 'check' ? 'Checking…' : 'Check status'}</button>
            <button type="button" className="toolbar-button accounts-sign-in" disabled={profileBusy || !available || account.status !== 'signed-out' || expired || account.busy !== null || loginPending}
              onClick={() => void signIn(id)}><LogIn size={13} aria-hidden="true" />Sign in</button>
            {signingIn && <button type="button" className="toolbar-button" disabled={account.busy === 'cancel'}
              onClick={() => void cancel(id)}><Square size={11} aria-hidden="true" />{account.busy === 'cancel' ? 'Canceling…' : 'Cancel sign-in'}</button>}
          </div>
          {signingIn && <p className="runtime-hint" role="status">Finish signing in with the provider in your browser.</p>}
          {account.note && <p className="runtime-hint" role="status">{account.note}</p>}
          {!preview && available && !signingIn && account.at !== null && account.status !== 'signed-in' &&
            <p className="runtime-hint">If browser sign-in needs a manual step, run <code>{login}</code> in a terminal and check again.</p>}
          {id === 'claude' && <p className="runtime-hint">Claude Code models and usage limits are unavailable here.</p>}
        </section>
      })}
    </div>

    <section className="accounts-card accounts-routing" aria-label="Codex models and limits">
      <header className="accounts-heading">
        <h3><Activity size={15} aria-hidden="true" />Codex models &amp; limits</h3>
        <button type="button" className="toolbar-button" disabled={profileBusy || !installed('codex') || reading || accounts.codex.busy === 'login' || accounts.codex.busy === 'cancel'}
          onClick={() => void readRouting()}><RefreshCw size={13} aria-hidden="true" />{reading ? 'Reading…' : 'Read models & limits'}</button>
      </header>
      {readError && <p className="runtime-error" role="alert">{readError}</p>}
      {snapshot ? <>
        <p className="runtime-hint accounts-check-time" role="status">{preview ? 'Demo data · ' : ''}Read <Timestamp millis={snapshot.at} />
          {(stale(snapshot.at) || snapshot.windows.some(w => w.resetsAt != null && w.resetsAt * 1000 <= now)) && <span className="accounts-stale"> · Stale</span>}</p>
        <div className="accounts-routing-grid">
          <div>
            <h4>Models</h4>
            {snapshot.models.length > 0 ? <ul className="accounts-models">
              {snapshot.models.map(model => <li key={model.id}>
                <p><code>{model.id}</code>{model.default && <span className="accounts-default">Default</span>}</p>
                <small>{model.efforts.length ? `Effort levels · ${model.efforts.join(', ')}` : 'Effort unavailable'}</small>
              </li>)}
            </ul> : <p className="runtime-hint">No model IDs were reported.</p>}
          </div>
          <div>
            <h4>Usage limits</h4>
            {snapshot.windows.length > 0 ? <ul className="accounts-windows">
              {snapshot.windows.map((quota, index) => {
                const label = windowLabel(quota.durationMins)
                return <li key={index}>
                  <p><span>{label}</span><strong>{quota.usedPercent}% used</strong></p>
                  <meter min={0} max={100} value={Math.min(100, Math.max(0, quota.usedPercent))}
                    data-level={quota.usedPercent >= 90 ? 'near-limit' : 'normal'} aria-label={label} aria-valuetext={`${quota.usedPercent}% used`} />
                  <small>{quota.resetsAt === null ? 'Reset time unavailable' : <>Resets <Timestamp millis={quota.resetsAt * 1000} /></>}</small>
                </li>
              })}
            </ul> : <p className="runtime-hint">Usage windows unavailable.</p>}
          </div>
        </div>
      </> : <p className="runtime-hint">{installed('codex') ? 'Read model availability and usage windows from the local Codex CLI.' : 'Install Codex to read its models and limits.'}</p>}
    </section>
    <AccountProfiles rows={rows} issue={pool.issue} available={installed} preview={preview}
      defaultBusy={reading || Object.values(accounts).some(account => !!account.busy)}/>
  </div>
}
