import {useLanguage} from './teamLanguage'
import {providerNames} from './taskKinds'
import {noSetup,type Role,type Setup} from './workflowDraft'
import type {ModelChoice} from './agentTeam'

type Text=ReturnType<typeof useLanguage>
export const settingName=(k:string,l:Text)=>({model:l('model','模型'),effort:l('reasoning effort','推理强度'),tools:l('tools','工具'),skills:l('skills','技能'),memory:l('memory','记忆')})[k]??k
// Settings the person asked for, in a fixed order.
export function wanted(r:Role):[string,string][]{
  const s=r.setup??noSetup
  return ([['model',[providerNames[s.provider as keyof typeof providerNames]??s.provider,s.model].filter(Boolean).join(' · ')],['effort',s.effort],['tools',s.tools.join(', ')],
    ['skills',r.skills.join(', ')],['memory',s.memory]] as [string,string][]).filter(([,v])=>v)
}
// The Mac app dispatches an exact client and model. Anything less specific stays a wish.
export const setupChoice=(r:Role):ModelChoice|undefined=>r.setup?.model&&Object.hasOwn(providerNames,r.setup.provider)
  ?{provider:r.setup.provider as ModelChoice['provider'],model:r.setup.model,effort:r.setup.effort}:undefined

const many=(s:string)=>[...new Set(s.split(/[,，、\n]/).map(x=>x.trim()).filter(Boolean))].slice(0,24)
export function RoleSetup({role,set}:{role:Role;set:(patch:{setup?:Setup}|{skills:string[]})=>void}){
  const l=useLanguage(),s=role.setup??noSetup
  const put=(patch:Partial<Setup>)=>{const next={...s,...patch};set({setup:JSON.stringify(next)===JSON.stringify(noSetup)?undefined:next})}
  const clean=(v:string,ok:RegExp,max:number)=>[...v].filter(c=>ok.test(c)).join('').slice(0,max)
  return <details className="wf-setup" open={wanted(role).length>0}><summary>{l('Agent settings','智能体设置')}{wanted(role).length?' · '+wanted(role).map(([k])=>settingName(k,l)).join(l(', ','、')):''}</summary>
    <div className="wf-pair">
      <label><span>{l('Client','客户端')}</span><select value={s.provider} onChange={e=>put({provider:e.target.value})}><option value="">{l('Any','不限')}</option>
        {Object.entries(providerNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        {s.provider&&!Object.hasOwn(providerNames,s.provider)&&<option value={s.provider}>{s.provider}</option>}</select></label>
      <label><span>{l('Model','模型')}</span><input type="text" value={s.model} placeholder={l('Chosen by whoever runs it','由执行方选择')} onChange={e=>put({model:clean(e.target.value,/[A-Za-z0-9._:/@+-]/,128).replace(/^[^A-Za-z0-9]+/,'')})}/></label>
      <label><span>{l('Reasoning effort','推理强度')}</span><select value={s.effort} onChange={e=>put({effort:e.target.value})}><option value="">{l('Default','默认')}</option>
        {[...new Set(['minimal','low','medium','high','xhigh','max',s.effort])].filter(Boolean).map(x=><option key={x}>{x}</option>)}</select></label></div>
    <div className="wf-pair">
      <label><span>{l('Tools, separated by commas','工具，用逗号分隔')}</span><input key={'t'+s.tools.join()} type="text" defaultValue={s.tools.join(', ')} onBlur={e=>{const next=many(e.target.value);if(next.join()!==s.tools.join())put({tools:next})}}/></label>
      <label><span>{l('Skills, separated by commas','技能，用逗号分隔')}</span><input key={'s'+role.skills.join()} type="text" defaultValue={role.skills.join(', ')} onBlur={e=>{const next=many(e.target.value);if(next.join()!==role.skills.join())set({skills:next})}}/></label></div>
    <label><span>{l('Memory for every run','每次运行都要记住的内容')}</span><textarea rows={2} maxLength={4000} value={s.memory} onChange={e=>put({memory:e.target.value})}/></label>
    <small>{l('Saved with the workflow. Each run shows which settings were really applied. Canvas never installs tools or skills, and never swaps a model by itself.',
      '随工作流保存。每次运行都会标明哪些设置真正生效。Canvas 不会安装工具或技能，也不会自行更换模型。')}</small>
  </details>
}
// What this role asked for and what its executor says it honoured.
export function Applied({role,applied,model,effort,ended}:{role:Role;applied?:string[];model:string;effort:string;ended:boolean}){
  const l=useLanguage(),rows=wanted(role)
  if(!rows.length&&!model)return null
  return <ul className="wf-applied" aria-label={l('Agent settings in this run','本次运行的智能体设置')}>
    {rows.map(([k,v])=>{
      const differs=k==='model'&&!!model&&!!role.setup?.model&&model!==role.setup.model||k==='effort'&&!!effort&&effort!==role.setup?.effort
      const on=applied?.includes(k)&&!differs
      return <li key={k} data-on={on||undefined} data-off={ended&&!on||undefined}><b>{settingName(k,l)}</b> {v.slice(0,160)} <i>{on?l('applied, reported by the chat','聊天报告已生效'):
        differs?l('not applied, used ','未生效，实际用的是 ')+(k==='model'?model:effort):ended?l('not applied','未生效'):l('requested','已请求')}</i></li>})}
    {!rows.some(([k])=>k==='model')&&model&&<li><b>{l('model','模型')}</b> {[model,effort].filter(Boolean).join(' · ')} <i>{l('reported by the chat','由聊天报告')}</i></li>}</ul>
}
