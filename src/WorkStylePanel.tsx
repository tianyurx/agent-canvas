import { useState, useSyncExternalStore } from 'react'
import { ArrowRight, Check, SlidersHorizontal } from 'lucide-react'
import { canvasMemory, limits, type WorkStyle } from './canvasMemory'
import { profiles } from './profileData'
import { insights } from './canvasInsights'
import { priorityLabels, taskLabels, type TaskKind } from './taskKinds'
import { blankStyle, purposeKind, recentWork } from './workStyle'
import './workStyle.css'

const priorities=['balanced','cost','speed'] as const
const names={balanced:['Efficiency','综合效率'],cost:['Lower cost','节省预算'],speed:['Faster replies','优先速度']}
const chinese:Record<TaskKind,string>={code:'开发实现',debug:'调试',review:'代码审查',design:'架构设计',writing:'写作与翻译',analysis:'分析',general:'常规任务'}
const title=(kind:TaskKind,zh:boolean)=>zh?chinese[kind]:taskLabels[kind]

export function StyleFields({value,change,zh=false,focus=false}:{
  value:WorkStyle;change:(value:WorkStyle)=>void;zh?:boolean;focus?:boolean
}){
  const profile=useSyncExternalStore(profiles.subscribe,profiles.read)
  const kind=purposeKind(value.purpose)
  const specific=profile.data.priority!=='balanced'
  const priority=zh?'最在意什么？':'What matters most?'
  return <div className="ws-fields">
    <label>{zh?'你主要想用 Canvas 做什么？':'What will you use Canvas for?'}
      <textarea rows={2} autoFocus={focus} maxLength={limits.purpose} value={value.purpose} autoComplete="off" spellCheck={false}
        onChange={e=>change({...value,purpose:e.target.value})}
        placeholder={zh?'例如，开发网站、审查代码或撰写周报':'For example, review pull requests or write weekly reports'}/>
    </label>
    <div className="ws-row" role="group" aria-label={priority}>
      <span>{priority}</span>
      {priorities.map(id=><button key={id} type="button" aria-pressed={value.priority===id}
        onClick={()=>change({...value,priority:value.priority===id?'':id})}>
        {value.priority===id&&<Check size={12} aria-hidden="true"/>}{names[id][zh?1:0]}</button>)}
    </div>
    <div className="ws-hint" aria-live="polite">
      {kind!=='general' && (zh?'任务不明确时参考「'+title(kind,zh)+'」。':'Unclear tasks can default to '+title(kind,zh)+'. ')}
      {!profile.enabled ? (zh?'已关闭偏好记录，规划暂不使用此信息。':'Preferences are off. Planning ignores this information.') :
        specific ? (zh?'账号中的规划优先级优先。':'Your account’s plan priority takes precedence.') :
        value.priority==='cost' ? (zh?'优先考虑成本，不设置消费上限。':'Prefers lower costs without setting a spending limit.') :
        value.priority==='balanced' ? (zh?'综合考虑验收表现、速度和成本。':'Balances rated results, speed and cost.') :
        value.priority==='speed' ? (zh?'优先考虑响应速度。':'Prefers shorter response times.') : null}
    </div>
  </div>
}

export function StyleWelcome({zh,preview,plan}:{zh:boolean;preview:boolean;plan:()=>void}) {
  const saved=useSyncExternalStore(canvasMemory.subscribe,canvasMemory.read)
  const profile=useSyncExternalStore(profiles.subscribe,profiles.read)
  const [phase,show]=useState<'ask'|'edit'|'skip'|'saved'>('ask')
  const [base,capture]=useState(saved)
  const [draft,edit]=useState(blankStyle)
  const [error,warn]=useState('')
  const [saving,setSaving]=useState(false)
  const skip=()=>{edit(blankStyle);warn('');show('skip')}
  if(phase==='skip' || !profile.enabled || (phase==='ask' && (saved.error||saved.workStyle)))return null
  const conflict=base!==saved
  async function save(){
    try{
      if(conflict||saving)return
      setSaving(true)
      warn('')
      await canvasMemory.save({memory:saved.memory,skills:saved.skills,workStyle:draft})
      edit(blankStyle)
      show('saved')
    }catch(e){warn(e instanceof Error?e.message:'Unable to save.')}
    finally{setSaving(false)}
  }
  return <div className="ws-welcome">
    {phase==='saved' ? <div className="ws-row">
      <Check aria-hidden="true" size={14}/><span role="status">{preview?
        zh?'仅在本次演示生效，刷新后重置。':'Demo preferences reset on reload.':
        zh?'已保存在本机，可在「记忆与技能」中修改。':'Saved on this device. Edit in Memory & skills.'}</span>
      <button type="button" onClick={plan}>{zh?'规划任务':'Plan a task'}<ArrowRight size={12}/></button>
    </div> : <>
      <div className="ws-row">
        <SlidersHorizontal aria-hidden="true" size={14}/>
        <strong>{zh?'告诉我你的工作偏好':'Personalize task planning'}</strong>
        <span className="ws-optional">{zh?'可选':'Optional'}</span>
        {phase==='ask' && <button type="button" onClick={()=>{capture(saved);show('edit')}}>{zh?'设置偏好':'Set preferences'}</button>}
        <button type="button" className="ws-skip" onClick={skip} disabled={saving}>{zh?'跳过':'Skip'}</button>
      </div>
      {phase==='edit' && <div className="ws-edit" inert={saving} aria-busy={saving}>
        <StyleFields value={draft} change={edit} zh={zh} focus/>
        <div className="ws-row ws-end">
          <span>{preview?(zh?'演示数据，刷新后清空。':'Demo only. Resets on reload.'):
            canvasMemory.archive==='git' ?
            (zh?'保存在本机 Git 历史中，不会发给 Agent。请勿填写密钥。':'Private Git history on this Mac. Never sent to agents. Leave out secrets.') :
            (zh?'仅存本机，不会发给 Agent。请勿填写密钥。':'Local only. Never sent to agents. Leave out secrets.')}</span>
          <button className="ws-save" type="button" onClick={save} disabled={saving||conflict||!(draft.purpose.trim()||draft.priority)}>
            {saving?(zh?'正在保存…':'Saving…'):(zh?'保存到记忆':'Save to memory')}</button>
        </div>
        {(conflict||error)&&<p role="alert">{conflict?(zh?'记忆已在别处更新。请在记忆与技能中查看。':'Memory changed elsewhere. Review Memory & skills before saving.'):error}</p>}
      </div>}
    </>}
  </div>
}

// Derived memory lives only as long as the rated history. Editing it is explicit.
export function StyleHistory({value,change}:{value:WorkStyle;change:(value:WorkStyle)=>void}){
  const history=useSyncExternalStore(insights.subscribe,insights.read)
  const profile=useSyncExternalStore(profiles.subscribe,profiles.read)
  const summary=profile.enabled && history.enabled && recentWork(history.rows)
  if(!summary)return null
  const next=summary.priority
  return <div className="ws-history">
    <strong>From recent use</strong>
    <p>{summary.accepted} of {summary.rated} rated plans accepted.
      {summary.common && ' Frequent work · '+taskLabels[summary.common]+'.'}
      {next && ' Frequent priority · '+priorityLabels[next]+'.'}</p>
    {next && next!=='local' && value.priority!==next && profile.data.priority==='balanced' &&
      <button type="button" className="toolbar-button" onClick={()=>change({...value,priority:next})}>Use {priorityLabels[next]} in draft</button>}
    <span>Updates with your last 20 rated plans. Clear Model insights to remove this summary.</span>
  </div>
}
