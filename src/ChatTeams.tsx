import {useRef,useState} from 'react'
import {get,getMany,update} from 'idb-keyval'
import {libraryKey,readTeams} from './agentTeam'
import {builtIns,importedKey,readImports} from './teamDocument'
import {newIdentifier} from './identifier'
import {compileTeam,addMember,expandGroups,type Person} from './teamGraph'
import {blueprint,catalog,generated,personalKey,projectKey,rankTeams,readAuto,readPersonal,setAuto,teamIntent,undoPersonal,
  writePersonal,type Candidate,type Auto,type Saved} from './chatTeam'
import {matchSkills} from './skillMatch'
import {enabledFor,SkillSuggestions} from './SkillSuggestions'
import {TeamTree} from './TeamTree'
import {TeamRound,type TeamContext} from './TeamRound'
import './chatTeams.css'

const files=import.meta.glob<string>('../templates/teams/canvas/*/v1.*.json',{query:'?raw',import:'default',eager:true})
const examples={en:builtIns(files,'en'),zh:builtIns(files,'zh-CN')}
type Pick={item:Candidate;why:string}
type Design={item:Candidate;goal:string;rev:number}

export function useChatTeams(zh:boolean,context:TeamContext|undefined,say:(user:string,reply:string)=>void){
  const [single,solo]=useState<string>()
  const [shown,show]=useState(false),[message,note]=useState(''),[error,warn]=useState('')
  const [list,offer]=useState<Pick[]>([]),[design,set]=useState<Design>(),[previous,keep]=useState<Design>()
  const [name,rename]=useState(''),[saved,receipt]=useState<Saved>(),[auto,sync]=useState<Auto>()
  const [working,busy]=useState(false),lock=useRef(false)
  const [draftGoal,prepare]=useState('')
  const scope=context?.id
  const l=(en:string,cn:string)=>zh?cn:en
  const docs=zh?examples.zh:examples.en
  const box=useRef<HTMLDivElement>(null)
  const up=()=>box.current?.scrollTo({top:0})
  function guard(action:()=>Promise<string>,raw=''){
    if(lock.current)return
    lock.current=true;busy(true);show(true);warn('');note('')
    void action().then(text=>{note(text);if(raw)say(raw,text)},problem=>{
      const text=problem instanceof Error&&problem.message.includes(' / ')?problem.message:l('Cannot read or update the local library. Check storage and try again.','无法读取或更新本机库，请检查本机存储。')
      warn(text);if(raw)say(raw,text)
    }).finally(()=>{busy(false);lock.current=false;up()})
  }
  async function load(){
    const [own,legacy,imports]=await getMany([personalKey,libraryKey,importedKey])
    const items=catalog(docs,readPersonal(own),readTeams(legacy),readImports(imports),zh)
    if(scope){
      const a=readAuto(await get(projectKey(scope)))
      sync(a)
      if(a.draft)items.unshift({...a.draft,match:a.draft.name,origin:'draft'})
    }
    return items
  }
  async function autosave(value:boolean|Candidate){
    if(!scope||!auto)throw Error('Open a task / 请先打开一个任务')
    let next:Auto|undefined
    await update(projectKey(scope),old=>next=setAuto(old,auto.revision,newIdentifier(),value))
    sync(next)
  }
  function install(item:Candidate,goal:string){
    compileTeam(item.people)
    keep(undefined);receipt(undefined);rename(item.parts?'':item.name)
    set({item,goal,rev:1});warn('');up()
    return l('Preview only. Edit roles or save a local copy.','仅预览。可以调整分工或保存到本机。')
  }
  async function change(people:Person[],undo=false){
    if(!design)throw Error('Choose a team / 请先选择团队')
    const graph=compileTeam(people)
    const item={...design.item,people},diff=people.length-design.item.people.length
    const next=undo&&previous?{...previous,rev:design.rev+1}:{...design,item,rev:design.rev+1}
    keep(undo?undefined:design);set(next)
    if(auto?.enabled&&!item.parts)await autosave({...next.item,name:zh?'团队草稿':'Team draft'})
    return (diff>0?'+'+diff+' · ':'')+graph.levels+l(graph.levels===1?' level · ':' levels · ',' 层 · ')+people.length+l(people.length===1?' agent · ':' agents · ',' 人 · ')+graph.waits+l(graph.waits===1?' wait':' waits',' 条等待')+
      (auto?.enabled&&!item.parts?l(' · Draft saved',' · 草稿已保存'):'')
  }
  async function save(title:string){
    if(!design)return l('Select one team first.','请先选定一个团队。')
    if(design.item.parts)return l('Review the reusable roles first. Original instructions will be left out.','请先核对可复用的分工。原始任务文字会移除。')
    const input=blueprint({name:title,people:design.item.people})
    let outcome:ReturnType<typeof writePersonal>|undefined
    await update(personalKey,raw=>(outcome=writePersonal(raw,input)).rows)
    const {item,created}=outcome!
    if(created)receipt(item)
    rename(item.name)
    return item.name+' · v'+item.version+l(' · Saved on this device',' · 已在本机保存')
  }
  async function browse(){
    solo(undefined)
    const items=await load()
    offer(items.map(item=>({item,why:''})));prepare('');set(undefined);keep(undefined)
    return l('Choose a team and enter a fresh goal.','请选择团队并填写新目标。')
  }
  function submit(raw:string){
    const skills=enabledFor()&&(!scope||enabledFor(scope))?matchSkills(raw,zh):[]
    const intent=teamIntent(raw,shown&&single===undefined&&!!design)??(skills.includes('game-studio')?{kind:'pick' as const}:undefined)
    if(!intent){
      if(!skills.length)return false
      solo(raw);show(true);warn('');note('')
      say(raw,l('Review suggested skills. Nothing has been sent.','请核对推荐技能。未发送任何信息。'))
      return true
    }
    if(single!==undefined&&intent.kind==='save'){
      say(raw,l('Choose a team to save.','请先选择要保存的团队。'));return true
    }
    solo(undefined)
    guard(async()=>{
      switch(intent.kind){
        case 'help':return l('Describe a goal to preview a team. Say “Save as …” to keep its structure. No changes made.','说出目标即可预览分工，说“保存为…”可保留结构。本次没有修改。')
        case 'opt':return scope?l('Turn on draft saving below for just this task.','可在下方开启仅此任务的草稿自动保存。'):l('Open a task to enable draft saving.','请先打开一个任务再开启草稿自动保存。')
        case 'save':return shown?save(intent.name??name):l('Select a team first.','请先选择团队。')
        case 'browse':return browse()
        case 'undo':return previous?change(previous.item.people,true):l('No edit to undo.','没有可撤回的修改。')
        case 'expand':return design?change(expandGroups(design.item.people,intent.join)):l('Choose a team first.','请先选择团队。')
        case 'add':{
          const p=design?.item.people.find(r=>r.id===intent.id)
          return design&&p?change(addMember(design.item.people,p,'child','analysis')):l('Check the role ID.','请核对角色 ID。')
        }
        case 'pick':{
          const items=await load()
          const matches=skills.includes('game-studio')?[]:rankTeams(raw,items)
          const short=/^(?:推荐|给我|选|找|创建|一个|帮我|团队|模板|模版|\s|a\b|find|suggest|choose|team|template|please|create)+$/i.test(raw)
          const goal=raw.replace(/^(?:用上次那套|use (?:the )?last (?:team|template))[,，\s]*/i,'')
          prepare(goal);offer(matches)
          if(short||matches.length>1&&matches[0].score===matches[1].score||!matches.length&&/上次那套|last (team|template)/i.test(raw)){
            set(undefined);keep(undefined)
            if(!matches.length)offer(items.slice(0,3).map(item=>({item,why:''})))
            return l('Which deliverable do you want?','这次需要交付什么？')
          }
          const item=matches[0]?.item??generated(raw,zh)
          const prompt=install(item,goal)
          const label=matches.length?l('Matched ','匹配 ')+item.name:l('New local draft','本机生成新草稿')+' · '+item.name
          return label+' · '+prompt
        }
      }
    },raw)
    return true
  }
  const source={personal:l('Mine','我的模板'),example:l('Built in','内置'),legacy:l('My v1','我的 v1'),reviewed:l('Reviewed import','已核对导入'),draft:l('Draft','草稿')}
  const panel=<div className="chat-results ct-panel" ref={box}>
    <div className="ct-line"><b>{l('Team templates','团队模板')}</b><button onClick={()=>guard(browse)}>{l('Library','模板库')}</button>
      <button onClick={()=>show(false)}>{l('Back to chat','返回对话')}</button></div>
    {error?<p role="alert">{error}</p>:<p role="status">{message}</p>}
    {single!==undefined?<SkillSuggestions key={single} zh={zh} scope={scope} goal={single}/>:<fieldset disabled={working}>
      {list.length>0&&<div className="ct-line">{list.map(({item,why},i)=><button key={i} aria-pressed={item===design?.item}
        onClick={()=>note(install(item,draftGoal))}>{item.name} {item.version?'v'+item.version:''} · {source[item.origin]} {why&&why.toLowerCase()!==item.name.toLowerCase()&&' · '+why}</button>)}</div>}
      {!design&&<p>{l('Try “Check a coupon with Opus and Astra”, then “Add two workers per group, compare after pseudocode”.','试试“帮我验证优惠券门槛，用 Opus 规划、Astra 交叉检查”，然后说“每组再配两名执行者，测试组等伪代码”。')}</p>}
      {auto&&scope&&<label><input type="checkbox" checked={auto.enabled} onChange={e=>{
        const state=e.target.checked
        guard(async()=>{await autosave(state);return state?l('Future edits save as a separate draft.','后续修改会单独保存为草稿。'):l('Automatic saving is off.','自动保存已关闭。')})
      }}/>{l('Auto-save structure edits only in this task','仅此任务自动保存结构修改')} · {context?.row?.task.name}</label>}
      {design&&<>
        <h3>{design.item.name} · {source[design.item.origin]} · r{design.rev}</h3>
        <label>{l('Current goal · excluded from template','本次目标 · 不存入模板')}
          <textarea value={design.goal} maxLength={1500} onChange={e=>set({...design,goal:e.target.value,rev:design.rev+1})}/></label>
        {previous&&<div className="ct-line"><button onClick={()=>guard(()=>change(previous.item.people,true))}>{l('Undo edit','撤回修改')}</button>
          <details><summary>{l('Changes','查看变更')}</summary>{design.item.people.filter(p=>!previous.item.people.some(x=>JSON.stringify(x)===JSON.stringify(p))).map(p=>p.id+' ← '+(p.owner||'—')+' '+p.waits.join(', ')).join(' · ')}
            {previous.item.people.filter(p=>!design.item.people.some(x=>x.id===p.id)).map(p=>' − '+p.id)}</details></div>}
        <SkillSuggestions key={JSON.stringify([design.goal,design.item.people])} zh={zh} scope={scope} goal={design.goal} team={design.item}
          prefer={(id,skill)=>guard(()=>change(design.item.people.map(p=>{
            if(p.id!==id)return p
            const next={...p}
            if(skill)next.skill=skill
            else delete next.skill
            return next
          })))}/>
        <TeamTree key={design.rev+'-'+design.item.name} draft={design.item} docs={docs} zh={zh} edit={people=>guard(()=>change(people))}/>
        <div className="ct-box"><b>{l('My templates · local only','我的模板 · 仅本机')}</b>
          <small>{l('Roles, links and remembered skill names only. No goal, chat, account or grants. Use a generic name. v1 export cannot preserve this hierarchy.','仅保留角色、连线和记住的技能名。请使用通用名称，不含目标、聊天、账号或授权。v1 导出无法保留层级。')}</small>
          {design.item.parts?<button onClick={()=>{install({...design.item,name:l('Reusable team','可复用团队'),origin:'draft',parts:undefined},design.goal);note(l('Check the generic roles before saving.','保存前请核对通用角色。'))}}>
            {l('Preview portable roles','预览可复用角色')}</button>:<div className="ct-line">
            <input aria-label={l('Template name','模板名')} value={name} maxLength={48} onChange={e=>rename(e.target.value)}/>
            <button className="ct-primary" onClick={()=>guard(()=>save(name))}>{l('Save to library','保存到库里')}</button>
          </div>}
          {saved&&<button onClick={()=>guard(async()=>{await update(personalKey,r=>undoPersonal(r,saved));receipt(undefined);offer([]);return l('Save undone.','已撤销保存。')})}>
            {l('Undo save','撤销保存')} · {saved.name} v{saved.version}</button>}
        </div>
        {design.item.match==='dual-review'&&<p>{l('Already have a delivery? Right-click its node and choose Add reviewer to skip the builder.','已有成果时，右键来源节点选择“添加监督者”，直接复核该版本。')}</p>}
        <TeamRound key={JSON.stringify([design,zh,scope])} context={context} draft={design.item} goal={design.goal} docs={docs} zh={zh}/>
      </>}
    </fieldset>}
  </div>
  return {panel,shown,working,submit,skills:()=>{solo('');note('');warn('');show(true)},hide:()=>show(false),browse:()=>guard(browse)}
}
