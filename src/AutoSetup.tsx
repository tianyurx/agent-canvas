import { CliInstall } from './CliInstall'
import { useSyncExternalStore } from 'react'
import { Bot, CalendarClock, ChevronRight, Component, Network, RefreshCw, ScanLine, ShieldCheck, X } from 'lucide-react'
import { profiles } from './profileData'
import catalog from './harnesses.json' with { type: 'json' }
import type { SetupChecks, Client } from './useAutoSetup'
import './autoSetup.css'
import { StyleWelcome } from './WorkStylePanel'

const label = (id:string) => catalog.find(h => h.id === id)?.name ?? (id === 'cowork' ? 'Cowork' : id)
const methods = { 'api-key':'API key', account:'Account', subscription:'Subscription', unknown:'Signed in' }
const countOf = (n:number, singular:string) => n + ' ' + singular + (n===1 ? '' : 's')
export type SetupView = SetupChecks & {
  warning:string; local:boolean; tasks:number; artifacts:number; discovery:boolean; available:boolean
  toggle:()=>void; toggleArtifacts:()=>void; schedules:()=>void
}
export function SetupWelcome({preview, review, dismiss, turnOff, plan}:{
  preview:boolean; review:()=>void; dismiss:()=>void; turnOff:()=>void; plan:()=>void
}) {
  const language = useSyncExternalStore(profiles.subscribe, profiles.read).data.language
  const zh = language==='zh' || (language==='system' && navigator.language.startsWith('zh'))
  return <section className="setup-welcome" aria-label="Canvas chat · Automatic setup" lang={zh?'zh-CN':'en'}>
    <div className="setup-bot"><Bot size={18}/></div>
    <div className="setup-copy" role="status">
      <strong>Canvas chat <span>·</span> {zh?'自动设置已开启':'Automatic setup is on'}</strong>
      <p>{preview ? (zh?'演示使用模拟数据，不会检查你的设备。':'Demo only. I’m using sample data, without checking your device.')
        : zh?'我会检查登录状态、本地模型、排期和扩展。命令行工具可能会连接服务商。'
        :'I’ll check sign-ins, local models, schedules and extensions. CLIs may contact their providers.'}</p>
    </div>
    <div className="setup-choices">
      <button type="button" className="toolbar-button" onClick={review}>{zh?'查看设置':'Review setup'}<ChevronRight size={13}/></button>
      <button type="button" className="toolbar-button" onClick={turnOff}>{zh?'关闭自动检查':'Turn off'}</button>
    </div>
    <button type="button" className="icon-button" onClick={dismiss} aria-label={zh?'收起自动设置提示':'Dismiss setup message'}><X size={15}/></button>
    <StyleWelcome zh={zh} preview={preview} plan={plan}/>
  </section>
}

export function SetupShortcut({checks, open}:{checks:SetupChecks;open:()=>void}) {
  const count = checks.missing.length
  const title = count === 1 ? 'Sign in · ' + label(checks.missing[0]) : count ? 'Sign in · ' + count + ' CLIs'
    : checks.enabled ? 'Auto checks' : 'Automatic setup'
  return <button type="button" className="auto-shortcut" aria-label="Automatic setup" onClick={open}
    title={count ? title + ' · Check local CLI sign-in' : 'Automatic setup'} data-alert={count>0}>
    <ScanLine size={15}/><span>{title}</span><ChevronRight size={13}/>
  </button>
}

type Props = {
  setup:SetupView; preview:boolean; accounts:()=>void; extensions:()=>void
  choose:(id:string,model?:string)=>void
}
export function AutomaticSetup({setup:s, preview, accounts, extensions, choose}:Props) {
  const {result:r, missing} = s
  const jobs = r?.schedules, tools = r?.extensions
  const extra = s.needed.filter(id=>!['codex','claude','ollama'].includes(id))
  const hasLocal = !!r?.connections?.installed.includes('ollama') && !!r.tags?.length
  function client(id: Client) {
    const auth = r?.connections?.auth[id]
    const ready = auth?.state === 'signed-in'
    const alert = missing.includes(id)
    const text = ready ? (auth.method==='unknown' ? 'Signed in' : 'Signed in · ' + methods[auth.method]) : auth?.state==='signed-out' ? 'Signed out'
      : !auth && r?.connections ? 'CLI not found' : 'Unconfirmed'
    return <div className="auto-client" data-alert={alert} aria-label={label(id) + ' CLI'} role="group">
      <strong>{label(id)}</strong>
      <span data-ready={ready}>{text}</span>
      {!preview && r?.connections && !r.connections.installed.includes(id) && <CliInstall id={id} onReady={s.refresh}/>}
      {ready ? <button type="button" onClick={()=>choose(id)}>Use {label(id)}</button> :
        <button type="button" onClick={accounts}>{auth?.state==='signed-out'?'Review sign-in':'Check account'}</button>}
    </div>
  }
  return <div className="runtime-dialog-content auto-panel">
    {preview && <p className="auto-demo">Demo · All connections and checks are simulated.</p>}
    {s.warning && <p className="runtime-hint" role="alert">{s.warning}</p>}
    {!s.enabled ? <>
      <h3>Connect once, keep your canvas up to date</h3>
      <p>Use your existing Codex or Claude Code login, a key saved by the CLI, or an installed Ollama model.</p>
      <div className="auto-list">
        <div><Network/><div><strong>Map local work</strong><small>Show recent standalone sessions and link code, images and sites where discovery is enabled.</small></div></div>
        <div><CalendarClock/><div><strong>Check schedules</strong><small>Compare app and system jobs for matching instructions and nearby starts.</small></div></div>
        <div><Component/><div><strong>Compare extensions</strong><small>Spot differences in plugins, MCP servers and skills across clients.</small></div></div>
      </div>
      <p className="auto-disclosure"><ShieldCheck size={16}/> <span>On this device, run CLI status checks and read local inventories and Ollama tags every five minutes while visible. Clients may contact their providers. No browser cookies, automatic sign-ins, installs, job changes or model calls.</span></p>
      <div className="auto-actions">
        <button type="button" className="handoff-button" onClick={s.toggle}>Enable automatic setup</button>
        <button type="button" className="toolbar-button" onClick={accounts}>Accounts &amp; usage</button>
      </div>
    </> : <>
      <div className="auto-line">
        <div role="status"><h3>Automatic checks</h3>
          <small>{s.busy || !r ? 'Checking this device…' : 'Updated ' + new Date(r.at).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}) + ' · Every 5 min while visible'}</small>
        </div>
        <button className="toolbar-button" type="button" disabled={s.busy} onClick={s.refresh}><RefreshCw size={13}/>Check now</button>
        <button className="toolbar-button" type="button" onClick={s.toggle}>Turn off</button>
      </div>
      <p className="auto-disclosure"><ShieldCheck size={16}/><span>Checks run while Canvas is visible. CLIs may contact their providers. Automatic checks never sign you in, install software, edit schedules or call a model. CLI installation requires confirmation.</span></p>
      {r && <>
        {!!missing.length && <p className="auto-alert" role="status">Found work for {missing.map(label).join(' and ')}. Sign in to use the local CLI here. The original app may already have access.</p>}
        <div className="auto-clients">
          {client('codex')}{client('claude')}
          <div className="auto-client">
            <strong>Ollama</strong>
            <span data-ready={hasLocal}>{!r.tags?'Server unavailable':r.tags.length + ' local model' + (r.tags.length===1?'':'s')}</span>
            {hasLocal ? <button type="button" onClick={()=>choose('ollama',r.tags?.[0])}>Use Ollama</button> :
              <small>{r.tags?.length ? 'Check local CLI' : 'Start Ollama with a model'}</small>}
          </div>
        </div>
        <div className="auto-line auto-auth">
          <small>Sign in through the provider’s browser flow or configure an API key in the CLI. Canvas checks CLI access only.</small>
          <button className="toolbar-button" type="button" onClick={accounts}>Accounts &amp; usage</button>
        </div>
        {!!extra.length && <p className="auto-extra">Verify access in the original app · {extra.map(label).join(', ')}</p>}
        <div className="auto-list">
          <div><Network/><div><strong>{countOf(s.tasks,'task')} · {countOf(s.artifacts,'artifact')}</strong>
            <small>Standalone sessions {s.local?'on':'off'} · Artifact discovery {s.discovery?'on':s.available?'off':'unavailable'}</small></div>
            {!s.discovery && s.available && <button type="button" onClick={s.toggleArtifacts}>Enable links</button>}</div>
          <button type="button" aria-label="Review schedules" onClick={s.schedules}><CalendarClock/><div>
            <strong>{jobs ? countOf(jobs.active,'active schedule')+' · '+jobs.total+' total' : 'Schedules unavailable'}</strong>
            <small>{jobs ? countOf(jobs.nearby,'nearby pair')+' · '+countOf(jobs.sameInstructions,'matching pair')+' · '+jobs.uncertain+' uncertain'+(jobs.partial?' · Partial scan':''):'Open to retry'}</small></div><ChevronRight/></button>
          <button type="button" aria-label="Review extensions" onClick={extensions}><Component/><div>
            <strong>{tools ? countOf(tools.plugins,'plugin')+' · '+countOf(tools.mcp,'MCP server')+' · '+countOf(tools.skills,'skill') : 'Extensions unavailable'}</strong>
            <small>{tools ? countOf(tools.differences,'difference')+' to review'+(tools.partial?' · Partial scan':''):'Open to retry'}</small></div><ChevronRight/></button>
        </div>
      </>}
    </>}
  </div>
}
