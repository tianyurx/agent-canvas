import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Cpu, RefreshCw } from 'lucide-react'
import { getSnapshot, subscribeSnapshot, type RoutingInfo } from './routing'
import type { Agent } from './types'
import { useLanguage } from './teamLanguage'

// Same lifetime as a window's draft. Never repurpose a Conductor ID as a CLI flag.
type Choice = { model:string; custom:boolean }
const picks = new Map<string,Choice>()
const listeners = new Set<()=>void>()
function subscribe(f:()=>void){ listeners.add(f);return ()=>{listeners.delete(f)} }
const safe = (id:string)=>!!id && id.length<=128 && /^[a-z0-9][a-z0-9._:+-]*$/i.test(id)
  && !/^(sk-|ghp_|github_pat_|https?:)/i.test(id)
const claude = (id:string)=>/^(?:opus|sonnet|haiku)$|^claude-/i.test(id)

export function useMessageModel(agent:Agent, agents:Agent[], host=false, available=true) {
  const l=useLanguage()
  const provider=agent.provider.toLowerCase()
  const key=JSON.stringify([agent.id,provider,agent.sid,agent.created,host])
  const pick=useSyncExternalStore(subscribe,()=>picks.get(key))
  const snapshot=useSyncExternalStore(subscribeSnapshot,getSnapshot)
  const [list,setList]=useState<string[]>()
  const [reading,setReading]=useState(false)
  const [failed,setFailed]=useState(false)
  const supported=provider==='claude'||provider==='codex'
  const model=pick?.model
  const valid=model===undefined||safe(model)&&(host||claude(model)===(provider==='claude'))
  const matches=valid&&(model===undefined||!host||agent.model===model)
  const choose=(value?:string,custom=false)=>{
    if(value===undefined)picks.delete(key)
    else picks.set(key,{model:value,custom})
    listeners.forEach(fn=>fn())
  }
  useEffect(()=>{
    if(!supported||!host||!available)return
    let live=true
    void invoke<string[]>('conductor_models',{id:agent.id,revision:agent.routeRevision}).then(values=>{
      if(live&&Array.isArray(values))setList(values)
    }).catch(()=>{/* The original host picker is still available. */})
    return ()=>{live=false}
  },[agent.id,agent.routeRevision,available,host,supported])
  async function readCodex(){
    if(reading)return
    setReading(true)
    try{
      const info=await invoke<RoutingInfo>('codex_routing_info')
      const ids=info.models.map(row=>row.id).filter(safe)
      if(!ids.length)throw Error()
      setList(ids)
      setFailed(false)
    }catch{setFailed(true)}
    finally{setReading(false)}
  }
  const ids=useMemo(()=>{
    const rows=new Set<string>()
    if(model&&!pick?.custom)rows.add(model)
    if(agent.model)rows.add(agent.model)
    if(!host&&provider==='claude')for(const alias of ['sonnet','opus','haiku'])rows.add(alias)
    for(const value of list??(!host&&provider==='codex'?snapshot?.models.map(m=>m.id)??[]:[]))rows.add(value)
    for(const a of agents){
      if(rows.size>=128)break
      if(a.provider.toLowerCase()===provider && (host?a.id.startsWith('s:'):a.kind==='local') && a.model)rows.add(a.model)
    }
    return [...rows].filter(value=>safe(value)&&(host||claude(value)===(provider==='claude')))
  },[agent.model,agents,host,list,model,pick,provider,snapshot])
  const current=host&&safe(agent.model)?agent.model:''
  const defaultLabel=!host?l('CLI default','CLI 默认')
    :!current||model===current?l('Follow Conductor','跟随 Conductor')
    :current+' · '+l('Current','当前')
  const readLabel=l('Read models from Codex','从 Codex 读取模型')
  function control(disabled:boolean){
    if(!supported)return null
    return <>
      <div className="message-model">
        <label><Cpu size={13}/>{l('Model','模型')}
          <select aria-label={l('Message model','消息模型')} disabled={disabled}
            value={pick?.custom?'*':model??''} title={model??defaultLabel}
            onChange={e=>e.target.value==='*'?choose('',true):choose(e.target.value||undefined)}>
            <option value="">{defaultLabel}</option>
            {ids.filter(id=>!host||id!==current||model===id).map(id=><option key={id} value={id}>{id}</option>)}
            <option value="*">{l('Other model ID…','其他模型 ID…')}</option>
          </select>
        </label>
        {!host&&provider==='codex'&&<button type="button" className="conductor-mode" title={readLabel}
          aria-label={readLabel} disabled={disabled||reading} onClick={()=>void readCodex()}>
          <RefreshCw size={12} className={reading?'spin':''}/>{l('Read models','读取模型')}</button>}
        {host&&model&&model===current&&<small>{l('Current','当前')}</small>}
      </div>
      {pick?.custom&&<input className="message-model-id" type="text" aria-label={l('Model ID','模型 ID')}
        value={model} maxLength={128} placeholder={host?'Conductor model ID':provider==='claude'?'claude-…':'Codex model ID'}
        spellCheck={false} autoComplete="off" disabled={disabled} onChange={e=>choose(e.target.value,true)}/>}
      {!valid&&<p className="conductor-login" role="status">{l('Enter a valid model ID for this client.','请填写当前客户端的有效模型 ID。')}</p>}
      {failed&&<p className="conductor-login" role="status">{l('Could not read Codex models. Selection kept.','未能读取 Codex 模型，已保留选择。')}</p>}
    </>
  }
  return {model,valid,matches,control,choose}
}
