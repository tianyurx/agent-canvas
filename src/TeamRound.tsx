import {useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react'
import {update} from 'idb-keyval'
import {checkModels,dispatchProject,localPlan,preview,propose,type ProjectGate,type Request} from './projectDispatch'
import {approvalKey,projectRuns,finished,type ProjectPlan} from './projectRun'
import {choiceKey,choiceText,type ModelChoice} from './agentTeam'
import {accountVerified,unsafeTransfer} from './plannerReview'
import {newIdentifier} from './identifier'
import {compileTeam} from './teamGraph'
import {claimWave,nextWave,verified,wavePieces,type Results} from './teamWave'
import type {Candidate} from './chatTeam'
import type {TeamDocument} from './teamDocument'
import type {ProjectNext} from './projectNext'
import type {Availability} from './taskPlanner'
import runtime from './runtimeBridge'

export type TeamContext={id:string;row?:ProjectNext;gate:ProjectGate}
type Wave={id:string;key:string;steps:string[]}
type Props={context?:TeamContext;draft:Candidate;goal:string;docs:TeamDocument[];zh:boolean}

export function TeamRound({context,draft,goal,docs,zh}:Props){
  const l=(a:string,b:string)=>zh?b:a
  const row=context?.row
  const [results,collect]=useState<Results>({}),[edits,edit]=useState<Record<string,string>>({})
  const [check,ready]=useState<{data:Availability;req:Request;version:string}>()
  const [wave,set]=useState<Wave>(),[approvedKey,allow]=useState(''),[problem,warn]=useState('')
  const [paused,pause]=useState(false),[busy,wait]=useState(false)
  const active=useRef(false),lock=useRef(false)
  const batch=useSyncExternalStore(projectRuns.subscribe,projectRuns.read).get(row?.source??'')
  const mine=wave&&wave.id===batch?.teamWave?batch:undefined
  const control=row&&mine?projectRuns.control(row.source):undefined
  useLayoutEffect(()=>{active.current=true;return ()=>{active.current=false}},[])
  if(draft.parts)return <p>{l('Convert to portable roles before dispatch.','分派前先预览可复用角色。')}</p>
  if(!row||!context)return <p>{l('Open a saved task to review a dispatch. No messages sent.','打开已保存任务才能核对分派。尚未发送。')}</p>
  const {steps}=compileTeam(draft.people)
  const events=nextWave(steps,results)
  const inputs=Array.from(new Set(events.flatMap(s=>s.needs)))
  const verifiedInputs=()=>inputs.every(k=>{
    const s=results[k]
    const records=runtime.journal.read().records.filter(r=>r.token===s.receipt)
    return verified(s)&&records.length===1&&!records[0].recovered&&records[0].target==='agent:'+s.runner&&
      records[0].source.startsWith(row.source+':')&&records[0].steps.at(-1)?.state==='Replied'
  })
  function reset(){allow('');ready(undefined);warn('')}
  function guard(work:()=>Promise<void>){
    if(lock.current)return
    lock.current=true;wait(true);warn('')
    void work().catch(e=>{
      reset();warn(e instanceof Error&&e.message.includes(' / ')?e.message:l('Check the project, capacity, inputs and accounts.','请核对任务、容量、输入和账号。'))
    }).finally(()=>{lock.current=false;wait(false)})
  }
  const slots=32-runtime.read().length
  const eligible=slots>=events.length&&row.assignable&&!batch&&!paused&&!wave&&!!events.length&&!!goal.trim()&&goal.length<=1500&&!unsafeTransfer(goal)
  const inspect=()=>{
    reset()
    guard(async()=>{
      if(!eligible||!verifiedInputs())throw Error()
      const req:Request={parts:wavePieces(draft,docs,zh,results,edits),objective:goal,role:'work',scope:'',priority:null,
        reuse:false,checked:[],targets:events.map(()=>null)}
      const data=await checkModels(localPlan(req),req.scope)
      ready({data,req,version:row.version})
    })
  }
  let plan:ProjectPlan|undefined
  if(check&&check.version===row.version&&eligible){
    try{plan=propose(row,check.req,check.data,context.gate)}catch{ /* keep draft */ }
  }
  const previewKey=plan&&JSON.stringify([row.version,plan.steps.map(approvalKey),events.map(s=>s.key),inputs.map(k=>results[k].receipt)])
  const consent=!!previewKey&&approvedKey===previewKey
  const matched=!!plan?.steps.every((s,i)=>!!check?.req.targets?.[i]&&!!s.decision&&(preview||accountVerified(s))&&!unsafeTransfer(s.prompt))
  function pin(i:number,pick:ModelChoice|null){
    if(!check)return
    allow('');ready({...check,req:{...check.req,targets:check.req.targets!.map((x,j)=>i===j?pick:x)}})
  }
  const send=()=>{
    if(!check||!plan||!matched||!consent||!eligible||!verifiedInputs())return
    const approved=plan
    guard(async()=>{
      reset()
      const id=newIdentifier()
      const signature=JSON.stringify([row.source,row.version,goal.trim(),draft.people.map(({skill,...p})=>p),draft.parts])
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(signature))
      const key='canvas.wave.v1.'+Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('')
      const keys=events.map(s=>s.key)
      await update(key,old=>claimWave(old,keys,id))
      try{
        if(!active.current||Date.now()-check.data.checkedAt>300000||!verifiedInputs())throw Error()
        dispatchProject(row,{...approved,teamWave:id},{...check.req,wave:{id,verify:()=>active.current&&verifiedInputs()}},context.gate,()=>{})
        set({key,id,steps:keys})
      }catch(e){await update(key,old=>claimWave(old,keys,id,true));throw e}
    })
  }
  function receive(){
    if(!wave||!mine||!finished(mine)||!row)return
    guard(async()=>{
      const next={...results},release:string[]=[]
      mine.steps.forEach((s,i)=>{
        next[wave.steps[i]]=s
        if(s.state==='held'||s.state==='notSent')release.push(wave.steps[i])
      })
      if(release.length)await update(wave.key,old=>claimWave(old,release,wave.id,true))
      if(projectRuns.read().get(row.source)?.teamWave!==wave.id)throw Error()
      collect(next);edit({});set(undefined);projectRuns.dismiss(row.source)
    })
  }
  return <section className="ct-box ct-run"><b>{l('Review dispatch','核对分派')} · {row.task.name}</b>
    <p>{l('Read-only drafts. Each review uses a fresh session. Only checked excerpts travel between agents. Results stay in this view.','只读草稿。每次复核使用新会话，跨角色只传核对过的摘录。结果仅保留在当前视图。')}</p>
    {preview&&<b>{l('Simulation','模拟运行')}</b>}
    {Object.entries(results).map(([k,r])=><details key={k}><summary>{k} · {r.state} · {r.receipt?.slice(-8)}</summary>
      <pre>{r.result?.text}</pre></details>)}
    {mine?<><div>{mine.phase} · {mine.reason}</div>
      {mine.steps.map((s,i)=><div key={i}>{wave!.steps[i]} · {s.state}</div>)}
      {control&&<button onClick={()=>control.stop()}>{l('Stop','停止')}</button>}
      {finished(mine)&&<button disabled={busy} onClick={receive}>{l('Collect receipts','收取回执')}</button>}
    </>:batch||wave?<p>{l('Check the current batch in Next up.','请在下一步任务中核对当前批次。')}</p>:<>
      {!row.assignable&&<p>{row.reason}</p>}
      {slots<events.length&&<p role="alert">{l('Not enough agent slots available.','可用 Agent 名额不足。')}</p>}
      {(!goal.trim()||unsafeTransfer(goal)||goal.length>1500)&&<p>{l('Enter a non-private goal, up to 1,500 characters.','请填写不含敏感信息的目标，最多 1,500 字。')}</p>}
      {events.length?<><p>{l('Next','下一批')} · {events.map(s=>s.key).join(' + ')}</p>
        {inputs.map(k=><label key={k}>{k} · {l('Review excerpt','核对摘录')}
          <textarea value={edits[k]??results[k].result!.text} onChange={e=>{reset();edit({...edits,[k]:e.target.value})}}/></label>)}
        <div className="ct-line"><button disabled={busy||!eligible} onClick={inspect}>{l('Check routes','检查分派目标')}</button>
          <button disabled={busy} onClick={()=>{reset();pause(!paused)}}>{paused?l('Resume','继续'):l('Pause','暂停')}</button></div>
        {check&&!plan&&<p>{l('Check routes again.','请重新检查分派目标。')}</p>}
        {plan?.steps.map((s,i)=><div key={i}>
          <label>{events[i].key} · {s.decision?.account?.label}
            <select value={choiceKey(check?.req.targets?.[i]??null)} onChange={e=>pin(i,s.choices?.find(c=>choiceKey(c)===e.target.value)??null)}>
              <option value="">{l('Choose a verified model','选择已核实模型')}</option>
              {s.choices?.map(c=><option key={choiceKey(c)} value={choiceKey(c)}>{choiceText(c)}</option>)}</select></label>
          <pre>{s.prompt}</pre>
        </div>)}
        {plan&&<><label><input type="checkbox" checked={consent} disabled={!matched} onChange={e=>allow(e.target.checked&&previewKey||'')}/>
          {l('Allow these exact texts to the selected accounts, including any cross-account sharing. Charges may apply.','同意以上文字交给所选账号，包括跨账号传递。可能产生费用。')}</label>
          <div className="ct-line"><button className="ct-primary" disabled={busy||!consent||!matched} onClick={send}>{l('Confirm wave','确认本批')}</button>
            <button onClick={reset}>{l('Cancel','取消')}</button></div></>}
      </>:<p>{steps.every(s=>verified(results[s.key]))?l('Drafts received. Verify evidence manually.','已收齐草稿，请人工核实证据。'):l('Check missing or uncertain receipts.','请核对缺失或不确定的回执。')}</p>}
    </>}
    {problem&&<div role="alert">{problem}</div>}
  </section>
}
