import {useState,useSyncExternalStore} from 'react'
import {RefreshCw} from 'lucide-react'
import {useLanguage} from './teamLanguage'
import {accountPool} from './accountPool'
import {choiceKey,choiceText,type ModelChoice} from './agentTeam'
import {demoRouting} from './Accounts'
import {profiles} from './profileData'
import {checkModels,preview} from './projectDispatch'
import {planProject} from './projectRun'
import {getSnapshot} from './routing'
import {DraftError,toTeam,type Workflow} from './workflowDraft'
import {setupChoice} from './RoleSetup'
import {createExecutors,standing,type Executors} from './workflowPortable'

export const executors=createExecutors(()=>localStorage)
export const useExecutors=(id:string)=>useSyncExternalStore(executors.subscribe,()=>executors.read().get(id))

// Same availability check and options as the planner. Nothing is sent to a model.
async function available(w:Workflow):Promise<Map<string,ModelChoice[]>>{
  const {team,order}=toTeam(w)
  const data=await checkModels(false,'')
  const now=Date.now()
  const plan=planProject('agent:project:'+'0'.repeat(32),w.goal,team.parts,'work',{
    availability:{...data,accounts:accountPool.read().rows,scope:''},now,profile:profiles.read().data,
    catalog:preview?{...demoRouting(now),at:now}:getSnapshot(),rows:[],priority:null,targets:team.targets})
  return new Map(order.map((id,i)=>[id,plan.steps[i].choices??[]]))
}

export function WorkflowExecutors({id,workflow,blocked}:{id:string;workflow:Workflow;blocked:string}){
  const l=useLanguage()
  const saved=useExecutors(id)??{}
  const [options,list]=useState<Map<string,ModelChoice[]>>()
  const [busy,lock]=useState(false),[error,warn]=useState('')
  async function check(){
    lock(true);warn('')
    try{list(await available(workflow))}
    catch(e){warn(e instanceof DraftError?l(e.en,e.zh):l('Could not check what is available here.','无法检查这台电脑上的可用执行方。'))}
    finally{lock(false)}
  }
  const save=(next:Executors)=>{
    try{executors.save(id,next);warn('')}catch{warn(l('Could not save this choice.','无法保存选择。'))}
  }
  const set=(role:string,choice?:ModelChoice)=>{
    const next={...saved}
    if(choice)next[role]=choice;else delete next[role]
    save(next)
  }
  const common=[...(options?.values()??[])].reduce<ModelChoice[]|undefined>((a,b)=>a?a.filter(c=>b.some(x=>choiceKey(x)===choiceKey(c))):b,undefined)??[]
  return <section className="wf-executors">
    <p>{l('Choose who does each role on this computer. Roles, order and acceptance checks stay the same, and earlier runs keep their original executor.',
      '选择每个角色在这台电脑上由谁执行。角色、顺序和验收条件不变，以前的运行仍保留原执行方。')}</p>
    <div className="pp-line">
      <button type="button" disabled={busy||!!blocked} onClick={()=>void check()}><RefreshCw size={13}/>{busy?l('Checking…','检查中…'):l('Check what is available','检查可用执行方')}</button>
      {common.length>0&&<select aria-label={l('Use one executor for every role','全部角色使用同一执行方')} value="" onChange={e=>{
        const pick=common.find(c=>choiceKey(c)===e.target.value)
        if(pick)save(Object.fromEntries(workflow.roles.map(r=>[r.id,pick])));else if(e.target.value==='auto')save({})
      }}>
        <option value="" disabled>{l('Change every role','更换全部角色')}</option>
        <option value="auto">{l('Automatic','自动选择')}</option>
        {common.map(c=><option key={choiceKey(c)} value={choiceKey(c)}>{choiceText(c)}</option>)}
      </select>}
    </div>
    {(blocked||error)&&<p role="alert">{blocked||error}</p>}
    {workflow.roles.map(r=>{
      const choice=saved[r.id],choices=options?.get(r.id),named=setupChoice(r),state=standing(choice??named,choices)
      return <label key={r.id} className="wf-executor"><span><strong>{r.title}</strong>
        {!!r.skills.length&&<small>{l('Needs: ','需要：')+r.skills.join(l(', ','、'))}</small>}</span>
        <select aria-label={l('Executor for ','执行方：')+r.title} value={choiceKey(choice??null)} onChange={e=>set(r.id,(choices??[]).find(c=>choiceKey(c)===e.target.value))}>
          <option value="">{named?l('From the workflow: ','按工作流设置：')+choiceText(named):l('Automatic','自动选择')}</option>
          {choice&&!choices?.some(c=>choiceKey(c)===choiceKey(choice))&&<option value={choiceKey(choice)}>{choiceText(choice)}</option>}
          {choices?.map(c=><option key={choiceKey(c)} value={choiceKey(c)}>{choiceText(c)}</option>)}
        </select>
        <small data-state={state}>{({auto:l('Chosen before each run','每次运行前选择'),ready:l('Available','可用'),
          unchecked:l('Not checked yet','尚未检查'),unavailable:l('Not available here. It will not be replaced for you.','这里不可用，不会自动替换。')})[state]}</small>
      </label>})}
    {workflow.roles.some(r=>r.skills.length)&&<small>{l('Skills are listed as needs. Canvas does not install them or check that they work.','技能只列为需求，Canvas 不会自动安装，也未核实能否使用。')}</small>}
    <small>{l('Accounts, models and cost are confirmed again before every run. This choice is not part of an export.','每次运行前都会再次确认账号、模型和费用。此选择不会随文件导出。')}</small>
  </section>
}
