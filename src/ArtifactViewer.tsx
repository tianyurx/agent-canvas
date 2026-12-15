import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { AppWindow, ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, Globe, Image, Minus, Mountain, Plus, RotateCw } from 'lucide-react'
import type { Artifact } from './artifacts'
import './artifactViewer.css'

const native = isTauri()

type Props = { item: Artifact; local: boolean; image: boolean; external: () => void }

export function artifactError(cause: unknown, saved: boolean, fallback?: string) {
  const detail = cause instanceof Error ? cause.message : String(cause ?? '')
  if (detail === 'The artifact file was not found.') {
    return saved
      ? 'File not found at this path. Use “Edit links” to update the saved path.'
      : 'File not found at this path. Rescan outputs or use “Save and edit links” to set the correct path.'
  }
  return (detail || 'Canvas could not open this item.') + (fallback ? ' Try “' + fallback + '” to open it externally.' : '')
}

export function ArtifactViewer({ item, local, image, external, saved }: Props & { saved: boolean }) {
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState('')
  const [demo, showDemo] = useState(false)
  const fallback = local ? 'Open file' : 'Open website'
  async function view() {
    if (opening) return
    if (!native) return showDemo(true)
    setError('')
    setOpening(true)
    try {
      await invoke<void>('view_artifact', { address: item.address })
    } catch (cause) {
      setError(artifactError(cause, saved, fallback))
    } finally { setOpening(false) }
  }

  return <section className="artifact-open" aria-label="Viewer">
    <div className="artifact-buttons">
      <button className="toolbar-button artifact-primary" disabled={opening} onClick={view}>
        <AppWindow size={14}/>{opening ? 'Opening…' : 'Open in Canvas'}
      </button>
      <button className="toolbar-button" onClick={() => { setError(''); external() }}>
        {fallback}<ArrowUpRight size={14}/>
      </button>
    </div>
    {error ? <p role="alert">{error}</p> : <p>{!native ? 'Offline demo · Opens a sample without accessing this address.'
      : !local ? 'Opens in an isolated web session.'
      : image ? 'View and zoom this local image on your Mac.'
      : 'Use Open file for an interactive page. Canvas shows static HTML. Scripts and linked assets are blocked.'}</p>}
    {demo && <ViewerDemo item={item} image={image} local={local} close={() => showDemo(false)}/>}
  </section>
}

// Demo content is static React markup. Addresses are displayed only as text.
function ViewerDemo({ item, image, local, close }: Omit<Props, 'external'> & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [zoom, setZoom] = useState(100)
  const [reloads, reload] = useState(0)
  const [trail, showTrail] = useState(false)
  const [visited, visit] = useState(false)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const address = trail ? new URL('/trails/mirror-lake', item.address).href : item.address
  const sample = image ? 'image' : local ? 'HTML page' : 'website'
  const title = image ? item.name : trail ? 'Mirror Lake Loop · Ridge Club' : 'Ridge Club'
  return createPortal(<dialog className="artifact-viewer" ref={dialog} aria-label="Canvas viewer" onCancel={close}>
    <header>
      <div className="viewer-controls">
        <button aria-label="Back" title="Back" disabled={!trail} onClick={() => showTrail(false)}><ChevronLeft size={18}/></button>
        <button aria-label="Forward" title="Forward" disabled={!visited || trail} onClick={() => showTrail(true)}><ChevronRight size={18}/></button>
        <button aria-label="Reload" title="Reload sample" onClick={() => reload(n => n + 1)}><RotateCw size={15}/></button>
      </div>
      <div className="viewer-address">
        {image ? <Image size={16}/> : <Globe size={16}/>}
        <span><strong>{title}</strong><bdi title={address}>{address}</bdi></span>
      </div>
      <div className="viewer-controls">
        <button aria-label="Zoom out" title="Zoom out" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}><Minus size={15}/></button>
        <button aria-label="Reset zoom" title="Reset zoom" onClick={() => setZoom(100)}>{zoom}%</button>
        <button aria-label="Zoom in" title="Zoom in" disabled={zoom >= 200} onClick={() => setZoom(zoom + 25)}><Plus size={15}/></button>
      </div>
      <button className="toolbar-button artifact-primary" onClick={close}>Done</button>
    </header>
    <div className="viewer-stage" key={String(trail) + reloads} tabIndex={0}>
      {image ? <div className="viewer-print" style={{width:'min(' + zoom * .9 + 'cqw, ' + zoom * 1.04 + 'cqh)'}}><Lake/></div>
        : <div className="viewer-site" style={{zoom: zoom / 100}}>
          <div className="ridge-brand"><Mountain size={21} strokeWidth={2.2}/>Ridge Club<span>Saturday walks</span></div>
          <article>
            <div>
              <small>{trail ? 'Trail guide' : 'The autumn series'}</small>
              <h2>{trail ? 'Mirror Lake Loop' : 'Take the long way.'}</h2>
              <p>{trail ? 'Start at the cedar grove and follow the west shore. Look for the orange trail markers at the footbridge.'
                : 'Walk with us through the pines and out to the still waters of Mirror Lake.'}</p>
              {trail ? <strong>4.2 miles · 2 hours · Easy</strong> : local ? <strong>Mirror Lake · Saturday at 9 AM</strong> :
                <button onClick={() => { visit(true); showTrail(true) }}>Explore the trail<ArrowRight size={17}/></button>}
            </div>
            <Lake/>
          </article>
        </div>}
    </div>
    <footer role="status"><span>Offline demo</span>Sample {sample} · {local ? 'No file opened' : 'No network request'}
      {!!reloads && <span key={reloads}>Reloaded</span>}
    </footer>
  </dialog>, document.body)
}

// Original illustration shared by the two offline examples.
function Lake() {
  return <svg className="viewer-lake" viewBox="0 0 500 400" role="img" aria-label="Illustration of a canoe on Mirror Lake">
    <defs>
      <linearGradient id="ridge-sky" x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="#f2a573"/><stop offset=".62" stopColor="#ffe1ab"/>
      </linearGradient>
      <linearGradient id="ridge-water" x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="#82b4a1"/><stop offset="1" stopColor="#397e78"/>
      </linearGradient>
    </defs>
    <path fill="url(#ridge-sky)" d="M0 0H500V400H0Z"/>
    <circle cx="319" cy="106" r="57" fill="#fff1c1"/>
    <path d="M78 112q12-1 18 8 4-11 17-13M147 70q10 2 13 7 7-9 17-7M132 93q7-1 10 5 3-7 10-7" fill="none" stroke="#413a33" strokeWidth="2.5"/>
    <path fill="#c57853" d="M0 187l130-58 51 25 72-57 74 70 63-56 110 58v105H0Z"/>
    <path fill="#995f4a" d="M253 97l74 70-32 22-29-46-3 23-13-20-21-9zM390 111l110 58v59l-64-34-8-33-18 14z"/>
    <path fill="#586a56" d="M0 91l117 99 45-14 55 35 73-34 32 7 94-52 84 48v100H0Z"/>
    <path fill="#32584d" d="M0 140q97 9 192 94h86q50-43 222-74v120H0Z"/>
    <path fill="url(#ridge-water)" d="M0 241H500V400H0Z"/>
    <path fill="#f5d99e" opacity=".77" d="M265 245h92l-29 4 39 4-67 3 33 6-80 5 42-7-23-6 25-3zM285 279h63l-31 4zM248 271h75l-16 3z"/>
    <path fill="#214a42" d="M0 183q89 22 218 65L0 266zM500 166Q413 209 325 241l175 14z"/>
    <g fill="#214a42">
      {Array.from({length: 40}, (_, i) => {
        const x = i < 20 ? i * 10 : 500 - (i - 20) * 8
        const size = (1 - i % 20 / 20) * (1 + Math.sin(i * 17) * .42)
        return <path key={i} transform={'translate(' + x + ' 245) scale(' + size + ')'} d="M0-94l-10 35 5-2-11 27 7-3-14 35h46L10-36l6 3-11-28 5 2Z"/>
      })}
    </g>
    <path fill="#255d57" d="M163 324l156 2-49 7-95-4zM342 300l108-5-54 7zM42 286h98l-32 4z"/>
    <path fill="#ee7039" d="M177 305q61 12 132-2l-21 17-91 1z"/>
    <path fill="#243d31" d="M177 305q61 7 132-2-66 19-132 2"/>
    <circle fill="#1c3732" cx="238" cy="285" r="6"/>
    <path fill="#f3b748" d="M225 310l6-17q7-7 15 0l7 18z"/>
    <path d="M249 297l-34 31" stroke="#543626" strokeWidth="3"/>
    <path fill="#173d37" d="M0 285l82 45 59 8 36 29 90 33H0ZM500 308l-70 47-74 14-30 31h174Z"/>
    <path fill="#0f302b" d="M0 340l115 46 63 14H0ZM500 341l-55 38-69 21h124Z"/>
  </svg>
}
