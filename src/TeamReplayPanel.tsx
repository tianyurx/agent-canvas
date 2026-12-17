import {isFigures} from './dailyReport'
import {createContext,useContext,useLayoutEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import {ArrowLeft,CalendarClock,LockKeyhole,Pause,Play,Trash2,X} from 'lucide-react'
import {useLanguage} from './teamLanguage'
import {choiceText} from './agentTeam'
import {skillIds} from './skillMatch'
import {localZone,lockTeam,lockedPrompt,materialText,replaceMaterials,following,withGuidance,type Entry,type Guidance} from './teamReplay'
import {useTeamReplay,type Live,type Approval} from './useTeamReplay'
import {unsafeTransfer} from './plannerReview'
import {projectRuns,type Batch,type ProjectPlan} from './projectRun'
import {accountPool} from './accountPool'
import {PlanningAccount} from './PlanningAccount'
import type {Timing} from './playbookTime'
import './teamReplay.css'

type Model=ReturnType<typeof useTeamReplay>
type Panel={plan?:ProjectPlan;id?:string;scope?:string;timing?:Timing}
const Context=createContext<{open:(p:Panel)=>void;count:number;active:number;held:boolean}|null>(null)
export function ReplayButton({plan,schedules,disabled,timing}:{plan?:ProjectPlan;schedules?:boolean;disabled?:boolean;timing?:Timing}){
  const ctx=useContext(Context),l=useLanguage()
  if(!ctx)return null
  return <button type="button" className={schedules?'toolbar-button':'tr-open'} disabled={disabled}
    aria-haspopup="dialog" onClick={()=>ctx.open({plan,scope:plan?.scope,timing})}>
    {schedules?<CalendarClock size={14}/>:<LockKeyhole size={14}/>}
    {plan?l('Lock & schedule','锁定并定时'):schedules?l('Team runs','团队定时'):l('Locked teams','锁定团队')}
    {!plan&&(schedules?ctx.held?' · !':ctx.active?' · '+ctx.active:'':ctx.count?' · '+ctx.count:'')}
  </button>
}
export function TeamReplay({live,children,visit}:{live:Live;children:ReactNode;visit:(id:string)=>void}){
  const model=useTeamReplay(live)
  const [panel,open]=useState<Panel>()
  const {entries,state}=model
  return <Context.Provider value={{open:p=>{void model.refresh();open(p)},count:entries.length,
    active:entries.filter(r=>state[r.edition.id]?.due).length,held:entries.some(r=>state[r.edition.id]?.status==='held')}}>
    {children}
    {panel&&<ReplayDialog model={model} panel={panel} change={open} live={live} close={()=>open(undefined)}
      visit={id=>{open(undefined);visit(id)}}/>}
  </Context.Provider>
}
function ReplayDialog({model,panel,change,close,live,visit}:{model:Model;panel:Panel;change:(p:Panel)=>void;
  close:()=>void;live:Live;visit:(id:string)=>void}){
  const ref=useRef<HTMLDialogElement>(null),l=useLanguage()
  useLayoutEffect(()=>{const d=ref.current!;d.showModal();return ()=>d.close()},[])
  const [busy,set]=useState(false)
  const held=useRef(false)
  const [issue,warn]=useState('')
  const entry=model.entries.find(x=>x.edition.id===panel.id)
  const title=panel.plan?l('Lock team version','锁定团队版本'):l('Locked teams','锁定团队')
  const go=(p:Panel)=>{warn('');change(p)}
  async function act(work:()=>Promise<void>,message?:string){
    if(held.current)return
    held.current=true;set(true);warn('')
    try{await work()}
    catch{warn(message??l('Check the text, private fields and local storage. Refresh the library if another window changed it.',
      '请检查内容、私密字段与本机存储。若其他窗口有改动，请刷新模板库。'))}
    finally{held.current=false;set(false)}
  }
  return <dialog ref={ref} className="tr-dialog" aria-label={title} onCancel={ev=>{ev.preventDefault();if(!busy)close()}}>
    <header className="nu-head"><LockKeyhole size={17}/><h2>{title}</h2><div/>
      {(panel.plan||entry)&&<button disabled={busy} onClick={()=>go({})}><ArrowLeft size={14}/>{l('All versions','所有版本')}</button>}
      <button className="icon-button" aria-label={l('Close locked teams','关闭锁定团队')} disabled={busy} onClick={close}><X size={17}/></button>
    </header>
    <div className="pp-detail tr-body" key={panel.plan?'save':panel.id??'list'}>
      {model.failed?<p role="alert">{l('Unable to read locked versions. Check local storage.','无法读取锁定版本，请检查本机存储。')}</p>:
        panel.plan?<Capture plan={panel.plan} save={async(name,g,review)=>act(async()=>{
          const edition=await lockTeam(panel.plan!,name,g,review)
          await model.save(undefined,{edition,schedule:null})
          model.remember(edition.id,panel.plan!)
          go({id:edition.id,scope:panel.scope,timing:panel.timing})
        })} busy={busy}/>:entry?<Controls {...{entry,live,model,act,busy,visit,scope:panel.scope??'',suggested:panel.timing,open:(id:string)=>go({id,scope:panel.scope,timing:panel.timing}),back:()=>go({})}}/>:
        <div className="tr-list">
          <p>{l('From Run team or Results, choose Lock & schedule. Save a version before setting its schedule.',
            '在「运行团队」或「查看结果」中点击「锁定并定时」。保存版本后即可设置运行时间。')}</p>
          {!model.entries.length&&<b>{l('No locked versions yet','还没有锁定的版本')}</b>}
          {model.entries.map(r=><button key={r.edition.id} onClick={()=>go({id:r.edition.id})}>
            <span><strong>{r.edition.team.name}</strong> · {r.edition.team.parts.length} {l('roles','个角色')}</span>
            <small>{stamp(r)} · <Status model={model} entry={r}/></small>
          </button>)}
        </div>}
    </div>
    {issue&&<p role="alert" className="tr-error">{issue}</p>}
  </dialog>
}
const stamp=({edition:e}:Entry)=>new Date(e.created).toLocaleString()+' · '+e.id.slice(0,8)
function Capture({plan,save,busy}:{plan:ProjectPlan;save:(name:string,g:Guidance,review:boolean)=>void;busy:boolean}){
  const l=useLanguage()
  const [name,rename]=useState<string>(()=>JSON.parse(plan.taskRevision!).name.slice(0,64))
  const [g,edit]=useState<Guidance>(()=>plan.guidance??{context:'',roles:plan.steps.map(()=>({skill:'',method:''}))})
  const [review,ask]=useState(!!plan.reviewSharing)
  const role=(i:number,patch:Partial<Guidance['roles'][number]>)=>edit({...g,roles:g.roles.map((r,j)=>i===j?{...r,...patch}:r)})
  const replies='phase' in plan&&(plan as Batch).phase==='review'?(plan as Batch).steps.map(s=>s.result?.text):[]
  return <fieldset disabled={busy}>
    <p>{l('Keep this brief, roles, dependencies, handoff settings and model choices on this device. Each run starts fresh. Copy only reusable notes here. No chat history, accounts or permissions. Prior replies are excluded unless you select an example.',
      '本机保存目标、分工、依赖、交接设置和模型选择。每轮从新会话开始。请仅填写要复用的背景，不复制旧聊天、账号或工具授权。仅在你选作范例时保留对应的回复摘录。')}</p>
    <label>{l('Version name','版本名称')}<input type="text" value={name} maxLength={64} onChange={e=>rename(e.target.value)}/></label>
    <details><summary>{l('Fixed brief','固定目标')}</summary><pre>{plan.objective}</pre></details>
    <label>{l('Shared context for every run','每轮固定背景')}<textarea rows={3} value={g.context} maxLength={1500}
      placeholder={l('Optional · definitions, examples, output format','可选 · 术语、范例、输出格式')} onChange={e=>edit({...g,context:e.target.value})}/></label>
    <small>{l('Skill names and methods are text guidance. Read-only runs cannot execute Skills or MCP. Expand a role to review its prompt.',
      '技能名和方法作为文字说明发送。只读团队不会调用 Skills 或 MCP。展开角色可预览提示词。')}</small>
    {plan.steps.map((s,i)=><details key={s.piece.id}>
      <summary>{i+1}. {s.piece.title} · {s.decision?.route.model} {s.decision?.route.effort} {g.roles[i].skill}</summary>
      <label>{l('Skill preference','技能偏好')}<select value={g.roles[i].skill} onChange={e=>role(i,{skill:e.target.value as Guidance['roles'][number]['skill']})}>
        <option value="">{l('None','无')}</option>{skillIds.map(id=><option key={id}>{id}</option>)}</select></label>
      <label>{l('Working method','固定工作方法')}<textarea maxLength={600} rows={2} value={g.roles[i].method} onChange={e=>role(i,{method:e.target.value})}/></label>
      {replies[i]&&!unsafeTransfer(replies[i]!)&&!g.roles[i].example&&<button className="tr-sample" onClick={()=>
        role(i,{example:replies[i]!.slice(0,1200).replace(/[\ud800-\udbff]$/,'')})}>
        {l('Use this role’s reply as an example (first 1,200 characters)','将该角色本轮回复用作范例（前 1200 字符）')}</button>}
      {g.roles[i].example!==undefined&&<label>{l('Example included in every run for this role. Clear to exclude.','每轮都会发给该角色的范例，清空即取消。')}
        <textarea rows={4} maxLength={1200} value={g.roles[i].example} onChange={ev=>role(i,{example:ev.target.value})}/></label>}
      <pre>{withGuidance(s.basePrompt??s.prompt,g,i)+materialText(plan.materials,s.piece.id)}</pre>
    </details>)}
    {plan.materials&&<small>{l('The material from this run is sent again each round until you replace it.','每轮会重复发送本次材料，之后可以随时更换。')}</small>}
    {!plan.plannerReview&&plan.steps.some(s=>s.piece.after.length)&&<label className="tr-check"><input type="checkbox" checked={!review} onChange={e=>ask(!e.target.checked)}/>
      {l('Pass replies between roles automatically. Otherwise every scheduled round waits for you at each handoff.',
        '角色之间自动交接回复。不勾选时，每轮定时运行都会停在交接处等你确认。')}</label>}
    <div className="pp-line"><small>{l('New local version. Saving never starts a run.','保存为独立的本机版本，保存时不运行。')}</small>
      <button disabled={!name.trim()} className="pp-primary" onClick={()=>save(name,g,review)}><LockKeyhole size={14}/>{l('Save locked version','保存锁定版本')}</button></div>
  </fieldset>
}
function Status({entry,model}:{entry:Entry;model:Model}){
  const l=useLanguage(),s=model.state[entry.edition.id]
  if(s?.status==='held')return <b>{l('On hold · check task, accounts and receipts','已暂停 · 请核对任务、账号与回执')}</b>
  if(s?.due)return <b>{s.status==='skipped'?l('Missed slot skipped · ','已跳过错过的轮次 · '):''}{l('Next ','下次 ')+new Date(s.due).toLocaleString()}</b>
  return entry.schedule?l('Paused · ','已暂停 · ')+entry.schedule.timing.time:l('Manual','手动')
}
type ControlProps={open:(id:string)=>void;suggested?:Timing;entry:Entry;model:Model;live:Live;busy:boolean;scope:string;back:()=>void;visit:(id:string)=>void
  act:(work:()=>Promise<void>,message?:string)=>Promise<void>}
function Controls({open,suggested,entry,model,live,busy,scope:initial,act,back,visit}:ControlProps){
  const e=entry.edition,l=useLanguage(),t=entry.schedule
  const [scope,select]=useState(initial)
  const [timing,time]=useState<Timing>(t?.timing??suggested??{time:'09:00',day:1,cadence:'daily'})
  const [mode,choose]=useState<'once'|'repeat'>('repeat')
  const [approval,review]=useState<Approval>()
  const [confirmed,consent]=useState(false)
  const [deleting,remove]=useState(false)
  const [texts,write]=useState<Record<string,string>>({})
  const {rows}=useSyncExternalStore(accountPool.subscribe,accountPool.read)
  const run=useSyncExternalStore(projectRuns.subscribe,projectRuns.read).get(e.source)
  const row=live.projects.find(p=>p.source===e.source)
  const schedule={timing,zone:localZone(),last:t?.last??0}
  const due=following(schedule,Date.now())
  const active=!!model.state[e.id]?.due
  const current=run?.editionId===e.id?run:undefined
  const reset=()=>{review(undefined);consent(false);remove(false)}
  const issue=l('Run held. Check the original task, active work, drafts, role capacity, receipts and pinned accounts or models. No fallback.',
    '已暂缓。请核对原任务、运行状态、草稿、节点容量、回执和锁定的账号或模型。不会自动替换。')
  return <fieldset disabled={busy}>
    <div className="pp-line"><strong>{e.team.name}</strong><Status model={model} entry={entry}/></div>
    <small>{stamp(entry)} · {row?.task.name??l('Original task unavailable','原任务不可用')}</small>
    {current&&row&&<div className="pp-line"><span>{l('Replies','已回复')} {current.steps.filter(s=>s.state==='replied').length}/{current.steps.length}</span>
      <button onClick={()=>visit(row.task.id)}>{l('View run','查看运行')}</button></div>}
    {active&&<div className="pp-line"><button onClick={()=>{reset();model.pause(e.id)}}><Pause size={14}/>{l('Pause schedule','暂停定时')}</button>
      <small>{l('Current work continues.','已启动的轮次继续运行。')}</small></div>}
    <details><summary>{l('Fixed brief and context','固定目标与背景')}</summary><pre>{e.objective}{'\n'}{e.guidance.context}</pre></details>
    <div className="tr-roles">{e.team.parts.map((p,i)=><details key={p.id}>
      <summary>{i+1}. {p.title} · {choiceText(e.team.targets[i]!)} {e.guidance.roles[i].skill}</summary>
      {!!p.after.length&&<p>{l('After ','依赖 ')+p.after.map(id=>e.team.parts.find(x=>x.id===id)?.title).join(' · ')}</p>}
      <pre>{lockedPrompt(e,i)}</pre>
    </details>)}</div>
    {e.materials&&<details><summary>{l('Material for each round','每轮使用的材料')} · {e.materials.length}</summary>
      {e.materials.map(m=>isFigures(m)?<label key={m.id}>{m.name}{l(' · calculated again when you save',' · 保存时会重新计算')}<pre>{m.text}</pre></label>:<label key={m.id}>{m.name}<textarea rows={4} maxLength={5400} value={texts[m.id]??m.text}
        onChange={ev=>write({...texts,[m.id]:ev.target.value})}/></label>)}
      <button disabled={e.materials.every(m=>(texts[m.id]??m.text)===m.text)} onClick={()=>void act(async()=>{
        const edition=replaceMaterials(e,texts)
        await model.save(undefined,{edition,schedule:null})
        open(edition.id)
      })}>{l('Save as a new locked version','存为新的锁定版本')}</button>
      <small>{l('The current version and its schedule stay unchanged.','当前版本和它的定时保持不变。')}</small></details>}
    {e.guidance.roles.some(r=>r.example)&&<small>{l('Selected examples will be sent to their respective roles. Expand each role to inspect.',
      '已选范例会发送给对应角色，可展开逐项检查。')}</small>}
    <p>{e.team.reviewSharing?l('Pauses before sharing replies.','共享回复前会等待确认。'):
      l('Dependent roles receive excerpts from this run across the listed accounts.','依赖角色会在所列账号间共享本轮回复摘录。')}
      {' '}{l('Text only. No Skills or MCP calls. Live data, model aliases and answers can vary.','仅发送文字，不调用 Skills 或 MCP。实时数据、模型别名与回答可能变化。')}</p>
    {!active&&<>
      <div className="tr-line">
        <button aria-pressed={mode==='repeat'} onClick={()=>{choose('repeat');reset()}}><CalendarClock size={14}/>{l('Schedule','定时')}</button>
        <button aria-pressed={mode==='once'} onClick={()=>{choose('once');reset()}}><Play size={14}/>{l('Run once','运行一次')}</button>
        {mode==='repeat'&&<>
          <select aria-label={l('Repeat','重复')} value={timing.cadence} onChange={ev=>{reset();time({...timing,cadence:ev.target.value as Timing['cadence']})}}>
            <option value="daily">{l('Daily','每天')}</option><option value="weekdays">{l('Weekdays','工作日')}</option>
            <option value="weekly">{l('Weekly','每周')}</option></select>
          {timing.cadence==='weekly'&&<select aria-label={l('Day','星期')} value={timing.day} onChange={ev=>{reset();time({...timing,day:Number(ev.target.value)})}}>
            {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d,i)=><option key={d} value={i}>{l(d,'周'+'日一二三四五六'[i])}</option>)}</select>}
          <input aria-label={l('Start time','开始时间')} type="time" value={timing.time} onChange={ev=>{reset();time({...timing,time:ev.target.value})}}/>
        </>}
      </div>
      {model.entries.some(r=>r.edition.source===e.source&&model.state[r.edition.id]?.due)&&
        <small>{l('Confirming will pause the other schedule for this project.','确认后会暂停该任务的另一项定时。')}</small>}
      {mode==='repeat'&&<small>{schedule.zone} · {due?new Date(due).toLocaleString():l('Check time','请检查时间')}<br/>
        {l('Keep Canvas running. After restart, review to resume. Missed runs are skipped. A blocked run pauses the schedule.',
          '请保持 Canvas 运行，重启后需重新核对以恢复。错过不补跑，遇阻暂停。')}</small>}
      <PlanningAccount rows={rows} scope={scope} change={s=>{select(s);reset()}} disabled={busy}/>
      {!approval?<button className="pp-primary" disabled={!row||model.running||mode==='repeat'&&!due}
        onClick={()=>act(async()=>review(await model.check(entry,scope)),issue)}>{l('Check models and accounts','核对模型与账号')}</button>:
        <section className="tr-approval">
          {approval.plan.steps.map(s=><div key={s.piece.id}>{s.piece.title} · {s.decision?.route.model} · {s.decision?.accountSummary||l('Local','本机')}</div>)}
          <label className="tr-check"><input type="checkbox" checked={confirmed} onChange={ev=>consent(ev.target.checked)}/>
            {l('I reviewed the inputs and destinations. Each run starts with empty chat history and may incur charges. A new run replaces the previous results panel.',
              '我已核对输入与接收账号。每轮从空聊天上下文开始，可能产生模型费用，新一轮会更新结果面板。')}</label>
          <div className="pp-line"><button onClick={reset}>{l('Back','返回')}</button>
          <button className="pp-primary" disabled={!confirmed||model.running} onClick={()=>act(async()=>{
            reset()
            if(mode==='repeat')await model.enable(approval,schedule)
            else await model.start(approval)
          },issue)}>{mode==='repeat'?l('Enable schedule','启用定时'):l('Start this run','开始本轮')}</button></div>
        </section>}
    </>}
    <div className="pp-line"><small>{l('Only on this device','仅限本机')}</small>
      <button disabled={active} onClick={()=>deleting?act(async()=>{await model.save(entry);back()}):remove(true)}>
        <Trash2 size={13}/>{deleting?l('Confirm removal','确认移除'):l('Remove version','移除版本')}</button></div>
  </fieldset>
}
