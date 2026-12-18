import {useState,useSyncExternalStore} from 'react'
import {Download,Plus,Trash2} from 'lucide-react'
import {useLanguage} from './teamLanguage'
import {newIdentifier} from './identifier'
import {advise,attempts,createNotes,emptyNotes,enough,exportRows,sellerCode,summarize,validManual,type Advice,type Manual,type Outcome} from './workflowCompare'
import type {Revision,WorkflowRun} from './workflowStore'

export const notes=createNotes(()=>localStorage)
type L=(en:string,zh:string)=>string
const usd=(n:number)=>'$'+n.toFixed(n&&n<1?3:2)
const percent=(n:number)=>Math.round(n*100)+'%'
const mins=(s:number)=>(s/60).toFixed(s<600?1:0)
const label=(o:Outcome,l:L)=>({accepted:l('Accepted','已通过'),rework:l('Needed rework','需返工'),failed:l('Failed','失败'),pending:l('Not judged yet','待验收')})[o]

function advice(a:Advice,l:L){
  const p=a.pick,o=a.other
  switch(a.kind){
    case 'none':return l('Run this workflow with a second set of executors to compare them.','换一组执行方再运行几次，就能在这里比较。')
    case 'few':return l(`Each way needs at least ${enough} judged results before Canvas compares them.`,`每种方案至少要有 ${enough} 份已验收的成果，才会给出比较。`)
    case 'cost-gap':return l('Some costs are unknown, so there is no ranking. The known amounts are listed below.','有费用未知，所以不排序。下面列出的是已知金额。')
    case 'no-accepted':return l('No result was accepted yet. The amounts below are what was spent.','还没有通过验收的成果。下面是已经花掉的金额。')
    case 'different-work':return l('These ways ran on different material, so a ranking would not be fair.','几种方案用的材料不同，直接排序不公平。')
    case 'tie':return l(`${p!.name} and ${o!.name} cost the same per accepted result.`,`${p!.name} 与 ${o!.name} 每份合格成果的费用相同。`)
  }
  const each=o!.perAccepted===null?l('had no accepted result','没有合格成果'):l(`costs ${usd(o!.perAccepted)}`,`为 ${usd(o!.perAccepted)}`)
  return l(`${p!.name} costs ${usd(p!.perAccepted!)} per accepted result. ${o!.name} ${each}.`,`${p!.name} 每份合格成果 ${usd(p!.perAccepted!)}，${o!.name} ${each}。`)+' '+
    (a.cheaperPerTry?l(`${o!.name} is cheaper per attempt, but only ${o!.accepted} of ${o!.due} passed, against ${p!.accepted} of ${p!.due}.`,
      `${o!.name} 单次更便宜，但 ${o!.due} 份里只通过 ${o!.accepted} 份，${p!.name} 是 ${p!.due} 份里通过 ${p!.accepted} 份。`):
      a.lowerRate?l(`It also passes less often: ${percent(p!.rate)} against ${percent(o!.rate)}. Decide whether that matters here.`,
        `但它的通过率较低：${percent(p!.rate)} 对 ${percent(o!.rate)}，请判断是否可以接受。`):'')
}
export function WorkflowCompare({revision,history,runs}:{revision:Revision;history:Revision[];runs:WorkflowRun[]}){
  const l=useLanguage()
  const saved=useSyncExternalStore(notes.subscribe,()=>notes.read().get(revision.id))??emptyNotes()
  const rows=attempts(revision,history,runs,saved),plans=summarize(rows),tip=advise(rows)
  const [seller,code]=useState(saved.seller),[error,warn]=useState('')
  const [draft,edit]=useState({day:'',tool:'',job:'',outcome:'accepted' as Outcome,costUsd:'',minutes:'',people:''})
  const number=(s:string)=>s.trim()===''?null:Number(s)
  const entry:Manual={id:'hand-'+newIdentifier().slice(0,10),day:draft.day,tool:draft.tool.trim(),job:draft.job.trim(),outcome:draft.outcome,
    costUsd:number(draft.costUsd),minutes:number(draft.minutes),people:number(draft.people)}
  const change=(fn:Parameters<typeof notes.change>[1])=>{
    try{notes.change(revision.id,fn);warn('');return true}catch{warn(l('Check the entry. Nothing was saved.','请检查填写内容，尚未保存。'));return false}
  }
  function download(){
    if(!change(n=>({...n,seller})))return
    const url=URL.createObjectURL(new Blob(['﻿'+exportRows(rows,seller)],{type:'text/csv'})),a=document.createElement('a')
    a.href=url;a.download=revision.id+'-comparison.csv';a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  const field=(k:'day'|'tool'|'job'|'costUsd'|'minutes'|'people',name:string,hint='')=><label>{name}
    <input type={k==='day'?'date':'text'} inputMode={['costUsd','minutes','people'].includes(k)?'decimal':undefined} maxLength={40} placeholder={hint}
      value={draft[k]} onChange={e=>edit({...draft,[k]:e.target.value})}/></label>
  return <section className="wf-compare">
    <p className="wf-advice" data-kind={tip.kind}>{advice(tip,l)}</p>
    {plans.length>0&&<div className="wf-table"><table><thead><tr>{[l('Who ran it','执行方'),l('Accepted','合格成果'),l('Attempts','尝试次数'),l('Spent','已知花费'),
      l('Per accepted result','每份合格成果'),l('Model time per attempt','每次模型用时'),l('Your time','人工时间')].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{plans.map(p=><tr key={p.plan}><td>{p.name}{p.origin==='manual'&&<small>{l('Entered by hand','手动登记')}</small>}</td>
        <td>{p.accepted} / {p.due}{!!p.pending&&<small>{l(p.pending+' not judged yet, left out',p.pending+' 份待验收，未计入')}</small>}</td>
        <td>{p.tries}{!!(p.rework||p.failed)&&<small>{l(`${p.rework} reworked, ${p.failed} failed`,`返工 ${p.rework}，失败 ${p.failed}`)}</small>}</td>
        <td>{p.gaps&&!p.known?l('Unknown','未知'):(p.estimated?l('est. ','估算 '):'')+usd(p.known)}{!!p.gaps&&<small>{l(p.gaps+' costs unknown',p.gaps+' 笔费用未知')}</small>}
          {p.tokens!==null&&<small>{l(p.tokens.toLocaleString()+' tokens per attempt','每次 '+p.tokens.toLocaleString()+' token')}</small>}</td>
        <td>{p.perAccepted===null?'—':usd(p.perAccepted)}</td><td>{p.seconds===null?'—':mins(p.seconds)+l(' min',' 分钟')}</td>
        <td>{p.people===null?'—':p.people+l(' min',' 分钟')}</td></tr>)}</tbody></table></div>}
    <small>{l('Rework and failed attempts count towards the cost. Subscription quota is not converted to dollars. Canvas never switches an account or model for you; change it under Executors.',
      '返工和失败都计入费用。订阅额度不折算成美元。Canvas 不会替你切换账户或模型，需要时请到“执行方”里更换。')}</small>
    {rows.some(r=>r.origin==='canvas')&&<details><summary>{l('Add your own time to a run','给每次运行补记人工时间')}</summary>
      {rows.filter(r=>r.origin==='canvas').map(r=><label key={r.id} className="wf-time"><span>{new Date(r.at).toLocaleString([],{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})} · {r.planName} · {label(r.outcome,l)}</span>
        <input type="number" min={0} max={1440} aria-label={l('Your minutes','人工分钟')} value={r.people??''} onChange={e=>{
          const v=number(e.target.value)
          change(n=>{const people={...n.people};if(v===null)delete people[r.id];else people[r.id]=v;return {...n,people}})}}/>{l('min','分钟')}</label>)}</details>}
    <details><summary>{l('Compare with a tool outside Canvas','和 Canvas 之外的工具对比')}{saved.manual.length?' · '+saved.manual.length:''}</summary>
      <p>{l('Enter what you did directly in Claude, Codex or by hand. Leave a cost empty if you do not know it.','登记你直接用 Claude、Codex 或手工完成的结果。不知道费用就留空。')}</p>
      {saved.manual.map(m=><div key={m.id} className="wf-time"><span>{[m.day,m.tool,m.job,label(m.outcome,l),m.costUsd===null?l('cost unknown','费用未知'):usd(m.costUsd)].join(' · ')}</span>
        <button type="button" className="icon-button" aria-label={l('Remove entry','删除登记')} onClick={()=>change(n=>({...n,manual:n.manual.filter(x=>x.id!==m.id)}))}><Trash2 size={13}/></button></div>)}
      <div className="wf-entry">{field('day',l('Date','日期'))}{field('tool',l('Tool','工具'),'Claude')}{field('job',l('Which result','哪份成果'),l('Report Dec 15','12 月 15 日日报'))}
        <label>{l('Outcome','结果')}<select value={draft.outcome} onChange={e=>edit({...draft,outcome:e.target.value as Outcome})}>
          {(['accepted','rework','failed','pending'] as const).map(o=><option key={o} value={o}>{label(o,l)}</option>)}</select></label>
        {field('costUsd',l('Cost in USD','费用（美元）'))}{field('minutes',l('Tool minutes','工具用时（分钟）'))}{field('people',l('Your minutes','人工分钟'))}
        <button type="button" disabled={!validManual(entry)} onClick={()=>{if(change(n=>({...n,manual:[...n.manual,entry]})))edit({...draft,job:'',costUsd:'',minutes:'',people:''})}}><Plus size={13}/>{l('Add','登记')}</button></div></details>
    {error&&<p role="alert">{error}</p>}
    {rows.length>0&&<div className="pp-line"><label>{l('Participant code','参与者代号')} <input type="text" maxLength={16} placeholder="S-01" value={seller} onChange={e=>code(e.target.value.trim())}/></label>
      <button type="button" disabled={!sellerCode(seller)} onClick={download}><Download size={13}/>{l('Export comparison','导出对照表')}</button>
      <small>{l('Codes, dates, outcomes, time and cost only. No material, replies or accounts.','只含代号、日期、结果、用时和费用，不含材料、回复和账号。')}</small></div>}
  </section>
}
