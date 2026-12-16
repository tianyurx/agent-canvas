import { Play, SlidersHorizontal, ListChecks, History, Columns2, BookPlus } from 'lucide-react'
import type {RunTool} from './execution'
import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { ClipboardCheck, GitBranch, Route, Tag } from 'lucide-react'
import { chatLanguage } from './CanvasComposer'
import { canTitle } from './taskTitleRules'
import { cardName } from './nodeNames'
import type { Agent, TeamAction } from './types'

export type MenuAnchor={agent:Agent; x:number; y:number; element:HTMLElement}
export type AgentAction='branch'|'handoff'|'title'|'reviewer'|RunTool

export function AgentMenu({anchor,close,choose,team}:{
  team?:TeamAction; anchor:MenuAnchor; close:()=>void; choose:(action:AgentAction)=>void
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
        const current=Array.from(buttons).findIndex(b=>b===document.activeElement)
        const offset=e.key==='ArrowDown'?1:-1
        buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(current+offset+buttons.length)%buttons.length].focus()
      }
    }}>
    <div title={cardName(anchor.agent)}>{cardName(anchor.agent)||anchor.agent.provider}<small>{anchor.agent.provider} · {anchor.agent.sid.slice(-6)}</small></div>
    {team&&<button className="run-entry" role="menuitem" onClick={()=>{restore();team.open()}}><Play size={15}/>{team.label}</button>}
    <button role="menuitem" onClick={()=>run('branch')}><GitBranch size={15}/>{zh?'创建分支':'Branch'}</button>
    <button role="menuitem" onClick={()=>run('handoff')}><Route size={15}/>{zh?'交接':'Hand off'}</button>
    <button role="menuitem" onClick={()=>run('reviewer')}><ClipboardCheck size={15}/>{zh?'添加监督者':'Add reviewer'}</button>
    {canTitle(anchor.agent)&&<button role="menuitem" onClick={()=>run('title')}><Tag size={15}/>{zh?'任务标题…':'Task title…'}</button>}
    <button className="run-entry" role="menuitem" onClick={()=>run('run')}><Play size={15}/>{zh?'自动执行':'Auto Run'}</button>
    <button role="menuitem" onClick={()=>run('rules')}><SlidersHorizontal size={15}/>{zh?'设置规则':'Set Rules'}</button>
    <button role="menuitem" onClick={()=>run('evaluate')}><ListChecks size={15}/>{zh?'评估':'Evaluate'}</button>
    <button role="menuitem" onClick={()=>run('replay')}><History size={15}/>{zh?'回放':'Replay'}</button>
    <button role="menuitem" onClick={()=>run('compare')}><Columns2 size={15}/>{zh?'对比模型':'Compare Models'}</button>
    <button role="menuitem" onClick={()=>run('template')}><BookPlus size={15}/>{zh?'保存为模板':'Save as Template'}</button>
  </div>,document.body)
}
