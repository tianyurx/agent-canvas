import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Waypoints, X } from 'lucide-react'
import { pathOptions, connectionCategories } from './connectionFilters'
import { relationColor, handoffColor } from './RelationEdge'
import type { Relation } from './types'
import './pathPicker.css'

const names: Record<string, string> = {
  ...connectionCategories, '': 'All paths', wait: 'Waiting', artifact: 'Artifacts',
  message: 'Messages', handoff: 'Handoffs', structure: 'Structure',
}

export function PathPicker({items, value, change}: {
  items: Relation[]; value: string; change: (kind: string) => void
}) {
  const [open, setOpen] = useState(false)
  const host = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    function outside(event: Event) {
      if (event.target instanceof Node && !host.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  function choose(kind: string) {
    setOpen(false)
    trigger.current?.focus()
    change(kind)
  }
  const label = names[value] ?? value
  return <div className="path-picker" ref={host}
    onKeyDown={event => {
      if (open && event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        trigger.current?.focus()
      }
    }}>
    <button type="button" ref={trigger} aria-expanded={open} aria-controls={open?'canvas-path-options':undefined}
      className={'toolbar-button path-toggle'+(value || open?' is-active':'')}
      aria-label={'Filter paths · '+label} title={'Filter paths · '+label} onClick={()=>setOpen(!open)}>
      <Waypoints size={14}/><span>{value ? label : 'Paths'}</span><ChevronDown size={12}/>
    </button>
    {value && <button type="button" className="path-clear" title="Show all paths" aria-label="Show all paths" onClick={()=>choose('')}>
      <X size={13}/>
    </button>}
    {open && <div id="canvas-path-options" role="group" aria-label="Show paths" className="path-options">
      <strong>Show paths</strong>
      {pathOptions(items,value).map(kind=>
        <button type="button" key={kind} data-path={kind} aria-pressed={value===kind}
          onClick={()=>choose(kind)}>
          {kind ? <i style={{color:kind==='handoff'?handoffColor:relationColor(kind)}}/> : <Waypoints size={15}/>}
          <span>{names[kind] ?? kind}</span>{value===kind && <Check size={14}/>}
        </button>)}
      <p>Waiting shows recorded wait requests. For current status, use Filter → Waiting only.</p>
    </div>}
  </div>
}
