import { createStore, del, set, update } from 'idb-keyval'
import { routeProblem, scopeRef } from './projectPolicy'
import { useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { FileText } from 'lucide-react'
import { conductorCandidate, conductorHeld, conductorReady, postConductor } from './ConductorComposer'
import { currentEndpoint, endpoint, type Directory, type Endpoint } from './handoffBrief'
import { agentKey } from './nodes'
import { spaceRef } from './sidebarLayout'
import { sha256 } from './skillEvaluation'
import { useLanguage, WorkspaceDialog } from './WorkspaceNotes'
import type { Space } from './types'

type Props={space:Space;index:Directory;fresh:()=>Promise<Directory>;mac:boolean;occupied:(key:string)=>boolean}
type Delivery={to:Endpoint;text:string}
type Result='sent'|'unknown'|'blocked'|'duplicate'
const caption=(s:Space)=>[s.project,s.name,s.branch,s.id.slice(-8)].filter(Boolean).join(' · ')
const stamp=(s:Space)=>JSON.stringify([spaceRef(s),s.branch,s.name,s.project])
const read=(space:Space)=>invoke<string>('workspace_plan',{space:space.id})

const receipts=createStore('canvas-plan-deliveries-v1','receipts')
// A single IndexedDB read-write transaction owns the claim across windows.
// Do not put a filesystem read, account check or post inside that transaction.
async function once({to,text}:Delivery,verify:()=>Promise<void>):Promise<Result>{
  const key=await sha256(JSON.stringify([spaceRef(to.space),to.chat.id,text]))
  let prior:Result|undefined
  await update<string>(key,old=>{
    if(old!==undefined)prior=old==='sent'?'duplicate':'unknown'
    return old??'pending'
  },receipts)
  if(prior)return prior
  try{await verify()}catch(e){
    await del(key,receipts)
    throw e
  }
  // A crash after the claim is deliberately treated as an uncertain send.
  let outcome:Result
  try{outcome=await postConductor(to.chat,text)}
  catch{outcome='unknown'}
  // A failed final write leaves the original pending claim in place.
  // Never report a confirmed post as unsent because its receipt could not be saved.
  try{
    if(outcome==='blocked')await del(key,receipts)
    else await set(key,outcome,receipts)
  }catch{return 'unknown'}
  return outcome
}

function PlanDialog({space,index,mac,occupied,fresh,close}:Props&{close:()=>void}){
  const l=useLanguage()
  const [source]=useState(space)
  const [file,bind]=useState<string|null>(null)
  const [text,edit]=useState('')
  const [selected,pick]=useState<Endpoint[]>([])
  const [review,preview]=useState<Delivery[]>([])
  const [results,report]=useState<Record<string,Result>>({})
  const [problem,warn]=useState('')
  const [busy,wait]=useState(false)
  const active=useRef(false),alive=useRef(true)
  useLayoutEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
  const candidates=index.agents.filter(a=>a.space!==source.id&&a.kind==='session'&&!a.history&&conductorCandidate(a))
    .map(a=>endpoint(index,agentKey(a.id))).filter((t):t is Endpoint=>!!t&&t.space.source==='conductor'&&!!t.space.branch.trim())
  const message=l('Shared execution plan','共享执行计划')+'\n\n'+text.trim()
  const changed=l('Workspace, branch or recipient changed. Select again and review.','工作区、分支或接收方有变化，请重新选择并预览。')
  const labels={sent:l('Posted','已发送'),unknown:l('Unconfirmed · check chat before continuing','回执不确定，请核对会话'),
    duplicate:l('Already posted · skipped','已发送过，已跳过'),blocked:l('Blocked · check the destination','已拦截，请检查目标')}
  async function run(action:()=>Promise<void>){
    if(active.current)return
    active.current=true;wait(true);warn('')
    try{await action()}catch(e){warn(e instanceof Error?e.message:l('Check the source and access, then review again.','请检查来源和权限并重新预览。'))}
    finally{active.current=false;wait(false)}
  }
  async function verify(rows:Delivery[]){
    const next=await fresh()
    const current=next.spaces.filter(s=>s.id===source.id)
    if(current.length!==1||stamp(current[0])!==stamp(source))throw Error(changed)
    for(const {to} of rows){
      const target=currentEndpoint(next,to)
      if(!target||stamp(target.space)!==stamp(to.space)||target.chat.status!=='idle'||occupied(to.draftKey))
        throw Error(changed+' '+caption(to.space))
    }
    if(file!==null&&await read(source)!==file)throw Error(l('plan.md changed. Reload the file and review again.','plan.md 已修改，请重新载入并预览。'))
    if(!alive.current)throw Error(changed)
  }
  async function prepare(){
    const rows=selected.map(to=>({to,text:message}))
    await verify(rows)
    report({});preview(rows)
  }
  async function send(){
    if(!mac||!window.indexedDB||!crypto.subtle)throw Error(l('Verified direct sending is unavailable here.','这里无法核验直发。'))
    for(const [i,row] of review.entries()){
      if(!alive.current)return
      const problem=routeProblem([scopeRef(source),scopeRef(row.to.space)])
      if(problem){
        report(old=>({...old,[row.to.key]:'blocked'}))
        warn(problem)
        continue
      }
      const {chat,key}=row.to
      const result=await once(row,async()=>{
        if(conductorHeld(chat.id)||!await conductorReady(chat))
          throw Error(l('Check direct send and the last receipt in Conductor.','请检查 Conductor 直发权限及上次回执。'))
        await verify(review.slice(i))
        const issue=routeProblem([scopeRef(source),scopeRef(row.to.space)])
        if(issue)throw Error(issue)
      })
      report(old=>({...old,[key]:result}))
    }
  }
  const reviewing=review.length>0
  function back(){preview([]);pick([]);report({});warn('')}
  return <WorkspaceDialog title={l('Share plan','共享计划')} subtitle={caption(source)} close={close} busy={busy}
    footer={<div className="forward-actions">
      <button className="toolbar-button" onClick={close} disabled={busy}>{l('Close','关闭')}</button>
      {reviewing?<><button className="toolbar-button" disabled={busy} onClick={back}>{l('Edit recipients or plan','修改接收方或计划')}</button>
        <button className="handoff-button" disabled={busy||!!problem||!!Object.keys(results).length||!mac} onClick={()=>run(send)}>{l('Confirm and send','确认发送')}</button></>:
        <button className="handoff-button" disabled={busy||!selected.length||!text.trim()||message.length>8000}
          onClick={()=>run(prepare)}>{l('Review deliveries','预览交接')}</button>}
    </div>}>
    <p className="forward-hint">{l('Each chat receives the text shown here. No file access required. Conductor direct send uses each recipient’s model quota.','只发送预览中的文字，无需访问源文件。Conductor 直发使用各接收方的模型额度。')}</p>
    {!reviewing?<div className="ws-plan">
      <div className="forward-actions">
        <button className="toolbar-button" disabled={busy} onClick={()=>run(async()=>{
          const body=await read(source);bind(body);edit(body.replace(/\r\n?/g,'\n'))
        })}>{file===null?l('Load plan.md','载入 plan.md'):l('Reload plan.md','重新载入 plan.md')}</button>
        {file!==null&&<span>{l('File changes require a new review','文件有更改需重新预览')}</span>}
      </div>
      <label className="forward-field">{l('Plan or excerpt','计划或摘录')}
        <textarea rows={6} disabled={busy} value={text} onChange={e=>edit(e.target.value)}/>
      </label>
      <span className={message.length>8000?'forward-error':'forward-hint'}>{message.length} / 8,000</span>
      <strong>{l('Destination chats · branch required','目标会话 · 需要分支信息')}</strong>
      {!candidates.length&&<p>{l('No other Conductor chats with a known branch.','未找到其他分支明确的 Conductor 会话。')}</p>}
      {candidates.map(to=><label key={to.key} className="ws-destination">
        <input type="checkbox" disabled={busy||to.chat.status!=='idle'||occupied(to.draftKey)}
          checked={selected.some(t=>t.key===to.key)} onChange={e=>pick(e.target.checked?[...selected,to]:selected.filter(t=>t.key!==to.key))}/>
        <span>{to.chat.title} · {to.chat.provider} · {to.chat.status}<small>{caption(to.space)}</small></span>
      </label>)}
      {selected.length>0&&<button className="toolbar-button" disabled={busy} onClick={()=>pick([])}>{l('Clear selection','清除选择')}</button>}
    </div>:review.map(({to,text})=><section className="ws-delivery" key={to.key}>
      <strong>{to.chat.title} · {to.chat.provider} · {to.chat.model||'—'}</strong>
      <small>{caption(to.space)}</small>
      <pre>{text}</pre>
      <output>{results[to.key]?labels[results[to.key]]:l('Not sent','未发送')}</output>
    </section>)}
    {problem&&<p role="alert" className="forward-error">{problem}</p>}
  </WorkspaceDialog>
}

export function SharePlan(props:Props){
  const [open,show]=useState(false)
  const l=useLanguage()
  if(props.space.source!=='conductor')return null
  return <><button className="toolbar-button" onClick={()=>show(true)}><FileText size={14}/>{l('Share plan','共享计划')}</button>
    {open&&<PlanDialog {...props} close={()=>show(false)}/>}</>
}
