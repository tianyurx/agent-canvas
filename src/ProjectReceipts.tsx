import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { projectStep, type ForwardRecord } from './forwardJournal'
import { harnessNames, meanings, Time } from './ForwardHistory'
import { projectRounds } from './projectNext'

export function ProjectReceipts({taskId,records,pending,review,history,proposal}:{
  taskId:string; records:ForwardRecord[]; pending:ForwardRecord[]
  review?:(checked:ForwardRecord[],use?:boolean)=>void; history:()=>void; proposal:boolean
}){
  const [checked,setChecked]=useState<ForwardRecord[]>([])
  const groups=projectRounds(records,taskId)
  const count=groups.reduce((n,g)=>n+g.records.length,0)
  const verify=!!review&&!!pending.length
  const ready=pending.every(r=>checked.includes(r))
  return <details className="pp-more pp-history" open={verify}>
    <summary><ChevronRight size={14}/>Project receipts · {count}</summary>
    {verify?<p>Check each attempt in the original tool. Canvas did not save the account or message here. If work might still be running, wait. A new plan can repeat work and incur charges.</p>:
      <p>Receipts show attempts, not acceptance. Account names and messages are not saved here.</p>}
    {groups.map(({stamp,records:entries})=><section key={entries[0].token} className="pp-round">
      <div className="pp-line">
        <strong>{stamp?(stamp.role==='planner'?'Planning':'Work')+' · '+stamp.round.slice(0,8):'Round unknown'}</strong>
        <span>{stamp?entries.length+' of '+stamp.size+(stamp.size===1?' receipt':' receipts'):'Step roles unavailable'}</span>
      </div>
      {entries.map(r=>{
        const state=r.steps.at(-1)!.state
        const slot=projectStep(r.source)!.index
        const label=stamp?.role==='planner'?'Planner':(stamp?'Step ':'Slot ')+slot
        const uncertain=state==='Unconfirmed'||state==='Stopped'
        return <div key={r.token} className="pp-attempt">
          <details>
            <summary>
              <ChevronRight size={13}/>
              <span>{label} · {harnessNames.get(r.harness)??r.harness}
                {stamp&&!!r.project?.after.length&&<small>After {r.project.after.join(' + ')}</small>}
              </span>
              <b data-state={state}>{state}</b>
            </summary>
            <ol aria-label={label+' timeline'}>{r.steps.map((s,i)=><li key={i}><span>{s.state}</span>
              {r.recovered&&i===r.steps.length-1?<span>After restart</span>:<Time at={s.at}/>}
            </li>)}</ol>
            {(!uncertain||verify&&pending.includes(r))&&<p>{meanings[state]}</p>}
          </details>
          <div className="pp-line pp-attempt-id">
            <span>Target {r.target.slice(-8)} · Attempt {r.token.slice(0,8)}</span>
            <span>{r.recovered&&'Last event · '}<Time at={r.steps.at(-1)!.at}/></span>
          </div>
          {verify&&pending.includes(r)?<label>
            <input type="checkbox" checked={checked.includes(r)}
              onChange={e=>setChecked(e.target.checked?[...checked,r]:checked.filter(x=>x!==r))}/>
            I checked attempt {r.token.slice(0,8)} and confirmed it is no longer running.
          </label>:uncertain&&<p>{meanings[state]}</p>}
        </div>
      })}
      {stamp&&entries.length<stamp.size&&<p>Missing receipts cannot tell you whether the other steps ran.</p>}
    </section>)}
    <div className="pp-line">
      {verify&&proposal&&<button disabled={!ready} onClick={()=>review(pending,true)}>Review proposed steps</button>}
      {verify&&<button className="pp-primary" disabled={!ready}
        onClick={()=>review(pending)}>Review a fresh plan</button>}
      <button onClick={history}>All handoffs</button>
    </div>
  </details>
}
