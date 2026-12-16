import { createContext, createElement, Fragment, memo, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { compiler, RuleType } from 'markdown-to-jsx/react'
import { ArrowUpRight, BookOpen, Bot, Check, ChevronRight, Copy, FileText, Globe, Paperclip, Quote, Terminal } from 'lucide-react'
import { citationSlot, markdownLimit, replyCitations, type ReplyFile } from './replyCitations'
import { browserUpdate, isProgress } from './codexMessages'
import { chatLanguage } from './CanvasComposer'
import { groupThinking, ThinkingGroup } from './ThinkingGroup'
import { conductorAttachments } from './userBubble'
import { addressOf, codeAddress, type Artifact } from './artifacts'
import { agentKey, spaceKey } from './nodes'
import type { Activity } from './types'
import { ArtifactMark, type useArtifacts } from './ArtifactViews'
import { TurnUsage } from './RuntimeUI'
import { isTauri } from '@tauri-apps/api/core'

type Library = ReturnType<typeof useArtifacts>
type Resources = { library: Library; files: Artifact[]; visit: (key: string) => void }
export const ReportResources = createContext<Resources | null>(null)
const native = isTauri()
const time = new Intl.DateTimeFormat('en-US', { hour:'2-digit', minute:'2-digit', hour12:false })
const labels = { thinking:'Thinking', assistant:'Agent', user:'You', system:'System', tool:'Tool call', result:'Tool result' }

function ReportLink({ href, children }: { href?: string; children?: ReactNode }) {
  const resources = useContext(ReportResources)
  const parsed = href ? addressOf(href) : null
  if (!parsed || !resources) return <>{children}</>
  const { files, library, visit } = resources
  const match = files.find(item => item.address === parsed.value)
  // Only indexed local assets can be inspected. No arbitrary file opens from prose.
  if (parsed.local && !match) return <>{children}</>
  return <button className="report-link" title={parsed.value} onClick={() => {
    if (match) visit(spaceKey(match.id))
    else if (!parsed.local) void library.open({address:parsed.value,name:parsed.label})
  }}>{children || parsed.label}<ArrowUpRight size={11}/></button>
}

function FileCitation({file}:{file:ReplyFile}) {
  const [open,setOpen] = useState(false)
  return <span className="reply-file">
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
      <FileText size={14}/><bdi>{file.name}</bdi><ChevronRight size={12}/>
    </button>
    {open && <span className="reply-path"><bdi>{file.path}</bdi>
      <CopyMessage text={file.path} label="Copy file path"/>
    </span>}
  </span>
}

// Render text and typography only. No raw HTML, arbitrary attributes, automatic
// image downloads or webview navigation from data in a transcript.
const allowed = new Set('div p h1 h2 h3 h4 h5 h6 strong em del s mark blockquote ol ul li code pre br hr table thead tbody tr th td span kbd sup sub'.split(' '))
const MarkdownBody = memo(function MarkdownBody({ text, user, citations }: {
  text:string; user?:boolean; citations:ReturnType<typeof replyCitations>
}) {
  const plain = <div className="report-plain">{text}</div>
  if (text.length > markdownLimit || (user && /^\s*<system_instruction>/.test(text))) return plain
  try {
    const files = citations?.files
    return compiler(citations?.body ?? text, {
      disableParsingRawHTML:true, forceBlock:true, preserveFrontmatter:user,
      renderRule(next,node,_render,state) {
        if (!files?.size || node.type !== RuleType.text || !node.text.includes('\uE000')) return next()
        return <Fragment key={state.key}>{node.text.split(citationSlot).map(part=>{
          const file = files.get(part)
          return file ? <FileCitation key={part+file.path} file={file}/> : part
        })}</Fragment>
      },
      createElement(tag, props, ...children) {
        const {key} = props
        const {href, src, alt, checked, start} = props as Record<string, unknown>
        if (tag === 'a' || tag === 'img') {
          const link = tag === 'img' ? src : href
          return <ReportLink key={key} href={typeof link === 'string' ? link : undefined}>
            {tag === 'img' ? (typeof alt === 'string' && alt || 'Image') : children}
          </ReportLink>
        }
        if (tag === 'input') return <span key={key}>{checked ? '☑ ' : '☐ '}</span>
        if (typeof tag !== 'string' || !allowed.has(tag)) return <Fragment key={key}>{children}</Fragment>
        return createElement(tag, tag === 'ol' && Number.isInteger(start) ? {key, start} : {key}, ...children)
      },
    }) ?? plain
  } catch {
    return plain
  }
})

function CopyMessage({ text, label }: { text:string; label:string }) {
  const [state, set] = useState<'idle'|'ok'|'error'>('idle')
  useEffect(() => {
    if (state === 'idle') return
    const timer = window.setTimeout(() => set('idle'), 2500)
    return () => clearTimeout(timer)
  }, [state])
  return <button type="button" className="report-copy" aria-label={label} title={label} onClick={async () => {
    try { await navigator.clipboard.writeText(text); set('ok') } catch { set('error') }
  }}>{state === 'ok' ? <Check size={13}/> : <Copy size={13}/>}
    <span aria-live="polite">{state === 'ok' ? 'Copied' : state === 'error' ? 'Select text to copy' : 'Copy'}</span></button>
}

export function ActivityEvent({ event, chat = false, latest = false, conductor = false, source = '' }: {
  event:Activity; chat?:boolean; latest?:boolean; conductor?:boolean; source?:string
}) {
  const reply = event.kind === 'assistant'
  const user = chat && event.kind === 'user'
  const [original, showOriginal] = useState(false)
  const attached = useMemo(()=>user && conductor && !original ? conductorAttachments(event.text) : null,
    [user,conductor,original,event.text])
  const raw = reply ? event.report ?? event.text : event.text
  const citations = useMemo(()=>chat && reply ? replyCitations(raw) : null,[chat,reply,raw])
  if (event.kind==='thinking') return null
  const browser = chat && browserUpdate(source,event)
  if (browser) return <details className="browser-update">
    <summary><Globe size={13}/><span>{browser}</span>
      {!!event.at && <time dateTime={new Date(event.at).toISOString()}>{time.format(event.at)}</time>}
      <ChevronRight size={13}/></summary>
    <div className="event-body">{raw}</div>
  </details>
  const text = original ? raw : citations?.copy ?? attached?.body ?? raw
  const message = chat && (reply || user)
  return <article className={'event event-' + event.kind + (event.error ? ' event-error' : '')} data-latest-reply={latest || undefined}>
    <div className="event-heading">
      {reply ? <Bot size={14}/> : isTool(event) ? <Terminal size={13}/> : null}
      <strong>{latest ? 'Latest reply' : chat && isProgress(source,event) ? (chatLanguage()?'进度':'Progress') : labels[event.kind]}</strong>
      {event.name && <span className="event-name">{event.name}</span>}
      {event.error && <span className="event-error-label">Failed</span>}
      {!!event.at && <time dateTime={new Date(event.at).toISOString()} title={new Date(event.at).toLocaleString()}>{time.format(event.at)}</time>}
      {(user || citations) && raw && <button type="button" className="report-copy report-original"
        aria-label={'Show '+(original?'formatted ':'original ')+(reply?'reply':'message')}
        onClick={()=>showOriginal(!original)}>{original?'Formatted':'Original'}</button>}
      {message && text.trim() && <CopyMessage key={original?'raw':'body'} text={text}
        label={'Copy '+(original?'original ':'')+(reply?'reply':'message')}/>}
    </div>
    {text && (message && !original ? <div className="event-body report-markdown"><MarkdownBody text={text} user={user} citations={citations}/></div>
      : <div className="event-body">{text}</div>)}
    {!original && citations?.sources && <details className="reply-memory">
      <summary><ChevronRight size={12}/><BookOpen size={13}/>Memory sources · {citations.sources.length}</summary>
      <ul>{citations.sources.map(({reference,note},i)=><li key={i}>
        <bdi>{reference}</bdi>{note && <span>{note}</span>}
      </li>)}</ul>
    </details>}
    {attached && <ul className="message-attachments" aria-label="Message attachments">
      {attached.files.map(file=><li key={file.path} title={file.path}>
        {file.selection ? <Quote size={13}/> : <Paperclip size={13}/>}
        <span dir="auto">{file.selection?'Chat selection':file.name}</span>
        <small>{file.size}</small>
      </li>)}
    </ul>}
    {event.usage && <TurnUsage data={event.usage} preview={!native} />}
  </article>
}

const isTool = (e:Activity) => e.kind === 'tool' || e.kind === 'result'
const technical = (e:Activity) => isTool(e) || (e.kind === 'user' && /^\s*<task-notification>/.test(e.text))
const identity = (event:Activity,index:number) => [event.at, event.kind, index].join('-')

export function WorkGroup({ rows }: {rows:Activity[]}) {
  const [open, set] = useState(false)
  const tools = rows.filter(e=>e.kind==='tool').length
  const results = rows.filter(e=>e.kind==='result').length
  const notes = rows.length - tools - results
  const errors = rows.filter(e=>e.error).length
  return <div className="report-work">
    <button aria-expanded={open} onClick={()=>set(!open)}>
      <ChevronRight size={13}/><Terminal size={13}/>
      {tools ? tools + (tools===1?' tool call':' tool calls') : results ? results + (results===1?' tool result':' tool results') : 'Agent notification'}
      {!!tools && !!notes && ' · '+notes+(notes===1?' update':' updates')}
      {!!errors && <span>{errors} failed</span>}
    </button>
    {open && <div className="report-trace">{rows.map((event,index)=>
      <ActivityEvent key={identity(event,index)} event={event}/>)}</div>}
  </div>
}

// Keep each user turn and its last reply visible, including replies followed by
// late tool results. Earlier progress with tool activity can be expanded in place.
export function ChatTranscript({ events, conductor, source = '', completedReport }: { events:Activity[]; conductor:boolean; source?:string; completedReport?:boolean }) {
  const blocks: ReactNode[] = []
  let work: Activity[] = []
  function flush(index:number) {
    if (work.length) blocks.push(<WorkGroup key={'work-'+identity(work[0],index-work.length)} rows={work}/>)
    work = []
  }
  let last = -1
  for (let i = events.length-1; i >= 0; i--) {
    if (events[i].kind === 'user' && !technical(events[i])) break
    if (events[i].kind === 'assistant' && !isProgress(source,events[i]) && events[i].text.trim()) { last = i; break }
  }
  let nextReply = false
  const progress = new Set<number>()
  for (let i=events.length-1; i>=0; i--) {
    const row=events[i]
    if (row.kind==='user' || row.kind==='system') nextReply=false
    if (row.kind==='assistant' && !browserUpdate(source,row)) {
      if (!row.error && nextReply && (isTool(events[i+1]) || isProgress(source,row))) progress.add(i)
      nextReply=true
    }
  }
  const {groups,moved} = groupThinking(events,source,progress)
  function showThinking(index:number) {
    const turn = groups.get(index)
    if (!turn) return
    flush(index)
    blocks.push(<ThinkingGroup key={'thinking-'+turn.key} turn={turn}/>)
  }
  events.forEach((event,index) => {
    showThinking(index)
    if (event.kind==='thinking' || moved.has(index)) return
    if (technical(event) || progress.has(index)) {work.push(event);return}
    flush(index)
    blocks.push(<ActivityEvent key={identity(event,index)} event={event} chat source={source} conductor={conductor} latest={index===last}/>)
  })
  showThinking(events.length)
  flush(events.length)
  if (last < 0 && events.length && !events.some(e=>e.kind==='assistant'||e.error)) {
    blocks.push(<p key="empty" className="inspector-hint">{completedReport
      ? chatLanguage()?'子节点已结束，这里没有记录最终回复。可查看父对话。':'Subagent finished. No final reply recorded here. Check the parent chat.'
      : 'No agent reply in these records yet.'}</p>)
  }
  return blocks
}

export function Deliverables({ owner, more, label="Artifacts" }: {owner:string; more?:()=>void; label?:string}) {
  const {files,visit,library} = useContext(ReportResources)!
  if (!files.length) return more ? null : <p role="status" className="inspector-hint">
    {library.sources.busy ? 'Checking this session for outputs…' :
      library.sources.warning || (library.sources.active ? 'No linked outputs found in the checked history. Use Link artifact to add a file or site.' : 'Auto-link outputs is off or unavailable. Use Link artifact to add a file or site.')}
  </p>
  return <section className="report-files" aria-label="Agent artifacts">
    <div><strong>{label}</strong><span>{files.length}</span>
      {more && files.length > 3 && <button onClick={more}>View all</button>}</div>
    {(more ? files.slice(0,3) : files).map(item=>{
      const kind = item.links.find(link=>link.key===agentKey(owner))?.kind
      const source = codeAddress(item.address)
      const evidence = kind==='output' ? 'File change' : kind==='reference' ? 'Mentioned' : 'Linked'
      return <button type="button" key={item.id} onClick={()=>visit(spaceKey(item.id))}
        title={source ? 'Choose an editor for ' + item.address : item.address}
        aria-label={source ? 'Edit linked source ' + item.name : undefined}
        aria-description={source ? evidence + '. Opens details to choose an editor.' : undefined}>
        <ArtifactMark item={item}/><span>{item.name}</span>
        <small>{evidence}</small><ChevronRight size={13}/>
      </button>
    })}
  </section>
}
