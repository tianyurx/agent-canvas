import {useEffect,useState} from 'react'
import {invoke,isTauri} from '@tauri-apps/api/core'
import type {ExtensionsData} from './extensions'
import {discovered,matchSkills,roleSkill,skillIds,skillIndex,suggested,type SkillId} from './skillMatch'
import type {Candidate} from './chatTeam'

const key='canvas.smart-skills.v1'
export function enabledFor(scope?:string){
  try{return localStorage.getItem(scope?key+'.'+scope:key)===null}catch{return false}
}
type Props={zh:boolean;scope?:string;goal:string;team?:Candidate;prefer?:(id:string,pick?:SkillId)=>void}
export function SkillSuggestions({zh,scope,goal,team,prefer}:Props){
  const l=(a:string,b:string)=>zh?b:a
  const [host,select]=useState('codex')
  const [data,read]=useState<ExtensionsData>()
  const [version,refresh]=useState(0)
  const [changes,change]=useState<Record<string,SkillId|null>>({})
  const [issue,warn]=useState(false)
  const [tick,update]=useState(0)
  const on=enabledFor(),project=!scope||enabledFor(scope)
  const ids=on&&project?matchSkills(goal,zh):[]
  const rows=team?team.people.map(p=>({id:p.id,role:p.job,skill:on&&project?p.skill??roleSkill(p.job,ids):undefined})):
    (ids.length?ids:[undefined]).map((skill,i)=>({id:'solo'+i,role:'',skill}))
  const scan=rows.some(r=>Object.hasOwn(changes,r.id)?changes[r.id]:r.skill)
  useEffect(()=>{
    const reload=()=>{change({});update(n=>n+1)}
    window.addEventListener('storage',reload)
    return ()=>window.removeEventListener('storage',reload)
  },[])
  useEffect(()=>{
    read(undefined)
    if(!scan||!isTauri())return
    let open=true
    void invoke<ExtensionsData>('extension_inventory').then(x=>{if(open)read(x)},()=>{})
    const id=window.setTimeout(()=>{open=false;read(undefined)},60000)
    return ()=>{open=false;window.clearTimeout(id)}
  },[scan,host,version,tick])
  function toggle(id?:string){
    try{
      const name=id?key+'.'+id:key
      if(enabledFor(id))localStorage.setItem(name,'off');else localStorage.removeItem(name)
      warn(false);change({});update(n=>n+1)
    }catch{warn(true)}
  }
  const labels={
    unknown:l('Inventory unverified · check Extensions','清单未核实 · 请查看扩展'),
    present:l('Found · session access unverified','已发现 · 会话授权未核实'),
    missing:l('Not found · review installation in the host','未发现 · 请在宿主中核对安装'),
    disabled:l('Disabled in host','宿主已关闭'),
    version:l('Check conflicting revisions','请核对版本冲突'),
  }
  return <details className="ct-box ct-skills" open={!!scan||!team}>
    <summary>{l('Skills','技能')} · {scan?l('Recommendations','推荐'):on&&project?l('Auto','自动'):l('Manual','手动')}</summary>
    <label><input type="checkbox" checked={on} onChange={()=>toggle()}/>{l('Smart skill matching','智能技能匹配')}</label>
    {scope&&<label><input type="checkbox" checked={!project} onChange={()=>toggle(scope)}/>{l('Disable for this task','此项目禁用')}</label>}
    {issue&&<p role="alert">{l('Preference not saved.','设置未保存。')}</p>}
    <div className="ct-line"><select aria-label={l('Inspect host','查看宿主')} value={host} onChange={e=>select(e.target.value)}>
      <option value="codex">Codex</option><option value="claude">Claude Code</option><option value="shared">{l('Shared','共享')}</option>
    </select><button onClick={()=>refresh(n=>n+1)}>{l('Check again','重新检查')}</button></div>
    <small>{l('Local index','本机索引')} · {skillIndex} · {l('Read-only assignments do not grant tools. No install or call.','只读任务不会授予工具权限。未安装或调用任何技能。')}</small>
    {rows.map(({id,role,skill})=>{
      const pick=Object.hasOwn(changes,id)?changes[id]:skill
      const pinned=team?.people.find(p=>p.id===id)?.skill
      const s=pick?suggested(pick,role,goal,zh):undefined
      return <div key={id} className="ct-skill">
        <div className="ct-line"><strong>{team?id:l('Agent','助手')}</strong>
          <select aria-label={l('Skill for ','技能 · ')+id} value={pick??''} onChange={e=>change({...changes,[id]:(e.target.value||null) as SkillId|null})}>
            <option value="">{l('Skip this time','本次不用')}</option>
            {skillIds.map(x=><option value={x} key={x}>{x==='game-studio'?'Game Studio · plugin':x}</option>)}</select>
          {s&&<button onClick={()=>change({...changes,[id]:null})}>{l('Skip this time','本次不用')}</button>}
          {prefer&&pick&&pick!==pinned&&<button onClick={()=>prefer(id,pick)}>{l('Remember for this role','记住角色偏好')}</button>}
          {prefer&&pinned&&<button onClick={()=>prefer(id)}>{l('Clear preference','移除偏好')} · {pinned}</button>}
        </div>
        {s&&<><div>{s.id==='game-studio'?'OpenAI Plugins · Game Studio 0.1.2 / '+(s.member??s.id):l('Canvas index','Canvas 索引')} · {s.hint}</div>
          <small>{labels[discovered(data,host,s)]}</small></>}
      </div>
    })}
  </details>
}
