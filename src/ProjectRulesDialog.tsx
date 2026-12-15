import { useState, useSyncExternalStore } from 'react'
import { ShieldCheck, X } from 'lucide-react'
import { parseRules, policyKey, providers, validPair, type Permission } from './projectPolicy'
import type { Space } from './types'
import { validRepository } from './workbenches'
import { useLanguage, WorkspaceDialog } from './WorkspaceNotes'

function subscribe(fn:()=>void){
  window.addEventListener('storage',fn)
  window.addEventListener('canvas-policy',fn)
  return ()=>{window.removeEventListener('storage',fn);window.removeEventListener('canvas-policy',fn)}
}
function stored(){
  try{return localStorage.getItem(policyKey)}
  catch{return undefined}
}
const names:Record<string,string>={codex:'OpenAI · Codex',claude:'Anthropic · Claude',ollama:'Ollama'}
function Editor({space,close}:{space:Space;close:()=>void}){
  const l=useLanguage()
  const [base]=useState(()=>{
    try{const raw=stored();if(raw!==undefined)return {raw,rules:parseRules(raw)}}catch{/* Preserve invalid data. */}
  })
  const current=base?.rules.find(r=>r.repository===space.repository)
  const [enabled,toggle]=useState(!!current)
  const [allow,edit]=useState<Permission[]>(current?.allow??[])
  const [provider,choose]=useState('codex')
  const [model,type]=useState('')
  const [saving,wait]=useState(false)
  const [error,warn]=useState('')
  const pair={provider,model:model.trim()}
  const valid=validPair(pair)&&!allow.some(p=>p.provider===provider&&p.model===pair.model)
  const busy=enabled&&!!model.trim()
  async function save(){
    if(!base||busy||saving)return
    wait(true)
    try{
      await navigator.locks.request(policyKey,()=>{
        if(base.raw!==stored())return warn(l('Permissions changed. Reopen to check.','许可已变化，请重新打开核对。'))
        const rules=base.rules.filter(r=>r.repository!==space.repository)
        if(enabled)rules.push({repository:space.repository!,allow})
        const next=JSON.stringify(rules)
        localStorage.setItem(policyKey,next)
        if(stored()!==next)throw Error()
        window.dispatchEvent(new Event('canvas-policy'))
        close()
      })
    }catch{warn(l('Could not save. Check local storage and permissions.','保存失败，请检查本地存储和权限。'))}
    finally{wait(false)}
  }
  return <WorkspaceDialog busy={saving} title={l('Project model rules','项目模型限制')} subtitle={(space.repoLabel||space.project)+' · '+space.repository!.split(':').map(s=>s.slice(-8)).join(':')}
    close={close} footer={<div className="forward-actions">
      <button className="toolbar-button" disabled={saving} onClick={close}>{l('Cancel','取消')}</button>
      <button className="handoff-button" onClick={save} disabled={!base||busy||saving}>{l('Save rules','保存限制')}</button>
    </div>}>
    <div className="ws-plan" inert={saving}>
      <label className="ws-destination"><input type="checkbox" checked={enabled} disabled={!base} onChange={e=>toggle(e.target.checked)}/>
        {l('Restrict all workspaces in this project','限制此项目下的所有工作区')}</label>
      {enabled&&<>
        <p>{l('Only exact matches are allowed. An empty list blocks every model.','仅允许完全匹配的组合。列表为空时阻止所有模型。')}</p>
        {allow.map((p,i)=><div className="ws-destination" key={p.provider+'/'+p.model}>
          <span>{names[p.provider]} · {p.model}</span>
          <button className="icon-button" aria-label={l('Remove','移除')+' '+p.model} onClick={()=>edit(allow.filter((_,j)=>j!==i))}><X size={14}/></button>
        </div>)}
        <div className="ws-pair">
          <select aria-label={l('Provider','服务商')} value={provider} onChange={e=>{choose(e.target.value);type('')}}>
            {providers.map(id=><option key={id} value={id}>{names[id]}</option>)}
          </select>
          <input placeholder={l('Exact model ID','准确模型 ID')} aria-label={l('Model ID','模型 ID')} value={model}
            onChange={e=>type(e.target.value)} maxLength={128}/>
          <button className="toolbar-button" disabled={!valid} onClick={()=>{edit([...allow,pair]);type('')}}>{l('Allow','允许')}</button>
        </div>
        {busy&&<small>{valid?l('Click Allow to add this model.','点击允许添加此模型。'):l('Check the model ID or clear this field.','请检查模型 ID 或清空输入。')}</small>}
      </>}
      <p className="forward-hint">{l('Canvas keeps drafts when the project, account or model is unknown. This also affects unscoped requests. Use a verified account or a local Ollama tag.','无法核实项目、账户或模型时，Canvas 保留草稿。未指定项目的请求也受影响。请使用可核实的账户或本机 Ollama 模型。')}</p>
      <p className="forward-hint">{l('Applies on this device. Other apps and independent CLI sessions have their own settings.','仅在此设备的 Canvas 中生效。其他应用和独立命令行会话使用各自的设置。')}</p>
      {(!base||error)&&<p className="forward-error" role="alert">{error||l('Cannot read saved rules. Sending is blocked.','无法读取已有许可，已暂停发送。')}</p>}
    </div>
  </WorkspaceDialog>
}
export function ProjectPolicy({space}:{space:Space}){
  const [open,show]=useState(false)
  const l=useLanguage()
  const raw=useSyncExternalStore(subscribe,stored)
  if(!validRepository(space.repository)||space.source.toLowerCase()!=='conductor')return null
  let label=l('Model rules','模型限制')
  try{
    if(raw===undefined)throw Error()
    if(parseRules(raw).some(r=>r.repository===space.repository))label=l('Models restricted','已限制模型')
  }catch{label=l('Review rules','检查限制')}
  return <><button className="toolbar-button" onClick={()=>show(true)}><ShieldCheck size={14}/>{label}</button>
    {open&&<Editor space={space} close={()=>show(false)}/>}</>
}
