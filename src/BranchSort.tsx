import { ArrowDownWideNarrow, Check } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { modes, type Mode, type Order } from './branchOrder'

export function BranchSort({order,apply,failed}: {
  order:Order; apply:(changes:Partial<Order>)=>void; failed:boolean
}) {
  const [open,setOpen]=useState(false)
  const host=useRef<HTMLDivElement>(null)
  const button=useRef<HTMLButtonElement>(null)
  const close=useCallback(()=>{setOpen(false);button.current?.focus()},[])
  useEffect(()=>{
    if(!open) return
    const outside=(e:Event)=>{if(e.target instanceof Node && !host.current?.contains(e.target))setOpen(false)}
    // A pointer click on a checkbox need not move focus inside the panel in WebKit.
    const escape=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.stopPropagation();close()}
    }
    document.addEventListener('keydown',escape,true)
    document.addEventListener('pointerdown',outside)
    document.addEventListener('focusin',outside)
    return ()=>{
      document.removeEventListener('keydown',escape,true)
      document.removeEventListener('pointerdown',outside)
      document.removeEventListener('focusin',outside)
    }
  },[open,close])
  return <div className="branch-sort" ref={host}>
    <button type="button" aria-label="Sort nodes" aria-expanded={open} title={'Sort nodes · '+modes[order.mode]}
      ref={button} onClick={()=>setOpen(!open)}><ArrowDownWideNarrow size={15}/></button>
    {open && <div role="group" aria-label="Node order" className="path-options branch-options nowheel">
      <strong>Sort within each branch</strong>
      {(Object.keys(modes) as Mode[]).map(mode=>
        <button type="button" key={mode} disabled={!order.remember && (mode==='recent'||mode==='frequent')}
          aria-pressed={order.mode===mode} onClick={()=>{apply({mode});close()}}>
          <span>{modes[mode]}</span>{order.mode===mode&&<Check size={14}/>}
        </button>)}
      <p>{order.mode==='smart'?'Needs attention, running, then recent results.':
        order.mode==='created'?'Uses session or local log creation time. Unknown dates come last.':
        'Based on cards you open here in the last 7 days.'} Choose again to reorder. Pins come first. Layout resets dragged positions.</p>
      <label><input type="checkbox" checked={order.remember}
        onChange={e=>apply({remember:e.target.checked,visits:[],
          mode:!e.target.checked && (order.mode==='recent'||order.mode==='frequent') ? 'smart' : order.mode})}/>Remember opens for 7 days</label>
      {!order.remember && <p>Open history is off. Use Smart or Newest created.</p>}
      {failed&&<p role="alert">Changes apply to this view only. Local storage is unavailable.</p>}
    </div>}
  </div>
}
