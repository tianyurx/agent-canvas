import {useLayoutEffect,useRef,useState} from 'react'
import {ArrowRight,ChevronLeft,GitBranch,Layers3,Network,Undo2,X} from 'lucide-react'
import {agentKey} from './nodes'
import {groupName,initialChoice,type Lane,type Review} from './workstreamReview'
import type {Workstreams} from './useWorkstreams'
import './workstreams.css'

const local=(zh:boolean)=>(en:string,cn:string)=>zh?cn:en
const single=(n:number,singular:string,plural=singular+'s')=>n+' '+(n===1?singular:plural)
function advice(g:Lane,zh:boolean){
  const l=local(zh)
  const notes=[]
  if(g.cycles)notes.push(l('Check '+single(g.cycles,'recorded wait cycle')+' before assigning more work. Past waits may have cleared.',
    '发现 '+g.cycles+' 组历史循环等待。先核实是否已经解除，再安排新任务。'))
  else if(g.waiting || g.waits)notes.push(l(g.waiting+' waiting now · '+single(g.waits,'recorded wait link')+'. Check the latest replies first.',
    '当前 '+g.waiting+' 个等待中，记录中有 '+g.waits+' 条等待连线。先核对最新回复。'))
  if(g.hub>=2)notes.push(l('One thread connects to '+g.hub+' others. Collect updates together to reduce repeated requests.',
    '有一个主线程连接了另外 '+g.hub+' 个。建议汇总进度，减少来回询问。'))
  if(g.fanout>=4)notes.push(l('One parent has '+g.fanout+' children. Review in batches before assigning more.',
    '同一个母 Agent 有 '+g.fanout+' 个子 Agent。建议分批验收后再派工。'))
  if(g.shared)notes.push(l('Check ownership of '+single(g.shared,'shared artifact')+' before parallel edits.',
    '有 '+g.shared+' 个共享产物。并行修改前先明确各自负责的部分。'))
  if(!notes.length)notes.push(g.kind==='team'?l('Review replies together before dispatching the next step.','先集中核对回复，再安排下一步。'):
    l('Keep independent threads separate. Open one branch at a time.','这些线程没有明确的协作记录，可按分支分别查看。'))
  return notes
}

export function WorkstreamReview({model,zh,back,done,busy}:{model:Workstreams;zh:boolean;back:()=>void;done:()=>void;busy:boolean}){
  const l=local(zh)
  const [review,setReview]=useState<Review>(model.plan)
  const [save,setSave]=useState(true)
  const [sending,send]=useState(false)
  const [error,fail]=useState('')
  const alive=useRef(false)
  useLayoutEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
  const stale=review.revision!==model.plan.revision
  const unavailable=!!review.issue || review.threads<2
  const blocked=busy || sending
  const first=review.groups[0]
  const useTasks=save && review.tasks.length>0
  async function apply(){
    if(blocked||unavailable||stale)return
    send(true)
    fail('')
    const problem=await model.apply(review,useTasks,zh,()=>alive.current)
    if(!alive.current)return
    if(problem){fail(problem);send(false)}
    else done()
  }
  return <aside className="stream-review" aria-label="Workstream review">
    <div className="stream-head">
      <button type="button" disabled={sending} onClick={back}><ChevronLeft size={14}/>{l('Back','返回')}</button>
      <span>{l('Current scope · Local only','当前范围 · 仅限本机')}</span>
    </div>
    <div className="stream-body" key={review.revision}>
      <h2>{l('Organize threads','整理协作架构')}</h2>
      {unavailable?<p>{review.issue==='limit'?l('Too many records for one review. Choose a workspace or narrow the search.','记录过多，请先选工作区或缩小搜索范围。'):
        review.issue?l('Conflicting identities. Refresh the source before grouping.','会话身份有冲突，请先刷新数据源。'):
        l('Fewer than two current threads. No grouping needed.','当前范围内不足两个有效线程，无需分组。')}</p>:<>
        <div className="stream-total"><b>{review.threads}</b>{l('threads','个线程')}<ArrowRight size={16}/>
          <b>{review.groups.length}</b>{l(review.groups.length===1?'group':'groups','组')}</div>
        <p>{l('Start with '+groupName(first,0,false)+' · '+single(first.ids.length-first.folded.size,'thread')+
          ' in focus. Show all anytime. Archived threads stay outside the plan.',
          '先聚焦「'+groupName(first,0,true)+'」中的 '+(first.ids.length-first.folded.size)+' 个线程。可随时显示全部。归档记录不参与分组。')}</p>
        {review.groups.map((g,i)=><section key={i} className="stream-card">
          <h3>{g.kind==='team'?<Network size={15}/>:<Layers3 size={15}/>}{groupName(g,i,zh)}
            <small>{l(single(g.ids.length,'thread'),g.ids.length+' 个线程')}</small></h3>
          {g.coordinator&&<p>{l('Suggested contact','建议汇总人')} · <strong>{g.coordinator.title || g.coordinator.provider}</strong></p>}
          {g.ties>0&&<p>{l(single(g.ties,'connected pair')+' across '+single(g.roots,'parent thread'),
            g.roots+' 个主线程中有 '+g.ties+' 对存在协作记录')}</p>}
          {advice(g,zh).map(note=><p key={note} className="stream-note">{note}</p>)}
          {g.waitsList.length>0&&<details>
            <summary>{l('Recorded waits','历史等待方向')} · {g.waits}</summary>
            {g.waitsList.slice(0,30).map(({from,to},index)=><div className="stream-person" key={index}>
              {from.title||from.provider} → {to.title||to.provider}
            </div>)}
            {g.waits>30 && <p>{l('First 30 shown. See Interactions for more.','仅列出前 30 条，其余可在交互记录中查看。')}</p>}
          </details>}
          <details>
            <summary>{l('View members · '+g.folded.size+' completed subtasks folded','查看成员 · 折叠 '+g.folded.size+' 个已完成的子任务')}</summary>
            {g.members.map(a=><div className="stream-person" key={a.id}>
              <strong>{a.title || a.provider}</strong>
              <span>{review.spaces.get(a.space)?.name} · {a.provider} · {a.status}{g.folded.has(a.id)?l(' · folded',' · 折叠'):''}</span>
            </div>)}
          </details>
        </section>)}

        {review.tasks.length>0 && <div className="stream-save">

          <p>{l('Each task includes all workspaces on its listed branches, including future checkouts. Existing tasks stay unchanged.',
            '每个主任务包含所列分支的全部工作区，包括今后检出的工作区。已有主任务保持不变。')}</p>
          {review.tasks.map(task=><details key={task.name} open>
            <summary><GitBranch size={12}/> {task.name} · {groupName(review.groups[task.group],task.group,zh)} · {l(single(task.members,'workspace'),task.members+' 个工作区')}</summary>
            {task.refs.map(r=><code key={JSON.stringify(r)}>{r.repository} / {r.branch}</code>)}
          </details>)}
        </div>}
        <p>{l('Groups use parent links, received messages, recorded waits and submitted transfers. A shared file alone cannot prove collaboration.',
          '分组依据为父子关系、收到的消息、等待和已投递的交接。只共享文件不会被认定为协作。')}</p>
      </>}
    </div>
    <footer className="stream-footer">
      {review.tasks.length>0 && !unavailable && !stale && <label><input type="checkbox" checked={save} onChange={e=>setSave(e.target.checked)} disabled={blocked||stale}/>
            {model.preview?l('Simulate main tasks','模拟建立主任务'):l('Save main tasks on this device','在本机保存主任务')}</label>}
      {stale?<p role="alert">{l('Activity changed. Review again before applying.','协作状态已变化，请重新查看。')}</p>:
       error?<p role="alert">{error}</p>:!unavailable&&<p>{l('Group this window only. Saved tasks use private Mac Git history. Project repositories stay unchanged.',
         '分组仅在当前窗口生效。Mac 会为保存的任务记录本地 Git 历史，不改项目仓库。')}</p>}
      {stale?<button disabled={blocked} onClick={()=>{setReview(model.plan);fail('')}}>{l('Review changes','重新查看方案')}</button>:
        !unavailable&&<button className="stream-apply" type="button" disabled={blocked} onClick={()=>void apply()}>
          {sending?l('Verifying…','核对中…'):!useTasks?l('Apply grouping','应用分组'):
            model.preview?l('Apply · simulate '+single(review.tasks.length,'task'),'应用并模拟 '+review.tasks.length+' 个主任务'):
            l('Apply · save '+single(review.tasks.length,'task'),'应用并保存 '+review.tasks.length+' 个主任务')}
        </button>}
    </footer>
  </aside>
}

export function StreamBar({model,open,visit}:{model:Workstreams;open:()=>void;visit:(key:string)=>void}){
  const {applied,group,choice,plan,focused}=model
  if(!applied)return null
  const zh=applied.zh,l=local(zh)
  return <section className="stream-bar" aria-label="Workstreams">
    <div>
      <Network size={15}/>
      {model.stale?<button onClick={open}>{l('Threads changed · Review','线程有变化 · 重新查看')}</button>:<>
        <select aria-label="Focus group" value={choice?.group??''} onChange={e=>model.choose(e.target.value===''?null:initialChoice(+e.target.value))}>
          <option value="">{l('Show all','显示全部')}</option>
          {plan.groups.map((g,i)=><option key={i} value={i}>{groupName(g,i,zh)} · {g.ids.length}</option>)}
        </select>
        {group && choice && group.rootsList.length>1&&<select aria-label="Focus thread" value={choice.root??''}
          onChange={e=>model.choose({...choice,root:e.target.value || undefined})}>
          <option value="">{l('All branches','全部线程')}</option>
          {group.rootsList.map(a=><option key={a.id} value={a.id}>{plan.spaces.get(a.space)?.name} · {a.title || a.provider}</option>)}
        </select>}
        {group && choice && group.folded.size>0&&<button aria-pressed={choice.all}
          onClick={()=>model.choose({...choice,all:!choice.all})}>{choice.all?l('Fold done','折叠已完成'):l('Show done','展开已完成')}</button>}
        {focused && <button onClick={()=>model.choose(null)}>{l('Show all','显示全部')} · {focused.size}/{plan.threads}</button>}
        {group?.coordinator && focused?.has(group.coordinator.id) && <button title={group.coordinator.title}
          onClick={()=>visit(agentKey(group.coordinator!.id))}>{l('Open contact','查看汇总人')}</button>}
      </>}
      <span className="stream-spacer"/>
      {applied.created.length>0&&<span>{l(single(applied.created.length,'task'),applied.created.length+' 个主任务')}</span>}
      <button aria-label="Undo organization" title={l('Undo grouping and new main tasks','撤销分组和新建的主任务')} onClick={model.undo}>
        <Undo2 size={13}/>{l('Undo','撤销')}</button>
      <button aria-label="Close workstreams" title={l('Keep tasks and exit groups','保留主任务并退出分组')} onClick={model.dismiss}><X size={14}/></button>
    </div>
    {model.problem&&<p role="alert">{model.problem}</p>}
  </section>
}
