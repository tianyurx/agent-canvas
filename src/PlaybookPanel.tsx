import { useEffect, useMemo, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowLeft, Bell, CalendarClock, Check, Clock3, Pause, Play, Plus, Repeat2, X } from 'lucide-react'
import { nextStart, type Timing } from './playbookTime'
import { bookLimit, outstanding, schedule, scopeStatus, validModel, zone, type Playbook, type Recipe } from './playbooks'
import { compare, project, type Inventory } from './schedules'
import type { Playbooks } from './usePlaybooks'
import type { Revision } from './agentFilesApi'
import './playbooks.css'

export type BookView={zh:boolean;book:string;draft?:Recipe;assumed?:boolean}
const empty=():Recipe=>({goal:'',model:'',criteria:'',timing:{time:'08:00',cadence:'daily',day:1}})
type Props={model:Playbooks;view:BookView;inventory:Inventory;incomplete:boolean;back:()=>void;close:()=>void}

export function PlaybookPanel({model:m,view,inventory,incomplete,back,close}:Props){
  useEffect(()=>m.request(true),[m.request])
  const [zh,setZh]=useState(view.zh)
  const t=(en:string,cn:string)=>zh?cn:en
  const date=(at:number)=>new Date(at).toLocaleString(zh?'zh-CN':'en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  const [id,select]=useState(view.book)
  const [draft,edit]=useState<Recipe|undefined>(view.draft)
  const [error,report]=useState('')
  const [models,list]=useState<string[]>()
  const [past,setPast]=useState<Revision[]>([])
  const [old,inspect]=useState<Playbook[]>()
  const [timingOnly,retime]=useState(false)
  const [pending,wait]=useState(false)
  const [confirm,remove]=useState(false)
  const background=m.background
  const b=id?m.books.find(b=>b.id===id):m.books[0]
  const d=draft??empty()
  const form=!!draft||!b
  const r=b?.runs[0]
  const disabled=pending||m.busy||!m.loaded
  const label=(timing:Timing)=>timing.cadence==='weekly'?days[timing.day]:
    timing.cadence==='weekdays'?t('Weekdays','工作日'):t('Daily','每天')
  const days=zh?'周日 周一 周二 周三 周四 周五 周六'.split(' '):'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ')
  const next=nextStart(d.timing,Date.now())
  const conflicts=useMemo(()=>{
    if(!draft||!next)return []
    const now=Date.now()
    const row=project(schedule({...draft,id:'draft',next,zone:zone(),runs:[],approvals:0,rejected:false}),now)
    return inventory.tasks.filter(task=>(!timingOnly||task.id!=='playbook:'+id)&&task.state==='active'&&compare(row,project(task,now),5)?.first)
  },[draft,inventory,next,timingOnly,id])
  async function go(fn:()=>Promise<unknown>){
    if(disabled)return
    report('');wait(true)
    try{await fn()}catch(e){report(e instanceof Error?e.message:t('Operation unconfirmed. Check the current state.','操作未确认，请检查当前状态。'))}
    finally{wait(false)}
  }
  function choose(id:string,recipe?:Recipe){
    retime(false);report('');select(id);edit(recipe);remove(false);inspect(undefined)
  }
  function reuse(b:Playbook){choose('',{goal:b.goal,criteria:b.criteria,timing:b.timing,model:''})}
  const fields=(values:Partial<Timing>)=>edit({...d,timing:{...d.timing,...values}})
  const captions={
    due:t('Ready to start','等待开始'), running:t('Drafting locally…','本机起草中…'), task:t('Task open','任务进行中'),
    ready:t('Ready for review','等待验收'),failed:t('No verified result','结果未确认'),skipped:t('Skipped','已跳过'),
    accepted:t('Accepted','已验收'),changes_requested:t('Changes requested','需要修改'),
  }
  return <>
    <header className="sc-head pb-header">
      <button className="icon-button" onClick={back} aria-label="Back to schedules"><ArrowLeft size={16}/></button>
      <h2>{t('Playbooks','重复任务')}</h2>
      {!m.native&&<span className="pb-tag">{t('Offline demo','离线演示')}</span>}
      <div className="sc-spacer"/>
      <button className="toolbar-button" onClick={()=>setZh(!zh)}>{t('中文','English')}</button>
      <button className="icon-button" aria-label="Close schedules" onClick={close}><X size={17}/></button>
    </header>
    <section className="pb-page" aria-label="Playbooks" lang={zh?'zh-CN':'en'}>
    <div className="pb-wrap">
      {!!m.books.length&&<nav className="pb-pick" aria-label="Saved playbooks">
        <select aria-label="Choose playbook" value={form?'':b.id} disabled={disabled} onChange={e=>choose(e.target.value)}>
          {form&&<option disabled value="">{t('New schedule','新排期')}</option>}
          {m.books.map(row=><option key={row.id} value={row.id}>{row.next?'':'⏸ '}{row.timing.time} · {row.goal.slice(0,65)}</option>)}
        </select>
        <button className="toolbar-button" disabled={disabled||form} onClick={()=>choose('',empty())}><Plus size={15}/>{t('New','新建')}</button>
      </nav>}
      {id&&!b&&m.loaded&&<p role="alert">{t('This schedule is no longer available.','找不到这条排期。')}</p>}
      {!!m.problem&&<p role="alert">{m.problem}</p>}
      {!m.loaded?!m.problem&&<p>{t('Loading…','正在读取…')}</p>:form?<form onSubmit={e=>{e.preventDefault();void go(async()=>{if(timingOnly&&b){await m.reschedule(b,d.timing);choose(b.id)}else choose(await m.create(d))})}}>
        <div className="pb-title"><Repeat2/><h2>{t('What should repeat?','想定期做什么？')}</h2></div>
        <textarea aria-label="Playbook goal" maxLength={500} value={d.goal} onChange={e=>edit({...d,goal:e.target.value})}
          readOnly={timingOnly} placeholder={t('Prepare a morning report with news and technical indicators','整理新闻和技术指标，生成一份早报')} rows={3}/>
        <div className="pb-row">
          <label>{t('Repeat','重复')}<select aria-label="Frequency" value={d.timing.cadence} onChange={e=>fields({cadence:e.target.value as Timing['cadence']})}>
            <option value="daily">{t('Daily','每天')}</option><option value="weekdays">{t('Weekdays','周一至周五')}</option>
            <option value="weekly">{t('Weekly','每周')}</option></select></label>
          {d.timing.cadence==='weekly'&&<label>{t('Day','星期')}<select aria-label="Day" value={d.timing.day} onChange={e=>fields({day:+e.target.value})}>
            {days.map((day,i)=><option key={day} value={i}>{day}</option>)}</select></label>}
          <label>{t('Local time','本地时间')}<input type="time" aria-label="Local time" value={d.timing.time} onChange={e=>fields({time:e.target.value})}/></label>
        </div>
        <div className="pb-info"><Clock3 size={16}/><div>{timingOnly&&!b?.next?t('Stays paused · ','保持暂停 · '):null}{next?t('Next · ','下次 · ')+date(next):t('Choose a time','请选择时间')} · {zone()}
          {view.assumed&&d.timing.time==='08:00'&&<p>{t('Suggested time. Change it above.','未指定具体时间，建议早上 8 点，可在上方修改。')}</p>}
        </div></div>
        {!!conflicts.length&&<p className="pb-warn">{t('Within five minutes this week','未来一周有相近排期（五分钟内）')} · {conflicts.slice(0,2).map(row=>row.name).join(' · ')}{conflicts.length>2?' +'+(conflicts.length-2):''}</p>}
        {incomplete&&<p>{t('Some schedules could not be compared.','部分排期无法比对。')}</p>}
        {!timingOnly&&<details>
          <summary>{t('Advanced','高级选项')}</summary>
          <label>{t('Acceptance criteria','验收标准')}<input maxLength={180} value={d.criteria} placeholder={t('What will you check?','你会检查哪些内容？')} onChange={e=>edit({...d,criteria:e.target.value})}/></label>
          {(!m.native||m.git)&&<><button className="toolbar-button" type="button" disabled={disabled} onClick={()=>void go(async()=>{
            const tags=m.native?await invoke<string[]>('ollama_models'):['demo-local']
            const valid=tags.filter(validModel)
            list(valid)
            if(d.model&&!valid.includes(d.model))edit({...d,model:''})
          })}>{t('Find local Ollama models','查找本机 Ollama 模型')}</button>
          {models&&(!models.length?<p>{t('No installed local models found.','未发现本机模型。')}</p>:<label>{t('At the scheduled time','到点后')}<select aria-label="Run mode" value={d.model} onChange={e=>edit({...d,model:e.target.value})}>
            <option value="">{t('Remind me','提醒我')}</option>{models.map(model=><option key={model} value={model}>{t('Auto-draft with ','自动起草 · ')}{model}</option>)}
          </select></label>)}</>}
          <p>{t('For Telegram or Discord, opt in under Settings → General.','可在设置 → 通用中单独开启 Telegram 或 Discord 通知。')}</p>
        </details>}
        <div className="pb-info"><Bell size={16}/><div>
          {d.model?t('Each run sends the goal and criteria to ','每次把任务和验收标准发给 ')+d.model+t(' for one local text draft. No live data or tools.','，仅起草一次文本，不获取实时数据或使用工具。'):
            t('Notify me in Canvas. I decide when to start.','在 Canvas 内提醒我，由我决定是否开始。')}
          <p>{!m.native?t('Simulated only. Refresh clears this demo.','仅模拟运行，刷新后清空。'):
            background.enabled?t('Leave Canvas running. Missed reminders appear on return.','请保持 Canvas 运行。错过的提醒会在回来时显示。'):
            t('Keep Canvas open. Late reminders appear on return.','请保持 Canvas 开启。错过的提醒会在回来时显示。')}
            {m.git&&t(' Goals and results stay in local Git.','任务和结果保存在本地 Git。')}</p>
        </div></div>
        {!timingOnly&&m.books.length>=bookLimit&&<p role="alert">{t('Eight playbooks saved. Remove an unused one first.','已保存八个重复任务。请先移除闲置项。')}</p>}
        <div className="pb-actions">
          <button className="pb-main" type="submit" disabled={disabled||!d.goal.trim()||!next||(!timingOnly&&m.books.length>=bookLimit)}>
            <CalendarClock size={16}/>{timingOnly?t('Save time','保存时间'):d.model?t('Enable automatic drafts','开启自动起草'):t('Schedule reminder','设定提醒')}</button>
          <button type="button" onClick={()=>b?choose(b.id):back()}>{t('Cancel','取消')}</button>
        </div>
      </form>:<>
        <div className="pb-title"><CalendarClock/><h2>{b.goal}</h2></div>
        <p>{label(b.timing)} · {b.timing.time} · {zone()} · {b.model||t('Reminder','到点提醒')}</p>
        <div className="pb-info"><Bell size={16}/>{b.next?t('Next · ','下次 · ')+date(b.next):t('Future reminders paused','后续排期已暂停')}</div>
        <div className="pb-actions">
          {!outstanding(r)&&<button className="pb-main" disabled={disabled} onClick={()=>void go(()=>m.now(b))}>
            <Play size={14}/>{b.model?t('Draft now','立即起草'):t('Start now','立即开始')}</button>}
          <button disabled={disabled} onClick={()=>void go(()=>m.pause(b))}>{b.next?<Pause size={14}/>:<Play size={14}/>}{b.next?t('Pause','暂停'):t('Resume','恢复')}</button>
          <button disabled={disabled} onClick={()=>{choose(b.id,b);retime(true)}}>{t('Edit time','修改时间')}</button>
          <button disabled={disabled} onClick={()=>reuse(b)}>{t('Use as template','使用模板')}</button>
        </div>
        {m.git&&<div className="pb-background">
          <label>
            <input type="checkbox" checked={background.enabled} disabled={disabled||background.pending}
              aria-describedby="pb-background-info" onChange={e=>background.change(e.target.checked)}/>
            {t('Keep schedules running after closing the window','关闭窗口后继续运行排期')}
          </label>
          <p id="pb-background-info">{t(
            'For all active playbooks on this Mac. Close hides Canvas and keeps work running. Click the Dock icon to return or press ⌘Q to quit.',
            '适用于本机所有已启用的排期。关窗后工作继续运行，点程序坞图标返回，按 ⌘Q 退出。')}</p>
          {background.enabled&&<p>{t('Check the bell for updates. Your alert and model permissions stay the same. No automatic startup.',
            '点击铃铛查看提醒。通知和模型权限保持不变，不会开机自启。')}</p>}
          {background.issue&&<p role="alert">{background.issue==='storage'?
            t('Could not save this preference. Check local storage before reopening Canvas.','无法保存此设置。请在重新打开 Canvas 前检查本地存储。'):
            background.issue==='uncertain'?t('Background status is unconfirmed. Press ⌘Q to quit Canvas.','无法确认后台状态。请按 ⌘Q 退出 Canvas。'):
            t('Background operation is unavailable. Keep the window open for reminders.','无法启用后台运行。请保持窗口开启以接收提醒。')}</p>}
        </div>}
        {r&&<article className="pb-run">
          <div className="pb-row"><strong>{captions[r.review==='pending'?r.state:r.review]}</strong><small>{date(r.due)}</small></div>
          {r.result&&<pre>{r.result}</pre>}
          {r.state==='ready'&&m.linked(r.id)&&<button disabled={disabled} onClick={()=>void go(()=>m.asTask(b))}>{t('Review linked task','查看关联任务')}</button>}
          {r.state==='failed'&&<p>{t('Check the model and result length (6,000 characters max). No automatic retry.','请检查模型及返回长度（最多 6000 字符）。不会自动重试。')}</p>}
          {b.criteria&&<p>{t('Check · ','验收标准 · ')}{b.criteria}</p>}
          {outstanding(r)&&r.state!=='running'&&<div className="pb-actions">
            {r.state==='ready'?<>
              <button className="pb-main" disabled={disabled} onClick={()=>void go(()=>m.review(b,'accepted'))}><Check size={16}/>{t('Accept result','验收通过')}</button>
              <button disabled={disabled} onClick={()=>void go(()=>m.review(b,'changes_requested'))}>{t('Request changes','需要修改')}</button>
            </>:<>
              <button className="pb-main" disabled={disabled} onClick={()=>void go(()=>m.asTask(b))}>{r.state==='task'?t('Open task','打开任务'):t('Create task','创建任务')}</button>
              <button disabled={disabled} onClick={()=>void go(()=>m.review(b,'skipped'))}>{t('Skip run','跳过本次')}</button>
            </>}
          </div>}
          {outstanding(r)&&<p>{t('Finish or skip this run before another starts.','本次处理完或跳过后，下一次才能开始。')}</p>}
        </article>}
        <details key={b.id}>
          <summary>{t('Advanced · History and sharing','高级 · 历史和共享')}</summary>
          <p>{t('Accepted','通过')} · {b.approvals}　{b.approvals>=3&&!b.rejected?t('Suggested for reuse. Approval is still required.','建议复用，仍需逐次验收。'):
            b.rejected?t('Review this template before reuse.','建议检查模板再复用。'):t('Keep reviewing each result.','继续逐次验收。')}</p>
          {b.runs.map(x=><div className="pb-log" key={x.id}>{date(x.due)} · {captions[x.review==='pending'?x.state:x.review]} · {x.id.slice(-6)}</div>)}
          {r&&m.canShare&&r.state!=='skipped'&&<><h3>{t('Assistant access via MCP','通过 MCP 连接助理')}</h3>
            <p>{t('Share just this run’s state and decision for one hour. No title, result or agent controls.','只共享这次运行的状态和验收结论，有效期一小时。不会共享标题、结果或控制权限。')}</p>
            <code>{JSON.stringify(scopeStatus(r))}</code>
            <p>{t('Requires a local MCP client. Grok Bot, ChatGPT Dot and Claude Duet are unverified.','需要本地 MCP 客户端。Grok Bot、ChatGPT Dot 和 Claude Duet 尚未实测。')}</p>
            {!m.grant&&<button disabled={disabled} onClick={()=>void go(()=>m.grantRun(b))}>{t('Share status via MCP','通过 MCP 共享状态')}</button>}
          </>}
          {!b.next&&!outstanding(r)&&<button disabled={disabled} onClick={()=>confirm?void go(async()=>{await m.remove(b);choose('')}):remove(true)}>{confirm?t('Confirm removal','确认移除'):t('Remove playbook','移除重复任务')}</button>}
        </details>
      </>}
      {m.grant&&<div className="pb-run">
        <strong>{m.native?t('Local MCP share','本机 MCP 共享'):t('Simulated MCP share','模拟 MCP 共享')} · {m.grant.run.slice(-6)} · {date(m.grant.expiresAt)}</strong>
        {m.native&&<><p>{t('From the repository with the Python MCP SDK installed, use this client configuration.','在已安装 Python MCP SDK 的仓库目录中使用此配置。')}</p>
          <pre>{JSON.stringify({command:'python',args:['-I','-B','scripts/canvas_status.py','--share',m.grant.path]},null,2)}</pre></>}
        <button disabled={pending||m.busy} onClick={()=>void go(()=>m.revoke())}>{t('Revoke access','撤销权限')}</button>
      </div>}
      {m.git&&<details><summary>{t('Local Git history','本地 Git 历史')}</summary>
        <button disabled={disabled} onClick={()=>void go(async()=>setPast(await m.history()))}>{t('Load revisions','查看版本')}</button>
        {past.length>0&&<select aria-label="Revision" defaultValue="" onChange={e=>{const hash=e.target.value;void go(async()=>inspect(await m.previous(hash)))}}>
          <option value="" disabled>{t('Choose a version','选择版本')}</option>
          {past.map(v=><option key={v.id} value={v.id}>{date(v.at)} · {v.id.slice(0,8)}</option>)}
        </select>}
        {old?.map(book=><button key={book.id} onClick={()=>reuse(book)}>{t('Restore as new · ','恢复为新模板 · ')}{book.goal.slice(0,60)}</button>)}
      </details>}
      {error&&<p role="alert">{zh&&error.startsWith('This schedule already exists')?'已存在相同排期，请直接使用已有的重复任务。':error}</p>}
    </div></section>
  </>
}
