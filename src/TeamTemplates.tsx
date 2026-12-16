import {ReplayButton} from './TeamReplayPanel'
import {useEffect, useRef, useState} from 'react'
import {Background, MarkerType, Position, ReactFlow, type Node} from '@xyflow/react'
import {get,update} from 'idb-keyval'
import {BookOpen, ChartNoAxesCombined, Check, FolderOpen, Library, Pencil, Plus, RotateCcw, Save, Trash2, Users, X} from 'lucide-react'
import {useLanguage} from './teamLanguage'
import {captureTeam, choiceKey, choiceText, layout, libraryKey, readTeams, replaceTeam, sampleTeam, validateTeam,
  type Team} from './agentTeam'
import {priorityLabels,taskLabels} from './taskKinds'
import type {ProjectPlan} from './projectRun'
import type {Piece} from './projectSplit'
import {GoogleCase,googleExample} from './GoogleCase'
import {equityExample, equityReference} from './equityTeam'
import {editable,type Edition} from './teamDocument'
import {ExchangeActions,TeamExchange,SourceLabel,type ExchangeView} from './TeamExchange'
import { plannerTeam } from './plannerReview'
import './teamTemplates.css'

type Props={
  gallery?:boolean
  plan?:ProjectPlan; applied?:Team; close:()=>void
  taskNames?:string[]
  create?:(team:Team,name:string,goal:string)=>Promise<void>
  preview?:(team:Team)=>ProjectPlan|undefined; use?:(team:Team)=>void
}

export function TeamMap<T extends Pick<Team,'parts'|'positions'>>({team,select,active,move}:{
  team:T;active?:number;select:(i:number)=>void;move?:(t:T)=>void
}){
  const nodes:Node[]=team.parts.map((p,i)=>({id:p.id,position:team.positions[i],className:i===active?'team-current':'',
    sourcePosition:Position.Right,targetPosition:Position.Left,ariaLabel:p.title,
    data:{label:<span title={p.title}><b>{i+1}</b>{p.title||'…'}</span>}}))
  const edges=team.parts.flatMap(p=>p.after.map(source=>({id:source+'-'+p.id,source,target:p.id,
    markerEnd:{type:MarkerType.ArrowClosed,color:'#ac9cf4'},style:{stroke:'#9187cd',strokeWidth:1.6}})))
  return <div className="team-map">
    <ReactFlow nodes={nodes} edges={edges} fitView fitViewOptions={{padding:0.14,maxZoom:1.1}}
      minZoom={0.15} maxZoom={1.6} nodeExtent={[[-1800,-1800],[1800,1800]]}
      nodesDraggable={!!move} nodesConnectable={false} deleteKeyCode={null} zoomOnScroll={false} preventScrolling={false}
      onNodeClick={(_,node)=>select(nodes.findIndex(n=>n.id===node.id))}
      onNodesChange={changes=>{
        if(!move)return
        const positions=team.positions.slice()
        let moved=false
        for(const c of changes)if(c.type==='position'&&c.position){
          const i=nodes.findIndex(n=>n.id===c.id)
          if(i>=0){positions[i]={x:Math.round(c.position.x),y:Math.round(c.position.y)};moved=true}
        }
        if(moved)move({...team,positions})
      }}>
      <Background color="#373849" gap={15}/>
    </ReactFlow>
  </div>
}

export function TeamTemplates(props:Props){
  return <TeamEditor {...props}/>
}

function TeamEditor(props:Props & {source?:Edition;onLibrary?:(rows:Team[])=>void}){
  const {plan,applied,close,preview,use,create,taskNames=[],source}=props
  const [view,show]=useState<ExchangeView>()
  const [browse,browseTo]=useState<Exclude<ExchangeView,'export'>|undefined>(
    props.gallery&&!source?'official':undefined)
  const [copy,stage]=useState<Edition>()
  const top=useRef<HTMLDivElement>(null)
  useEffect(()=>{if(source||copy||view)top.current?.scrollIntoView({block:'nearest'})},[source,copy,view])
  const l=useLanguage()
  const [zh]=useState(()=>l('en','zh')==='zh')
  const [google]=useState(()=>googleExample(zh))
  const [industry]=useState(()=>equityExample(zh))
  const [example]=useState(()=>sampleTeam(l('en','zh')==='zh'))
  const [initial]=useState(()=>source?editable(source.doc):applied??(plan?captureTeam(plan):example))
  const [draft,edit]=useState(initial)
  const [origin,choose]=useState('initial')
  const [library,setLibrary]=useState<Team[]>()
  const [active,pick]=useState(0)
  const [generation,reset]=useState(0)
  const [message,say]=useState('')
  const [issue,warn]=useState(false)
  const [removing,confirm]=useState(false)
  const [writing,lock]=useState(false)
  const [creating,showTask]=useState(false)
  function fresh(base:string,goal:string){
    const names=new Set(taskNames.map(name=>name.toLowerCase()))
    let name=base
    for(let n=2;names.has(name.toLowerCase());n++)name=base+' ('+n+')'
    return {name,goal}
  }
  const [custom,setCustom]=useState(()=>source?fresh(source.doc.title,source.doc.goal):{name:'',goal:''})
  const [demo,setDemo]=useState(()=>fresh(industry.team.name+' · DEMO',industry.goal))
  // Keep the user's own brief and both case studies independent.
  const [stock,setStock]=useState(()=>fresh(google.team.name,google.goal))
  const [exercise,setExercise]=useState<''|'equity'|'google'>('')
  const {name:taskName,goal}=exercise==='google'?stock:exercise?demo:custom
  const setBrief=exercise==='google'?setStock:exercise?setDemo:setCustom
  const [failed,fail]=useState(false)
  const busy=useRef(false)
  useEffect(()=>{
    let live=true
    get(libraryKey).then(readTeams).then(rows=>{if(live)setLibrary(rows)}).catch(()=>{if(live)warn(true)})
    return ()=>{live=false}
  },[])
  const {parts,targets}=draft
  const part=parts[active]
  const selected=library?.find(t=>'saved/'+t.name===origin)
  const target=targets[active]
  const conflict=library?.some(t=>t!==selected&&t.name.toLowerCase()===draft.name.trim().toLowerCase())
  let valid:Team|undefined
  try{valid=validateTeam(draft)}catch{/* Unfinished fields stay editable. */}
  const available=preview?.(draft)?.steps[active]?.choices??[]
  const pinned=target&&!available.some(t=>choiceKey(t)===choiceKey(target))
  function change(t:Team){
    edit(t);say('');confirm(false)
  }
  function open(key:string){
    const next=key==='initial'?initial:key==='sample'?example:key==='google'?google.team:key==='equity'?industry.team:library?.find(t=>'saved/'+t.name===key)
    if(!next)return
    setExercise(key==='equity'||key==='google'?key:'');fail(false)
    change(next);choose(key);pick(0);reset(n=>n+1)
  }
  function shape(parts:Piece[],nextTargets:Team['targets']){
    change({...draft,parts,targets:nextTargets,positions:layout(parts)})
    reset(n=>n+1)
  }
  function patch(values:Partial<Piece>){
    const rows=parts.map((p,i)=>i===active?{...p,...values}:p)
    if(values.after)shape(rows,targets)
    else change({...draft,parts:rows})
  }
  function add(){
    const id=['p1','p2','p3','p4'].find(k=>!parts.some(p=>p.id===k))!
    shape([...parts,{id,title:'',instruction:'',kind:'general',acceptance:'',after:[]}],[...targets,null])
    pick(parts.length)
  }
  function remove(){
    shape(parts.filter(p=>p!==part).map(p=>({...p,after:p.after.filter(id=>id!==part.id)})),targets.filter((_,i)=>i!==active))
    pick(Math.max(0,active-1))
  }
  async function save(next?:Team){
    if(busy.current||!library||(!selected&&!next))return
    busy.current=true;lock(true);warn(false)
    try{
      let rows:Team[]=[]
      await update(libraryKey,old=>rows=replaceTeam(old,selected,next))
      setLibrary(rows);props.onLibrary?.(rows)
      if(next){choose('saved/'+next.name);edit(next);say(l('Saved on this device.','已保存在本机。'))}
      else{open('initial');say(l('Template deleted.','已删除模板。'))}
    }catch{warn(true)}finally{busy.current=false;lock(false)}
  }
  async function createTask(){
    if(!create||!valid||!taskName.trim()||!goal.trim()||busy.current)return
    busy.current=true;lock(true);fail(false)
    try{await create(valid,taskName.trim(),goal.trim())}
    catch{fail(true)}finally{busy.current=false;lock(false)}
  }
  // A separate editor keeps the original fields, unsaved layout, brief and
  // stale-write guard intact. A copy can export but cannot open a deeper copy.
  if(copy)return <TeamEditor {...props} gallery={!!browse} source={copy} close={()=>stage(undefined)} onLibrary={rows=>{
    // Never refresh the revision of a draft that is being edited in this window.
    if(selected&&JSON.stringify(rows.find(t=>t.name===selected.name))!==JSON.stringify(selected))warn(true)
    else setLibrary(rows)
  }}/>
  if(browse)return <TeamExchange key={browse} view={browse} close={()=>browseTo(undefined)} open={stage}
    navigation={<div className="template-browse">
      <button aria-pressed={browse==='official'} onClick={()=>browseTo('official')}><BookOpen size={14}/>{l('Examples','官方示例')}</button>
      <button aria-pressed={browse==='local'} onClick={()=>browseTo('local')}><Library size={14}/>{l('Imported','已导入')}</button>
      <ReplayButton/>
      {!!library?.length&&<select aria-label={l('Saved templates','已保存模板')} value="" onChange={e=>{
        if(e.target.value){open(e.target.value);browseTo(undefined)}
      }}>
        <option disabled value="">{l('Saved templates','已保存模板')} · {library.length}</option>
        {library.map(t=><option key={t.name} value={'saved/'+t.name}>{t.name}</option>)}
      </select>}
      <button aria-pressed={browse==='import'} onClick={()=>browseTo('import')}><FolderOpen size={14}/>{l('Import JSON','导入 JSON')}</button>
      <button onClick={()=>browseTo(undefined)}><Pencil size={14}/>{l('Template editor','模板编辑器')}</button>
      {issue&&<small role="alert">{l('Could not load saved templates.','无法加载已保存的模板。')}</small>}
    </div>}/>
  if(view)return <TeamExchange view={view} draft={valid} source={source} goal={exercise||source?goal:undefined}
    close={()=>show(undefined)} open={item=>{show(undefined);stage(item)}}/>
  return <section className="team-builder" aria-label={l('Team templates','团队模板')}>
    <div className="pp-line" ref={top}><strong><Users size={16}/>{l('Team templates','团队模板')}</strong>
      {props.gallery?<button disabled={writing} onClick={source?close:()=>browseTo('official')}>{l('Back to templates','返回模板库')}</button>:
        source?<button disabled={writing} onClick={close}>{l('Back to my draft','返回我的草稿')}</button>:
        <button disabled={writing} onClick={close} aria-label={l('Close templates','关闭模板')}><X size={15}/></button>}</div>
    <fieldset disabled={writing}>
      <ExchangeActions copy={!!source} choose={next=>{confirm(false);show(next)}}/>
      {source&&<div className="team-case">
        <SourceLabel item={source}/>
        <p>{l('Editable copy. The original stays unchanged. Saving a local template keeps roles, layout and model preferences. The sample goal stays in the original.',
          '正在编辑副本，原始文件保持不变。另存本机模板将保留角色、布局和模型偏好，示例目标保留在原文件中。')}</p>
        <p dir="auto">{source.doc.goal}</p>
        {source.builtIn&&source.doc.name==='google-equity'&&<GoogleCase zh={source.doc.language==='zh-CN'}/>}
        {use&&<small>{l('Applying this copy keeps the current project brief. Check the inputs before assigning.',
          '套用副本会保留现有项目目标。分派前请核对所需输入。')}</small>}
      </div>}
      {create&&!source&&!exercise&&<button type="button" className="team-industry" onClick={()=>open('google')}>
        <ChartNoAxesCombined size={16}/><span>{l('Stock case study','个股案例')}</span>
        <b>{google.team.name}</b><small>{l('View 4 roles','查看 4 个角色')} →</small>
      </button>}
      <div className="team-fields">
        {!source&&<label>{l('Start from','模板来源')}
          <select className="team-source" value={origin} onChange={e=>open(e.target.value)}>
            <option value="initial">{plan||applied?l('Current plan','当前方案'):l('Example team','示例团队')}</option>
            {(plan||applied)&&<option value="sample">{l('Example team','示例团队')}</option>}
            <option value="google">{google.team.name}</option>
            <option value="equity">{l('Strategy backtest · DEMO','模拟策略回测 · DEMO')}</option>
            {library?.map(t=><option key={t.name} value={'saved/'+t.name}>{t.name===industry.team.name||t.name===google.team.name?l('Saved · ','已保存 · '):''}{t.name}</option>)}
          </select>
        </label>}
        <label>{l('Template name','模板名称')}<input className="team-name" type="text" maxLength={64} value={draft.name}
          placeholder={l('Name your team','为团队命名')} onChange={e=>change({...draft,name:e.target.value})}/></label>
      </div>
      {exercise==='google'&&<section className="team-case">
        <strong><ChartNoAxesCombined size={16}/>{google.description}</strong>
        <GoogleCase zh={zh}/>
        {use&&<small>{l('The current project brief stays in place. Check the company and dates before applying.',
          '保留当前项目目标。套用前请核对公司与报告期。')}</small>}
      </section>}
      {exercise==='equity'&&<section className="team-case" aria-label={l('Synthetic example','合成案例')}>
        <strong><ChartNoAxesCombined size={16}/>DEMO · {l('20 synthetic sessions','20 个合成交易日')}</strong>
        <p>{l('Freeze the rule, run two independent checks, then review both reports. No live data or trading.',
          '先锁定规则，再并行回测与独立复核，最后对账并提交人工验收。不连接真实行情，不交易。')}</p>
        <details><summary>{l('Original inputs and rule','原始输入与规则')}</summary><pre>{industry.inputs}</pre></details>
        <details><summary>{l('Answer key for the original sample · never sent','原始样本参考答案 · 不发送给模型')}</summary>
          {equityReference(zh).map(line=><p key={line}>{line}</p>)}
        </details>
        <small>{create?l('Create a local task to preview assignments. Starting work requires a separate action.',
          '创建本机任务后可预览分工，需另行确认才会启动。'):
          l('The current project brief stays in place. Check it before using this sample.',
          '保留当前项目目标。套用前请核对目标与示例是否一致。')}</small>
      </section>}
      <div className="pp-line"><small>{l('Drag to arrange. Select a role to edit.','拖动排版，选中角色可编辑。')}</small>
        <button onClick={()=>shape(parts,targets)}><RotateCcw size={12}/>{l('Auto layout','自动排版')}</button></div>
      <TeamMap key={generation} team={draft} active={active} select={pick} move={change}/>
      <div className="team-tabs">
        {parts.map((p,i)=><button key={p.id} aria-pressed={i===active} onClick={()=>pick(i)}
          aria-label={l('Edit role ','编辑角色 ')+(i+1)}>{i+1}</button>)}
        {parts.length<4&&<button onClick={add}><Plus size={13}/>{l('Add role','添加角色')}</button>}
        {parts.length>1&&<button className="team-remove" onClick={remove}><Trash2 size={13}/>{l('Remove role','移除角色')}</button>}
      </div>
      <div className="team-fields">
        <label>{l('Role name','角色名称')}<input type="text" value={part.title} maxLength={80} onChange={e=>patch({title:e.target.value})}/></label>
        <label>{l('Specialty','分工')}<select value={part.kind} onChange={e=>patch({kind:e.target.value as Piece['kind']})}>
          {Object.entries(taskLabels).map(([k,v],i)=><option key={k} value={k}>{l(v,['开发','调试','审核','设计','写作与翻译','分析','通用'][i])}</option>)}
        </select></label>
      </div>
      <label>{l('Role instructions','角色职责')}<textarea rows={2} maxLength={1200} value={part.instruction}
        onChange={e=>patch({instruction:e.target.value})}/></label>
      <label>{l('Acceptance check','验收条件')}<textarea rows={2} maxLength={240} value={part.acceptance}
        onChange={e=>patch({acceptance:e.target.value})}/></label>
      {active>0&&<div className="team-deps"><small>{l('Wait for replies from','等待以下角色回复')}</small>
        {parts.slice(0,active).map((p,i)=><label key={p.id}><input type="checkbox" checked={part.after.includes(p.id)}
          onChange={e=>patch({after:e.target.checked?[...part.after,p.id]:part.after.filter(id=>id!==p.id)})}/>{i+1} · {p.title}</label>)}
      </div>}
      <div className="team-fields">
        <label>{l('Model and effort','模型及推理强度')}
          <select value={choiceKey(target)} onChange={e=>change({...draft,targets:targets.map((t,i)=>i===active?
            available.find(a=>choiceKey(a)===e.target.value)??null:t)})}>
            <option value="">{l('Auto at assignment','分派时自动选择')}</option>
            {pinned&&<option value={choiceKey(target)}>{choiceText(target)}{preview?l(' · unavailable',' · 不可用'):''}</option>}
            {available.map(t=><option key={choiceKey(t)} value={choiceKey(t)}>{choiceText(t)}</option>)}
          </select>
        </label>
        <label>{l('Team priority','团队偏好')}<select value={draft.priority??''} onChange={e=>change({...draft,priority:e.target.value as Team['priority']||null})}>
          <option value="">{l('Project settings','项目设置')}</option>
          {Object.entries(priorityLabels).map(([k,v],i)=><option key={k} value={k}>{l(v,['均衡','速度优先','成本优先','仅本地'][i])}</option>)}
        </select></label>
      </div>
      {plannerTeam(parts)?<p className="pp-planner-note">{l('Plan → three drafts → planner review. Choose models in Projects. Both handoffs need approval.','规划 → 三份草稿 → 交回规划者。进入项目后选择模型，两次交接都需确认。')}</p>:
        parts.some(p=>p.after.length>0)&&<label className="pp-review-option"><input type="checkbox" checked={draft.reviewSharing}
        onChange={e=>change({...draft,reviewSharing:e.target.checked})}/>{l('Review each handoff before sharing replies','共享回复前逐次确认交接')}</label>}
      <small>{l('Saved locally with role text and layout. Remove private details from all roles. Chats, accounts and approvals are excluded.',
        '角色文字和布局保存在本机。请检查各角色并移除私密内容。不会保存聊天记录、账号或授权。')}</small>
      {!use&&<small>{l('For an existing task, open Projects → Team templates. Check model choices there.',
        '已有任务可从 Projects → 团队模板 载入，在任务中核对可用模型。')}</small>}
      {create&&creating&&<div className="team-new">
        <div className="team-fields"><label>{l('New task name','新任务名称')}<input type="text" maxLength={80} autoFocus
          value={taskName} onChange={e=>setBrief({name:e.target.value,goal})}/></label></div>
        <label>{l('New goal','新目标')}<textarea maxLength={500} value={goal} onChange={e=>setBrief({name:taskName,goal:e.target.value})}/></label>
        <small>{l('Creates a local task. Review the team before assigning.','只创建本机任务。核对分工后，需另行确认分派。')}</small>
        {failed&&<p role="alert">{l('Could not save. Use a unique task name and check local storage.','无法保存，请检查任务是否重名或本机存储是否可用。')}</p>}
      </div>}
      {issue&&<p role="alert">{l('Check storage, the 40-team limit or changes in another window. Reopen templates to retry.',
        '请检查存储空间、40 个模板上限或其他窗口的更改。重新打开后重试。')}</p>}
      {conflict?<p role="alert">{l('Choose a different template name.','请换一个模板名称。')}</p>:
        !valid&&draft.name.trim()&&<p role="alert">{l('Each role needs a name, a distinct instruction and a check.','请检查每个角色的名称、不同的职责和验收条件。')}</p>}
      {message&&<span role="status">{message}</span>}
      <div className="team-actions">
        {selected&&<button onClick={()=>removing?void save():confirm(true)}>{removing?l('Confirm delete','确认删除'):l('Delete template','删除模板')}</button>}
        <button className="team-save" disabled={!library||!valid||!!conflict} onClick={()=>void save(valid)}><Save size={14}/>
          {selected?l('Save changes','保存修改'):l('Save template','保存模板')}</button>
        {use&&<button className="pp-primary" disabled={!valid} onClick={()=>valid&&use(valid)}><Check size={14}/>{l('Use team','套用团队')}</button>}
        {create&&(creating?<button className="pp-primary" disabled={!valid||!taskName.trim()||!goal.trim()}
          onClick={()=>void createTask()}>{l('Create and review','创建并预览')}</button>:
          <button className="pp-primary" disabled={!valid} onClick={()=>showTask(true)}><Plus size={14}/>{l('New task from team','用模板新建任务')}</button>)}
      </div>
    </fieldset>
  </section>
}
