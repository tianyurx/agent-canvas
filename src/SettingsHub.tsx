import { useEffect, useRef, useState } from 'react'
import { ArchiveRestore, ArrowUpRight, Bot, Boxes, Cable, CalendarClock, ChevronRight, FlaskConical,
  FolderKanban, GitBranch, Image, Keyboard, MonitorSmartphone, Palette, Search, Settings2, Sparkles,
  MessageSquare, UserRound, Wand2, X } from 'lucide-react'
import { AlertPreference, type useAgentUpdates } from './AgentUpdates'
import { TaskTitleSettings } from './TaskTitles'
import { LibraryButton } from './AgentLibraryView'
import { autoModel, builtIn, validDefault, type DeviceSettings, type DeviceValues } from './useDeviceSettings'
import type { Workbenches } from './WorkbenchViews'
import type { SetupView } from './AutoSetup'
import catalog from './harnesses.json' with { type:'json' }
import { PushAlerts } from './PushAlerts'
import './settingsHub.css'

// Index capability labels, never prompts, task names, paths or account identifiers.
const entries = [
  ['Personal','general','General',Settings2,'notifications alerts telegram discord bot webhook 推送 电报 quiet badge automatic setup 通用 提醒 通知'],
  ['Personal','accounts','Accounts & usage',UserRound,'account usage quota login profile sign in sync billing tokens api privacy 登录 账户 账号 用量 额度 同步'],
  ['Personal','appearance','Appearance',Palette,'grid contrast canvas background dots subagent titles tasks names 外观 子任务 标题 对比度 网格 背景 画布'],
  ['Personal','keys','Keyboard shortcuts',Keyboard,'keyboard hotkeys find search 键盘 快捷键 搜索'],
  ['Personal','models','Default models',Sparkles,'model reasoning effort auto codex claude ollama muse pi 默认模型 模型 思考 自动'],
  ['Agents & tools','agent','New agent',Bot,'agents connect harness inventory cli library planner 自动规划 创建 智能体 代理'],
  ['Agents & tools','setup','Automatic setup',Cable,'environment tools missing connect check local install 环境 配置 检查 自动设置'],
  ['Agents & tools','extensions','Extensions',Boxes,'mcp servers skills plugins tools 扩展 插件 技能 工具'],
  ['Agents & tools','assistant','Canvas assistant',Wand2,'memory skills repair diagnostics chat privacy insights 助理 助手 记忆 修复 隐私'],
  ['Workspace','projects','Projects',FolderKanban,'tasks main branches goals history 项目 任务 工作区 分支'],
  ['Workspace','artifacts','Artifacts',Image,'website files images links code editor discovery 成果 产物 图片 网站 文件 代码'],
  ['Workspace','git','Git & branches',GitBranch,'github gitlab gitee bitbucket cloud forks history restore 版本 回滚 历史 仓库 分支'],
  ['Workspace','schedules','Schedules',CalendarClock,'playbooks automations cron jobs recurring conflicts 重复任务 排期 调度 自动化 定时'],
  ['Workspace','remote','Remote control',MonitorSmartphone,'phone devices cloud mobile preview 远程 手机 设备'],
  ['More','labs','Experimental',FlaskConical,'agent library skill evolution demo preview 实验 演进'],
  ['More','advanced','Advanced',ArchiveRestore,'device settings git restore history reset defaults 历史 还原 高级 恢复'],
  ['More','feedback','Feedback',MessageSquare,'bug issue report feature request suggestion idea question help support contact security feedback 意见反馈 建议 功能请求 报错 问题 求助 联系 安全 漏洞'],
] as const
type Page = typeof entries[number][1]
export type SettingsSection = Page | 'planner'
export type HubContext = {
  device:DeviceSettings
  updates:ReturnType<typeof useAgentUpdates>
  boards:Workbenches
  artifactWarning:string
  leave:(action:'git'|'remote'|'new'|'edit'|'history'|'artifact'|'home',id?:string)=>void
}
type Destination = (section:SettingsSection)=>void
export function settingsLabel(section:SettingsSection){
  return entries.find(([,id])=>id===section)?.[2]??'Plan a task'
}
const mod = /Macintosh|Mac OS/.test(navigator.userAgent)?'⌘':'Ctrl'
export function SettingsNav({current,disabled,go}:{current:SettingsSection;disabled:boolean;go:Destination}){
  const [query,search]=useState('')
  const input=useRef<HTMLInputElement>(null)
  const nav=useRef<HTMLElement>(null)
  const terms=query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const rows=entries.filter(([group,,title,,aliases])=>terms.every(t=>(group+' '+title+' '+aliases).toLowerCase().includes(t)))
  function open(id:Page){
    if(disabled)return
    search('')
    go(id)
    requestAnimationFrame(()=>nav.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus())
  }
  useEffect(()=>{
    const el=input.current, dialog=el?.closest('dialog')
    if(!el||!dialog)return
    function find(event:KeyboardEvent){
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='f'
        && !event.isComposing&&event.target instanceof Element&&event.target.closest('dialog')===dialog){
        event.preventDefault();el?.focus();el?.select()
      }
    }
    dialog.addEventListener('keydown',find)
    return ()=>dialog.removeEventListener('keydown',find)
  },[])
  useEffect(()=>{
    if(!query)nav.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'})
  },[current,query])
  return <aside className="hub-rail">
    <div className="hub-find">
      <Search size={15} aria-hidden/>
      <input ref={input} type="search" aria-label="Search settings" placeholder="Search settings" value={query}
        autoComplete="off" maxLength={80} onChange={e=>search(e.target.value)}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return
          if(e.key==='Enter'){e.preventDefault();if(terms.length&&rows.length)open(rows[0][1])}
          if(e.key==='Escape'&&query){e.preventDefault();search('')}
          if(e.key==='ArrowDown'){e.preventDefault();nav.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus()}
        }}/>
      {query?<button type="button" aria-label="Clear settings search" onClick={()=>{search('');input.current?.focus()}}><X size={14}/></button>:<kbd>{mod} F</kbd>}
    </div>
    <nav ref={nav} className="runtime-nav" aria-label="Connection settings">
      {rows.map(([group,id,title,Icon],i)=><div key={id}>
        {rows[i-1]?.[0]!==group&&<div className="hub-group">{group}</div>}
        <button type="button" id={id+'-tab'} aria-label={title} aria-pressed={current===id||current==='planner'&&id==='agent'}
          disabled={disabled} onClick={()=>open(id)}>
          <Icon size={16} aria-hidden/><span>{title}</span>{id==='extensions'&&<small>MCP</small>}
        </button>
      </div>)}
      {!rows.length&&<p role="status">No matching settings</p>}
    </nav>
  </aside>
}

const supported=catalog.filter(h=>h.supported&&h.model!=='default')
function describe(model?:string){return model===autoModel?'Auto-select':model||'Canvas default'}
function DeviceNotice({device:d}:{device:DeviceSettings}){
  return d.error?<p className="runtime-error" role="alert">{d.error} <button type="button" className="toolbar-button" disabled={d.busy} onClick={d.reload}>Reload settings</button></p>:
    <p className="hub-foot">{d.persistent?'Saved in local Git on this Mac. Review or restore in Advanced.':'This window only. Changes reset when you reload.'}</p>
}
function ModelDefaults({device:d,initial}:{device:DeviceSettings;initial:string}){
  const [id,pick]=useState(supported.some(h=>h.id===initial)?initial:'codex')
  const saved=d.values.models[id]??''
  const [draft,edit]=useState(saved)
  const [message,note]=useState('')
  useEffect(()=>{edit(saved)},[saved,id])
  const auto=id==='claude'||id==='codex'
  const valid=!draft || (draft===autoModel?auto:validDefault(draft))
  return <>
    <p>Choose a starting model for each client in <strong>New agent</strong>. Existing drafts, planned tasks and active agents keep their own choices.</p>
    <div className="hub-models">{supported.map(h=><button type="button" key={h.id} aria-pressed={h.id===id}
      disabled={d.busy} onClick={()=>{pick(h.id);note('')}}><span>{h.name}</span><small>{describe(d.values.models[h.id])}</small></button>)}</div>
    <fieldset disabled={d.busy||!!d.error}>
      <legend>{supported.find(h=>h.id===id)?.name}</legend>
      {auto&&<label className="hub-toggle"><input type="checkbox" checked={draft===autoModel} onChange={e=>{edit(e.target.checked?autoModel:'');note('')}}/>Auto-select model and effort</label>}
      {draft!==autoModel&&<label className="runtime-label">Default model ID
        <input value={draft} spellCheck={false} autoComplete="off" aria-invalid={!valid} maxLength={128}
          placeholder={id==='ollama'?'Installed model tag':'Leave blank for Canvas default'}
          onChange={e=>{edit(e.target.value);note('')}} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}/>
      </label>}
      {!valid&&<p role="alert" className="runtime-error">Enter a valid model ID only. Never enter a key or URL.</p>}
      <p>Use a model ID supported by your account. Availability and pricing depend on the client. Use model names only, never credentials. Saving does not start a turn or authorize spending.</p>
      <div className="hub-actions"><button type="button" className="handoff-button" disabled={!valid||draft===saved} onClick={async()=>{
        const models={...d.values.models}
        if(draft)models[id]=draft
        else delete models[id]
        if(await d.save({...d.values,models}))note('Saved. Reselect the harness or reopen Settings to use it.')
      }}>Save default</button>
      <button type="button" className="toolbar-button" disabled={!draft} onClick={()=>{edit('');note('')}}>Clear field</button></div>
      {message&&<p role="status">{message}</p>}
    </fieldset>
    <p>Other clients choose their own model. Adjust reasoning effort for a new agent under Account when supported.</p>
    <DeviceNotice device={d}/>
  </>
}

function History({device:d}:{device:DeviceSettings}){
  const [id,select]=useState('')
  const [next,show]=useState<DeviceValues|null>(null)
  const [message,note]=useState('')
  const entries=d.versions.slice(1)
  const changes=next?[
    ['Show grid',!d.values.hideGrid,!next.hideGrid],['Higher contrast',d.values.highContrast,next.highContrast],
    ...supported.map(h=>[h.name,describe(d.values.models[h.id]),describe(next.models[h.id])])
  ].filter(([,a,b])=>a!==b):[]
  useEffect(()=>{
    let live=true
    if(id==='reset')show(builtIn)
    else if(id)void d.inspect(id).then(v=>{if(live)show(v)}).catch(()=>{if(live)note('Cannot verify this version. Reload and check local history.')})
    return ()=>{live=false}
  },[id])
  return <>
    <h3>Appearance & model history</h3>
    {d.persistent&&!d.error&&<button type="button" className="toolbar-button" disabled={d.busy} onClick={()=>{
      select('');show(null);note('');d.reload()
    }}>Reload local history</button>}
    <p>Compare a saved version or restore the original defaults. Accounts, permissions, tasks and running agents stay unchanged.</p>
    <label className="runtime-label">Compare with
      <select disabled={d.busy||!!d.error} value={id} onChange={e=>{select(e.target.value);show(null);note('')}}>
        <option value="">Choose a version</option>
        <option value="reset">Built-in defaults</option>
        {entries.map(v=><option key={v.id} value={v.id}>{new Date(v.at).toLocaleString()} · {v.id.slice(0,10)}</option>)}
      </select>
    </label>
    {next&&(changes.length?<>{changes.map(([key,a,b])=><div className="hub-row" key={String(key)}><strong>{key}</strong><span>{String(a)} → {String(b)}</span></div>)}
      <button type="button" disabled={d.busy||!!d.error} className="handoff-button" onClick={async()=>{
        if(await d.save(next,id==='reset'?null:id)){select('');show(null);note('Restored as a new version.')}
      }}>Confirm restore</button></>:<p>No differences.</p>)}
    {message&&<p role="status">{message}</p>}
    <DeviceNotice device={d}/>
  </>
}

export function HubPane({section,hub,setup,go,harness,preview}:{section:SettingsSection;hub:HubContext;setup:SetupView;go:Destination;harness:string;preview:boolean}){
  const {device:d,updates,boards,leave}=hub
  const link=(title:string,detail:string,action:()=>void,disabled=false)=><button type="button" className="hub-link" disabled={disabled} onClick={action}>
    <span><strong>{title}</strong><small>{detail}</small></span><ChevronRight size={16}/></button>
  return <div className="runtime-dialog-content hub-pane">
    {section==='general'&&<>
      <h3>On this device</h3>
      {link('Automatic checks',setup.enabled?'On · review clients, models and missing tools':'Off · review before enabling',()=>go('setup'))}
      {link('Account & privacy','Sign in, review usage or manage optional sharing',()=>go('accounts'))}
      {link('Feedback','Suggest a feature, report a bug or ask for help',()=>go('feedback'))}
      <h3>Managed agent notifications</h3>
      <AlertPreference updates={updates}/>
      <PushAlerts push={updates.push}/>
    </>}
    {section==='models'&&<ModelDefaults device={d} initial={harness}/>}
    {section==='appearance'&&<>
      <h3>Canvas appearance</h3>
      <p>Make relationships easier to follow. Changing the view keeps all node positions and links.</p>
      <div className="hub-sample" aria-hidden><span>Workspace</span><i/><span>Agent</span><i/><span>Artifact</span></div>
      {([['hideGrid','Show dot grid'],['highContrast','Higher contrast']] as const).map(([k,label])=>
        <label key={k} className="hub-row">{label}<input type="checkbox" disabled={d.busy||!!d.error}
          checked={k==='hideGrid'?!d.values[k]:d.values[k]} onChange={()=>void d.save({...d.values,[k]:!d.values[k]})}/></label>)}
      <DeviceNotice device={d}/>
      <TaskTitleSettings/>
    </>}
    {section==='keys'&&<>
      <h3>Keyboard shortcuts</h3>
      {[[mod+' ,','Open settings'],[mod+' F','Search settings in this window'],[mod+' K','Search workspaces or sessions'],[mod+' B','Toggle workspace sidebar outside text fields'],['Esc','Clear a search or close a dialog'],['Tab','Move to the next control'],['Shift Tab','Move to the previous control'],['← →','Resize the focused details divider'],['Home / End','Use the minimum or maximum details width'],['Enter','Reset the focused divider']].map(([key,label])=><div className="hub-row" key={key}>{label}<kbd>{key}</kbd></div>)}
    </>}
    {section==='projects'&&<>
      <h3>Task projects</h3>
      {link('Task home','Review goals, deliverables and next steps',()=>leave('home'))}
      {link('Create a project','Start with a goal and choose branches later',()=>leave('new'),!!boards.issue)}
      {boards.issue&&<p role="alert">{boards.issue}</p>}
      {boards.tasks.map(t=><div className="hub-row" key={t.id}><div><strong>{t.name}</strong><small>{t.done?'Complete':'Open'} · {t.refs.length} branch links</small></div>
        <div className="hub-actions"><button type="button" className="toolbar-button" disabled={!!boards.issue} onClick={()=>leave('edit',t.id)}>Edit</button>
          {boards.supportsHistory&&<button type="button" className="toolbar-button" onClick={()=>leave('history',t.id)}>History</button>}</div></div>)}
    </>}
    {section==='artifacts'&&<>
      <h3>Websites, images and code</h3>
      <p>{setup.artifacts} artifacts on this device. Link one shared output to multiple agents or a task.</p>
      <label className="hub-row">Discover artifact links in local sessions<input type="checkbox" checked={setup.discovery} disabled={!setup.available} onChange={setup.toggleArtifacts}/></label>
      {!setup.available&&<p>Discovery is unavailable on this device.</p>}
      {hub.artifactWarning&&<p role="status">{hub.artifactWarning}</p>}
      <p>Discovery looks for supported output paths and URLs. Opening a website can contact its host. Saved links remain when discovery is off.</p>
      {link('Link a website or file','Review the address and choose linked agents',()=>leave('artifact'))}
    </>}
    {section==='git'&&<>
      <h3>Branches and recovery</h3>
      {link('Cloud branches',preview?'Explore sample branches and pull requests':'Review repositories, branch links and pull requests',()=>leave('git'))}
      {link('Project history','View task revisions and edit linked branches',()=>go('projects'))}
      {link('Device history','Compare model defaults and appearance',()=>go('advanced'))}
      <p>For supported code, skill and memory changes, open history on the individual file. Publishing and merging stay separate from viewing a branch.</p>
    </>}
    {section==='schedules'&&<>
      <h3>Scheduled work</h3>
      {link('Review schedules','Check local and agent schedules together. Preview conflicts and review changes before applying.',setup.schedules)}
    </>}
    {section==='remote'&&<>
      <h3>Remote control · Preview</h3>
      <p>{preview?'This demo uses sample devices and simulated receipts.':'Review available devices and the destination before submitting a task. Live execution requires a configured service and authorized device.'}</p>
      {link('Open remote tasks','Start with an empty draft. No task will be sent.',()=>leave('remote'))}
      {link('Canvas account','Review sign-in and sync preferences',()=>go('accounts'))}
    </>}
    {section==='labs'&&<>
      <h3>Agent Library</h3><p>Try worker reuse and skill review with sample data. No agents start and no files change.</p>
      <LibraryButton/>
      {link('Remote control preview','Review device assignment and its limits',()=>go('remote'))}
    </>}
    {section==='advanced'&&<History device={d}/>}
    {preview&&<p className="hub-preview"><ArrowUpRight size={13}/> Demo session · No live account or system changes</p>}
  </div>
}
