import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Plus, RefreshCw, Users } from 'lucide-react'
import { accountPool, type AccountRow, type Provider } from './accountPool'
import { accountHold } from './accountSelection'
import './accountProfiles.css'

const names = { codex: 'Codex', claude: 'Claude Code' }
const maxAge = 5 * 60_000
const stale = (at: number, now: number) => at > now || now - at >= maxAge
const profileName = (row: AccountRow) => names[row.harness] + ' · ' + row.label

export function authMethod(row: AccountRow) {
  if (row.method === 'api-key') return 'API key'
  if (row.method === 'subscription') return 'Subscription'
  if (row.method === 'account') return row.harness === 'codex' ? 'ChatGPT' : 'Account'
  return 'Method unknown'
}

export function windowName(minutes: number | null) {
  if (!minutes) return 'Usage window'
  if (minutes % 1440 === 0) return minutes / 1440 + 'd'
  if (minutes % 60 === 0) return minutes / 60 + 'h'
  return minutes + 'm'
}

function Limits({ row, now }: { row: AccountRow; now: number }) {
  const { info } = row
  if (row.method === 'api-key') return <>Usage-based · no Auto</>
  if (row.state === 'signed-out') return <>Sign-in required</>
  if (row.harness !== 'codex' || !info?.windows.length) return <>Limits unknown</>
  if (stale(info.at, now) || info.windows.some(w => w.resetsAt !== null && w.resetsAt * 1000 <= now)) {
    return <span className="accounts-stale">Limits stale · refresh</span>
  }
  return <>{info.windows.map((window, i) => <span key={i} className={window.usedPercent >= 90 ? 'accounts-stale' : ''}>
    {windowName(window.durationMins)} · {Math.max(0, 100 - window.usedPercent)}% left
  </span>)}</>
}

type Props = {
  rows: readonly AccountRow[]
  issue: string
  available: (id: Provider | 'ollama') => boolean
  defaultBusy: boolean
  preview: boolean
}

export function AccountProfiles({ rows, issue, available, defaultBusy, preview }: Props) {
  const [open, expand] = useState(preview && location.hash==='#accounts')
  const [provider, choose] = useState<Provider>('codex')
  const [label, setLabel] = useState('')
  const [error, warn] = useState('')
  const [review, ask] = useState<{ id: string; action: 'login' | 'forget' }>()
  const panelId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const pending = useRef<AccountRow | null>(null)
  const saved = rows.filter(row => row.profile !== 'default').length
  const busy = defaultBusy || rows.some(row => !!row.busy)
  const now = Date.now()
  const ollama = available('ollama')

  useEffect(() => {
    if (open) panel.current?.scrollIntoView({ block: 'nearest' })
  }, [open])
  useEffect(() => () => {
    const login = pending.current
    if (login && accountPool.read().rows.includes(login)) void accountPool.cancel(login).catch(() => {})
  }, [])

  function change(action: () => void) {
    warn('')
    ask(undefined)
    try { action() }
    catch (e) { warn(e instanceof Error ? e.message : 'Unable to change the profile.') }
  }
  async function request(action: () => Promise<void>) {
    warn('')
    ask(undefined)
    try { await action() }
    catch { warn('The provider did not confirm the change. Refresh the profile.') }
  }
  async function signIn(row: AccountRow) {
    const done = accountPool.login(row)
    const login = accountPool.read().rows.find(p => p.profile === row.profile && p.harness === row.harness && p.busy === 'login')
    pending.current = login ?? null
    try { await done }
    finally { if (pending.current === login) pending.current = null }
  }
  async function refresh(row: AccountRow) {
    // The display-only default can also reflect a more recent setup check.
    const target = row.profile === 'default' ? accountPool.read().rows.find(p => p.harness === row.harness && p.profile === 'default') : row
    if (target) await accountPool.check(target)
  }
  function add() {
    if (!label.trim() || busy) return
    change(() => {
      accountPool.add(provider, label.trim())
      setLabel('')
    })
  }

  return <div className="accounts-card profile-list" ref={panel}>
    <button type="button" className="pl-heading" aria-label="Account profiles" aria-expanded={open} aria-controls={panelId}
      onClick={() => { expand(!open); ask(undefined); warn('') }}>
      <Users size={15} aria-hidden="true"/> Account profiles
      <small>{saved ? saved + ' saved' : 'Add another sign-in'}</small>
      <ChevronDown size={15} aria-hidden="true"/>
    </button>
    <div id={panelId} hidden={!open}>
      <div className="pl-bar">
        <p className="runtime-hint">{preview ? 'Demo only. ' : ''}Labels stay on this device. Refresh to check each CLI profile.</p>
        <button type="button" className="toolbar-button" disabled={busy || !rows.some(r => available(r.harness))}
          onClick={() => void request(() => accountPool.checkAll(r => available(r.harness)))}>
          <RefreshCw size={12} aria-hidden="true"/>Refresh profiles
        </button>
      </div>
      <div className="pl-new">
        <label className="runtime-label">Provider
          <select aria-label="Profile provider" value={provider} onChange={e => choose(e.target.value as Provider)}>
            <option value="codex">Codex</option><option value="claude">Claude Code</option>
          </select>
        </label>
        <label className="runtime-label">Profile label
          <input type="text" autoComplete="off" spellCheck={false} maxLength={40} placeholder="e.g. Work" value={label}
            onChange={e => setLabel(e.target.value)} onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add() }
            }}/>
        </label>
        <button type="button" className="toolbar-button accounts-sign-in" disabled={!label.trim() || busy} onClick={add}>
          <Plus size={13} aria-hidden="true"/>Add profile
        </button>
      </div>
      {(error || issue) && <p role="alert" className="runtime-error">{error || issue}</p>}
      <div className="pl-rows">
        {rows.map(row => {
          const named = row.profile !== 'default'
          const name = profileName(row)
          const installed = available(row.harness)
          const expired = !!row.at && stale(row.at, now)
          const isLogin = row.busy === 'login' || row.busy === 'cancel'
          const ready = installed && !expired && row.state === 'signed-in'
          const hold = named && installed && ready ? accountHold(row, now) : ''
          const status = !installed ? 'CLI unavailable' : isLogin ? 'Signing in…' : row.busy === 'check' ? 'Checking…'
            : expired ? 'Status stale' : row.state === 'signed-in' ? 'Signed in · ' + authMethod(row)
            : row.state === 'signed-out' ? 'Signed out' : row.at ? 'Status unknown' : 'Not checked'
          const confirm = named && review?.id === row.profile && !busy ? review.action : undefined
          const canLogin = installed && named && !expired && row.state === 'signed-out'
          return <section key={row.harness + row.profile} role="group" aria-label={name} className="pl-row">
            <div className="pl-overview">
              <div><strong>{name}</strong><small data-ready={ready}>{status}{ready&&!row.busy&&(row.identity?' · Identity rechecked':' · Method only')}</small></div>
              <div className="pl-limit">{installed ? <Limits row={row} now={now}/> : 'Limits unavailable'}</div>
              <button type="button" className="toolbar-button" aria-label={'Refresh ' + names[row.harness] + ' ' + row.label}
                disabled={busy || !installed} onClick={() => void request(() => refresh(row))}>
                <RefreshCw size={12} aria-hidden="true"/>Refresh
              </button>
            </div>
            {row.note && <p role="status" className="runtime-hint">{row.note}</p>}
            {named && <div className="pl-controls">
              <label><input type="checkbox" checked={row.auto} disabled={busy || (!row.auto && (!ready || !!hold))}
                onChange={e => change(() => accountPool.allow(row, e.target.checked))}/>Allow in Auto</label>
              {isLogin ? <button type="button" className="toolbar-button" disabled={row.busy === 'cancel'}
                onClick={() => void request(() => accountPool.cancel(row))}>Cancel profile sign-in</button>
                : canLogin && <button type="button" className="toolbar-button accounts-sign-in" disabled={busy}
                  onClick={() => ask({id: row.profile, action:'login'})}>Review sign-in</button>}
              <button type="button" className="toolbar-button" disabled={busy}
                onClick={() => ask({id: row.profile, action:'forget'})}>Forget</button>
            </div>}
            {hold && <p className="runtime-hint">{hold}</p>}
            {isLogin && <p className="runtime-hint" role="status">Complete the provider sign-in in your browser.</p>}
            {confirm && (confirm === 'forget' || canLogin) && <div className="pl-confirm">
              <strong>{name}</strong>
              {confirm === 'forget' ? <>
                <p>Canvas forgets this label and removes it from Auto. Your provider login stays on this device. Save the ID below to identify it later.</p>
                <code>{row.profile}</code>
              </> : <p>{preview ? 'Simulate sign-in with this profile.' :
                'This opens the provider login for a separate CLI profile. Verify the account and workspace in your browser.'}</p>}
              <div className="accounts-actions">
                {confirm === 'login' ? <button type="button" className="toolbar-button accounts-sign-in"
                  onClick={() => void request(() => signIn(row))}>Continue to sign-in</button>
                  : <button type="button" className="toolbar-button" onClick={() => change(() => accountPool.forget(row))}>Forget label</button>}
                <button type="button" className="toolbar-button" onClick={() => ask(undefined)}>Go back</button>
              </div>
            </div>}
          </section>
        })}
        <div className="pl-row pl-overview">
          <div><strong>Ollama · Local</strong><small>{ollama ? 'Local client' : 'CLI unavailable'}</small></div>
          <div className="pl-limit">No subscription</div>
        </div>
      </div>
      <p className="runtime-hint">Refresh a new profile, then review sign-in. Pick a profile in New agent or Plan a task.
        Allow in Auto lets Canvas check and recommend a profile. After restart, Canvas checks the same login and workspace again.
        Without a reliable match, approval lasts only in this window. API keys are excluded.</p>
      {saved > 0 && <details className="pl-ids">
        <summary>Local profile IDs</summary>
        {rows.filter(row => row.profile !== 'default').map(row => <div key={row.profile}>
          <span>{profileName(row)}</span><code>{row.profile}</code>
        </div>)}
      </details>}
    </div>
  </div>
}
