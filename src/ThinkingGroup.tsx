import { useId, useState } from 'react'
import { Brain, ChevronRight } from 'lucide-react'
import { chatLanguage } from './CanvasComposer'
import { browserUpdate, isProgress } from './codexMessages'
import type { Activity } from './types'

const time = new Intl.DateTimeFormat('en-US', {hour:'2-digit', minute:'2-digit', hour12:false})
type Step = {at:number; label:string; text:string; summary:boolean}
type Turn = {key:string; recorded:boolean; steps:Step[]; tools:string[]}

// Position one disclosure immediately above the reply or at the end of an
// unfinished turn. Tools and results stay in the normal transcript.
export function groupThinking(rows:Activity[], source:string, folded:Set<number>) {
  const groups = new Map<number,Turn>()
  const moved = new Set<number>()
  const keys = new Map<string,number>()
  let start = 0
  function finish(end:number) {
    const steps:Step[] = []
    let recorded = false
    let anchor = end
    let first = -1
    let hasUpdates = false
    for (let i=start; i<end; i++) {
      const row = rows[i]
      if (row.kind === 'thinking') {
        recorded = true
        anchor = end
        if (first < 0) first = i
        const text = row.text.trim()
        // Codex can mirror a display summary in a legacy event.
        const prior = steps.at(-1)
        if (!text || (prior?.summary && prior.text === text && prior.label === row.name)) continue
        steps.push({at:row.at,label:row.name,text,summary:true})
      } else if (isProgress(source,row)) {
        if (first < 0) first = i
        const text = browserUpdate(source,row) || row.text.trim()
        if (text) steps.push({at:row.at,label:'',text,summary:false})
        if (folded.has(i) && text) {
          moved.add(i)
          hasUpdates = true
        }
        anchor = end
      } else if (row.kind === 'assistant' && !folded.has(i)) anchor = i
    }
    // Keep live progress visible. Previously folded commentary can now be
    // opened independently from tool input, even if no thinking was recorded.
    if (!recorded && !hasUpdates) return
    const seed = rows[first]
    const base = seed.at+'-'+seed.kind
    const ordinal = keys.get(base) ?? 0
    keys.set(base,ordinal+1)
    const tools:string[] = []
    if (!steps.length) {
      for (let i=start; i<end && tools.length<8; i++) {
        const row = rows[i]
        if (row.kind==='tool' && row.name && !tools.includes(row.name)) tools.push(row.name)
      }
    }
    groups.set(anchor,{key:base+'-'+ordinal,recorded,steps,tools})
  }
  for (let i=0; i<rows.length; i++) {
    const row = rows[i]
    if (row.kind==='system' || (row.kind==='user' && !/^\s*<task-notification>/.test(row.text))) {
      finish(i)
      start = i+1
    }
  }
  finish(rows.length)
  return {groups,moved}
}

export function ThinkingGroup({turn,initial=false}:{turn:Turn;initial?:boolean}) {
  const [open,setOpen] = useState(initial)
  const id = useId()
  const zh = chatLanguage()
  const summaries = turn.steps.filter(s=>s.summary).length
  const updates = turn.steps.length-summaries
  const title = summaries ? (zh?'思考摘要':'Reasoning summary') : turn.recorded
    ? (zh?'思考记录':'Thinking') : (zh?'进度更新':'Progress updates')
  return <section className="report-work report-thinking">
    <button type="button" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}>
      <ChevronRight size={13}/><Brain size={14}/>{title}
      {!!summaries && <b>{summaries}</b>}
      {turn.recorded && !summaries && <small>{zh?'无可读摘要':'No summary'}</small>}
      {!!updates && <small>{!turn.recorded ? updates : zh ? '· '+updates+' 条进度' : '· '+updates+(updates===1?' update':' updates')}</small>}
    </button>
    <div id={id} hidden={!open} className="thinking-body">
      {open && <>
        {turn.recorded && !summaries && <p>{zh?'这轮有思考记录，但平台未提供可读摘要。':'Thinking was recorded, but no readable summary was provided.'}</p>}
        {!!turn.tools.length && <div className="thinking-step">
          <div>{zh?'已记录的工具':'Recorded tools'}</div>
          <p dir="auto">{turn.tools.join(' · ')}</p>
        </div>}
        {turn.steps.map((step,i)=><div className="thinking-step" key={i}>
          <div>{step.summary ? [step.label,zh?'思考摘要':'Summary'].filter(Boolean).join(' · ') : (zh?'进度更新':'Progress update')}
            {step.at>0 && <time dateTime={new Date(step.at).toISOString()}>{time.format(step.at)}</time>}
          </div>
          <p dir="auto">{step.text}</p>
        </div>)}
      </>}
    </div>
  </section>
}
