import { useEffect, useState, useSyncExternalStore } from 'react'
import { Bot, RefreshCw } from 'lucide-react'
import { useAccountChoice, useRouteHold } from './AgentAccountFields'
import { getSnapshot, routable, subscribeSnapshot } from './routing'
import { detect } from './runtimeBridge'
import { intentModel } from './chatIntent'
import { profiles } from './profileData'
import type { Harness, Setup } from './runtime'
import { autoModel, validDefault, type DeviceSettings } from './useDeviceSettings'
import type { SetupChecks } from './useAutoSetup'

export type AgentDefaults = { device:DeviceSettings; checks:Pick<SetupChecks,'preset'|'result'> }

// Mirrors New agent's local discovery and account checks. Preparing a thread
// does not call a provider or run a plan.
export function useMainAgent(enabled:boolean,zh:boolean,{device,checks}:AgentDefaults,parser?:string,mode:'main'|'planning'|'chat'|'branch'='main',provider?:string) {
  const planning=mode==='planning'
  const followup=mode==='chat'
  const source=provider?.toLowerCase()
  const scoped=mode==='planning'||followup
  const creating=mode==='branch'
  const [rows,setRows]=useState<Harness[]>()
  const [attempt,retry]=useState(0)
  const [chosen,choose]=useState('')
  const [manual,override]=useState<string>()
  const snapshot=useSyncExternalStore(subscribeSnapshot,getSnapshot)
  useEffect(()=>{
    if(!enabled)return
    let live=true
    setRows(undefined)
    void detect().then(found=>{
      if(live)setRows(found.filter(h=>h.installed&&h.supported&&(!scoped||routable(h.id)||h.id==='ollama'||(followup&&h.id===source))))
    },()=>{if(live)setRows([])})
    return ()=>{live=false}
  },[enabled,attempt,scoped,followup,source])
  // A periodic setup refresh must not switch the displayed account under
  // a user who is reviewing the draft.
  const [initial]=useState(()=>checks.preset)
  const [localModel]=useState(()=>parser||intentModel(checks.result?.tags??[]))
  const localOnly=profiles.read().data.priority==='local'
  // A report is a follow-up to one known client. A device preset or the
  // first detected CLI must never silently receive another client's draft.
  const preferred=followup?(localOnly&&source!=='ollama'?undefined:source)
    :localOnly?'ollama':creating?provider:initial?.id??source
  const selected=rows?.find(h=>h.id===(chosen||preferred))??(!chosen&&!localOnly&&!creating&&!followup?rows?.[0]:undefined)
  const id=selected?.id??''
  const saved=device.values.models[id] || (id==='ollama'?localModel:'') || ''
  const value=selected?.model==='default'?'':(manual??saved).trim()
  const auto=value===autoModel && routable(id)
  const model=auto?'':value
  const account=useAccountChoice(id,model)
  const l=(en:string,cn:string)=>zh?cn:en
  const hold=useRouteHold(auto,id,undefined,account.managed?account.info:snapshot)
  const problem=account.problem || hold ||
    (model && !validDefault(model) && l('Check the model ID.','请检查模型名称。'))
  const ready=!!selected&&!device.boot&&!device.busy&&!problem&&(selected.model!=='required'||!!model)
  const setup=(title:string):Setup=>({harness:id,title,model,auto,account:account.pin,effort:account.effort})
  const label=mode==='branch'?'Branch agent':planning?'Planning model':scoped?'Chat model':'Main agent'
  const fields=<div className="task-agent">
    <div className="task-agent-choice">
      <Bot size={17}/><strong>{l(label,mode==='branch'?'分支 Agent':planning?'分析模型':scoped?'对话模型':'主 Agent')}</strong>
      {!rows ? <small role="status">{l('Checking connections…','正在检查连接…')}</small>
        : !rows.length ? <button type="button" className="toolbar-button" onClick={()=>retry(n=>n+1)}>
          <RefreshCw size={13}/>{l('Check again','重新检测')}</button>
        : <select aria-label={label} value={id} onChange={e=>{account.reset();choose(e.target.value);override(undefined)}}>
          {!selected&&<option disabled value="">{l('Choose an agent','选择 Agent')}</option>}
          {rows.map(h=><option value={h.id} key={h.id}>{h.name}</option>)}
        </select>}
    </div>
    {followup&&!!rows?.length&&!selected&&<p role="status">
      {localOnly?l('Local preference is on. Choose the client for this follow-up.','已开启本地优先，请选择追问使用的客户端。')
        :l('Source client unavailable. Choose another client to continue.','来源客户端不可用，请明确选择其他客户端。')}
      <button type="button" className="toolbar-button" onClick={()=>retry(n=>n+1)}>{l('Check again','重新检测')}</button>
    </p>}
    {rows&&!rows.length&&<p role="status">{mode==='branch'?l('Connect a supported CLI in Settings to create a branch.','请先在设置中连接支持的命令行工具。'):scoped?l('Connect Codex, Claude Code or Ollama in Settings.','请在设置中连接 Codex、Claude Code 或 Ollama。'):l('No available agent. Save the task and connect a supported CLI in Settings, then open Main agent.',
      '暂时没有可用的 Agent。可以先保存任务，在设置中连接受支持的命令行工具，再打开主 Agent。')}</p>}
    {selected&&(scoped||mode==='branch'||selected.model==='required'||saved||manual!==undefined)&&selected.model!=='default'&&
      <label>{l('Model ID','模型名称')}<input aria-label={scoped||mode==='branch'?label+' ID':'Main agent model'} maxLength={128} value={manual??saved}
        onChange={e=>{account.clearEffort();override(e.target.value)}}/></label>}
    {account.control}
    {problem&&<p role="alert">{problem}</p>}
  </div>
  const route=[selected?.name,auto?'Auto':model||l('Default','默认模型'),
    account.pin?.label||(id==='ollama'?l('Local','本机'):l('CLI account','CLI 账户'))]
  return {ready,setup,fields,harness:id,client:selected?.name,route:selected?route.join(' · '):l('Choose a model','选择模型')}
}
