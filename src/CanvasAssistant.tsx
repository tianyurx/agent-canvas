import { routeProblem } from './projectPolicy'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowLeft, ArrowRight, Bot, ChartNoAxesColumn, Check, Database, Eye, Send, Square, Wrench } from 'lucide-react'
import { canvasMemory } from './canvasMemory.ts'
import { CanvasMemory } from './CanvasMemory.tsx'
import { insights, insightSummary } from './canvasInsights.ts'
import { CanvasInsights } from './CanvasInsights.tsx'
import { inspectView, viewRevision } from './canvasViewRepair'
import { actions, permitted, preferredRepair, readPlan, requestText, type Diagnostic, type Intent, type Plan, type Repair } from './assistantPlan'
import { evidence, type Reply } from './routing'
import type { Harness } from './runtime'
import { newIdentifier } from './identifier'
import './assistant.css'

export type AssistantContext = {
  warning: boolean; filtered: boolean; apply: (action: Repair) => boolean
}
type Props = { preview: boolean; context: AssistantContext; harnesses: Harness[]; setBusy: (value: boolean) => void }
type Job = {node:string; token:string; stop:boolean; finishDemo?:()=>void}
type Review = { prompt: string; view: Diagnostic; revision: unknown; intent: Intent; remember: boolean; extra: string }
type Answer = Plan & { revision: unknown; elapsed: number; reported: string | null }
const tools = ['ollama','codex','claude']
const modelOK = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,127}$/
const labels: Record<Intent,string> = {
  diagnose:'What looks wrong?', compare:'What would you like to optimize?', patch:'Reproduction or relevant code', custom:'What should this skill do?',
}

function diagnose(c: AssistantContext): Diagnostic {
  return { ...inspectView(), filtered: c.filtered, warning: c.warning }
}
function sample(r: Review) {
  const action = preferredRepair(r.view) ?? 'none'
  if (r.intent === 'diagnose') return JSON.stringify({action, advice:{
    fit:'Recenter the cards to check both ends of each link. This keeps your manual layout.',
    clear:'A filter is limiting which cards or interactions appear. Clear it, then check the relationship again.',
    layout:'A moved card may be overlapping a connection. Rebuild the layout and check the link at both ends.',
    refresh:'Read the current sources again and check whether the warning clears.',
    none:'No supported view repair is available for this state.',
  }[action]})
  return r.intent === 'compare' ? 'Review accepted results for the same kind of work. Run one repeated task on each model before changing your default.'
    : 'This offline example shows the flow only. No model ran. Review the proposed change and test the original behavior.'
}

export function CanvasAssistant({ preview, context, harnesses, setBusy }: Props) {
  const [tab, setTab] = useState<'ask'|'memory'|'stats'>('ask')
  const memory = useSyncExternalStore(canvasMemory.subscribe, canvasMemory.read)
  const stats = useSyncExternalStore(insights.subscribe, insights.read)
  const [skill, setSkill] = useState('diagnose')
  const [question, setQuestion] = useState('')
  const [lesson, setLesson] = useState('')
  const [useMemory, include] = useState(false)
  const [tool, setTool] = useState('ollama')
  const [model, setModel] = useState(preview ? 'demo-model:latest' : '')
  const [effort, setEffort] = useState('')
  const [tags, setTags] = useState<string[]>(preview ? ['demo-model:latest'] : [])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [review, setReview] = useState<Review>()
  const [answer, setAnswer] = useState<Answer>()
  const [busy, running] = useState(false)
  const [stopping, pendingStop] = useState(false)
  const [view, setView] = useState(() => diagnose(context))
  const active = useRef<Job | undefined>(undefined)
  const content = useRef<HTMLDivElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const local = tool === 'ollama'
  const selected = harnesses.find(h => h.id === tool && h.installed && h.supported)
  const custom = memory.skills.find(s => s.id === skill)
  const intent: Intent = (skill === 'diagnose' || skill === 'compare' || skill === 'patch') ? skill : 'custom'
  const extra = intent === 'custom' ? custom?.instructions || '' : intent === 'compare' ? insightSummary() : ''
  const ready = selected && (!local || tags.includes(model)) && (local || !model || modelOK.test(model))
    && (intent !== 'custom' || !!custom) && (intent !== 'compare' || !!extra) && (intent !== 'patch' || question.trim())
  const [recheck, bump] = useState(0)
  useEffect(() => {
    if (tab === 'ask') setView(diagnose(context))
    content.current?.scrollTo(0,0)
  }, [tab, context.filtered, context.warning, recheck])
  useEffect(() => {
    if (answer || error || busy) bottom.current?.scrollIntoView({block:'nearest'})
    else if (review) content.current?.scrollTo(0,0)
  }, [answer, review, busy, error])
  useEffect(() => () => {
    const a = active.current
    if (!a) return
    active.current = undefined
    a.stop = true
    if (!preview) void invoke('runtime_stop', { node: a.node, token: a.token }).catch(() => {})
    a.finishDemo?.()
  }, [preview])
  function reset() {
    setReview(undefined)
    setAnswer(undefined)
    setLesson('')
    setError('')
    bump(n => n+1)
  }
  function open(next: typeof tab) {
    if (busy || tab === next) return
    reset()
    include(false)
    setTab(next)
  }
  async function list() {
    setLoading(true)
    setError('')
    try {
      const found = preview ? ['demo-model:latest'] : await invoke<string[]>('ollama_models')
      const allowed = found.filter(t => modelOK.test(t))
      setTags(allowed)
      setModel(allowed.includes(model) ? model : '')
      if (!allowed.length) setError('No eligible local tags found. Choose another installed client.')
    } catch {
      setTags([]); setModel('')
      setError('Ollama could not be reached. Start the local service or choose another client.')
    } finally { setLoading(false) }
  }
  function prepare() {
    if (!ready || active.current) return
    const current = diagnose(context)
    const prompt = requestText(intent, question, current, useMemory ? memory.memory : '', extra)
    if (prompt.length > 8000) {
      setError('Shorten this request or leave out memory. The full prompt must fit in 8,000 characters.')
      return
    }
    reset()
    setView(current)
    setReview({ prompt, intent, view:current, revision:viewRevision(), remember:useMemory, extra })
  }
  async function send() {
    if (!review || active.current) return
    canvasMemory.refresh()
    const fresh = (!review.remember && review.intent !== 'custom' || memory === canvasMemory.read())
      && (intent !== 'diagnose' || (review.revision === viewRevision()
      && review.view.filtered === context.filtered && review.view.warning === context.warning))
    if (!ready || !fresh || intent !== review.intent || extra !== review.extra ||
      requestText(intent, question, review.view, review.remember ? memory.memory : '', extra) !== review.prompt) {
      reset()
      setError('The view, connection or selected context changed. Review a fresh request.')
      return
    }
    const issue=!preview&&routeProblem([],{harness:tool,model})
    if(issue)return setError(issue)
    const job: Job = { node: 'managed:'+newIdentifier(), token:newIdentifier(), stop:false }
    active.current = job
    running(true); setBusy(true); setError('')
    const proof = insights.begin()
    const start = performance.now()
    const details = { harness:tool, requestedModel:model, requestedEffort:effort, category:'assistant' as const }
    try {
      let reply: Reply
      if (preview) {
        await new Promise<void>(resolve => { job.finishDemo = resolve; setTimeout(resolve, 1000) })
        if (job.stop) throw { delivery:'stopped' }
        reply = { text:sample(review), input:null, output:null, model:model || null, cached:null, cacheWrite:null, costUsd:null, effort:null }
      } else {
        const request = {node:job.node, token:job.token, harness:tool, model, effort, prompt:review.prompt, history:[]}
        reply = await invoke<Reply>('runtime_turn', { request })
      }
      if (typeof reply?.text !== 'string' || !reply.text.trim()) throw Error()
      const elapsedMs = performance.now() - start
      const usage = evidence(tool, model, effort, reply, elapsedMs)
      insights.finish(proof, { ...details, outcome:'replied', elapsedMs, usage })
      if (job !== active.current) return
      const plan = readPlan(reply.text, review.intent, review.view)
      setAnswer({ ...plan, revision:review.revision, elapsed:elapsedMs, reported:usage.model })
    } catch (cause) {
      const code = (cause as {delivery?:string})?.delivery
      const outcome = code === 'not_sent' ? 'notSent' : code === 'stopped' || code === 'canceled' ? 'stopped' : 'unconfirmed'
      insights.finish(proof, { ...details, elapsedMs: performance.now()-start, outcome })
      if (job !== active.current) return
      setError(outcome === 'notSent' ? job.stop ? 'Message not sent. No automatic retry.' : 'Message not sent. Recheck the client and model.' :
        outcome === 'stopped' ? preview ? 'Simulation stopped.' : 'Local request stopped. Check remote activity in the client.'
          : 'No confirmed answer. Check the client before trying again. No automatic retry.')
    } finally {
      if (job === active.current) {
        active.current = undefined
        running(false); setBusy(false); pendingStop(false); setReview(undefined); include(false)
      }
    }
  }
  async function stop() {
    const job = active.current
    if (!job || job.stop) return
    pendingStop(true); job.stop = true
    if (preview) job.finishDemo?.()
    else try { await invoke('runtime_stop', { node:job.node, token:job.token }) }
    catch {
      if (job === active.current) {
        pendingStop(false); job.stop = false
        setError('Stop unconfirmed. Wait for a reply or try Stop again.')
      }
    }
  }
  function apply(repair: Repair, revision: unknown) {
    if (busy || revision !== viewRevision() || !permitted(diagnose(context)).includes(repair) || !context.apply(repair)) {
      reset()
      setError('The view changed. Inspect it again before applying a repair.')
    }
  }
  const selector = review ? null : <>
    <div className="ca-grid">
      <label className="runtime-label">Skill
        <select value={custom || intent !== 'custom' ? skill : ''} onChange={e=>{reset(); setSkill(e.target.value)}}>
          <option value="diagnose">Troubleshoot canvas</option>
          <option value="compare">Compare models</option>
          <option value="patch">Draft a code fix</option>
          {intent === 'custom' && !custom && <option value="" disabled>Choose another skill</option>}
          {memory.skills.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label className="runtime-label">Assistant provider
        <select value={tool} disabled={loading} onChange={e=>{reset();setTool(e.target.value); setModel('');setEffort('')}}>
          {tools.map(id=>{
            const h = harnesses.find(x=>x.id===id)
            return <option key={id} value={id} disabled={!h?.installed}>{id==='ollama'?'Ollama · local':id==='claude'?'Claude Code':'Codex'}{!h?.installed && h?' · unavailable':''}</option>
          })}
        </select>
      </label>
    </div>
    {local ? <div className="ca-local">
      <label className="runtime-label">Local model
        <select value={model} onChange={e=>{setModel(e.target.value);reset()}} disabled={!tags.length || loading}>
          <option value="">Choose an installed model</option>
          {tags.map(t=><option key={t}>{t}</option>)}
        </select>
      </label>
      <button type="button" disabled={loading || !selected} className="toolbar-button" onClick={()=>void list()}>{loading?'Checking…':'List local models'}</button>
    </div> : <div className="ca-grid">
      <label className="runtime-label">Model ID
        <input value={model} maxLength={128} placeholder="Client default" aria-invalid={!!model && !modelOK.test(model)}
          onChange={e=>{setModel(e.target.value.trim());reset()}} />
      </label>
      <label className="runtime-label">Reasoning effort
        <select value={effort} onChange={e=>{setEffort(e.target.value);reset()}}><option value="">Client default</option>
          <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
      </label>
    </div>}
    {!selected && !!harnesses.length && <p className="ca-muted">Client unavailable. Choose an installed provider. View repairs work without a model.</p>}
    {intent === 'diagnose' && <div className="ca-health">
      <span><b>{view.nodes}</b> {view.nodes === 1 ? 'card' : 'cards'}</span>
      <span><b>{view.edges}</b> {view.edges === 1 ? 'link' : 'links'}</span><span><b>{view.offscreen}</b> offscreen</span>
      <span><b>{view.moved}</b> moved</span>{view.filtered && <span>Filters active</span>}{view.warning && <span>Read warning</span>}
    </div>}
    {intent === 'compare' && <p className="ca-muted">{extra ? 'Includes local summary rows only. Check the sample size before drawing conclusions.' :
      stats.enabled ? 'Complete a Canvas turn to start a local summary.' :
      'No local summary. Check tracking in Model insights.'}</p>}
    {intent === 'patch' && <p className="ca-muted">Paste only code you may share. The assistant can draft a fix and test. It cannot rewrite the installed app.</p>}
    <label className="runtime-label">{labels[intent]}
      <textarea value={question} maxLength={intent === 'patch'?6200:2000} rows={intent === 'patch'?6:3}
        placeholder={intent==='diagnose'?'For example, a link disappeared after I dragged a card.':intent==='compare'?'Compare speed and verified results for similar work.':'Describe the task…'}
        onChange={e=>{setQuestion(e.target.value);setAnswer(undefined);setError('')}}/>
    </label>
    <div className="ca-line">
      <label className="ca-check"><input type="checkbox" disabled={!memory.memory.trim()} checked={!!memory.memory.trim() && useMemory}
        onChange={e=>include(e.target.checked)}/> Include personal memory</label>
      <button type="button" className="handoff-button" disabled={!ready || loading} onClick={prepare}><Eye size={14}/> Review request</button>
    </div>
  </>
  return <>
    <div className="ca-menu" role="group" aria-label="Assistant settings">
      <button type="button" aria-pressed={tab==='ask'} disabled={busy || loading} onClick={()=>open('ask')}><Bot size={15}/> Ask Canvas</button>
      <button type="button" aria-pressed={tab==='memory'} disabled={busy || loading} onClick={()=>open('memory')}><Database size={14}/> Memory &amp; skills</button>
      <button type="button" aria-pressed={tab==='stats'} disabled={busy || loading} onClick={()=>open('stats')}><ChartNoAxesColumn size={14}/> Model insights</button>
    </div>
    <div ref={content} className="runtime-dialog-content ca-content">
      {tab === 'memory' ? <CanvasMemory preview={preview} lesson={lesson}/> : tab === 'stats' ? <CanvasInsights preview={preview}/> :
      <section className="ca-ask" aria-label="Ask Canvas">
        {preview && <p className="ca-demo">Offline demo · Simulated replies. No model calls or saved data.</p>}
        {!review && !answer && <p className="ca-muted">Check a canvas issue or choose another skill. Each request starts fresh. No automatic file or chat attachments.</p>}
        {!answer && selector}
        {review && <>
          <strong>{selected?.name} · {model || 'Client default'}{effort && ' · '+effort}</strong>
          <p className="ca-muted">{preview?'Check this sample prompt.':local?'Sends this prompt to your local Ollama service. No transcript or prior replies are added.':
            'Your installed client may send this prompt to its provider, run configured services and use credits. Check the active account first.'}</p>
          <pre className="ca-prompt" aria-label="Prompt to send" tabIndex={0}>{review.prompt}</pre>
          <div className="ca-line">
            <span className="ca-muted">{review.prompt.length.toLocaleString()} characters · {stats.enabled?'Local statistics on':'Tracking off'}</span>
            {busy ? <button type="button" className="toolbar-button" disabled={stopping} onClick={()=>void stop()}><Square size={12}/>{stopping?'Stop requested':'Stop'}</button> :
              <div className="ca-buttons">
                <button type="button" className="toolbar-button" onClick={reset}><ArrowLeft size={13}/> Edit</button>
                <button type="button" className="handoff-button ca-send" onClick={()=>void send()}><Send size={14}/>{preview?'Simulate request':'Send to '+selected?.name}</button>
              </div>}
          </div>
          {busy && <p className="ca-muted" role="status">Waiting for a reply…</p>}
        </>}
        {answer && <>
          <div className="ca-line"><strong>{preview?'Simulated reply':selected?.name+' reply'}</strong>
            <span className="ca-muted">{answer.reported || 'Model unreported'} · {(answer.elapsed/1000).toFixed(1)} s</span></div>
          <pre className="ca-answer" aria-label="Assistant reply" tabIndex={0}>{answer.text}</pre>
          {answer.action && <div className="ca-plan">
            <div><strong><Wrench size={13}/> {actions[answer.action].title}</strong><p>{actions[answer.action].effect}</p></div>
            <button type="button" className="handoff-button" onClick={()=>apply(answer.action!,answer.revision)}><Check size={14}/> Apply repair</button>
          </div>}
          <div className="ca-line"><button type="button" className="toolbar-button" onClick={reset}><ArrowLeft size={13}/> Back to request</button>
            <button type="button" className="toolbar-button" onClick={()=>{open('memory');setLesson(answer.text.slice(0,2000))}}>Record a lesson <ArrowRight size={13}/></button></div>
        </>}
        {error && <p role="alert" className="runtime-error">{error}</p>}
        {!review && !answer && intent === 'diagnose' && <details className="ca-tools"><summary>Repair without a model</summary>
          {permitted(view).map(action=><div className="ca-line" key={action}>
            <span>{actions[action].effect}</span>
            <button className="toolbar-button" type="button" onClick={()=>apply(action,viewRevision())}>{actions[action].title}</button>
          </div>)}
        </details>}
        <div ref={bottom}/>
      </section>}
    </div>
  </>
}
