import { useEffect, useMemo, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ArrowUp, Bot, Check, ChevronRight, ChevronLeft, EyeOff, Pause, Undo2, Languages, RefreshCw } from 'lucide-react'
import { groupSchedules, interpret, type Axis, type Group, type Action } from './scheduleConversation'
import { isSystem, type Schedule, type Inventory } from './schedules'
import { demoPause, pauseChoices, pauseLimit, reviewLife, undoLife, verified, type PauseReceipt } from './chatPause'
import {profiles} from './profileData'
import type { SetupChecks } from './useAutoSetup'
import './scheduleChat.css'

const native=isTauri()
export type SetupChatProps = {setup:SetupChecks; welcome:boolean; reviewSetup?:()=>void}
type Props=SetupChatProps & {
  next:()=>void; open:boolean; inventory:Inventory; busy:boolean; error:string
  lock:(value:boolean)=>void; replace:(data:Inventory)=>void; refresh:()=>void; failed:()=>void
}
type Turn={user:string; reply:string}
type Review={data:Inventory;group:Group;at:number;ids:Set<string>}
type Undo={token:string;before:Inventory;after:Inventory;targets:Schedule[];at:number}
const axes:Record<Axis,[string,string]>={topic:['Topic','用途'],source:['Platform','平台'],frequency:['Frequency','频率'],state:['Status','状态']}
const lang=(chinese:boolean)=>(en:string,zh:string)=>chinese?zh:en
const dateTime=new Intl.DateTimeFormat(undefined,{dateStyle:'short',timeStyle:'short'})
const nameOf=(g:Group,zh:boolean)=>zh?g.zh:g.en
const order:Axis[]=['topic','source','frequency','state']
const greeting=(zh:boolean,n:number)=>lang(zh)(
  'I found '+n+' schedules. Pick a group or ask me to organize them by platform, frequency or status.',
  '发现 '+n+' 个定时任务。你可以选一个分类，或让我按平台、频率、状态重新整理。')
const statusOf=(t:Schedule,zh:boolean)=>t.state==='paused'?lang(zh)('Paused','已暂停'):
  t.state==='active'?lang(zh)('Active','启用中'):lang(zh)('Unknown','状态未知')
const validAge=(at:number,ms:number)=>Date.now()>=at && Date.now()-at<ms

function setupReply(zh:boolean, checks:SetupChecks) {
  const l=lang(zh)
  const prefix=native?'':l('Demo · ','演示 · ')
  if (!checks.enabled) return prefix+l('Automatic setup is off. You can enable it in Settings → Automatic setup.',
    '自动设置已关闭。可以在「设置 → Automatic setup」中重新开启。')
  const on=prefix+l('Automatic setup is on. ','自动设置已开启。')
  if (checks.missing.length) {
    const clients=checks.missing.map(id=>id==='codex'?'Codex':'Claude Code').join(zh?'、':' and ')
    return on+l('I found work for '+clients+'. Check the CLI sign-in in Settings → Automatic setup.',
      '发现与 '+clients+' 相关的任务，请在「设置 → Automatic setup」核对命令行登录状态。')
  }
  return on+l('I check sign-ins, models, schedules and extensions about every five minutes while Canvas is visible. Manage checks in Settings → Automatic setup.',
    '窗口可见时，我约每五分钟检查一次登录状态、模型、排期和扩展。可在「设置 → Automatic setup」管理。')
}

// Only navigate for task questions. Keep schedule edits and references to
// an existing schedule group inside the conversation.
function asksForNextTask(text:string){
  const q=text.trim().replace(/[?？。！!]+$/u,'').trim()
  if(/^(?:next up|show (?:my )?(?:next |open )?tasks|what (?:can|should) i (?:work on|continue)(?: next)?|(?:which|what) tasks? can i (?:continue|resume)(?: next)?)$/i.test(q))return true
  const compact=q.replace(/[\s，,]/gu,'')
  if(!/(?:继续|下一步|接下来|布置|分配|分派)/u.test(compact))return false
  return /^(?:请问|请|帮我|看看|列出|显示|有|哪些|可以|能|的|任务|工作|接着|接下来|下一步|继续|布置|分配|分派|一下|做|什么|我|现在|还|怎么|应该|该|吗|呢|了|想|下一个|适合|给我|一键|所有|可)+$/u.test(compact)
}

export function ScheduleChat({open,next:openNext,inventory,busy,error,lock,replace,refresh,failed,setup,welcome,reviewSetup}:Props) {
  const [zh,setZh]=useState(()=>{
    const l=profiles.read().data.language
    return !native && location.hash==='#chat-zh' || (l==='system'?navigator.language.startsWith('zh'):l==='zh')
  })
  const l=lang(zh)
  const [axis,setAxis]=useState<Axis>(()=>profiles.read().data.axis)
  const [turns,setTurns]=useState<Turn[]>([])
  const [input,setInput]=useState('')
  const [hidden,hide]=useState(new Set<string>())
  const [focus,select]=useState<{id:string;data:Inventory}>()
  const [pending,review]=useState<Review>()
  const [receipt,save]=useState<Undo>()
  const guard=useRef(false)
  const box=useRef<HTMLTextAreaElement>(null)
  const feed=useRef<HTMLDivElement>(null)
  const list=useRef<HTMLDivElement>(null)
  const visible=useMemo(()=>({...inventory,tasks:inventory.tasks.filter(t=>!hidden.has(t.id))}),[inventory,hidden])
  const groups=useMemo(()=>groupSchedules(visible,axis),[visible,axis])
  const selected=focus?.data===inventory?groups.find(g=>g.id===focus.id):undefined
  const proposal=selected && pending?.data===inventory && pending.group.id===selected.id?pending:undefined
  const canUndo=receipt?.after===inventory?receipt:undefined
  const eligible=useMemo(()=>pauseChoices(inventory,selected?.tasks??[]),[inventory,selected])
  const targets=proposal?eligible.filter(t=>proposal.ids.has(t.id)):[]
  const unavailable=inventory.sources.filter(s=>s.status==='partial'||s.status==='unavailable')
  const label=(t:Schedule)=>inventory.sources.find(s=>s.id===t.source)?.label??t.source
  const n=visible.tasks.length
  const blocked=busy||!!error
  useEffect(()=>{if(open)box.current?.focus()},[open])
  useEffect(()=>{
    if(feed.current)feed.current.scrollTop=feed.current.scrollHeight
    if(list.current)list.current.scrollTop=0
  },[turns,open])
  useEffect(()=>{
    if(!receipt)return
    const timer=window.setTimeout(()=>save(undefined),Math.max(0,receipt.at+undoLife-Date.now()))
    return ()=>window.clearTimeout(timer)
  },[receipt])
  useEffect(()=>{
    if(!pending)return
    const timer=window.setTimeout(()=>review(undefined),Math.max(0,pending.at+reviewLife-Date.now()))
    return ()=>window.clearTimeout(timer)
  },[pending])
  function say(user:string,reply:string){
    setTurns(old=>[...old.slice(-29),{user,reply}])
  }
  function request(text:string,direct?:{action:Action;axis:Axis;group?:Group}){
    const raw=text.trim()
    if(!raw || blocked || guard.current)return
    if(!direct && asksForNextTask(raw)){
      openNext();return
    }
    const chinese=direct?zh:/[\u3400-\u9fff]/.test(raw)?true:/[a-z]{3,}/i.test(raw)?false:zh
    const tr=lang(chinese)
    setZh(chinese)
    if(!direct && /^(?:(?:what is |is |show |check )?(?:automatic|auto) setup(?: on| enabled| status)?|(?:查看|检查|什么是)?自动设置(?:状态|开启了吗|是什么)?)[?？。!！]*$/i.test(raw)){
      say(raw,setupReply(chinese,setup))
      setInput('')
      box.current?.focus()
      return
    }
    const answer=(en:string,cn:string)=>say(raw,tr(en,cn))
    const {action,axis:next,group:g}=direct??interpret(raw,visible,axis,groups,selected)
    if(!direct)setInput('')
    review(undefined)
    box.current?.focus()
    if(action==='refresh'){reload();return}
    if(action==='delete'){
      answer('I can’t delete tasks. Use the original app for permanent deletion. Here you can hide a group or review a pause.',
        '这里不永久删除定时任务。可在原应用中删除，也可以在这里隐藏分类或预览暂停。')
      return
    }
    if(action==='restore'||(action==='undo' && !canUndo && hidden.size)){
      hide(new Set());select(undefined)
      answer('Showing all groups again. Schedule files are unchanged.','已恢复显示全部分类。排期文件没有变化。')
      return
    }
    if(action==='undo'){
      if(canUndo)answer('Use Undo pause to restore the last batch.','请点击「撤销暂停」恢复上一批任务。')
      else answer('No recent pause is available to undo here.','当前没有可撤销的暂停操作。')
      return
    }
    if(action==='list'){
      setAxis(next);profiles.update({axis:next});select(undefined)
      const count=groupSchedules(visible,next).length
      answer('Grouped '+n+' schedules into '+count+' groups by '+axes[next][0].toLowerCase()+'. Try “Show group 1”.',
        '已按'+axes[next][1]+'整理 '+n+' 个定时任务，共 '+count+' 类。可以继续问「第一类有哪些」。')
      return
    }
    if(!g || action==='help'){
      answer('Which schedule group do you mean? Try “Group by platform”, “Show group 1” or “Hide this group”. Nothing changed.',
        '你想整理哪类定时任务？可以说「按平台分类」「看看第一类」或「把这类隐藏」。没有修改排期。')
      return
    }
    const title=nameOf(g,chinese)
    setAxis(next);select({id:g.id,data:inventory})
    if(action==='hide'){
      hide(new Set([...hidden,...g.tasks.map(t=>t.id)]));select(undefined)
      answer('Hid '+g.tasks.length+' from this chat. Their schedules will keep running as before.',
        '仅在本次对话中隐藏了「'+title+'」的 '+g.tasks.length+' 项，原排期不变。')
      return
    }
    if(action==='pause'){
      const rows=pauseChoices(inventory,g.tasks)
      if(!rows.length){
        answer('No verified, editable schedules here. Manage these in the original app or refresh the list.',
          '这组没有可核验且可修改的排期。请在原应用管理，或刷新列表。')
        return
      }
      review({data:inventory,group:g,at:Date.now(),ids:new Set(rows.slice(0,pauseLimit).map(t=>t.id))})
      answer('Check the marked tasks before pausing. Unchecked and read-only tasks will stay as they are.',
        '请核对勾选的任务，确认后才会暂停。未勾选和只读任务保持原状。')
      return
    }
    if(action==='remove'){
      answer('For “'+title+'”, should I hide it here or prepare a pause? Hiding leaves the original schedules untouched.',
        '要从这里隐藏「'+title+'」，还是预览暂停？隐藏不影响原任务运行。')
      return
    }
    const count=g.tasks.filter(t=>t.state==='active').length
    answer(title+' has '+g.tasks.length+' schedules, '+count+' active. You can hide this group or review a pause.',
      '「'+title+'」共 '+g.tasks.length+' 项，'+count+' 项启用中。可以继续说「隐藏这一类」或「暂停这一类」。')
  }
  function reload(){
    if(busy||guard.current)return
    setTurns([]);select(undefined);review(undefined);hide(new Set());save(undefined)
    setInput('');refresh()
  }
  async function write(undo:boolean){
    if(guard.current||blocked||!open)return
    if(undo?(!canUndo||!validAge(canUndo.at,undoLife)):(!proposal||!validAge(proposal.at,reviewLife)||!targets.length||targets.length>pauseLimit))return
    guard.current=true;lock(true);review(undefined)
    const text=undo?l('Undo pause','撤销暂停'):l('Confirm pause','确认暂停')
    try{
      let data:Inventory
      if(undo && canUndo){
        data=native?await invoke<Inventory>('undo_schedule_pause',{token:canUndo.token}):canUndo.before
        if(!verified(data,canUndo.targets,'active'))throw Error()
        save(undefined)
      }else{
        const result=native?await invoke<PauseReceipt>('pause_schedules',{
          targets:targets.map(t=>({id:t.id,revision:t.pauseRevision})),
        }):demoPause(inventory,targets)
        if(!result.undo || !verified(result.inventory,targets,'paused'))throw Error()
        data=result.inventory
        save({token:result.undo,before:inventory,after:data,targets,at:Date.now()})
      }
      replace(data);select(undefined)
      const count=undo?canUndo!.targets.length:targets.length
      const result=undo?l('Restored ','已恢复 '):l('Paused ','已暂停 ')
      say(text,(native?'':l('Demo · ','模拟 · '))+result+count+l(' schedules.',' 项。')+
        (native?l(' Verified local files. Check the next run in the source apps.','已核验本地文件，请在原应用确认下次运行。'):''))
    }catch{
      save(undefined);failed()
      say(text,l('Could not verify the result. Check the source apps before refreshing. No automatic retry.',
        '结果未确认。请先核对原应用再刷新，不会自动重试。'))
    }finally{guard.current=false;lock(false)}
  }
const regroup=(a:Axis)=>request(l('Group by '+axes[a][0].toLowerCase(),'按'+axes[a][1]+'分类'),{action:'list',axis:a})
  const hiddenCount=inventory.tasks.length-n
  return <section className="sc-chat" hidden={!open} aria-label="Schedule conversation" lang={zh?'zh-CN':'en'}>
    <div className="chat-thread">
      <div className="chat-bar">
        <span><i/>{l('On this device','本机处理')}</span>
        <button type="button" aria-label="Switch chat language" onClick={()=>{profiles.update({language:zh?'en':'zh'});setZh(!zh)}}><Languages size={14}/>{zh?'English':'中文'}</button>
      </div>
      <div ref={feed} role="log" aria-label="Conversation" aria-live="polite" className="chat-feed">
        <div className="chat-welcome">
          <span><Bot size={22}/></span>
          <h2>{welcome?l('Welcome to Canvas','欢迎使用 Canvas'):l('Organize my schedules','整理我的定时任务')}</h2>
          <p>{welcome?l('I can check your setup, group schedules and find tasks to resume. No model tokens needed.',
            '我能帮你检查设置、整理排期，找到可以继续的任务。这些操作不消耗模型额度。'):l('Ask in English or Chinese. This chat stays in the window and uses no model tokens.',
            '支持中文或英文。对话只保留在当前窗口，不消耗模型额度。')}</p>
        </div>
        {!turns.length && welcome && setup.enabled && <div className="chat-answer chat-setup">
          {setupReply(zh,setup)}
          {reviewSetup && !input && !selected && !pending && !receipt && !hiddenCount &&
            <button type="button" onClick={reviewSetup}>{l('Review setup','查看设置')}<ChevronRight size={13}/></button>}
        </div>}
        {!turns.length && !blocked && <div className="chat-answer">{greeting(zh,n)}</div>}
        {turns.map((t,i)=><div className="chat-turn" key={i}>
          <div className="chat-user">{t.user}</div><div className="chat-answer">{t.reply}</div>
        </div>)}
        {busy && <div className="chat-answer" role="status">{l('Checking local files…','正在核验本机文件…')}</div>}
        {!!error && <div className="chat-alert" role="alert">{error}</div>}
      </div>
      <div className="chat-prompts">
        {error?<button disabled={busy} onClick={reload}><RefreshCw size={13}/>{l('Refresh schedules','刷新排期')}</button>
          :selected?<button disabled={busy} onClick={()=>regroup(axis)}><ChevronLeft size={13}/>{l('All groups','所有分类')}</button>
          :<>{groups.length>0 && <button disabled={busy} onClick={()=>request(l('Show group 1','第一类有哪些'))}>{l('Show group 1','第一类有哪些')}</button>}
            <button disabled={busy} onClick={()=>regroup(axis==='source'?'topic':'source')}>{axis==='source'?l('Group by topic','按用途分类'):l('Group by platform','按平台分类')}</button></>}
        {!selected && !hiddenCount && <button type="button" aria-label="Next up" disabled={busy} onClick={openNext}>{l('Next up','下一步任务')}</button>}
        {hiddenCount>0 && !error && <button aria-label="Show hidden" disabled={busy} onClick={()=>request(l('Show hidden','恢复显示'),{action:'restore',axis})}>{l('Show hidden','恢复显示')} · {hiddenCount}</button>}
      </div>
      <form className="chat-composer" onSubmit={e=>{e.preventDefault();request(input)}}>
        <textarea ref={box} rows={2} maxLength={800} aria-label="Message Canvas" disabled={blocked}
          placeholder={selected?l('What about this group?','想怎么处理这一类？'):l('Ask about setup or schedules…','可以问我自动设置或排期…')}
          value={input} onChange={e=>{setInput(e.target.value);review(undefined)}}
          onKeyDown={e=>{if(e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode!==229){
            e.preventDefault();request(input)
          }}}/>
        <button type="submit" disabled={blocked||!input.trim()} aria-label="Send message"><ArrowUp size={19}/></button>
      </form>
    </div>
    <div className="chat-results" aria-label="Schedule groups" aria-busy={busy}>
      <div className="chat-context">
        <div className="chat-title">
          {selected && <button disabled={blocked} aria-label="Back to groups" onClick={()=>regroup(axis)}><ChevronLeft size={18}/></button>}
          <h2>{selected?nameOf(selected,zh):l('Schedule groups','排期分类')}</h2>
          <b>{selected?selected.tasks.length:n}</b>
        </div>
        {!selected && <div className="chat-axes">{order.map(a=><button key={a} disabled={blocked} aria-pressed={axis===a} onClick={()=>regroup(a)}>{l(...axes[a])}</button>)}</div>}
        <p>{proposal?l('Select up to 30. Only checked local definitions will change.','每次最多 30 项，仅修改勾选的本地排期文件。'):
          selected?l('Review the names and sources before changing anything.','请先核对名称和来源。'):
          axis==='topic'?l('Grouped by task name. Check the matches before taking action.','按任务名称推测用途，请核对归类。'):l('Choose a numbered group to inspect its tasks.','选择编号查看分类中的任务。')}</p>
        {unavailable.length>0 && <div className="chat-alert">{l('Incomplete sources · ','读取不完整 · ')+unavailable.map(s=>s.label).join(', ')}</div>}
      </div>
      <div ref={list} className="chat-list">
        {!groups.length && !busy && <p>{error?l('Refresh after checking the source apps.','请核对原应用后刷新。'):hiddenCount?l('All groups are hidden.','分类已全部隐藏。'):l('No schedules found. Check the source apps.','没有发现排期，请检查原应用。')}</p>}
        {!selected?groups.map((g,i)=>{
          const active=g.tasks.filter(t=>t.state==='active').length
          return <button key={g.id} className="chat-group" disabled={blocked} onClick={()=>request(l('Show ','查看')+nameOf(g,zh),{action:'show',axis,group:g})}>
            <span>{i+1}</span>
            <div><strong>{nameOf(g,zh)}</strong><small>{g.tasks.slice(0,2).map(t=>t.name).join(' · ')}</small></div>
            <div className="chat-count"><b>{g.tasks.length}</b><small>{active+l(' active',' 启用')}</small></div>
            <ChevronRight size={15}/>
          </button>
        }):selected.tasks.map((t,i)=>{
          const editable=eligible.includes(t)
          const marked=!!proposal?.ids.has(t.id)
          return <label key={t.id+'-'+i} className="chat-task" data-checked={marked}>
            {proposal && <input type="checkbox" checked={marked} aria-label={t.name}
              disabled={blocked||!editable||(!marked && targets.length>=pauseLimit)}
              onChange={e=>{
                const ids=new Set(proposal.ids)
                if(e.target.checked)ids.add(t.id);else ids.delete(t.id)
                review({...proposal,ids})
              }}/>}
            <div>
              <strong>{t.name}</strong>
              <small>{[label(t),t.profile,t.scope,t.kind].filter(Boolean).join(' · ')}</small>
              <code>{t.ruleType==='once' && /^\d{10,15}$/.test(t.rule)?dateTime.format(+t.rule):t.rules?.join(' / ')||t.rule||t.kind}{t.timeZone?' · '+t.timeZone:''}</code>
              {!editable && t.state==='active' && <small>{isSystem(t.source)?l('System task · read only','系统任务 · 只读'):l('Read only · check the source app','只读 · 请在原应用管理')}</small>}
            </div>
            <small data-active={t.state==='active'}>{statusOf(t,zh)}</small>
          </label>
        })}
      </div>
      {selected && <div className="chat-actions">
        {proposal?<><p>{targets.length+l(' selected · ',' 项选中 · ')+(selected.tasks.length-targets.length)+l(' unchanged. ',' 项保持不变。')+
          (native?l('Verify future runs in the original apps.','请在原应用核对后续运行。'):l('Simulation only.','仅演示。'))}</p>
          <div><button disabled={busy} onClick={()=>review(undefined)}>{l('Cancel','取消')}</button>
          <button className="chat-confirm" aria-label="Confirm pause" disabled={blocked||!targets.length} onClick={()=>void write(false)}>
            <Check size={15}/>{l('Confirm pause','确认暂停')} · {targets.length}</button></div></>
          :<div>
            <button disabled={blocked} aria-label="Hide group" onClick={()=>request(l('Hide this group','仅隐藏这一类'),{action:'hide',axis,group:selected})}>
              <EyeOff size={14}/>{l('Hide in chat','仅在对话中隐藏')}</button>
            <button disabled={blocked||!eligible.length} aria-label="Review pause" onClick={()=>request(l('Review pause','预览暂停'),{action:'pause',axis,group:selected})}>
              <Pause size={14}/>{l('Review pause','预览暂停')} · {eligible.length}</button>
          </div>}
      </div>}
      {canUndo && <div className="chat-last" role="status">
        <div>{native?l('Local files verified','本地文件已核验'):l('Simulated pause','模拟暂停')} · {canUndo.targets.length}
          <small>{l('Undo within 10 minutes before refresh or close.','10 分钟内可撤销，刷新或关闭前有效。')}</small></div>
        <button disabled={blocked} aria-label="Undo pause" onClick={()=>void write(true)}><Undo2 size={14}/>{l('Undo pause','撤销暂停')}</button>
      </div>}
    </div>
  </section>
}
