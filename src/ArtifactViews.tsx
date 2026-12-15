import { useEffect, useMemo, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { exampleBookmarks } from './demoTasks'
import type { Task } from './workbenches'
import { SourceEditor } from './SourceEditor'
import { CodeAlerts } from './CodeHistory'
import { ArtifactViewer, artifactError } from './ArtifactViewer'
import { ArrowUpRight, CodeXml, ChevronRight, FileText, Globe, Image, Pin, RefreshCw, Link2, PanelRightClose, Pencil, Plus, Trash2, X } from 'lucide-react'
import type { useArtifactSources } from './useArtifactSources'
import { addressOf, codeAddress, imageAddress, joinArtifacts, restoreArtifacts, saveArtifact, type Artifact } from './artifacts'
import { spaceKey, type AgentNode } from './nodes'
import './artifacts.css'

const native = isTauri()
const canView = !native || /Macintosh|Mac OS/.test(navigator.userAgent)
const libraryKey = 'canvas.artifacts.v1'
type Nodes = Map<string, AgentNode>
type Visit = (key: string) => void
type Editing = { owner?: string; item?: Artifact; taskId?: string }

function readLibrary() {
  try {
    return { items: native ? restoreArtifacts(localStorage.getItem(libraryKey)) : location.hash==='#tasks' ? exampleBookmarks() : [], issue: '' }
  } catch {
    return { items: [], issue: 'The artifact library could not be read. Saving is disabled to protect existing links.' }
  }
}

export function useArtifacts(sources: ReturnType<typeof useArtifactSources>) {
  const [library, setLibrary] = useState(readLibrary)
  const [editing, edit] = useState<Editing | null>(null)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 5500)
    return () => clearTimeout(timer)
  }, [notice])
  function save(items: Artifact[], keepOpen = false) {
    if (library.issue) throw new Error(library.issue)
    if (native) {
      try { localStorage.setItem(libraryKey, JSON.stringify(items)) }
      catch { throw new Error('Could not save the library to this device. Check available storage.') }
    }
    setLibrary({ items, issue: '' })
    if (!keepOpen) edit(null)
  }
  async function open(item: Pick<Artifact, "name" | "address">) {
    if(codeAddress(item.address))return setNotice('Choose a local editor in Artifact details.')
    if (!native) return setNotice('Demo only. The desktop app opens ' + item.name + ' in your default app.')
    try {
      await invoke('open_artifact', { address: item.address })
      setNotice('')
    } catch (error) { setNotice(artifactError(error, library.items.some(a => a.address === item.address))) }
  }
  const ids = useRef(new Map<string,string>())
  const items = useMemo(() => joinArtifacts(library.items,sources.groups,ids.current,sources.hidden),
    [library.items,sources.groups,sources.hidden])
  const [filter,setFilter]=useState<'All'|'Code'|'Other'>(!native && location.hash==='#code'?'Code':'All')
  const codeCount=useMemo(()=>items.filter(item=>codeAddress(item.address)).length,[items])
  const shown=useMemo(()=>filter==='All'?items:items.filter(item=>codeAddress(item.address)===(filter==='Code')),[items,filter])
  return { ...library, bookmarks:library.items, items, shown, codeCount, filter, setFilter, sources, editing, edit, save, open, notice, warn:setNotice, dismiss: () => setNotice('') }
}
type Library = ReturnType<typeof useArtifacts>
type Props = { library: Library; visit: Visit }

export function ArtifactMark({ item }: { item: Artifact }) {
  if (codeAddress(item.address)) return <CodeXml size={14}/>
  if (imageAddress(item.address)) return <Image size={14} />
  if (/\.html?$/i.test(item.address)) return <Globe size={14}/>
  return addressOf(item.address)?.local ? <FileText size={14} /> : <Globe size={14} />
}

export function ArtifactShelf({ library, visit, active, owner, change }: Props & { change:(value:Library["filter"])=>void; active: string | null; owner?: string }) {
  const sources = library.sources
  const [filter,setFilter] = useState('')
  const visible = library.shown.filter(item=>[item.name,item.address].join(' ').toLowerCase().includes(filter.toLowerCase().trim()))
  const saved = new Set(library.bookmarks.map(item=>item.id))
  return <section className="artifact-shelf" aria-label="Artifacts">
    <div className="shelf-title">Artifacts <span>{library.items.length}</span>
      <button className="icon-button" aria-label="Add artifact" title="Add artifact" onClick={() => library.edit({ owner })}><Plus size={15} /></button>
    </div>
    {sources.available && <div className="discovery-control">
      <button type="button" aria-pressed={sources.active} onClick={sources.toggle}
        title={native ? 'Look for source files, local images, HTML and preview URLs in recent agent output' : 'Use sample agent outputs'}>
        <span aria-hidden="true"/>{native ? 'Auto-link outputs' : 'Sample outputs'}
      </button>
      {native && sources.active && <button className="icon-button" aria-label="Rescan outputs" title="Rescan outputs and restore hidden items"
        onClick={sources.rescan} disabled={sources.busy}><RefreshCw className={sources.busy?'spin':''} size={12}/></button>}
    </div>}
    {sources.warning && <p role="status">{sources.warning}</p>}
    {library.issue && <p role="alert">{library.issue}</p>}
    <CodeAlerts/>
    {!library.items.length && !library.issue && <button className="shelf-empty" onClick={() => library.edit({ owner })}><Link2 size={14} />Link a website or file</button>}
    {(library.codeCount>0 || library.filter!=='All') && <div className="artifact-kinds" role="group" aria-label="Artifact type">
      {(['All','Code','Other'] as const).map(k=><button key={k} aria-pressed={library.filter===k} title={'Filter artifacts on the canvas and in this list'}
        onClick={()=>{setFilter('');change(k)}}>{k}{k==='Code'?' '+library.codeCount:''}</button>)}
    </div>}
    {(library.items.length>5 || filter) && <input className="shelf-search" type="search" aria-label="Find artifacts"
      placeholder="Find artifacts" value={filter} onChange={e=>setFilter(e.target.value)} />}
    {!!library.items.length && !visible.length && <p>No matching artifacts</p>}
    <div className="shelf-items">
      {visible.map(item => <div key={item.id} className="shelf-row" data-active={spaceKey(item.id) === active}>
        <button className="shelf-link" title={item.address} onClick={() => visit(spaceKey(item.id))}>
          <ArtifactMark item={item} /><span>{item.name}</span>
          {item.links.length>1 && <small title="Linked nodes">{item.links.length}</small>}
          {saved.has(item.id) && <Pin size={10} aria-label="Saved" />}
        </button>
        {codeAddress(item.address)?<button className="icon-button" title={'Choose an editor for ' + item.address} aria-label={'Edit source ' + item.name} onClick={()=>visit(spaceKey(item.id))}><Pencil size={13}/></button>
          :<button className="icon-button" title={'Open ' + item.address} aria-label={'Open ' + item.name} onClick={() => void library.open(item)}><ArrowUpRight size={15} /></button>}
      </div>)}
    </div>
  </section>
}

export function ArtifactLinks({ owner, library, visit, buttonOnly }: Props & { owner: string; buttonOnly?:boolean }) {
  const items = buttonOnly ? [] : library.items.filter(item => item.links.some(link => link.key === owner))
  return <div className="artifact-links" data-linked={items.length > 0}>
    <button onClick={() => library.edit({ owner })} aria-label="Link artifact" title="Link artifact">
      <Link2 size={14} />{items.length ? 'Link' : 'Link artifact'}
    </button>
    {items.map(item => <div key={item.id}>
      <button title={'Show links for ' + item.name} onClick={() => visit(spaceKey(item.id))}><ArtifactMark item={item} />{item.name}</button>
      {codeAddress(item.address)?<button aria-label={'Edit linked source ' + item.name} title={'Choose an editor for ' + item.address}
        onClick={()=>visit(spaceKey(item.id))}><Pencil size={12}/></button>:
        <button aria-label={'Open linked ' + item.name} title={'Open ' + item.address} onClick={() => void library.open(item)}><ArrowUpRight size={13} /></button>}
    </div>)}
  </div>
}

function info(node: AgentNode) {
  return node.agent
    ? [node.agent.provider, node.kind, node.space.name, node.agent.sid || node.agent.id].filter(Boolean).join(' · ')
    : 'Workspace · ' + node.space.project
}

export function ArtifactPanel({ library, item, nodes, visit, close, remove, relatedTasks, openTask }: Props & {
  relatedTasks: Task[]; openTask: (task: Task) => void
  item: Artifact; nodes: Nodes; close: () => void; remove: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const address = addressOf(item.address)!
  const saved = library.bookmarks.find(a=>a.id === item.id)
  const detected = item.links.some(link=>link.kind)
  const observed = item.links.find(link=>link.kind && !link.key.startsWith('agent:managed:'))
  const [preview, setPreview] = useState('')
  const [loading, setLoading] = useState(false)
  const code = codeAddress(item.address)
  const html = address.local && /\.html?$/i.test(item.address)
  const image = !code && (address.local ? /\.(png|jpe?g|webp|gif)$/i.test(item.address) : imageAddress(item.address))
  const viewer = canView && (!address.local || html || image)
  async function loadImage() {
    if (!native || !observed || loading) return
    setError('')
    setPreview('')
    setLoading(true)
    try {
      const bytes = await invoke<ArrayBuffer>('preview_artifact', { id:observed.key.slice('agent:'.length), address:item.address })
      const mime = item.address.split('.').pop()!.toLowerCase().replace('jpg','jpeg')
      const reader = new FileReader()
      const data = await new Promise<string>((resolve,reject) => {
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error('Could not display this image.'))
        reader.readAsDataURL(new Blob([bytes], {type:'image/'+mime}))
      })
      setPreview(data)
    } catch (cause) { setError(artifactError(cause, !!saved)) }
    finally { setLoading(false) }
  }
  return <aside className="inspector" aria-label="Artifact details">
    <header className="inspector-bar"><span><Link2 size={15} />Artifact details</span>
      <button className="icon-button" aria-label="Hide details" onClick={close}><PanelRightClose size={16} /></button>
    </header>
    <div className="link-scroll artifact-info">
      <div className="summary-eyebrow"><span><ArtifactMark item={item} /> {code?'Source code':html?'Web page':image ? 'Image' : address.local ? 'Local file' : 'Website'}</span>
        <span>{saved ? 'Saved locally' : native ? 'Detected' : 'Sample'}</span></div>
      <div className="summary-title"><h2>{item.name}</h2></div>
      <p className="artifact-address">{item.address}</p>
      {viewer && <ArtifactViewer key={item.address} item={item} saved={!!saved} local={address.local} image={image} external={() => void library.open(item)}/>}
      {(code||html)&&<SourceEditor address={item.address} pinned={!!saved} writers={item.links.filter(l=>l.kind==='output').length}/>}
      {!!preview && <img className="artifact-preview" alt={item.name} src={preview}
        onError={() => { setPreview(''); setError('Could not decode this image. Try opening the original file.') }}/>}
      <div className="artifact-buttons">
        {native && address.local && image && observed && <button className="toolbar-button" disabled={loading} onClick={() => void loadImage()}>
          <Image size={13} />{loading ? 'Loading…' : preview ? 'Refresh preview' : 'Preview image'}
        </button>}
        {!code && !viewer && <button className="toolbar-button artifact-primary" onClick={() => void library.open(item)}>
          {address.local ? 'Open file' : 'Open website'}<ArrowUpRight size={14} />
        </button>}
        <button className="toolbar-button" onClick={() => { setConfirm(false); library.edit({ item }) }}><Pencil size={12} />{saved ? 'Edit links' : 'Save and edit links'}</button>
        {!saved && <button className="toolbar-button" onClick={() => {
          try {
            const record = { ...item, links:item.links.map(({key,at})=>({key,at})) }
            library.save([record,...library.bookmarks])
          } catch(cause) { setError(String(cause)) }
        }}><Pin size={12}/>Keep in library</button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {!!relatedTasks.length && <><h3>Deliverable for · {relatedTasks.length}</h3>
        {relatedTasks.map(task=><button className="node-jump" key={task.id} onClick={()=>openTask(task)}>
          <Link2 size={13}/><span>{task.name}</span><ChevronRight size={14}/>
        </button>)}
      </>}
      <h3>Linked nodes · {item.links.length}</h3>
      {item.links.map(({ key, at, kind }) => {
        const node = nodes.get(key)
        return node ? <button className="node-jump" key={key} onClick={() => visit(key)}>
          <Link2 size={13} /><span>{node.agent?.title || node.space.name}<small>{info(node)}</small><small className="artifact-proof">
            {kind === 'output' ? 'File change recorded' : kind === 'reference' ? 'Mentioned in reply' : 'Linked manually'}
            {at>0 && ' · '+new Date(at).toLocaleString()}
          </small></span><ChevronRight size={14} />
        </button> : <p key={key} className="inspector-hint">Outside current sources · {key}</p>
      })}
      <p className="inspector-hint">{detected
        ? 'Detected in recent output. A mention alone cannot confirm an edit or deployment. Check the address before opening.'
        : item.links.length ? 'These manual links do not verify edits or deployments.' : 'Use Edit links to connect a workspace, session or subagent.'}</p>
      {!saved ? <button className="artifact-remove" onClick={() => {library.sources.hide(item.address); close()}}>Hide until rescan</button>
        : !confirm ? <button className="artifact-remove" onClick={() => setConfirm(true)}><Trash2 size={13} />Remove from library</button> : <>
        <p className="inspector-hint">Remove this bookmark and its saved links? Your file or website stays intact. {!!relatedTasks.length && 'Tasks using this deliverable will show an unavailable link. '}{detected && 'Recent agent activity can still show this item.'}</p>
        <div className="artifact-buttons">
          <button className="toolbar-button" onClick={() => setConfirm(false)}>Cancel</button>
          <button className="toolbar-button" onClick={() => {
            try { remove() } catch (cause) { setError((cause as Error).message) }
          }}>Remove artifact</button>
        </div>
      </>}
    </div>
  </aside>
}

export function ArtifactDialog({ library, nodes, visit, editing, deliver }: Props & {
  nodes: Nodes; editing: Editing; deliver: (taskId: string, id: string) => Promise<void>
}) {
  const { item, owner, taskId } = editing
  const dialog = useRef<HTMLDialogElement>(null)
  const [target, setTarget] = useState(item?.id ?? '')
  const current = library.items.find(a => a.id === target)
  const [name, setName] = useState(item?.name ?? '')
  const [address, setAddress] = useState(item?.address ?? '')
  const [picks, setPicks] = useState(() => new Set([...(item?.links.map(link => link.key) ?? []), ...(owner ? [owner] : [])]))
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(40)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const saved = library.bookmarks.find(a=>a.id === (current?.id ?? item?.id))
  const existing = !item && current
  const canonical = addressOf(address)?.value
  const duplicate = !current && library.items.find(a => a.address === canonical)
  const options = new Map([...nodes].filter(([, node]) => node.space.source !== 'artifact'))
  const matches = [...new Set([...(current?.links.map(link => link.key) ?? []), ...(owner ? [owner] : []), ...options.keys(), ...picks])]
    .filter(key => {
      if (!query.trim()) return true
      const node = options.get(key)
      return [key, node?.agent?.title, node?.space.name, node && info(node)].join(' ').toLowerCase().includes(query.trim().toLowerCase())
    })
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const title = taskId ? 'Add deliverable' : item ? 'Edit artifact' : 'Link artifact'
  return <dialog className="artifact-dialog" ref={dialog} aria-label={title}
    onCancel={event => { event.preventDefault(); if (!saving) library.edit(null) }}>
    <form inert={saving} aria-busy={saving} onSubmit={async event => {
      event.preventDefault()
      if (saving) return
      setSaving(true)
      setError('')
      try {
        // Deliverables are stable bookmarks. Linking a discovered output to a task
        // must not silently save observed agent links as manual evidence.
        const bookmark = library.bookmarks.find(a=>a.address===(existing ? existing.address : canonical))
        if (taskId && bookmark) {
          await deliver(taskId, bookmark.id)
          library.edit(null)
          return
        }
        const next = saveArtifact(library.bookmarks, { id: saved?.id, address: existing ? existing.address : address,
          name: existing ? existing.name : name, keys: taskId ? [] : [...picks] })
        const selected = current ?? item ?? duplicate
        if (!saved && selected && !library.bookmarks.some(a=>a.id===next[0].id) && selected.address===next[0].address) {
          next[0].id = selected.id
        }
        library.save(next, !!taskId)
        if (taskId) {
          try {
            await deliver(taskId,next[0].id)
            library.edit(null)
          } catch (cause) { setError('Bookmark saved, but the task link failed. ' + (cause as Error).message) }
        } else visit(spaceKey(next[0].id))
      } catch (cause) { setError((cause as Error).message) }
      finally { setSaving(false) }
    }}>
      <header><Link2 size={17} />{title}
        <button type="button" className="icon-button" aria-label="Close artifact editor" onClick={() => library.edit(null)}><X size={16} /></button>
      </header>
      {!item && !!library.items.length && <label>Artifact
        <select value={target} onChange={e => {
          const value = e.target.value
          const saved = library.items.find(a => a.id === value)
          setTarget(value)
          setPicks(new Set([...(saved?.links.map(link => link.key) ?? []), ...(owner ? [owner] : [])]))
          setError('')
        }}>
          <option value="">New website or file</option>
          {library.items.map(a => <option key={a.id} value={a.id}>{a.name} · {a.address}</option>)}
        </select>
      </label>}
      {existing ? <p className="artifact-address">{existing.address}</p> : <>
        <label>URL or absolute file path
          <input placeholder="https://example.com or a full file path" autoComplete="off" spellCheck={false} maxLength={4096}
            required value={address} onChange={e => { setAddress(e.target.value); setError('') }} />
        </label>
        <p>{duplicate ? 'Already saved as ' + duplicate.name + '. Existing links will be kept.'
          : 'HTTP(S), localhost, source code, HTML, PDF, images, Markdown or text. Avoid secrets.'}</p>
        <label>Display name (optional)<input placeholder="Project preview" value={name} maxLength={96} onChange={e => setName(e.target.value)} /></label>
      </>}
      {taskId ? <p>Save this bookmark as a deliverable. Other tasks and agent links stay unchanged. File contents are not copied.</p> : <>
      {current?.links.some(link=>link.kind) && <p>Checked links will be saved. Recent activity can still show unchecked nodes.</p>}
      {!picks.size && !(duplicate && duplicate.links.length) && <p>Select a node to draw a link. With none selected, only the bookmark will be saved.</p>}
      <label>Linked nodes · {picks.size}
        <input type="search" placeholder="Find workspaces, sessions or subagents" onChange={e => { setQuery(e.target.value); setLimit(40) }} />
      </label>
      <div className="artifact-options">
        {matches.slice(0, limit).map(key => {
          const node = options.get(key)
          return <label key={key} title={node ? info(node) : key}>
            <input type="checkbox" checked={picks.has(key)} onChange={event => {
              const updated = new Set(picks)
              if (event.target.checked) updated.add(key)
              else updated.delete(key)
              setPicks(updated)
            }} />
            <span>{node?.agent?.title || node?.space.name || key}<small>{node ? info(node) : 'Outside current sources'}</small></span>
          </label>
        })}
        {!matches.length && <p>No matching nodes in the enabled sources.</p>}
        {matches.length > limit && <button type="button" className="toolbar-button" onClick={() => setLimit(limit + 40)}>Show more</button>}
      </div>
      </>}
      {error && <p role="alert">{error}</p>}
      <footer><span>{native ? 'Saved on this device' : 'Demo · Resets on reload'}</span>
        <button type="button" className="toolbar-button" onClick={() => library.edit(null)}>Cancel</button>
        <button type="submit" className="toolbar-button artifact-primary" disabled={saving}>{saving ? 'Saving…' : taskId ? 'Link deliverable' : 'Save artifact'}</button>
      </footer>
    </form>
  </dialog>
}
