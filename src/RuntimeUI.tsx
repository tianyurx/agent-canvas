import { chatLanguage } from './CanvasComposer'
import { CliInstall, cliTools, useCliRevision } from './CliInstall'
import { clientModels, modelClient, suggestModel, type ClientModels, type ModelSelection } from './clientModels'
import { accountPool } from './accountPool'
import { useAccountChoice, usePinnedAccount, useRouteHold } from './AgentAccountFields'
import { TaskPlanner } from './TaskPlanPanel'
import { LibraryButton } from './AgentLibraryView'
import type { PlannedStart } from './taskPlanner'
import { AutomaticSetup, type SetupView } from './AutoSetup'

import { CanvasProfile } from './CanvasProfile'
import { CanvasAssistant, type AssistantContext } from './CanvasAssistant'
import { Extensions } from './ExtensionPanel'
import { Accounts } from './Accounts'
import { getSnapshot, recommend, routable, subscribeSnapshot, type Evidence, type Override } from './routing'
import { useSyncExternalStore, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowUpRight, Eraser, MessageSquare, Pause, Play, RefreshCw, Search, Send, Square, X } from 'lucide-react'
import type { Action, Harness, Runner, Setup } from './runtime'
import { useNodeMode } from './AgentModeControl'
import { invoke } from '@tauri-apps/api/core'
import './runtimeUI.css'
import { SettingsNav, settingsLabel, HubPane, type HubContext, type SettingsSection } from './SettingsHub'
import { FeedbackPane, type FeedbackDraft } from './FeedbackPane'
import { autoModel } from './useDeviceSettings'

type Recent = (provider: string) => void
type SettingsProps = { hub:HubContext; branchDraft?:string; continuation?:{draft:string;from:string;exclude:string;identity?:string;excerpt:string};openPlanner?:boolean; openAccounts?:boolean; openProfile?:boolean; setup:SetupView; openSetup:boolean; context: AssistantContext; openAssistant: boolean; recent?: Recent; preview: boolean; detect: () => Promise<Harness[]>; create: (setup: Setup, plan?:PlannedStart) => void; close: () => void }
type ComposerProps = { prefix?:string; proceed?:()=>void;context?: string; label?:string; runner: Runner; draft: string; setDraft: (text: string) => void; act: (action: Action, text?: string, override?: ModelSelection) => void; preview: boolean }
type Tone = 'normal' | 'ready' | 'notice' | 'error'
type AcpCapabilities = { protocolVersion: 1; canList: boolean; canLoad: boolean; authMethods: number }

const maxPrompt = 8000
const maxQueue = 5
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
const available = (harness: Harness) => harness.installed && harness.supported

function State({ text, tone = 'normal', tooltip }: { text: string; tone?: Tone; tooltip?: string }) {
  return <span className="runtime-state" data-tone={tone} title={tooltip}><span className="runtime-state-dot" aria-hidden="true" />{text}</span>
}

function HarnessCard({ harness, action, recent, children }: {
  recent?: Recent
  harness: Harness; action?: { selected: boolean; disabled: boolean; select: () => void }; children?: ReactNode
}) {
  const runnable = available(harness)
  const desktopOnly = !runnable && harness.desktopInstalled
  const historyOnly = harness.protocol === 'Local history'
  return <div className="runtime-harness">
    <div className="runtime-harness-title">
      <strong>{harness.name}</strong>
      <State text={historyOnly ? 'Read only' : runnable ? 'Installed' : desktopOnly ? 'Desktop detected' : 'CLI not detected'} tone={runnable ? 'ready' : 'notice'}
        tooltip={historyOnly ? 'Browse supported local records. The editor controls the original chat.' : runnable ? 'Canvas found the local command. Account access is checked by the harness.'
          : desktopOnly ? 'Canvas found the desktop app. This connection requires a supported CLI.' : 'Canvas could not find a supported CLI for this connection.'} />
    </div>
    <p className="runtime-hint">{harness.description}</p>
    <p className="runtime-harness-meta">
      <code>{historyOnly && desktopOnly ? 'Desktop detected' : harness.command}</code><span>{harness.protocol}{!historyOnly && !harness.supported && ' · Launch unavailable'}
        {harness.supported && desktopOnly && ' · Desktop only'}</span>
    </p>
    {!runnable && harness.setup && <p className="runtime-hint runtime-setup-hint">{harness.setup}</p>}
    {(action || recent) && <div className="runtime-harness-action">
      {recent && <button type="button" className="toolbar-button" title="Show standalone sessions from the last 48 hours"
        aria-label={`View recent sessions for ${harness.name}`} onClick={() => recent(harness.id)}>View recent sessions</button>}
      {action && <button type="button" className="toolbar-button" aria-label={`${action.selected ? 'Selected' : 'Select'} ${harness.name}`}
        disabled={action.selected || action.disabled} onClick={action.select}>{action.selected ? 'Selected' : 'Select'}</button>}
    </div>}
    {children}
  </div>
}

function ProtocolCheck({ harness, preview, disabled }: { harness: string; preview: boolean; disabled: boolean }) {
  const active = useRef<symbol | null>(null)
  const [status, setStatus] = useState<AcpCapabilities | 'checking' | 'failed' | null>(null)
  useEffect(() => () => { active.current = null }, [])

  async function check() {
    if (disabled || active.current) return
    const token = Symbol()
    active.current = token
    setStatus('checking')
    try {
      const result: AcpCapabilities = preview
        ? { protocolVersion: 1, canList: true, canLoad: false, authMethods: 1 }
        : await invoke<AcpCapabilities>('runtime_acp_probe', { harness })
      if (active.current === token) setStatus(result.protocolVersion === 1 ? result : 'failed')
    } catch {
      if (active.current === token) setStatus('failed')
    } finally {
      if (active.current === token) active.current = null
    }
  }

  return <div className="runtime-protocol-check">
    <div className="runtime-protocol-heading">
      <button type="button" className="toolbar-button" disabled={disabled || status === 'checking'}
        onClick={() => void check()}><RefreshCw size={13} aria-hidden="true" />{status === 'checking' ? 'Checking…' : 'Check protocol'}</button>
      <p className="runtime-hint">{preview ? 'Simulates an ACP handshake.' : 'Starts the CLI for an ACP handshake. The CLI may use its own settings and storage.'}</p>
    </div>
    {status === 'failed' && <p className="runtime-error" role="status">Could not confirm the ACP handshake. Check the local CLI and try again.</p>}
    {status && typeof status !== 'string' && <div className="runtime-protocol-result" role="status">
      <strong>{preview ? 'Demo result · ' : ''}ACP v{status.protocolVersion} handshake confirmed</strong>
      <dl>
        <div><dt>Session listing</dt><dd>{status.canList ? 'Advertised' : 'Unreported'}</dd></div>
        <div><dt>Session loading</dt><dd>{status.canLoad ? 'Advertised' : 'Unreported'}</dd></div>
        <div><dt>Authentication methods</dt><dd>{status.authMethods}</dd></div>
      </dl>
      <p className="runtime-hint">Sending messages depends on the CLI’s account access, settings, and permissions.</p>
    </div>}
  </div>
}

export function RuntimeSettings({hub,branchDraft, continuation,preview, detect, create, close, recent, context, openAssistant, setup, openSetup, openAccounts, openProfile, openPlanner }: SettingsProps) {
  const historyAction = (id: string) => ['antigravity', 'muse', 'vscode', 'copilot'].includes(id) ? recent : undefined
  const [section, setSection] = useState<SettingsSection>(openAccounts ? 'accounts' : openSetup ? 'setup' : openAssistant ? 'assistant'
    : openPlanner || preview && location.hash==='#planner' ? 'planner' : 'agent')
  const [task,setTask] = useState(continuation?.draft??branchDraft??(preview && location.hash==='#planner' ? 'Debug a failing CSV import and propose a regression test.' : ''))
  const [feedback,setFeedback] = useState<FeedbackDraft>({kind:'idea',text:''})
  const assistant = section === 'assistant'
  const automatic = section === 'setup'
  const requested = useRef<{id:string;model:string}|null>(null)
  const initial = useRef(setup.preset)
  const [started, setStarted] = useState(!openSetup)
  useEffect(()=>{
    if (!automatic && !started) {
      initial.current = setup.preset
      setStarted(true)
    }
  },[automatic,started,setup.preset])
  const [thinking, setThinking] = useState(false)
  const accounts = section === 'accounts'
  const extensions = section === 'extensions'
  const [publishing, setPublishing] = useState(false)
  const [autoChoice, setAuto] = useState<boolean>()
  const pool=useSyncExternalStore(accountPool.subscribe,accountPool.read)
  const snapshot = useSyncExternalStore(subscribeSnapshot, getSnapshot)
  const modelHintId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const harnessSelect = useRef<HTMLSelectElement>(null)
  const creationLock = useRef(false)
  const latestDetect = useRef(detect)
  const [models,setModels] = useState<string[]>([])
  const [listing,setListing] = useState(false)
  const [listNote,setListNote] = useState('')
  async function listModels() {
    setListing(true)
    try {
      const tags = preview ? ['demo-model:latest'] : await invoke<string[]>('ollama_models')
      setModels(tags)
      setListNote(tags.length ? 'Choose an installed chat model.' : 'No installed local model tags found.')
    } catch (error) { setListNote(errorText(error)); setModels([]) }
    finally { setListing(false) }
  }
  const reading=useRef<symbol|undefined>(undefined)
  const [modelCheck,checkedModels]=useState<ClientModels|'loading'|'missing'>()
  function forgetModels(){
    reading.current=undefined
    checkedModels(undefined)
  }
  async function checkModels(id:string) {
    if(reading.current)return
    const token=Symbol()
    reading.current=token
    checkedModels('loading')
    const local=id==='ollama'
    try {
      const reply=preview ? (local ? ['demo-local:latest','qwen3-coder:30b'] :
        {configId:'model',current:'demo-general',models:['demo-general','demo-coder']}) :
        local ? await invoke('ollama_models') : await invoke('runtime_acp_models',{harness:id})
      if(reading.current===token)checkedModels(clientModels(id,reply)??'missing')
    } catch {
      if(reading.current===token)checkedModels('missing')
    } finally {
      if(reading.current===token)reading.current=undefined
    }
  }
  const [harnesses, setHarnesses] = useState<Harness[]>([])
  const cliRevision=useCliRevision()
  const previousInventory=useRef(cliRevision)
  const [attempt, setAttempt] = useState(0)
  const [probe, setProbe] = useState<'checking' | 'ready' | 'failed'>('checking')
  const [detectError, setDetectError] = useState('')
  const [createError, setCreateError] = useState('')
  const [harnessId, setHarnessId] = useState('')
  const [harnessSearch, setHarnessSearch] = useState('')
  const [installedOnly, setInstalledOnly] = useState(false)
  const [model, setModel] = useState('')
  const [title, setTitle] = useState('')
  const [creating, setCreating] = useState(false)
  const locked = creating || publishing || thinking || hub.device.busy
  // Load a default only for a fresh selection. Presets, drafts and refreshes take precedence.
  const initialModels = useRef(hub.device.values.models)
  useEffect(()=>{
    if (!hub.device.boot) initialModels.current=hub.device.values.models
  },[hub.device.boot,hub.device.values.models])

  const selected = harnesses.find(harness => harness.id === harnessId)
  const searchTerms = harnessSearch.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const visibleHarnesses = harnesses.filter(harness => {
    if (installedOnly && !harness.installed) return false
    const searchable = [harness.name, harness.id, harness.command, harness.aliases].join(' ').toLowerCase()
    return searchTerms.every(term => searchable.includes(term))
  })
  // With account profiles configured, start with a local routing preview.
  // Preserve explicit model presets and the original default CLI workflow.
  const auto = autoChoice ?? (routable(harnessId) && !model.trim() &&
    pool.rows.some(row=>row.harness===harnessId && row.profile!=='default'))
  const choices=typeof modelCheck==='object'&&modelCheck.harness===harnessId ? modelCheck : undefined
  const trimmedModel = auto || choices ? '' : model.trim()
  const account=useAccountChoice(harnessId,trimmedModel)
  const routeProblem=useRouteHold(auto,harnessId,undefined,account.managed?account.info:snapshot)
  const hold=account.problem||routeProblem
  const validModel = !trimmedModel || /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/.test(trimmedModel)
  const canCreate = section === 'agent' && !locked && !hold && probe === 'ready' && selected && available(selected) && !creating
    && (!modelCheck || !!choices) && (selected.model !== 'required' || trimmedModel.length > 0 || !!choices) && (selected.model === 'default' || validModel)

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [])

  useEffect(() => { latestDetect.current = detect }, [detect])
  useEffect(() => {
    if (!started || hub.device.boot) return
    let active = true
    forgetModels()
    setProbe('checking')
    setDetectError('')
    // Viewing setup must not start a second inventory or override an opt-out.
    Promise.resolve().then(() => active ? latestDetect.current() : undefined).then((found) => {
      if (!active || !found) return
      // Keep launchable options first even when most of the catalog is absent.
      const rank = (h: Harness) => available(h) ? 0 : h.desktopInstalled ? 1 : 2
      setHarnesses([...found].sort((a, b) => rank(a) - rank(b)))
      setProbe('ready')
      const installedNow=previousInventory.current!==cliRevision
      previousInventory.current=cliRevision
      const explicit=requested.current
      // Installing a different CLI must not redirect the current draft or reset its model.
      if (installedNow && !explicit && found.some(h=>h.id===harnessId && available(h))) return
      const preset=explicit??(attempt===0?initial.current:null)
      requested.current=null
      const preferred=found.find(item=>item.id===preset?.id && available(item))
      if (preferred || attempt===0 || installedNow) {
        const first=preferred??found.find(available)
        setHarnessId(first?.id??'')
        const saved=first && first.model!=='default' ? initialModels.current[first.id] : undefined
        const value=(preferred&&explicit?.model)||saved||(preferred&&preset?.model)||''
        setAuto(value===autoModel && first && routable(first.id)?true:undefined)
        setModel(value===autoModel?'':value)
      }
      else setHarnessId(id => found.some(harness => harness.id === id) ? id : '')
    }).catch((error) => {
      if (!active) return
      setProbe('failed')
      setDetectError(errorText(error))
    })
    return () => { active = false }
  }, [attempt,started,hub.device.boot,cliRevision])

  function chooseConnection(id:string, tag='') {
    requested.current = {id,model:tag}
    selectHarness(id,tag)
    if (id==='ollama') setModels(setup.result?.tags ?? [])
    if (started) setAttempt(value=>value+1)
    setSection('agent')
  }

  function selectHarness(id: string, preset?:string) {
    account.reset()
    forgetModels()
    setHarnessId(id)
    const harness=harnesses.find(h=>h.id===id)
    const saved=preset||(harness&&harness.model!=='default'?hub.device.values.models[id]:undefined)
    setAuto(saved===autoModel&&routable(id)?true:undefined)
    setModel(saved&&saved!==autoModel?saved:'')
    setCreateError('')
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canCreate || !selected || creationLock.current) return
    creationLock.current = true
    setCreating(true)
    setCreateError('')
    try {
      create({ harness: selected.id, auto, ...(choices?{choices}:{}), account:account.pin,effort:account.effort, model: selected.model === 'default' ? '' : trimmedModel, title: title.trim() })
    } catch (error) {
      creationLock.current = false
      setCreating(false)
      setCreateError(errorText(error))
    }
  }

  return <dialog className={'runtime-connections settings-hub' + (extensions ? ' runtime-extensions' : assistant ? ' runtime-assistant' : '')} ref={dialog} aria-label="Connections"
    onCancel={event=>{event.preventDefault(); if(!creationLock.current&&!locked)close()}}>
    <SettingsNav current={section} disabled={locked} go={setSection}/>
    <form className="runtime-settings-shell" onSubmit={submit}>
      <header className="runtime-settings-head">
        <div><div className="runtime-settings-path">Settings</div><h2>{settingsLabel(section)}</h2></div>
        <button type="button" className="icon-button" aria-label="Close connections" disabled={locked} onClick={close}><X size={17} /></button>
      </header>
      {section==='feedback' ? <FeedbackPane draft={feedback} change={setFeedback} preview={preview}/> :
        section==='planner' ? <TaskPlanner continuation={continuation} preview={preview} detect={detect} setup={setup} text={task} setText={setTask}
        back={()=>setSection('agent')} accounts={()=>setSection('accounts')}
        start={plan=>create({harness:plan.record.selected, model:plan.route.model,title:''},plan)} /> :
        automatic ? <AutomaticSetup setup={setup} preview={preview} accounts={()=>setSection('accounts')}
        extensions={()=>setSection('extensions')} choose={chooseConnection} /> : assistant ? <CanvasAssistant context={context} preview={preview} harnesses={harnesses} setBusy={setThinking} /> : extensions ? <Extensions preview={preview} publishing={publishing} setPublishing={setPublishing}/> : accounts ? <div key="accounts" className="runtime-dialog-content">
        <CanvasProfile initialOpen={openProfile} preview={preview} setBusy={setThinking}/>
        <Accounts detected={probe==='ready'} harnesses={harnesses} preview={preview} setup={setup} openSetup={()=>setSection('setup')} />
      </div> : section!=='agent'?<HubPane key={section} hub={hub} section={section} setup={setup} preview={preview} go={setSection} harness={harnessId}/> : <>
      <div key="agent" className="runtime-dialog-content">
        <section className="runtime-launch-fields" aria-label="Create a managed agent">
          <div className="runtime-section-title">
            <h3>New managed agent</h3>
            <LibraryButton disabled={creating}/>
            {recent && <button type="button" className="toolbar-button tp-entry" onClick={()=>setSection('planner')}>Plan a task</button>}
            <button type="button" className="toolbar-button runtime-recheck" disabled={probe === 'checking' || creating}
              onClick={() => setAttempt(value => value + 1)}><RefreshCw size={13} />Check again</button>
          </div>
          <p className="runtime-hint runtime-launch-note">{preview
            ? 'Demo mode uses illustrative connection states. No local tools are checked.'
            : 'Canvas checks this device for installed commands. Account access is checked by the harness when you start.'}</p>
          {hub.device.error&&<p role="status" className="runtime-hint">Saved device settings could not be verified. Review your model before creating this agent.</p>}
          {probe === 'checking' && <p className="runtime-hint runtime-launch-note" role="status">{preview ? 'Loading demo harnesses…' : 'Checking local harnesses…'}</p>}
          {detectError && <p className="runtime-error" role="alert">{detectError}</p>}
          <label className="runtime-label">Harness
            <select ref={harnessSelect} aria-label="Harness" value={harnessId} disabled={probe !== 'ready' || creating}
              onChange={event => selectHarness(event.target.value)}>
              <option value="">Choose a harness</option>
              {harnesses.map(harness => <option key={harness.id} value={harness.id} disabled={!available(harness)}>
                {harness.name}{harness.protocol === 'Local history' ? ' · Read only' : available(harness) ? '' : harness.desktopInstalled ? ' · Desktop only' : ' · Unavailable'}
              </option>)}
            </select>
          </label>
          {probe === 'ready' && !harnesses.some(available) &&
            <p className="runtime-hint runtime-launch-note">Install a supported harness, then check again.</p>}
          {!preview && probe==='ready' && !locked && <div className="cli-options">
            {cliTools.filter(id=>harnesses.some(h=>h.id===id&&!h.installed)).map(id=><CliInstall key={id} id={id}/>)}
          </div>}
          {selected && <section className="runtime-selected-harness" aria-label="Selected harness">
            <HarnessCard harness={selected} recent={historyAction(selected.id)}>
              {available(selected) && selected.protocol === 'ACP' && <ProtocolCheck key={`${selected.id}:${attempt}`}
                harness={selected.id} preview={preview} disabled={probe !== 'ready' || creating} />}
            </HarnessCard>
          </section>}
          {account.control}
          {selected && routable(selected.id) && <div className="route-options">
            <label><input type="checkbox" checked={auto} onChange={e => {setAuto(e.target.checked);account.clearEffort()}} />
              Auto-select model and effort</label>
            {auto && <p className="runtime-hint">Preview the first message locally. You can adjust the choice before it locks for this agent.
              {selected.id === 'claude' ? ' Uses Haiku or Sonnet. Your plan may restrict access.' : ' Uses models reported by Codex.'}</p>}
            {hold && <button className="route-link" type="button" onClick={() => setSection('accounts')}>{hold}</button>}
          </div>}
          {selected && available(selected) && modelClient(selected.id,selected.protocol) && <div className="runtime-protocol-heading model-check">
            <button className="toolbar-button" type="button" disabled={probe!=='ready'||creating}
              onClick={()=>modelCheck ? forgetModels() : void checkModels(selected.id)}>
              {modelCheck ? 'Use original settings' : 'Suggest a model'}
            </button>
            {modelCheck==='loading' ? <span role="status">Reading available models…</span> :
              modelCheck==='missing' ? <span className="runtime-error" role="status">{selected.id==='ollama' ?
                'No eligible local tags. Check Ollama or restore your original settings.' :
                'No verified model list. Check sign-in or use the client default.'}</span> :
              choices ? <span className="runtime-hint" role="status">{preview?'Demo · ':''}{choices.models.length} model{choices.models.length===1?'':'s'} available. Review the first draft before sending. The selection then stays fixed.</span> :
              <span className="runtime-hint">{preview?'Simulates model discovery.':selected.id==='ollama' ?
                'Read installed local tags. No downloads.' :
                'Opens an empty ACP session to read models. The client may go online. No prompt is sent.'}</span>}
          </div>}
          {!auto && !modelCheck && selected && selected.model !== 'default' && <div className="runtime-model">
            <label className="runtime-label">Model
              <input value={model} maxLength={128} onChange={(event) => {setModel(event.target.value);account.clearEffort()}} disabled={probe !== 'ready' || creating}
                placeholder={selected.model === 'required' ? 'Enter a model ID' : 'Use harness default'} required={selected.model === 'required'}
                aria-invalid={validModel ? undefined : true} aria-describedby={selected.model === 'required' || !validModel ? modelHintId : undefined} />
            </label>
            {selected.id === 'ollama' && <div className="runtime-local-tags">
              <button type="button" className="toolbar-button" disabled={listing} onClick={() => void listModels()}>
                {listing ? 'Checking…' : 'List local models'}
              </button>
              {!!models.length && <select aria-label="Installed model tags" value={models.includes(model) ? model : ''} onChange={e => setModel(e.target.value)}>
                <option value="">Choose model</option>
                {models.map(tag => <option key={tag} value={tag}>{tag}</option>)}
              </select>}
              {listNote && <small className="runtime-hint" role="status">{listNote}</small>}
            </div>}
            {(!validModel || selected.model === 'required') && <small id={modelHintId} className={validModel ? 'runtime-hint' : 'runtime-error'}>
              {!validModel ? 'Enter a valid model ID.' : selected.id === 'ollama'
                ? 'Ollama requires an installed model tag and system curl.' : 'This harness requires a model ID.'}
            </small>}
          </div>}
          {!modelCheck && selected?.model === 'default' && <p className="runtime-hint runtime-model-default">The harness chooses the model.</p>}
          <details className="runtime-advanced"><summary>Advanced options</summary>
            <label className="runtime-label">Agent title
              <input value={title} maxLength={90} onChange={(event) => setTitle(event.target.value)} disabled={creating}
                placeholder="Optional" />
            </label>
          </details>
          {createError && <p className="runtime-error" role="alert">{createError}</p>}
        </section>
        {harnesses.length > 0 && <details className="runtime-inventory">
          <summary>Harness inventory <span>{harnesses.filter(available).length} of {harnesses.filter(h => h.supported).length} commands found</span></summary>
          <div className="runtime-inventory-controls">
            <label className="runtime-inventory-search">
              <Search size={14} aria-hidden="true" />
              <input type="search" aria-label="Search harnesses" placeholder="Search harnesses" value={harnessSearch}
                onChange={event => setHarnessSearch(event.target.value)}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Enter') event.preventDefault()
                  // WebKit otherwise cancels the whole dialog on the first Escape.
                  if (event.key === 'Escape' && harnessSearch) {
                    event.preventDefault()
                    setHarnessSearch('')
                  }
                }} />
            </label>
            <label className="runtime-inventory-installed">
              <input type="checkbox" checked={installedOnly} onChange={event => setInstalledOnly(event.target.checked)} />Installed only
            </label>
          </div>
          {visibleHarnesses.length > 0
            ? <div className="runtime-harness-list">{visibleHarnesses.map(harness => <HarnessCard key={harness.id} harness={harness} recent={historyAction(harness.id)}
              action={available(harness) ? {
                selected: harnessId === harness.id,
                disabled: probe !== 'ready' || creating,
                select: () => { selectHarness(harness.id); harnessSelect.current?.focus() },
              } : undefined} />)}</div>
            : <p className="runtime-hint runtime-inventory-empty" role="status">No harnesses match these filters.</p>}
        </details>}
      </div>
      <footer className="runtime-settings-footer">
        <p className="runtime-hint">{preview ? 'Managed turns are simulated in this preview.' :
          'This agent lasts for this app run and starts in an empty Canvas folder. Turns may consume tokens. ACP tools use the harness’s own permissions.'}</p>
        <div className="runtime-actions">
          <button type="button" className="toolbar-button" disabled={creating} onClick={close}>Cancel</button>
          <button type="submit" className="handoff-button" disabled={!canCreate}>
            <ArrowUpRight size={15} aria-hidden="true" />{creating ? 'Creating…' : 'Create managed agent'}
          </button>
        </div>
      </footer>
      </>}
    </form>
  </dialog>
}

function runnerState(runner: Runner): { text: string; tone: Tone; tooltip?: string } {
  if (runner.stopping) return { text: 'Stopping', tone: 'notice' }
  if (runner.busy && runner.paused) return { text: 'Running · queue paused', tone: 'notice' }
  if (runner.busy) return { text: 'Running', tone: 'ready' }
  if (runner.error) return { text: 'Needs attention', tone: 'error', tooltip: 'You can send a new message or resume the queued work.' }
  if (runner.paused) return { text: 'Queue paused', tone: 'notice' }
  return runner.started ? { text: 'Ready', tone: 'ready' } : { text: 'Not started', tone: 'normal' }
}

export function RuntimeComposer({ prefix='',proceed,runner, draft, setDraft, act, preview, context, label }: ComposerProps) {
  const zh=chatLanguage()
  const {control}=useNodeMode(runner.id,runner.harness,zh,true,runner.restricted)
  const [override, setOverride] = useState<Override>('auto')
  const [modelOverride,pickModel]=useState('')
  const selection=runner.choices && modelOverride ? {model:modelOverride} : override
  const snapshot = useSyncExternalStore(subscribeSnapshot, getSnapshot)
  const binding=usePinnedAccount(runner)
  const info=runner.account?binding.info:snapshot
  const routeProblem=useRouteHold(!!runner.auto,runner.harness,runner.route,info)
  const hold=runner.role&&!runner.harness?(zh?'请在 Next up 核对模型后再发送。':'Check models in Next up to enable this chat.'):binding.hold||routeProblem
  const choice = runner.route ?? (draft.trim() && !hold ?
    runner.choices ? suggestModel(runner.choices,draft,selection) :
    runner.auto ? recommend(runner.harness,draft,override,info) : null : null)
  const inputId = useId()
  const [dispatchError, setDispatchError] = useState<{ runner: string; message: string } | null>(null)
  const start = !runner.started
  const holding = runner.paused || runner.busy
  const queueFull = runner.queued >= maxQueue
  const size=prefix.length+draft.length
  const ready = !hold && Boolean(draft.trim()) && size <= maxPrompt && !runner.stopping && !queueFull
  const problem = dispatchError && dispatchError.runner === runner.id ? dispatchError.message : runner.error

  function dispatch(action: Action, text?: string) {
    setDispatchError(null)
    try {
      act(action, text, selection)
      if (action === 'send') setDraft('')
    } catch (error) {
      setDispatchError({ runner: runner.id, message: errorText(error) })
    }
  }

  function send() {
    if (ready) dispatch('send', prefix+draft)
  }

  return <form className="runtime-composer" aria-label="Canvas-managed agent controls"
    onSubmit={(event) => { event.preventDefault(); send() }}>
    <div className="runtime-composer-top">
      <label htmlFor={inputId}><MessageSquare size={13} aria-hidden="true" />{label??'Managed agent message'}</label>
      <span className="runtime-composer-state" role="status"><State {...runnerState(runner)} />
        {runner.queued > 0 && <span className="runtime-queue-count">{runner.queued} queued</span>}
      </span>
    </div>
    {runner.harness&&control}
    {runner.role&&!runner.harness&&<small>{hold}</small>}
    {runner.lastChatOnly&&<small>{zh?'上轮仅聊天。此模型未声明支持工具。':'Last turn used Chat. The selected model did not report tool support.'}</small>}
    {routable(runner.harness)&&<div className="account-binding">
      <span>{runner.account?.label??'Default CLI'}{runner.account?.budgetCents?' · $'+(runner.account.budgetCents/100).toFixed(2)+' estimated stop per turn':''}
        {runner.effort&&' · '+runner.effort+' effort'}</span>
      {binding.row&&<button type="button" className="route-link" disabled={!!binding.row.busy||runner.busy}
        onClick={()=>void accountPool.check(binding.row!)}>Refresh account</button>}
      {proceed&&!context&&<button type="button" className="route-link" disabled={runner.busy||runner.stopping||!!runner.queued}
        onClick={proceed}>Continue elsewhere</button>}
      {binding.alternate&&<small>Available backup · {binding.alternate.label}. Review before sending.</small>}
      {hold&&!runner.auto&&<small>{hold}</small>}
    </div>}
    {context && <span className="runtime-hint runtime-forward-note">{context}</span>}
    <textarea id={inputId} value={draft} rows={2} maxLength={maxPrompt}
      placeholder={preview ? 'Write a message to simulate…' : start ? 'Enter a first task…' : 'Write a message…'}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || (!event.metaKey && !event.ctrlKey) || event.nativeEvent.isComposing) return
        event.preventDefault()
        if (!event.repeat) send()
      }} />
    {runner.choices && <div className="route-choice">
      <span aria-live="polite">{runner.route?'Pinned':choice?.reason??'Type to preview'}{choice && ' · '+choice.model}</span>
      {!runner.route && <select aria-label="Suggested model override" value={modelOverride} onChange={e=>pickModel(e.target.value)}>
        <option value="">Auto</option>
        {runner.choices.models.map(model=><option key={model} value={model}>{model}</option>)}
      </select>}
      {!runner.route && <small>{runner.harness==='ollama' ? 'Local tags only. Check chat support.' :
        'Check the model and account before Start. Pricing and quota are unknown.'}</small>}
    </div>}
    {runner.auto && <div className="route-choice">
      <span>{runner.route ? 'Pinned' : choice?.reason ?? 'Auto'}{choice
        ? ' · ' + choice.model + ' · ' + (choice.effort || 'default') + ' effort'
        : !hold && ' · Type to preview'}</span>
      {!runner.route && <select aria-label="Routing preference" value={override} onChange={e => setOverride(e.target.value as Override)}>
        <option value="auto">Auto</option><option value="routine">Light</option>
        <option value="standard">Standard</option><option value="complex">Deep</option>
      </select>}
      {hold && <small>{hold}</small>}
      {!hold && runner.harness === 'codex' && !info?.windows.length && <small>Quota unknown</small>}
    </div>}
    {!prefix && size >= 7900 && <p className="runtime-hint runtime-queue-full">{size.toLocaleString('en-US')} / 8,000 characters</p>}
    {problem && problem !== hold && <p className="runtime-error" role="alert">{problem}</p>}
    {queueFull && <p className="runtime-hint runtime-queue-full">{runner.paused
      ? 'Queue is full. Resume it or clear queued messages.' : 'Queue is full. Wait for a turn to finish or clear queued messages.'}</p>}
    <div className="runtime-actions">
      <button type="button" className="toolbar-button runtime-queue-button" disabled={runner.stopping}
        aria-label={runner.paused ? 'Resume queue' : 'Pause queue'} title={runner.paused ? 'Allow queued turns to run.' : 'Hold queued turns while the current turn continues.'}
        onClick={() => dispatch(runner.paused ? 'resume' : 'pause')}>
        {runner.paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
        {runner.paused ? 'Resume queue' : 'Pause queue'}
      </button>
      <button type="button" className="toolbar-button runtime-stop-button" disabled={!runner.busy || runner.stopping}
        aria-label="Stop current turn" title="Cancel the current turn and hold the queue." onClick={() => dispatch('stop')}>
        <Square size={12} aria-hidden="true" />Stop
      </button>
      {runner.queued > 0 && <button type="button" className="icon-button" disabled={runner.stopping}
        aria-label="Clear queue" title="Drop queued messages. The current turn continues." onClick={() => dispatch('clear')}>
        <Eraser size={14} aria-hidden="true" />
      </button>}
      <button className="handoff-button" type="submit" disabled={!ready} aria-keyshortcuts="Meta+Enter Control+Enter"
        title={holding ? 'Add to the queue · Command or Control + Enter' : 'Send · Command or Control + Enter'}>
        {start ? <Play size={13} aria-hidden="true" /> : <Send size={13} aria-hidden="true" />}
        {holding ? 'Queue' : start ? 'Start' : 'Send'}
      </button>
    </div>
  </form>
}

const dollars = (n: number | null) => n == null ? 'Unavailable' : n > 0 && n < .000001 ? '<$0.000001' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })
const tokens = (n: number | null) => n == null ? '—' : n.toLocaleString('en-US')

export function TurnUsage({ data, preview }: { data: Evidence; preview: boolean }) {
  const claude = data.harness === 'claude'
  return <details className="turn-usage">
    <summary>{preview ? 'Simulated usage' : 'Turn usage'} · {(data.elapsedMs / 1000).toFixed(1)}s
      {data.input != null && ' · ' + tokens(data.input) + ' in'}
      {data.output != null && ' · ' + tokens(data.output) + ' out'}
    </summary>
    <dl>
      <dt>Requested</dt><dd>{data.requestedModel || 'Client default'} · {data.requestedEffort || 'default'} effort</dd>
      <dt>Reported model</dt><dd>{data.model || 'Unavailable'}</dd>
      <dt>Cache reads</dt><dd>{tokens(data.cached)}</dd>
      {claude && <><dt>Cache writes</dt><dd>{tokens(data.cacheWrite)}</dd></>}
      <dt>Client cost</dt><dd>{dollars(data.costUsd)}</dd>
      <dt>API estimate</dt><dd>{dollars(data.estimate)}</dd>
    </dl>
    <p>{claude ? 'Input excludes cache reads and writes. ' : data.harness === 'codex' ? 'Input includes cache reads. ' : ''}
      {data.estimate != null && 'Models.dev text rates for the ' + (data.model ? 'reported' : 'requested') + ' model. '}
      Billing and account limits are separate. A dash means the client omitted a count.</p>
  </details>
}
