import { useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { History } from 'lucide-react'
import type { Schedule } from './schedules'
import './settingHistory.css'

type Version = { id: string; value: string; at: number }
type Choice = Version & { clock: boolean; current: string }
type ScheduleVersions = {
  time: Version[]; state: Version[]; revision: string; name: string; rule: string; status: string
}
type Props = { disabled: boolean } & (
  { task: Schedule; restore: (commit:string, revision:string, clock:boolean) => Promise<void> } |
  { name:string; kind:string; enabled:boolean; review:()=>void }
)
function pretty(value:string) {
  return /^\d{1,2}:\d{1,2}$/.test(value) ? value.split(':').map(n=>n.padStart(2,'0')).join(':') : value
}
// Read on demand. The parent keys this disclosure by the selected item and
// current state. A switch always goes through its normal provider review.
export function SettingHistory(props:Props) {
  const [opened,open]=useState(false)
  const [choices,set]=useState<Choice[]>([])
  const [revision,version]=useState('')
  const [selected,select]=useState('')
  const [busy,wait]=useState(false)
  const [error,fail]=useState('')
  const lock=useRef(false)
  const chosen=choices.find(c=>c.id===selected)
  async function load(){
    if(props.disabled||lock.current)return
    if(opened){open(false);return}
    lock.current=true;open(true);wait(true);set([]);fail('');select('')
    try {
      let rows:Choice[]
      if ('task' in props) {
        const {task}=props
        const result=await invoke<ScheduleVersions>('setting_versions',{kind:'schedule',id:task.id,enabled:null})
        if(result.name!==task.name || result.status!==task.state || result.rule!==task.rule)throw Error()
        version(result.revision)
        const hour=task.rule.match(/(?:^|;)BYHOUR=(\d+)/)?.[1]
        const minute=task.rule.match(/(?:^|;)BYMINUTE=(\d+)/)?.[1]
        const [m,h]=task.rule.split(/\s+/)
        const time=pretty(task.ruleType==='cron'? h+':'+m : hour+':'+minute)
        rows=[...result.state.map(r=>({...r,clock:false,current:task.state})),
          ...result.time.map(r=>({...r,clock:true,current:time}))].sort((a,b)=>b.at-a.at)
      }else{
        const {kind,name,enabled}=props
        const result=await invoke<Version[]>('setting_versions',{kind,id:name,enabled})
        rows=result.map(r=>({...r,clock:false,current:enabled?'enabled':'disabled'}))
      }
      set(rows)
      select(rows.find(r=>pretty(r.value)!==r.current)?.id??rows[0]?.id??'')
    } catch {fail('History unavailable. Refresh the source and check access to local Git.')}
    finally{lock.current=false;wait(false)}
  }
  async function restore(){
    if(!chosen||props.disabled||lock.current)return
    if(!('task' in props))return props.review()
    lock.current=true;wait(true)
    try{
      await props.restore(chosen.id,revision,chosen.clock)
      open(false)
    }catch(e){
      fail(typeof e==='string'?e:'Restore unconfirmed. Check the original app and refresh.')
      set([])
    }finally{lock.current=false;wait(false)}
  }
  const pausedClock=chosen?.clock && 'task' in props && props.task.state!=='active'
  return <section className="setting-history">
    <button type="button" className="setting-log" aria-expanded={opened} onClick={()=>void load()} disabled={busy||props.disabled}>
      <History size={13}/>Git history</button>
    {opened && <div>
      {error?<p role="alert">{error}</p>:!choices.length?<p>{busy?'Reading local history…':'No changes recorded here yet.'}</p>:<>
        <select aria-label="Saved setting" value={selected} disabled={busy||props.disabled} onChange={e=>select(e.target.value)}>
          {choices.map(c=><option key={c.id} value={c.id}>{pretty(c.value)} · {new Date(c.at).toLocaleString()} · {c.id.slice(0,8)}</option>)}
        </select>
        {chosen && <><p>{chosen.clock?'Start':'Status'} · {chosen.current} → {pretty(chosen.value)}</p>
          {pretty(chosen.value)===chosen.current?<p>Already current.</p>:pausedClock?<p>Restore a time only while the task is active.</p>:<>
            {'task' in props && <p>{chosen.clock?'Check other schedules for conflicts. This changes the recurring start time.':chosen.value==='active'?'This can restart recurring work and incur charges.':'Future runs will pause.'} Only this task will change.</p>}
            <button type="button" className="toolbar-button" disabled={busy||props.disabled} onClick={()=>void restore()}>
              {'task' in props ? 'Confirm restore':'Review restore…'}</button>
          </>}
        </>}
      </>}
    </div>}
  </section>
}
