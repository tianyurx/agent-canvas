import type { ProjectNext } from './projectNext'
import { useMemo, useState } from 'react'
import { ArrowUpRight, Bot, CheckCircle2, Circle, Files, GitBranch, History, LayoutTemplate, Link2, Plus, Search, Target, Users, Workflow } from 'lucide-react'
import type { Workbenches } from './WorkbenchViews'
import type { Artifact } from './artifacts'
import type { Agent } from './types'
import type { Task } from './workbenches'
import { useLanguage } from './teamLanguage'
import { RemovedTasks } from './TaskHistory'
import './taskProjects.css'

type Props = { model: Workbenches; bookmarks: Artifact[] }

export function TemplateShortcut({open}:{open:()=>void}){
  const l=useLanguage()
  return <button type="button" className="toolbar-button template-shortcut" aria-haspopup="dialog" onClick={open}>
    <LayoutTemplate size={16} aria-hidden="true"/>{l('Team templates','团队模板')}
  </button>
}

// The same door as the toolbar icon, with its name: the site and a chat both say "workflow".
export function WorkflowShortcut({open}:{open:()=>void}){
  const l=useLanguage()
  return <button type="button" className="toolbar-button template-shortcut workflow-shortcut" aria-haspopup="dialog" onClick={open}>
    <Workflow size={16} aria-hidden="true"/>{l('Workflows','工作流')}
  </button>
}

export function TaskHome({ model, bookmarks, agents, open, chat, projects, plan, templates, workflows }: Props & {
  workflows:()=>void
  templates:()=>void
  projects:ProjectNext[]; plan:(id:string)=>void
  agents: Agent[]; open: (task: Task) => void; chat: () => void
}) {
  const l=useLanguage()
  const suggestion=projects.find(p=>p.awaitingShare)??projects.find(p=>p.assignable)??projects.find(p=>p.category!=='done')
  const [search, setSearch] = useState('')
  const [removed, showRemoved] = useState(false)
  const [filter, setFilter] = useState<'All' | 'Open' | 'Waiting' | 'Complete'>('All')
  const tasks = useMemo(() => {
    const files = new Map(bookmarks.map(b => [b.id, b]))
    const bySpace = new Map<string, { count: number; waiting: number; working: number }>()
    for (const agent of agents) {
      const counts = bySpace.get(agent.space) ?? { count: 0, waiting: 0, working: 0 }
      counts.count++
      if (agent.status === 'working' || agent.status === 'waiting') counts[agent.status]++
      bySpace.set(agent.space, counts)
    }
    const byId=new Map(agents.map(agent=>[agent.id,agent]))
    return model.tasks.map(task => {
      const board = model.boards.get(task.id)!
      const members = { count: 0, waiting: 0, working: 0 }
      const main=byId.get(model.mainAgents.get(task.id)??'')
      if(main&&!board.members.has(main.space)){
        members.count++
        if(main.status==='working'||main.status==='waiting')members[main.status]++
      }
      for (const space of board.members) {
        const counts = bySpace.get(space)
        if (!counts) continue
        members.count += counts.count
        members.working += counts.working
        members.waiting += counts.waiting
      }
      const outputs = (task.outputs ?? []).map(id => files.get(id))
      const fields = [task.name, task.goal, ...task.refs.map(r => r.branch), ...outputs.map(b => b?.name)]
        .map(value => value?.toLowerCase())
      return { task, board, members, outputs, fields }
    }).sort((a,b) => Number(!!a.task.done)-Number(!!b.task.done))
  }, [model.tasks, model.boards, model.mainAgents, agents, bookmarks])
  const term = search.trim().toLowerCase()
  const matching = tasks.filter(row => !term || row.fields.some(field => field?.includes(term)))
  const groups = {
    All: matching,
    Open: matching.filter(row => !row.task.done),
    Waiting: matching.filter(row => !row.task.done && row.members.waiting > 0),
    Complete: matching.filter(row => row.task.done),
  }
  const rows = groups[filter]
  return <section className="task-home" aria-label="Task overview">
    <header><h1>Tasks</h1>
      {model.supportsHistory && <button className="toolbar-button" disabled={!!model.issue} onClick={() => showRemoved(true)}>
        <History size={14}/>Recently removed
      </button>}
      <button className="toolbar-button" onClick={chat}>Ask Canvas</button>
      <TemplateShortcut open={templates}/>
      <button type="button" className="toolbar-button" aria-haspopup="dialog" onClick={workflows}><Workflow size={15} aria-hidden="true"/>{l('Workflows','工作流')}</button>
      <button className="toolbar-button artifact-primary" disabled={!!model.issue} onClick={() => model.configure()}>
        <Plus size={15}/>New task
      </button>
    </header>
    {removed && <RemovedTasks model={model} bookmarks={bookmarks} open={open} close={() => showRemoved(false)}/>}
    {model.issue ? <p role="alert">{model.issue}</p> : !model.tasks.length ?
      <div className="task-intro">
        <Target size={28}/><h2>What do you want to deliver?</h2>
        <p>Start with a goal. Add branches, files or websites as the work takes shape.</p>
        <button className="toolbar-button" onClick={chat}>Describe a project in Canvas chat <ArrowUpRight size={14}/></button>
        {Array.from(model.boards.values()).filter(b => b.kind==='repository' && b.refs.length).slice(0,4).map(b=>
          <button key={b.id} className="toolbar-button" onClick={()=>model.configure(b)}>
            <GitBranch size={14}/>Use branches from {b.name}
          </button>)}
      </div> :
      <>
        {suggestion && <button className="task-recommend" onClick={()=>plan(suggestion.task.id)}>
          <Target size={18}/><span><strong>{suggestion.title} · {suggestion.task.name}</strong>
          <small>{projects.filter(p=>p.assignable).length} ready · {suggestion.reason}</small></span>
          <b>Next up</b><ArrowUpRight size={16}/></button>}
        <div className="task-controls">
          <div role="group" aria-label="Task status">{(['All','Open','Waiting','Complete'] as const).map(state =>
            <button key={state} aria-pressed={filter===state} aria-label={state}
              title={state==='Waiting' ? 'Open tasks with a waiting agent' : undefined}
              onClick={()=>setFilter(state)}>{state}<span>{groups[state].length}</span></button>)}</div>
          <label><Search size={14}/><input type="search" aria-label="Find tasks" placeholder="Tasks or deliverables"
            value={search} onChange={e=>setSearch(e.target.value)}/></label>
        </div>
        {!rows.length && <div className="task-no-results" role="status">
          <p>No matching tasks</p>
          <button className="toolbar-button" onClick={() => {setSearch(''); setFilter('All')}}>Clear task filters</button>
        </div>}
        <div className="task-grid">{rows.map(({task,board,members,outputs})=>{
          const { working, waiting } = members
          const missing=outputs.filter(o=>!o).length
          return <button key={task.id} className="task-card" onClick={()=>open(task)} aria-label={'Open task '+task.name}>
            <span className="task-state" data-done={!!task.done}>
              {task.done ? <CheckCircle2 size={14}/> : <Circle size={12}/>}{task.done?'Complete':'Open'}
              {working>0 && <span className="task-working">{working} working</span>}
              {waiting>0 && <span className="task-waiting">{waiting} waiting</span>}
              <ArrowUpRight size={16}/>
            </span>
            <strong>{task.name}</strong>
            <span className="task-brief">{task.goal || 'No goal yet'}</span>
            <span className="task-files"><Files size={14}/> {outputs.length} {outputs.length===1?'deliverable':'deliverables'}</span>
            {!!outputs.length && <span className="task-filenames">{outputs.map(o=>o?.name).filter(Boolean).join(' · ')}</span>}
            <span className="task-stats"><GitBranch size={13}/>{task.refs.length} {task.refs.length===1?'branch':'branches'}
              <Users size={13}/>{members.count} {members.count===1?'agent':'agents'}</span>
            {!!(missing+board.missing) && <small>{missing+board.missing} unavailable links</small>}
          </button>
        })}</div>
      </>}
  </section>
}

export function ProjectStrip({ model, bookmarks, task, link, visit, home, plan, repeat, chat }: Props & {
  chat:()=>void
  plan:()=>void
  repeat:()=>void; task: Task; link: () => void; visit: (id: string) => void; home: () => void
}) {
  const files = new Map(bookmarks.map(b => [b.id, b]))
  return <section className="project-strip" aria-label="Task goal and deliverables">
    <div>
      <button onClick={home} title="Back to all tasks"><Target size={14}/>Tasks</button>
      <span className="project-goal" title={task.goal}>{task.goal || 'No goal yet'}</span>
      {(!task.done||model.mainAgents.has(task.id))&&<button className="main-agent-open" onClick={chat}><Bot size={14}/>
        {model.mainAgents.has(task.id)?'Continue chat':'Main agent'}</button>}
      {task.done&&<button onClick={repeat}>Repeat task</button>}
      {!task.done&&<button onClick={plan} aria-label="Plan subtasks">Plan subtasks</button>}
      {model.supportsHistory && <button onClick={()=>model.history(task.id)} aria-label="Task history"><History size={14}/>History</button>}
    </div>
    <div className="project-outputs">
      <button onClick={link} disabled={(task.outputs?.length ?? 0)>=100 || !!model.issue}><Plus size={14}/>Add deliverable</button>
      {task.outputs?.map(id=>{
        const file=files.get(id)
        return file ? <button key={id} title={file.address} onClick={()=>visit(id)}><Link2 size={13}/><span>{file.name}</span></button>
          : <span key={id} className="task-missing">Unavailable · {id.slice(-6)}</span>
      })}
    </div>
  </section>
}

export function ProjectChat({model,task,bookmarks,zh,open,close,visit}:Props & {
  task?:Task; zh:boolean; open:(t:Task)=>void; close:()=>void; visit:(id:string)=>void
}) {
  const files = new Map(bookmarks.map(b=>[b.id,b]))
  const label = (en:string,cn:string)=>zh ? cn : en
  return <section className="chat-results chat-project" aria-label="Task context">
    <div className="chat-context">
      <div className="chat-title"><Target size={18}/><h2>{task?.name || label('Your tasks','我的任务')}</h2></div>
      <p>{task ? task.goal || label('No goal yet','尚未设置目标') :
        label('Open a project or describe a new one in chat.','打开一个项目，或者在对话里描述新任务。')}</p>
    </div>
    <div className="chat-list">
      {task ? <>
        <button className="chat-group" onClick={()=>{close();model.configure(model.boards.get(task.id))}}>
          <GitBranch size={16}/><div>{label('Edit goal and branches','编辑目标和分支')}</div><ArrowUpRight size={14}/>
        </button>
        {model.supportsHistory && <button className="chat-group" onClick={()=>{close();model.history(task.id)}}>
          <History size={16}/><div>{label('Task history','任务历史')}</div><ArrowUpRight size={14}/>
        </button>}
        <h3>{label('Deliverables','交付物')} · {task.outputs?.length ?? 0}</h3>
        {task.outputs?.map(id=><button className="chat-group" key={id} disabled={!files.has(id)}
          onClick={()=>{close();visit(id)}}><Files size={16}/><div>{files.get(id)?.name || label('Unavailable','不可用')}</div><ArrowUpRight size={14}/></button>)}
      </> : model.tasks.map(t=><button className="chat-group" key={t.id} onClick={()=>{close();open(t)}}>
        {t.done?<CheckCircle2 size={15}/>:<Circle size={13}/>}<div>{t.name}</div><ArrowUpRight size={14}/>
      </button>)}
    </div>
  </section>
}
