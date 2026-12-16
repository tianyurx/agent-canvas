import {useLayoutEffect,useRef,useState} from 'react'
import {update} from 'idb-keyval'
import {ClipboardCheck,X} from 'lucide-react'
import {useMainAgent,type AgentDefaults} from './MainAgent'
import {currentEndpoint,type Directory,type Endpoint} from './handoffBrief'
import {childKey} from './scopePlan'
import {validMarker} from './accountSelection'
import {scopeOf,agentHold,profileOf} from './accountRoutes'
import {accountPool} from './accountPool'
import {checkModels} from './projectDispatch'
import {refsFor,routeProblem} from './projectPolicy'
import {newIdentifier} from './identifier'
import {decideReview,deliverable,requirements,reserveReview,reviewMessage,reviewReceipt,revisionId,
  type Finding,type ReviewCase,type Revision} from './dualReview'
import type {Detail} from './types'
import type {Setup} from './runtime'
import runtime from './runtimeBridge'
import {displayName} from './nodeNames'

type Props={from:Endpoint;directory:Directory;defaults:AgentDefaults;zh:boolean;detail:(id:string,before:null)=>Promise<Detail>
  record?:ReviewCase;save:(value:ReviewCase)=>void;close:()=>void;start:(setup:Setup,text:string,source:string)=>string}
export function Reviewer({from,directory,defaults,detail,zh,record,save,close,start}:Props){
  const l=(a:string,b:string)=>zh?b:a
  const ref=useRef<HTMLDialogElement>(null),lock=useRef(false)
  const who=from.chat
  const identity=childKey(who,from.space)
  const state=record?.identity===identity?record:undefined
  const [checks,edit]=useState(state?.checks??''),[limit,cap]=useState(state?.limit??2)
  const [item,choose]=useState<Revision>(),[excerpt,share]=useState(''),[version,stamp]=useState('')
  const [notice,note]=useState(''),[busy,wait]=useState(false),[approved,allow]=useState('')
  const [findings,rate]=useState<Finding[]>(()=>requirements(checks).map(criterion=>({criterion,kind:'unknown',proof:'',actual:'',fix:''})))
  const [measured,attest]=useState(false)
  const pending=state?.pending,prior=state?.history??[],last=prior.at(-1)
  const agent=useMainAgent(!pending,zh,defaults,undefined,'planning','codex')
  const title=l('Reviewer','监督者')+' · '+(prior.length+1)+' · '+(version.slice(0,8)||'…')
  const setup=agent.setup(title),source='agent:'+who.id
  const projects=()=>Array.from(new Set([...refsFor(source),...refsFor(from.key)]))
  const text=reviewMessage(excerpt,checks,prior.length+1)
  const signature=JSON.stringify([version,setup,text,limit,projects()])
  const latest=useRef({directory,signature})
  useLayoutEffect(()=>{latest.current={directory,signature}})
  const active=()=>currentEndpoint(latest.current.directory,from)
  const live=active()
  const permitted=!!live&&!['working','waiting','error'].includes(live.chat.status)&&!state?.paused
  const reviewer=runtime.read().find(r=>r.id===pending?.target)
  const reply=reviewer&&deliverable(reviewer.detail)
  function validReceipt(){
    if(!pending||!reply)return false
    const fresh=runtime.read().find(r=>r.id===pending.target)
    const journal=runtime.journal.read()
    return !!fresh&&!fresh.busy&&!fresh.stopping&&!fresh.queued&&!fresh.error&&fresh.at===reviewer?.at&&
      fresh.detail.events.filter(e=>e.kind==='user').length===1&&!journal.issue&&!journal.conflict&&
      reviewReceipt(journal.records,pending.from,pending.target)
  }
  async function read(){
    const local=runtime.read().find(r=>r.id===who.id)
    const current=local?local.detail:who.id.startsWith('managed:')?undefined:await detail(who.id,null)
    return current&&deliverable(current)
  }
  useLayoutEffect(()=>{
    const view=ref.current!
    view.showModal()
    let here=true
    void read().then(async value=>{
      if(!value||!here)return
      const id=await revisionId(identity,value)
      if(here){choose(value);stamp(id);share(pending?.excerpt??(value.text.length<=4000?value.text:''))}
    }).catch(()=>{if(here)note(l('Source unavailable.','来源不可用。'))})
    return ()=>{here=false;view.close()}
  },[from])
  const pin=setup.account
  const routable=agent.ready&&!!setup.model&&!setup.auto&&
    (setup.harness==='ollama'||setup.harness==='codex'&&!!pin?.identity&&validMarker(pin.identity,pin.method)&&pin.method==='account')&&
    !routeProblem(projects(),setup)
  const stale=!item||!!state?.after&&item.at<=state.after||!version||!permitted||!!pending&&pending.version!==version||prior.some(r=>r.version===version)
  const available=!!text&&!stale&&item?.text.includes(excerpt)&&(!last||last.outcome==='return')&&!pending
  function during(work:()=>Promise<void>){
    if(lock.current)return
    lock.current=true;wait(true);note('')
    void work().catch(()=>note(l('Could not verify this review. Check the version, route and existing receipts before proceeding.','复核未能核实，请检查版本、目标和已有回执。')))
      .finally(()=>{lock.current=false;wait(false);allow('')})
  }
  async function verify(){
    const current=await read()
    if(!current||await revisionId(identity,current)!==version||!ref.current?.open||!active()||
      latest.current.signature!==signature||['working','waiting','error'].includes(active()?.chat.status??'')||stale)throw Error()
  }
  function dispatch(){
    if(!available||!routable||approved!==signature)return
    during(async()=>{
      const data=await checkModels(setup.harness==='ollama',pin?scopeOf(pin):'')
      await verify()
      if(!data.installed.includes(setup.harness))throw Error()
      if(pin?agentHold(accountPool.read().rows,pin,Date.now())||!profileOf(accountPool.read().rows,pin)?.info?.models.some(m=>m.id===setup.model):!data.tags.includes(setup.model))throw Error()
      const id=newIdentifier(),key='canvas.review.v1.'+version
      await update(key,old=>reserveReview(old,id))
      // Once submitted, keep the reservation even when the client cannot confirm delivery.
      try{await verify();if(routeProblem(projects(),setup))throw Error()}
      catch(e){await update(key,x=>x===id?undefined:x);throw e}
      const target=start({...setup,projects:projects()},text,source)
      save({identity,source:from.key,checks,limit,history:prior,paused:false,pending:{version,target,excerpt,from:source,at:item!.at}})
      close()
    })
  }
  const verdict=state&&pending&&decideReview(state,version,findings,reply?.text??'',validReceipt())
  function change(i:number,patch:Partial<Finding>){
    attest(false);rate(rows=>rows.map((f,j)=>i===j?{...f,...patch}:f))
  }
  return <dialog ref={ref} className="branch-review ct-review" aria-labelledby="review-name" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <header><ClipboardCheck size={17}/><h2 id="review-name">{l('Add reviewer','添加监督者')}</h2>
      <button disabled={busy} aria-label={l('Close','关闭')} className="icon-button" onClick={close}><X size={17}/></button></header>
    <div className="branch-content">
      <div className="branch-path"><span>{displayName(from.agent)} · {who.provider}</span><strong>{title}</strong></div>
      <p>{l('Fresh read-only session. Only the excerpt and checks below. No automatic rework, completion or publication.',
        '独立只读会话，仅交接以下摘录和验收条件。返工、完成和发布都需人工处理。')}</p>
      {prior.map(r=><details key={r.version}><summary>{r.version.slice(0,8)} · {r.outcome} · {r.reason}</summary>
        {r.findings.map(f=><p key={f.criterion}>{f.criterion} · {f.proof} · {f.actual} · {f.fix}</p>)}
        {r.blockers.length>0&&<textarea readOnly aria-label={l('Rework draft','返工草稿')} value={r.blockers.join('\n\n')}/>}</details>)}
      {!state&&<button className="toolbar-button" disabled={busy||!requirements(checks).length||!live}
        onClick={()=>{save({identity,source:from.key,checks,limit,paused:false,history:[],after:item?.at??Date.now()});close()}}>
        {l('Keep checks for next delivery','保留条件，等下次交付')}</button>}
      {state?.after&&!pending&&<p>{l('Watching for a newer version. Reopen here to review. No automatic delivery.','已保留条件。新版本交付后从这里复核，无自动投递。')}</p>}
      {state&&<button className="toolbar-button" disabled={busy} onClick={()=>{allow('');save({...state,paused:!state.paused})}}>
        {state.paused?l('Resume','继续'):l('Pause for manual review','暂停并接管')}</button>}
      {stale&&<p role="alert">{l('Waiting for a verifiable version or manual review. Reopen from the source after the next delivery.','等待可核实版本或人工确认。下次交付后请从来源重新打开。')}</p>}
      <fieldset disabled={busy}>
        <label>{l('Checks · one per line','验收条件 · 每行一项')}
          <textarea maxLength={1200} readOnly={!!state} value={checks} onChange={e=>edit(e.target.value)}/></label>
        <label>{l('Maximum corrections','最多修正次数')}
          <select value={limit} disabled={!!state} onChange={e=>cap(Number(e.target.value))}>{[0,1,2].map(n=><option key={n}>{n}</option>)}</select></label>
        {item&&<details><summary>{l('Latest delivery','最新交付')} · {new Date(item.at).toLocaleString()}</summary><pre>{item.text}</pre></details>}
        <label>{l('Exact excerpt','交付原文摘录')}<textarea readOnly={!!pending} maxLength={4000} value={excerpt} onChange={e=>share(e.target.value)}/></label>
        {pending?<><h3>{l('Independent reply','独立复核回复')} · {pending.version.slice(0,8)}</h3>
          <pre>{reply?.text||l('Awaiting reply','等待回复')}</pre>
          {findings.map((f,i)=><div className="branch-access" key={i}><b>{f.criterion}</b>
            <select value={f.kind} aria-label={l('Finding ','结论 ')+i} onChange={e=>change(i,{kind:e.target.value as Finding['kind']})}>
              <option value="unknown">{l('Hold','待核实')}</option><option value="met">{l('Met','满足')}</option><option value="block">{l('Blocker','阻塞')}</option></select>
            <label>{l('Evidence quote','证据原文')}<textarea value={f.proof} onChange={e=>change(i,{proof:e.target.value})}/></label>
            {f.kind==='block'&&<><label>{l('Observed discrepancy','实际差异')}<textarea value={f.actual} onChange={e=>change(i,{actual:e.target.value})}/></label>
              <label>{l('Smallest fix','最小修正')}<textarea value={f.fix} onChange={e=>change(i,{fix:e.target.value})}/></label></>}
            {/实测|真实测试|real tests?|actual test|executed tests?/i.test(f.criterion)&&<label><input type="checkbox" checked={!!f.tested} onChange={e=>change(i,{tested:e.target.checked})}/>{l('I checked the actual test record for this version','我已核对该版本的真实测试记录')}</label>}
          </div>)}
          <p role="status">{verdict?.outcome} · {verdict?.reason}</p>
          <label><input type="checkbox" checked={measured} onChange={e=>attest(e.target.checked)}/>{l('I verified the evidence for this revision','我已核对本版本的证据')}</label>
        </>:<>
          {agent.fields}
          {setup.harness==='codex'&&<button className="toolbar-button" onClick={()=>during(async()=>{await checkModels(false,pin?scopeOf(pin):'')})}>
            {l('Verify account and models','核实账号和模型')}</button>}
          <details><summary>{l('Review draft','复核草稿')}</summary><textarea readOnly value={text}/></details>
          <p>{agent.route} · {l('One call now. Up to ','本轮 1 次，最多 ')}{1+limit}{l(' reviews. Provider charges may apply.',' 次复核，可能产生服务商费用。')}</p>
          {!routable&&<p>{l('Draft only. Choose a verified Codex account and model or a local Ollama model.','仅草稿。请选已核实的 Codex 账号与模型或本地 Ollama 模型。')}</p>}
          <label><input type="checkbox" checked={approved===signature} disabled={!available||!routable} onChange={e=>allow(e.target.checked?signature:'')}/>
            {l('Allow this excerpt and checks on this account','同意将摘录和验收项交给此账号')}</label>
        </>}
      </fieldset>
      {notice&&<p role="alert">{notice}</p>}
    </div>
    <footer><span>{l('Round','轮次')} {prior.length+1}</span>
      {!pending&&<button className="toolbar-button" disabled={!text||busy||!available} onClick={()=>during(async()=>{await verify();await navigator.clipboard.writeText(text);note(l('Copied draft','已复制草稿'))})}>{l('Copy draft','复制草稿')}</button>}
      {pending?<button className="primary" disabled={busy||!verdict||verdict.outcome==='hold'||!measured||stale} onClick={()=>during(async()=>{
        await verify()
        if(!verdict||!validReceipt()||!state)throw Error()
        save({...state,pending:undefined,history:[...prior,verdict]});close()
      })}>{l('Record decision','记录结论')}</button>:<button className="primary" disabled={busy||!available||approved!==signature||!routable} onClick={dispatch}>
        {l('Send for review','发送复核')}</button>}
    </footer>
  </dialog>
}
