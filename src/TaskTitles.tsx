import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { newIdentifier } from './identifier'
import { titlePrompt } from './nodeNames'
import { refsFor, routeProblem } from './projectPolicy'
import { useLanguage, WorkspaceDialog } from './WorkspaceNotes'
import { assignment, canTitle, defaults, localModel, parseTitles, safeTitle, saveTitle, spawnLabel, taskDisplay, taskKey, titleFor, titleStore,
  type TitleMode, type Titles } from './taskTitleRules'
import type { Agent } from './types'

function read(){
  try{return localStorage.getItem(titleStore)}catch{return null}
}
function subscribe(listener:()=>void){
  window.addEventListener('storage',listener)
  window.addEventListener('canvas-task-titles',listener)
  return ()=>{window.removeEventListener('storage',listener);window.removeEventListener('canvas-task-titles',listener)}
}
function useTitles(){
  const raw=useSyncExternalStore(subscribe,read)
  return useMemo(()=>{
    try{return parseTitles(raw)}catch{return {...defaults,mode:'original' as const}}
  },[raw])
}
function store(change:(s:Titles)=>Titles){
  try{
    const state=change(parseTitles(localStorage.getItem(titleStore)))
    localStorage.setItem(titleStore,JSON.stringify(state))
    window.dispatchEvent(new Event('canvas-task-titles'))
    return true
  }catch{return false}
}

async function localTitle(a:Agent,text:string,model:string,signal:AbortSignal){
  if(!isTauri()||!localModel(model)||signal.aborted||assignment(a)?.text!==text)throw Error()
  const problem=routeProblem(refsFor('agent:'+a.id),{harness:'ollama',model})
  if(problem)throw Error(problem)
  const job={node:'managed:'+newIdentifier(),token:newIdentifier()}
  const cancel=()=>void invoke('runtime_stop',job).catch(()=>{})
  signal.addEventListener('abort',cancel,{once:true})
  try{
    const request={...job,harness:'ollama',model,history:[],suggestName:true,prompt:titlePrompt([{role:'assignment',text}])}
    const reply=await invoke<{text:string;model:string}>('runtime_turn',{request})
    const title=reply.text.trim()
    if(signal.aborted||reply.model!==model||!safeTitle(title)||routeProblem(refsFor('agent:'+a.id),{harness:'ollama',model}))throw Error()
    return title
  }finally{signal.removeEventListener('abort',cancel)}
}

export function useTaskTitles(rows:Agent[]){
  const prefs=useTitles()
  const [target,edit]=useState<string>()
  const agents=useMemo(()=>{
    if(prefs.mode==='original')return rows
    const cache=new Map(prefs.entries.map(e=>[e.key,e]))
    return rows.map(a=>{
      const result=titleFor(a,cache,prefs.model)
      return result?.label?taskDisplay(a,result.label,prefs.mode):a
    })
  },[prefs,rows])
  const current=target?agents.find(a=>taskKey(a)===target&&canTitle(a)):undefined
  return {agents,open:(key:string)=>{
    const a=agents.find(row=>'agent:'+row.id===key)
    if(a&&canTitle(a))edit(taskKey(a))
  },dialog:current&&<TitleEditor key={taskKey(current,current.taskHint)} agent={current} close={()=>edit(undefined)}/>}
}

// Work only on cards in the current graph. Keep one local request in flight.
// A polling refresh with identical identities and assignments should not restart it.
export function useTitleQueue(visible:Agent[]){
  const prefs=useTitles()
  const failed=useRef(new Set<string>())
  const [attempt,retry]=useState(0)
  const next=useMemo(()=>{
    if(!isTauri()||!prefs.model||prefs.mode==='original')return
    const cache=new Map(prefs.entries.map(e=>[e.key,e]))
    for(const a of visible){
      if(a.history||!a.linked)continue
      const job=titleFor(a,cache,prefs.model)?.generate
      if(job&&!failed.current.has(job.key+prefs.model))return {a,...job}
    }
  },[prefs,visible,attempt])
  const key=next?.key,model=prefs.model
  useEffect(()=>{
    if(!next||!key)return
    const controller=new AbortController()
    const timer=setTimeout(()=>{
      void localTitle(next.a,next.text,model,controller.signal).then(label=>{
        if(controller.signal.aborted)return
        if(!store(s=>s.model===model&&s.mode!=='original'?saveTitle(s,{key,label,model}):s))throw Error()
      }).catch(()=>{
        if(controller.signal.aborted)return
        failed.current.add(key+model)
        retry(i=>i+1)
      })
    },400)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[key,model])
}

function LocalModels({model,choose}:{model:string;choose:(name:string)=>void}){
  const l=useLanguage()
  const [expanded,expand]=useState(false)
  const [list,loaded]=useState<string[]>()
  useEffect(()=>{
    if(!expanded)return
    let mounted=true
    void invoke<string[]>('ollama_models').then(tags=>{if(mounted)loaded(tags.filter(localModel))})
      .catch(()=>{if(mounted)loaded([])})
    return ()=>{mounted=false}
  },[expanded])
  if(!expanded)return <button type="button" className="toolbar-button" onClick={()=>expand(true)}>
    {l('Choose local model','选择本地模型')}{model&&' · '+model}
  </button>
  return <label className="hub-row">{l('Local Ollama model','本地 Ollama 模型')}
    <select value={model} onChange={e=>choose(e.target.value)}>
      <option value="">{l('Off · extract only','关闭 · 仅提取')}</option>
      {model&&!list?.includes(model)&&<option disabled value={model}>{model} · {l('Unavailable','不可用')}</option>}
      {list?.map(tag=><option key={tag}>{tag}</option>)}
    </select>
    {list&&!list.length&&<small>{l('No local models found','未发现本地模型')}</small>}
  </label>
}

export function TaskTitleSettings(){
  const l=useLanguage(),prefs=useTitles()
  const [error,fail]=useState(false)
  const update=(patch:Partial<Titles>)=>fail(!store(s=>({...s,...patch})))
  return <>
    <h3>{l('Subagent titles','子 Agent 任务标题')}</h3>
    <label className="hub-row">{l('Show on cards','卡片显示方式')}
      <select value={prefs.mode} onChange={e=>update({mode:e.target.value as TitleMode})}>
        <option value="both">{l('（Task）Original name','（任务标题）原名')}</option>
        <option value="task">{l('Task title only','仅任务标题')}</option>
        <option value="original">{l('Original name only','仅原名')}</option>
      </select>
    </label>
    <p>{l('Keeps custom names. Right-click a subagent to edit its task title or show the original.','保留手动命名。右键子 Agent 可编辑任务标题或恢复原名。')}</p>
    {prefs.mode!=='original'&&isTauri()&&<>
      <p>{l('Optional. Choosing a local model lets it shorten unclear assignments for displayed agents. Only a filtered excerpt is used. Titles are cached on this device.','可选。选择本地模型后，若任务描述不够简短，会用过滤后的分派摘录为画布上的节点生成标题，缓存在本机。')}</p>
      <LocalModels model={prefs.model} choose={model=>update({model})}/>
    </>}
    {error&&<p role="alert">{l('Could not save settings.','未能保存设置。')}</p>}
  </>
}

function TitleEditor({agent:a,close}:{agent:Agent;close:()=>void}){
  const prefs=useTitles(),l=useLanguage()
  const hint=assignment(a)
  const workerName=spawnLabel(a)
  const [draft,change]=useState(a.taskTitle||hint?.label||hint?.fallback||workerName)
  const [model,choose]=useState(prefs.model)
  const [error,warn]=useState('')
  const [busy,wait]=useState(false)
  const active=useRef<AbortController|null>(null)
  useEffect(()=>()=>{active.current?.abort()},[])
  function save(label?:string){
    const key=taskKey(a)
    if(store(s=>label===undefined?{...s,entries:s.entries.filter(e=>e.key!==key)}:saveTitle(s,{key,label,model:''})))close()
    else warn(l('Could not save this title.','未能保存任务标题。'))
  }
  async function generate(){
    if(active.current||!hint||!model)return
    const controller=new AbortController()
    active.current=controller
    wait(true);warn('')
    try{change(await localTitle(a,hint.text,model,controller.signal))}
    catch{if(!controller.signal.aborted)warn(routeProblem(refsFor('agent:'+a.id),{harness:'ollama',model})||l('No usable local suggestion. Edit the title or choose another model.','未获得可用的本地建议，请手动编辑或更换模型。'))}
    finally{active.current=null;wait(false)}
  }
  return <WorkspaceDialog title={l('Subagent task title','子 Agent 任务标题')} subtitle={a.title+' · '+a.provider+' · '+a.sid.slice(-8)} close={close}
    footer={<>
      <button className="toolbar-button" disabled={busy} onClick={()=>save()}>{l('Automatic','自动提取')}</button>
      <button className="toolbar-button" disabled={busy} onClick={()=>save('')}>{l('Use original','恢复原名')}</button>
      <button className="toolbar-button" onClick={close}>{l('Cancel','取消')}</button>
      <button className="handoff-button" disabled={busy||!safeTitle(draft.trim())} onClick={()=>save(draft.trim())}>{l('Save title','保存标题')}</button>
    </>}>
    <label className="forward-field">{l('Task title','任务标题')}
      <input value={draft} disabled={busy} maxLength={60} onChange={e=>change(e.target.value)}/>
    </label>
    <p>{prefs.mode==='original'?l('Titles are hidden in Settings → Appearance.','当前已在设置 → 外观中隐藏任务标题。'):
      taskDisplay({...a,taskDisplay:undefined},draft.trim(),prefs.mode).taskDisplay||a.title}</p>
    <small>{l('Use up to 8 words or 20 Chinese characters. Saved on this device only.','不超过 8 个单词或 20 个汉字，仅保存在本机。')}</small>
    {draft.trim()&&!safeTitle(draft.trim())&&<p role="alert">{l('Use a short, specific title without file paths, credentials or IDs.','请使用简短、具体的标题，去掉文件路径、凭据和编号。')}</p>}
    {!hint&&workerName&&<p>{l('The automatic title uses the task name recorded by Codex.','自动标题取自 Codex 创建子 Agent 时记录的任务名。')}</p>}
    {hint&&isTauri()&&<>
      <p>{l('Only this excerpt will go to the selected local model.','仅向所选本地模型提供这段分派摘录。')}</p>
      <blockquote>{hint.text}</blockquote>
      <LocalModels model={model} choose={choose}/>
      <button className="toolbar-button" disabled={busy||!model} onClick={generate}>{busy?l('Generating…','生成中…'):l('Regenerate title','重新生成标题')}</button>
    </>}
    {error&&<p role="alert">{error}</p>}
  </WorkspaceDialog>
}
