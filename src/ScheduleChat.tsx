import {useChatTeams} from './ChatTeams'
import type {TeamContext} from './TeamRound'
import { readSchedule } from './playbookTime'
import type { BookView } from './PlaybookPanel'
import { remoteDraft, type RemoteDraft } from './dispatch'
import { WorkstreamReview } from './Workstreams'
import type { Workstreams } from './useWorkstreams'
import { nextMessage, goalDraft, taskDraft, type ChatTaskDraft, type TaskDraft } from './taskChat'
import { useChatIntent } from './useChatIntent'
import type { ChatIntent } from './chatIntent'
import { asksToOrganize } from './workstreamReview'
import { asksForMergeReview } from './mergeChat'
import { type ReactNode, useSyncExternalStore, useEffect, useMemo, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Bot, Check, ChevronRight, ChevronLeft, EyeOff, Pause, Undo2, Languages, RefreshCw } from 'lucide-react'
import { groupSchedules, interpret, type Axis, type Group, type Action } from './scheduleConversation'
import { isSystem, type Schedule, type Inventory } from './schedules'
import { demoPause, pauseChoices, pauseLimit, reviewLife, undoLife, verified, type PauseReceipt } from './chatPause'
import {profiles} from './profileData'
import type { SetupChecks } from './useAutoSetup'
import { getAccount } from './CanvasProfile'
import { repairIntent } from './repairIntent'
import type { Repairs, FixResult, Check as ViewCheck } from './chatRepair'
import type { Delivery } from './bugReports'
import { CanvasComposer, chatLanguage, useCanvasDraft } from './CanvasComposer'
import './scheduleChat.css'

const native=isTauri()
export type SetupChatProps = {teamContext?:TeamContext;submitOnOpen?:boolean;onMergeReview:(zh:boolean)=>void;remote?:(draft?:RemoteDraft)=>void;projectAction?:()=>void;projectPanel?:(zh:boolean)=>ReactNode;streams:Workstreams;organize?:boolean;repairs:Repairs; setup:SetupChecks; welcome:boolean; reviewSetup?:()=>void}
type Props=SetupChatProps & {
  repeat:(view:BookView)=>void
  createTask:(draft:ChatTaskDraft)=>void
  next:(project?:string)=>void; open:boolean; sourceInventory:Inventory; inventory:Inventory; busy:boolean; error:string
  lock:(value:boolean)=>void; replace:(data:Inventory)=>Inventory; refresh:()=>void; failed:()=>void
}
type Turn={user:string; reply:string; fix?:FixResult; grouped?:boolean; mergeReview?:boolean; clarify?:boolean}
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

function LocalChecks({fix,zh,back}:{fix:FixResult;zh:boolean;back:()=>void}){
  const l=lang(zh)
  const yn=(yes:boolean)=>yes?l('Yes','是'):l('No','否')
  const {before,after}=fix
  const rows:[string,(view:ViewCheck)=>string|number][]=[
    [l('Cards in view','视野内卡片'),d=>d.nodes-d.offscreen],
    [l('Link paths drawn','已绘制连线'),d=>d.drawn+' / '+d.edges],
    [l('Overlapping cards','卡片重叠'),d=>yn(d.overlap)],
    [l('Filters active','已启用筛选'),d=>yn(d.filtered)],
    [l('Source warning','数据源警告'),d=>yn(d.warning)],
  ]
  return <aside className="chat-checks">
    <div className="chat-title">
      <h2>{l('Canvas check','画布检查')}</h2>
      <button onClick={back}>{l('Schedule groups','排期分类')}<ChevronRight size={13}/></button>
    </div>
    <table>
      <thead><tr><th>{l('On this device','本机检查项')}</th><th>{after?l('Before','处理前'):l('Result','结果')}</th>{after&&<th>{l('After','处理后')}</th>}</tr></thead>
      <tbody>{before&&rows.map(([name,value])=><tr key={name}>
        <th>{name}</th><td>{value(before)}</td>
        {after&&<td className={value(before)!==value(after)?'changed':''}>{value(after)}</td>}
      </tr>)}</tbody>
    </table>
    <p>{l('Snapshot at check time. A drawn path can still be hidden behind a card.',
      '这是检查时的快照。已绘制的连线仍可能被卡片遮挡。')}</p>
    <p>{l('These measurements stay on this device. No files changed or model tokens used.',
      '检查数值仅在本机显示。未修改文件，未消耗模型额度。')}</p>
  </aside>
}

function Receipt({fix,zh,repairs,disabled}:{fix:FixResult;zh:boolean;repairs:Repairs;disabled:boolean}){
  const l=lang(zh)
  const [delivery,setDelivery]=useState<Delivery>(fix.delivery?'pending':'local')
  // A quick undo can happen before the mount effect runs. Bind the message
  // to this repair so neither that effect nor a recycled turn can erase or reuse it.
  const [undoResult,setUndoResult]=useState<{id:symbol;ok:boolean}>()
  const undone=undoResult && undoResult.id===fix.undo
    ? undoResult.ok ? l('Repair undone.','已撤销修复。') : l('View changed. Latest edits kept.','视图有变动，保留最新编辑。')
    : ''
  useEffect(()=>{
    let live=true
    setDelivery(fix.delivery?'pending':'local')
    void fix.delivery?.then(value=>{if(live)setDelivery(value)})
    return ()=>{live=false}
  },[fix])
  const b=fix.report
  const status={
    local:l('Local only','仅限本机'),pending:l('Sending report…','正在上报…'),demo:l('Simulated report','模拟上报'),
    sent:l('Report received','云端已接收'),unconfirmed:l('Delivery unconfirmed','未确认送达'),skipped:l('Duplicate or busy · skipped','重复或忙碌，已跳过'),
  }
  return <div className="chat-receipt" data-outcome={b.outcome}>
    <div>
      {b.action!=='none' && <button disabled={disabled} onClick={repairs.view}>{l('View canvas','查看画布')}</button>}
      {fix.undo && repairs.current===fix.undo && !undone && <button disabled={disabled} onClick={()=>{
        if(fix.undo)setUndoResult({id:fix.undo,ok:!!repairs.undo?.(fix.undo)})
      }}>{l('Undo repair','撤销修复')}</button>}
      {b.outcome!=='verified' && <button disabled={disabled} onClick={repairs.review}>{l('Review diagnostics','打开诊断')}</button>}
    </div>
    {undone && <span role="status">{undone}</span>}
    <details><summary>{fix.delivery?l('Bug report','问题报告'):l('Check details','检查详情')} · {status[delivery]}</summary><code>{JSON.stringify(b)}</code></details>
  </div>
}

export function ScheduleChat({teamContext,submitOnOpen,repeat,onMergeReview,remote,createTask,projectAction,projectPanel,streams,organize,repairs,open,next:openNext,sourceInventory,inventory,busy,error,lock,replace,refresh,failed,setup,welcome,reviewSetup}:Props) {
  const [zh,setZh]=useState(chatLanguage)
  const l=lang(zh)
  const account=getAccount(!native)
  const session=useSyncExternalStore(account.subscribe,account.read)
  const [organizing,showReview]=useState(!!organize)
  const [dismissed,dismissChecks]=useState<FixResult>()
  const [working,setChecking]=useState(false)
  const reader=useChatIntent(open,setup.result?.tags,(text,result)=>request(text,undefined,result))
  const teams=useChatTeams(zh,teamContext,say)
  const checking=working||reader.reading||teams.working
  function submit(raw:string){
    if(busy||checking||guard.current)return
    if(!readSchedule(raw)&&!taskDraft(raw)&&teams.submit(raw.trim())){
      showReview(false);showOptions(false);review(undefined)
      if(input.trim()===raw.trim())setDraft(undefined)
      return
    }
    teams.hide()
    if(taskDraft(raw)?.name||goalDraft(raw)){request(raw);return}
    reader.submit(raw)
  }
  const [options,showOptions]=useState(false)
  const [axis,setAxis]=useState<Axis>(()=>profiles.read().data.axis)
  const [turns,setTurns]=useState<Turn[]>([])
  const [draft,setDraft]=useCanvasDraft()
  const input=draft ?? ''
  const launch=useRef(submitOnOpen ? input : '')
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
  const canUndo=receipt?.after===sourceInventory?receipt:undefined
  const eligible=useMemo(()=>pauseChoices(inventory,selected?.tasks??[]),[inventory,selected])
  const targets=proposal?eligible.filter(t=>proposal.ids.has(t.id)):[]
  const unavailable=inventory.sources.filter(s=>s.status==='partial'||s.status==='unavailable')
  const label=(t:Schedule)=>inventory.sources.find(s=>s.id===t.source)?.label??t.source
  const n=visible.tasks.length
  const blocked=busy||checking||!!error
  const checkLabel=l('Check Canvas','检查画布')
  useEffect(()=>{if(open && !busy)box.current?.focus()},[open,busy])
  useEffect(()=>{
    if(feed.current)feed.current.scrollTop=feed.current.scrollHeight
    if(list.current)list.current.scrollTop=0
  },[turns,open,checking])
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
  function say(user:string,reply:string,grouped=false){
    setTurns(old=>[...old.slice(-29),{user,reply,grouped}])
  }
  function newTask(message:string,draft:TaskDraft,model?:string){
    createTask({...draft,message,zh:zh||/[\u3400-\u9fff]/.test(message),model})
  }
  function request(text:string,direct?:{action:Action;axis:Axis;group?:Group},result?:{intent:ChatIntent;model:string}){
    const raw=text.trim()
    if(!raw || busy || working || guard.current)return
    teams.hide()
    const intent=result?.intent
    if(!direct){
      if(raw===input.trim())setDraft(undefined)
      if(projectAction && /^(?:add a deliverable|添加交付物)$/i.test(raw)){projectAction();return}
      const plan=/^(?:(?:please )?(?:break down|split|plan) (?:this |my |the )?(?:project|task)|(?:请)?(?:帮我)?(?:自动)?(?:拆解|拆分|分解|规划)(?:这个|当前|我的)?(?:项目|任务))(?:[：:\s]+(.*))?[?？。!！]*$/i.exec(raw)
      if(plan){openNext(plan[1]?.trim()||'');return}
      if(asksForNextTask(raw)){openNext();return}
      const schedule=readSchedule(raw)
      if(schedule){
        const chinese=/[\u3400-\u9fff]/.test(raw)
        repeat({zh:chinese,book:'',draft:{goal:schedule.goal,timing:schedule.timing,criteria:'',model:''},assumed:schedule.assumed})
        setZh(chinese)
        return
      }
      const deviceDraft=remoteDraft(raw)
      if(remote&&deviceDraft){remote(deviceDraft);return}
      if(intent?.intent==='create'){newTask(raw,intent.draft,result?.model);return}
      if(intent?.intent==='next'){openNext();return}
      if(intent?.intent==='plan'){openNext('');return}
      const draft=!intent && taskDraft(raw)
      if(draft){newTask(raw,draft);return}
      if(asksForMergeReview(raw)){
        const chinese=/[\u3400-\u9fff]/.test(raw)
        setZh(chinese)
        const reply=lang(chinese)(
          'Sprig can suggest a review order and flag conflicts for GitHub pull requests only. Sprig won’t merge automatically. You confirm each merge separately.',
          '小枝目前只为 GitHub PR 建议合并顺序并标出冲突。不会自动合并，每次合并都需要你单独确认。')
        setTurns(old=>[...old.slice(-29),{user:raw,reply,mergeReview:true}])
        review(undefined)
        showOptions(false)
        showReview(false)
        box.current?.focus()
        return
      }
    }
    if(!direct && asksToOrganize(raw)){
      const chinese=/[\u3400-\u9fff]/.test(raw)?true:/[a-z]{3,}/i.test(raw)?false:zh
      setZh(chinese)
      say(raw,lang(chinese)('Check the suggested groups and branch list. Nothing changes until you click Apply.',
        '请先核对建议分组和分支清单，点击应用后才会改变画布。'))
      review(undefined)
      showOptions(false)
      showReview(true)
      return
    }
    showReview(false)
    const issue=direct?null:repairIntent(raw)
    const goal=!intent&&goalDraft(raw)
    if(goal&&!issue){newTask(raw,goal);return}
    if(issue){
      const chinese=/[\u3400-\u9fff]/.test(raw)?true:/[a-z]{3,}/i.test(raw)?false:zh
      setZh(chinese)
      guard.current=true
      setChecking(true)
      review(undefined)
      void repairs.run(issue,chinese,/^(?:check canvas|检查画布)[.!?。！？]*$/i.test(raw)).then(fix=>{
        setTurns(old=>[...old.slice(-29),{user:raw,reply:fix.reply,fix}])
      }).catch(()=>say(raw,lang(chinese)('Local check interrupted. Try diagnostics.','本机检查中断，请打开诊断。')))
        .finally(()=>{guard.current=false;setChecking(false)})
      return
    }
    if(error){
      say(raw,l('Refresh schedules first. Canvas checks are still available.','请先刷新排期。仍可检查画布。'))
      return
    }
    const chinese=direct?zh:/[\u3400-\u9fff]/.test(raw)?true:/[a-z]{3,}/i.test(raw)?false:zh
    const tr=lang(chinese)
    setZh(chinese)
    if(!direct && /^(?:(?:what is |is |show |check )?(?:automatic|auto) setup(?: on| enabled| status)?|(?:查看|检查|什么是)?自动设置(?:状态|开启了吗|是什么)?)[?？。!！]*$/i.test(raw)){
      say(raw,setupReply(chinese,setup))
      box.current?.focus()
      return
    }
    const answer=(en:string,cn:string)=>say(raw,tr(en,cn))
    const {action,axis:next,group:g}=direct??interpret(raw,visible,axis,groups,selected)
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
    if(!direct&&!selected && (action==='help'||(action==='list'&&intent?.intent==='other')) &&
      !/排期|定时|分类|分组|日程|第.{1,4}类|\b(?:schedule\w*|groups?|categor\w*|cron)\b/i.test(raw)){
      const reply=tr('Would you like a new main task with an agent, or your existing tasks?',
        '想创建一个可以继续对话的主任务，还是查看已有任务？')
      setTurns(old=>[...old.slice(-29),{user:raw,reply,clarify:true}])
      return
    }
    if(action==='list'){
      setAxis(next);profiles.update({axis:next});select(undefined)
      const count=groupSchedules(visible,next).length
      say(raw,tr('Grouped '+n+' schedules into '+count+' groups by '+axes[next][0].toLowerCase()+'. Try “Show group 1”.',
        '已按'+axes[next][1]+'整理 '+n+' 个定时任务，共 '+count+' 类。可以继续问「第一类有哪些」。'),true)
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
    refresh()
  }
  async function write(undo:boolean){
    if(guard.current||blocked||!open)return
    if(undo?(!canUndo||!validAge(canUndo.at,undoLife)):(!proposal||!validAge(proposal.at,reviewLife)||!targets.length||targets.length>pauseLimit))return
    guard.current=true;lock(true);review(undefined)
    const text=undo?l('Undo pause','撤销暂停'):l('Confirm pause','确认暂停')
    try{
      if(undo && canUndo){
        const data=native?await invoke<Inventory>('undo_schedule_pause',{token:canUndo.token}):canUndo.before
        if(!verified(data,canUndo.targets,'active'))throw Error()
        replace(data)
        save(undefined)
      }else{
        const result=native?await invoke<PauseReceipt>('pause_schedules',{
          targets:targets.map(t=>({id:t.id,revision:t.pauseRevision})),
        }):demoPause(inventory,targets)
        if(!result.undo || !verified(result.inventory,targets,'paused'))throw Error()
        const after=replace(result.inventory)
        save({token:result.undo,before:sourceInventory,after,targets,at:Date.now()})
      }
      select(undefined)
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
  // The inventory loads asynchronously. Consume only the original explicit send,
  // once. Leaving chat while it loads keeps the draft and cancels submission.
  useEffect(()=>{
    if(!launch.current)return
    if(!open || launch.current!==input){launch.current='';return}
    if(busy || checking)return
    launch.current=''
    submit(input)
  },[open,busy,checking,input])
  const regroup=(a:Axis)=>request(l('Group by '+axes[a][0].toLowerCase(),'按'+axes[a][1]+'分类'),{action:'list',axis:a})
  const hiddenCount=inventory.tasks.length-n
  const last=turns.at(-1)?.fix
  const panel=last?.before && last!==dismissed && !selected && !canUndo && !hiddenCount && !error?last:undefined
  // Keep suggestions out of the draft until accepted. Erasing a draft must
  // leave Send disabled until the user starts a new message.
  const projects = !turns.length && !selected && !pending && !receipt && !hiddenCount && projectPanel
  const suggestion=nextMessage({
    zh, project:!!projectAction && !turns.length, selected:!!selected, grouped:!!turns.at(-1)?.grouped && !!groups.length,
    reviewing:organizing || !!turns.at(-1)?.mergeReview || !!panel || !!proposal || !!canUndo || !!hiddenCount,
  })
  return <section className="sc-chat" data-organizing={organizing} data-checks={!!panel&&!organizing} data-options={options} hidden={!open} aria-label="Schedule conversation" lang={zh?'zh-CN':'en'}>
    <div className="chat-thread">
      <div className="chat-bar">
        <button className="chat-safety" type="button" aria-expanded={options} onClick={()=>showOptions(!options)}>
          <span><i/>{repairs.enabled?l('Auto repair on','自动修复已开启'):l('Auto repair off','自动修复已关闭')}</span><ChevronRight size={12}/>
        </button>
        {remote && <button type="button" aria-label="Remote tasks" disabled={busy||checking}
          onClick={()=>remote()}>{native&&!account.dispatch?l('Remote preview','远程演示'):l('Remote tasks','远程任务')}</button>}
        <button type="button" aria-label="Switch chat language" onClick={()=>{profiles.update({language:zh?'en':'zh'});setZh(!zh)}}><Languages size={14}/>{zh?'English':'中文'}</button>
      </div>
      {options && <div className="chat-options">
        {native&&<label><input type="checkbox" checked={reader.enabled} disabled={busy||checking}
          onChange={e=>reader.enable(e.target.checked)}/>{l('Local intent agent for this chat','本次对话使用本地意图 Agent')}</label>}
        <label><input type="checkbox" checked={repairs.enabled} disabled={busy||checking} onChange={e=>repairs.toggle(e.target.checked)}/>
          {l('Automatic repairs','自动修复')}</label>
        <p>{l('Fix view issues you describe and retry a crashed graph once. No model calls or file edits.',
          '根据你描述的问题修复视图，画布渲染失败时重试一次。不调用模型，不改文件。')}</p>
        {account.available?<button disabled={busy||checking} onClick={repairs.account}>
          {l('Cloud bug reports','云端问题报告')} · {session.bugs?l('On','开'):l('Off','关')}{!native&&l(' · Demo',' · 演示')} <ChevronRight size={12}/>
        </button>:<p>{l('This build keeps reports on this device.','当前版本仅在本机显示报告。')}</p>}
      </div>}
      {repairs.error&&<div role="alert">{l('Could not read or save this setting. Repairs paused.','无法读取或保存设置，自动修复已暂停。')}</div>}
      <div ref={feed} role="log" aria-label="Conversation" aria-live="polite" className="chat-feed">
        <div className="chat-welcome">
          <span><Bot size={22}/></span>
          <h2>{welcome?l('Welcome to Canvas','欢迎使用 Canvas'):l('How can I help?','有什么可以帮忙？')}</h2>
          <p>{l('Tell me what you want to work on. Review the task, then chat with its main agent.',
            '告诉我想做什么。确认主任务后，就可以和主 Agent 继续聊。')}</p>
          {reader.enabled&&<p>{l('A local Ollama agent reads just this message when available. Otherwise Canvas uses local commands.',
            '有可用的 Ollama 模型时，本地 Agent 只解析本条消息。不可用时使用本地指令。')}</p>}
        </div>
        {!turns.length && welcome && setup.enabled && <div className="chat-answer chat-setup">
          {setupReply(zh,setup)}
          {reviewSetup && !input && !selected && !pending && !receipt && !hiddenCount &&
            <button type="button" onClick={reviewSetup}>{l('Review setup','查看设置')}<ChevronRight size={13}/></button>}
        </div>}
        {!turns.length && !projects && !blocked && !organizing && <div className="chat-answer">{greeting(zh,n)}</div>}
        {!turns.length && organizing && <div className="chat-answer">
          {l('I can organize the current view using recorded collaboration. Check who belongs together and which branches to save.',
          '我可以根据协作记录整理当前视图。请先核对分组成员和要保存的分支。')}
        </div>}
        {!turns.length && !projects && !organizing && streams.suggest && <div className="chat-answer stream-invite">
          {l('I found '+streams.plan.threads+' threads. Want to see related work together?',
            '当前有 '+streams.plan.threads+' 个线程。可以把有关联的工作放在一起看。')}
          <button disabled={busy||checking} onClick={()=>request(l('Organize agents','整理协作'))}>{l('Review groups','预览协作分组')}<ChevronRight size={13}/></button>
        </div>}
        {turns.map((t,i)=><div className="chat-turn" key={i}>
          <div className="chat-user">{t.user}</div><div className={t.mergeReview||t.clarify?'chat-answer stream-invite':'chat-answer'}>{t.reply}
            {t.clarify&&i===turns.length-1&&<>
              <button disabled={busy||checking} onClick={()=>newTask(t.user,{name:'',goal:t.user.length<=500?t.user:''})}>{l('New main task','创建主任务')}</button>
              <button disabled={busy||checking} onClick={()=>openNext()}>{l('Next up','已有任务')}</button>
            </>}
            {t.mergeReview && i===turns.length-1 && <button type="button" disabled={busy||checking} onClick={()=>onMergeReview(zh)}>
              {l('Review merge order','查看合并顺序')}<ChevronRight size={13}/>
            </button>}
            {t.fix && <Receipt fix={t.fix} repairs={repairs} zh={zh} disabled={busy||checking}/>}</div>
        </div>)}
        {organizing && streams.plan.threads>=2 && <div className="stream-hint">
          <strong>{l('How to use the groups','整理后怎么协作')}</strong>
          <p>{l('Start with one branch. Collect updates through the suggested contact when several threads share work.',
            '先聚焦一个分支。多条线程协作时，可以通过建议的汇总人收集进度。')}</p>
          <p>{l('Check recorded waits before assigning more work. Use Show all to find reviewers who may be missing from the records.',
            '派发新任务前，先核对历史等待是否已解除。用「显示全部」查找记录中可能遗漏的审核人。')}</p>
        </div>}
        {reader.problem&&<p className="forward-error" role="alert">{reader.problem}</p>}
        {reader.reading&&<div className="chat-answer stream-invite" role="status">
          {l('Local agent is reading your request…','本地 Agent 正在理解你的请求…')}
          <button type="button" onClick={reader.cancel}>{l('Cancel','取消')}</button>
        </div>}
        {working && <div className="chat-answer" role="status">{l('Checking Canvas…','正在检查画布…')}</div>}
        {busy && <div className="chat-answer" role="status">{l('Checking local files…','正在核验本机文件…')}</div>}
        {!!error && <div className="chat-alert" role="alert">{error}</div>}
      </div>
      <div className="chat-prompts" inert={reader.reading}>
        {!selected&&<button disabled={busy||checking} onClick={()=>{showReview(false);showOptions(false);teams.skills()}}>{l('Skills','技能')}</button>}
        {!selected&&<button disabled={busy||checking} onClick={()=>{showReview(false);showOptions(false);teams.browse()}}>{l('Team templates','团队模板')}</button>}
        {!selected && !organizing && (!!projects || !streams.suggest || turns.length>0) && <button disabled={busy||checking}
          onClick={()=>request(l('Organize agents','整理协作'))}>{l('Organize agents','整理协作')}</button>}
        {!selected && <button disabled={busy||checking} onClick={()=>repeat({zh,book:''})}>{l('Playbooks','重复任务')}</button>}
        {!selected && <button disabled={busy||checking} onClick={()=>request(checkLabel)}>{checkLabel}</button>}
        {error?<button disabled={busy} onClick={reload}><RefreshCw size={13}/>{l('Refresh schedules','刷新排期')}</button>
          :selected?<button disabled={busy} onClick={()=>regroup(axis)}><ChevronLeft size={13}/>{l('All groups','所有分类')}</button>
          :<>{groups.length>0 && <button disabled={busy} onClick={()=>request(l('Show group 1','第一类有哪些'))}>{l('Show group 1','第一类有哪些')}</button>}
            <button disabled={busy} onClick={()=>regroup(axis==='source'?'topic':'source')}>{axis==='source'?l('Group by topic','按用途分类'):l('Group by platform','按平台分类')}</button></>}
        {!selected && !hiddenCount && <button type="button" aria-label="Next up" disabled={busy} onClick={()=>openNext()}>{l('Next up','下一步任务')}</button>}
        {hiddenCount>0 && !error && <button aria-label="Show hidden" disabled={busy} onClick={()=>request(l('Show hidden','恢复显示'),{action:'restore',axis})}>{l('Show hidden','恢复显示')} · {hiddenCount}</button>}
      </div>
      <CanvasComposer box={box} zh={zh} disabled={busy||checking} hint={suggestion}
        placeholder={selected?l('What about this group?','想怎么处理这一类？'):l('Ask Canvas…','问问 Canvas…')}
        onEdit={()=>review(undefined)} send={submit}/>
    </div>
    {teams.shown?teams.panel:organizing && open?<WorkstreamReview model={streams} zh={zh} busy={busy||checking}
      back={()=>showReview(false)} done={()=>{
        showReview(false)
        if(canUndo || input.trim() || hiddenCount)say(l('Apply grouping','应用分组'),l('Grouped. Close chat to see the canvas.','已分组，关闭对话即可查看画布。'))
        else repairs.view()
      }}/>:panel?<LocalChecks fix={panel} zh={zh} back={()=>dismissChecks(panel)}/>:projects?projects(zh):<div className="chat-results" aria-label="Schedule groups" aria-busy={busy}>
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
    </div>}
  </section>
}
