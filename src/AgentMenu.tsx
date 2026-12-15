import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { GitBranch, Route } from 'lucide-react'
import { chatLanguage } from './CanvasComposer'
import { displayName } from './nodeNames'
import type { Agent } from './types'

export type MenuAnchor={agent:Agent; x:number; y:number; element:HTMLElement}
export type AgentAction='branch'|'handoff'

export function AgentMenu({anchor,close,choose}:{
  anchor:MenuAnchor; close:()=>void; choose:(action:AgentAction)=>void
}){
  const panel=useRef<HTMLDivElement>(null)
  const zh=chatLanguage()
  useLayoutEffect(()=>{
    const menu=panel.current!
    const margin=8
    menu.style.left=Math.max(margin,Math.min(anchor.x,innerWidth-menu.offsetWidth-margin))+'px'
    menu.style.top=Math.max(margin,Math.min(anchor.y,innerHeight-menu.offsetHeight-margin))+'px'
    menu.querySelector('button')?.focus({preventScroll:true})
    function dismiss(e:Event){if(!menu.contains(e.target as Node))close()}
    document.addEventListener('pointerdown',dismiss,true)
    document.addEventListener('wheel',dismiss,true)
    document.addEventListener('focusin',dismiss,true)
    window.addEventListener('resize',close)
    window.addEventListener('blur',close)
    return ()=>{
      document.removeEventListener('pointerdown',dismiss,true)
      document.removeEventListener('wheel',dismiss,true)
      document.removeEventListener('focusin',dismiss,true)
      window.removeEventListener('resize',close)
      window.removeEventListener('blur',close)
    }
  },[anchor,close])
  function restore(){
    close()
    anchor.element.focus({preventScroll:true})
  }
  function run(action:AgentAction){restore();choose(action)}
  return createPortal(<div ref={panel} role="menu" aria-label={zh?'节点操作':'Agent actions'} className="agent-actions"
    onContextMenu={e=>e.preventDefault()}
    onKeyDown={e=>{
      if(e.key==='Escape'||e.key==='Tab'){
        if(e.key==='Escape')e.preventDefault()
        e.stopPropagation()
        restore()
      }else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
        e.preventDefault()
        const buttons=panel.current!.querySelectorAll('button')
        const first=e.key==='Home'||(e.key!=='End'&&document.activeElement===buttons[1])
        buttons[first?0:1].focus()
      }
    }}>
    <div title={displayName(anchor.agent)}>{displayName(anchor.agent)||anchor.agent.provider}<small>{anchor.agent.provider} · {anchor.agent.sid.slice(-6)}</small></div>
    <button role="menuitem" onClick={()=>run('branch')}><GitBranch size={15}/>{zh?'创建分支':'Branch'}</button>
    <button role="menuitem" onClick={()=>run('handoff')}><Route size={15}/>{zh?'交接':'Hand off'}</button>
  </div>,document.body)
}
