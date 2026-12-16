import { useEffect, useState } from 'react'
import { accepted, advice, comparable, next, stats, regression, type Run } from './execution'
import { evaluationCase, metricTrace, promptfooConfig } from './executionAdapters'

export type Localize=(en:string,zh:string)=>string
export const reason=(key:string,l:Localize)=>{
  const messages:Record<string,[string,string]>={
    storage:['Cannot verify local history. No action taken.','无法验证本地记录。未操作。'],
    uncertain:['Delivery unconfirmed. Check the original client before starting again.','投递未确认，重新开始前请核对原客户端。'],
    stopped:['Stopped. Confirm any pending usage in the client.','已停止。请在客户端核对可能产生的用量。'],
    limit:['Correction limit reached. Take over.','已达到返工上限，请接管。'],
    repeated:['Repeated blocker. Inspect the work.','相同问题重复出现，请人工检查。'],
    calls:['Call limit reached.','达到调用上限。'],time:['Time limit reached.','达到时长上限。'],
    cost:['Reported cost unavailable or at limit.','费用缺失或已达上限。'],
    tokens:['Usage unavailable or at limit.','用量缺失或已达上限。'],
    proof:['Review evidence is missing or invalid.','复核证据缺失或无效。'],
    review:['Evidence review','证据复核'],literal:['Literal check failed','文字检查未通过'],
    candidate:['Draft ready for review','草稿待审'],text:['Text checks passed','文本验收通过'],
    context:['Context too long. Shorten the inputs.','上下文过长，请缩短输入。'],
    goal:['Enter a short goal without private values.','请填写简短且不含敏感值的目标。'],
    private:['Unsupported length or sensitive text. Transfer blocked.','内容过长或包含敏感信息，已阻止传递。'],
    route:['Verify the client, account, model and project permissions.','请核实客户端、账户、模型和项目许可。'],
    model:['Model or effort could not be verified.','无法核实模型或推理强度。'],
    name:['Template name already used. Choose another.','模板已存在，请换一个名称。'],
    trial:['Keep the inputs, limits and reviewer fixed and change the worker model.','保持输入、规则、评审设置一致，并更换执行模型。'],
    rules:['Check the limits and literal tests. Each list allows eight unique lines.','请检查限制和文字条件。每组最多八条，不可重复。'],
    conflict:['Saved elsewhere. Reopen this window.','其他窗口已保存，请重新打开。'],
    changed:['Source, checkpoint or settings changed. Review again.','来源、断点或设置已改变，请重新核对。'],
    skill:['Use a short SKILL.md with name, description and text only.','请提供带名称和描述的简短纯文本 SKILL.md。'],
    same:['Already saved.','已保存相同内容。'],full:['Remove an old record before adding another.','请先删除旧记录。'],
    split:['Split the longest step or reduce its context.','拆分最长步骤，或缩减上下文。'],
    verify:['Verify the client and receipt before trying a new workflow.','更换流程前核实客户端和回执。'],
    revise:['Move the failed check into the role instructions.','把未通过的条件加入角色说明。'],
    keep:['Save these steps for similar goals.','保存这些步骤供同类任务使用。'],
    export:['Use plain text with explicit checks. Templates and file references are blocked.','请使用明文和明确的文字检查。已阻止模板和文件引用。'],
  }
  return messages[key]?l(...messages[key]):l('Unable to verify. Check the inputs or reopen this view.','未能核实。请检查输入或重新打开。')
}
const label=(r:Run)=>[new Date(r.created).toLocaleString(),r.config.worker.client,r.config.worker.model,r.id.slice(-5)].join(' · ')
const metric=(n:number|null)=>n===null?'—':n.toLocaleString(undefined,{maximumFractionDigits:5})
export function Summary({r,l}:{r:Run;l:Localize}){
  const t=stats(r),s=next(r)
  const active=r.pending?next({...r,pending:undefined},r.pending.at):null
  return <section className="exec-run-summary">
    <strong>{s.state==='ready'?l('Checkpoint','断点'):r.pending?l('Awaiting receipt','等待回执'):reason(s.reason,l)}</strong>
    {active?.state==='ready'&&<span>{active.job.part} · {active.job.role==='worker'?l('Draft','起草'):l('Review','验收')} · {t.calls+1}/{r.config.limits.calls}</span>}
    <span>{l('Approved steps','已通过步骤')} {t.passed}/{r.config.parts.length} · {t.score}%</span>
    <progress max={r.config.parts.length} value={t.passed}/>
    <small>{t.calls} {l('calls','次调用')} · {t.repairs} {l('corrections','次修正')} · {(t.ms/1000).toFixed(1)}s · {metric(t.tokens)} tokens · USD {metric(t.usd)} · {l('estimate','预估')} {metric(t.estimate)}</small>
  </section>
}
export function RunHistory({r,rows,select,compare,l,copy,load,remove}:{r:Run;rows:Run[];select:(id:string)=>void;compare:boolean;l:Localize;
  copy:(data:()=>unknown)=>void;load:(r:Run,compare:boolean)=>void;remove:()=>void}){
  const [i,set]=useState(Math.max(0,r.steps.length-1))
  const [other,choose]=useState('')
  const [confirm,ask]=useState(false)
  useEffect(()=>{set(Math.max(0,r.steps.length-1));ask(false)},[r.id,r.steps.length])
  const step=r.steps[i]
  const base=rows.find(item=>item.id===other)??rows.find(item=>comparable(r,item))
  const comparableResult=!!base&&comparable(r,base)
  const delta=regression(r,rows)
  return <>
    <label>{l('Run','运行记录')}<select value={r.id} onChange={e=>select(e.target.value)}>{rows.map(a=><option key={a.id} value={a.id}>{label(a)}</option>)}</select></label>
    <Summary r={r} l={l}/>
    {r.pending&&<aside>{reason('uncertain',l)}</aside>}
    {delta!==undefined&&<p className="exec-run-result">{delta<0&&<b>{l('Regression','出现回退')} · </b>}
      {l('Change vs last matching run','与上次同条件执行相比')} · {delta} {l('percentage points','个百分点')}</p>}
    <details><summary>{l('Locked inputs & criteria','已锁定的输入与验收条件')}</summary>
      <pre>{r.config.goal}</pre>
      <p>{l('Reviewer','监督者')} · {r.config.reviewer.client} / {r.config.reviewer.model}</p>
      {r.config.parts.map(p=><p key={p.id}>{p.title} · {p.instruction} · {p.acceptance}</p>)}
      {r.config.contexts.map(x=><pre key={x.name}>{x.name} · {x.roles.join(', ')}{'\n'}{x.text}</pre>)}
      <pre>{JSON.stringify(r.config.limits,null,2)}</pre>
    </details>
    {compare?<><label>{l('Baseline','对照组')}<select value={base?.id??''} onChange={e=>choose(e.target.value)}>
      <option value="" disabled>—</option>{rows.filter(x=>x!==r).map(x=><option value={x.id} key={x.id}>{label(x)}</option>)}</select></label>
      {base&&base.id!==r.id&&<Summary r={base} l={l}/>}
      {comparableResult&&base?<p className="exec-run-result">{l('Change vs baseline','相对对照组变化')} · {stats(r).score-stats(base).score} {l('percentage points','个百分点')} · {stats(r).ms-stats(base).ms} ms
        {stats(r).score<stats(base).score&&<b> · {l('Regression','出现回退')}</b>}</p>:
        <p>{l('Compare completed trials with identical inputs, rules and reviewer, and different worker models.','请选择输入、规则、评审模型一致且执行模型不同的已结束记录。')}</p>}
      <button onClick={()=>load(r,true)}>{l('Prepare another model trial','准备另一模型的对照试验')}</button></>:
    <>
      <div className="exec-run-log">{r.steps.map((s,j)=><button key={s.id} aria-pressed={j===i} onClick={()=>set(j)}>
        <span>{j+1} · {s.part} · {s.role==='worker'?l('Draft','起草'):l('Review','验收')} {s.round+1}</span>
        <span>{reason(s.reason,l)} · {s.decision==='hold'?l('Hold','待核实'):s.decision==='return'?l('Return','退回'):l('Pass','通过')}</span>
      </button>)}</div>
      {step&&<article>
        <input aria-label={l('Replay step','回放步骤')} type="range" min={0} max={r.steps.length-1} value={i} onChange={e=>set(+e.target.value)}/>
        <small>{new Date(step.start).toLocaleString()} · {step.model??'—'} · {step.end-step.start} ms · {metric(step.tokens)} tokens · {step.id.slice(-8)}</small>
        {step.role==='reviewer'&&step.response?<details><summary>{l('Original review','原始评审')}</summary><pre>{step.response}</pre></details>:
          <pre>{step.response||reason(step.reason,l)}</pre>}
        {step.proof&&<pre>{step.proof}</pre>}
        {step.role==='worker'&&step.response&&<details><summary>{l('Offline evaluation exports','离线评测导出')}</summary>
          <p>{l('Copies this output and literal checks to the clipboard. Keep private.','将本次输出及文字检查复制至剪贴板，请妥善保管。')}</p>
          <button onClick={()=>copy(()=>promptfooConfig(r.config,step.part,step.response))}>Promptfoo</button>
          <button onClick={()=>copy(()=>evaluationCase(r,i))}>Guardrails AI / DeepEval</button>
        </details>}
      </article>}
      {accepted(r).length>0&&<details open={next(r).state==='accepted'}><summary>{l('Accepted text','已通过的文本')}</summary>
        {accepted(r).map(s=><pre key={s.id}>{s.part} · {s.response}</pre>)}</details>}
      <p>{reason(advice(r),l)}</p>
      <div className="exec-run-actions">
        <button onClick={()=>load(r,false)}>{r===rows[0]&&next(r).state==='ready'?l('Review checkpoint','复核断点'):l('Reuse plan','复用计划')}</button>
        <button onClick={()=>copy(()=>metricTrace(r))}>{l('Copy metrics for Langfuse','复制 Langfuse 指标')}</button>
        <button disabled={!!r.pending&&Date.now()<r.created+r.config.limits.minutes*60000} onClick={()=>ask(!confirm)}>{l('Remove…','移除…')}</button>
      </div>
      {confirm&&<aside>{l('Erase this local history? An interrupted call may still have been billed.','清除本地记录？中断的请求仍可能计费。')}
        <button onClick={remove}>{l('Erase record','清除记录')}</button></aside>}
    </>}
  </>
}
