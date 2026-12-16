import {useState} from 'react'
import {Background,MarkerType,Position,ReactFlow,type Node} from '@xyflow/react'
import {addMember,assignments,compileTeam,describe,visibleTeam,type Person} from './teamGraph'
import type {TeamDocument} from './teamDocument'
import type {Candidate} from './chatTeam'

export function TeamTree({draft,docs,zh,edit}:{draft:Candidate;docs:TeamDocument[];zh:boolean;edit:(p:Person[])=>void}){
  const l=(a:string,b:string)=>zh?b:a
  const rows=draft.people,graph=compileTeam(rows)
  const [fold,setFold]=useState(new Set<string>()),[selected,choose]=useState(''),[order,sequence]=useState(false)
  const [job,assign]=useState('analysis')
  const [positions,move]=useState<Record<string,{x:number;y:number}>>({})
  const [pending,set]=useState<{reason:string;people:Person[]}>()
  const active=rows.find(r=>r.id===selected)??rows[0]
  const part=(p:Person)=>describe(p,docs,zh,draft.parts)
  const detail=part(active)
  const visible=visibleTeam(rows,fold)
  const centers=new Map<string,number>()
  let top=0
  const layout=(id:string):number=>{
    const children=visible.filter(r=>r.p.owner===id).map(x=>layout(x.p.id))
    const mid=children.length?(children[0]+children.at(-1)!)/2:top++
    centers.set(id,mid);return mid
  }
  visible.filter(x=>!x.p.owner).forEach(x=>layout(x.p.id))
  const nodes:Node[]=visible.map(({p,members})=>{
    const depth=graph.depth.get(p.id)!
    const row=centers.get(p.id)??0
    return {id:p.id,position:positions[p.id]??{x:(depth-1)*212,y:row*76},sourcePosition:Position.Right,targetPosition:Position.Left,
      className:p===active?'team-current':'',data:{label:<span>{p.id} · {part(p).title}{members.length>1?' ×'+members.length:''}</span>}}
  })
  const edges=visible.flatMap(({p,links})=>[
    ...(p.owner?[{id:'owner.'+p.id,source:p.owner,target:p.id,style:{stroke:'#9887de',strokeWidth:2}}]:[]),
    ...links.filter(x=>x.anchor!==p.id).map(x=>({id:x.from+'.'+x.to,source:x.anchor,target:p.id,
      markerEnd:{type:MarkerType.ArrowClosed,color:'#4fcebe'},style:{stroke:'#4fcebe',strokeDasharray:'6 4',strokeWidth:2}}))
  ])
  function focus(id:string){
    choose(id);set(undefined)
    setFold(old=>{
      const next=new Set(old)
      let p=rows.find(x=>x.id===id)
      while(p?.owner){next.delete(p.owner);p=rows.find(x=>x.id===p?.owner)}
      return next
    })
  }
  const replace=(patch:Partial<Person>)=>rows.map(p=>p===active?{...p,...patch}:p)
  const heading=l('Reports to','直属负责人')
  const lineage=[active]
  while(lineage[0].owner)lineage.unshift(rows.find(x=>x.id===lineage[0].owner)!)
  function changeOwner(owner:string){
    set({reason:heading+' · '+active.id+' → '+(owner||l('Root','顶层')),
      people:replace({owner,group:rows.some(p=>p!==active&&p.group===active.group)?active.id:active.group})
        .map(p=>p!==active&&p.id!==active.id&&p.group===active.id?{...p,group:rows.find(r=>r!==active&&r.group===active.id)!.id}:p)})
  }
  return <>
    <div className="ct-line"><b>{rows.length} {l(rows.length===1?'agent':'agents','人')} · {graph.levels} {l(graph.levels===1?'level':'levels','层')} · {graph.waits} {l(graph.waits===1?'wait':'waits','条等待')}</b>
      <span>{graph.steps.length} {l(graph.steps.length===1?'planned call · max 2 at once':'planned calls · max 2 at once','次计划调用 · 同时最多 2 路')}</span></div>
    <div className="ct-line"><button aria-pressed={!order} onClick={()=>sequence(false)}>{l('Team','团队')}</button>
      <button aria-pressed={order} onClick={()=>sequence(true)}>{l('Execution order','执行顺序')}</button>
      {!order&&<small>{l('Solid · owner   ┄▶ input','实线 · 归属   ┄▶ 前置交付')}</small>}</div>
    {!order?<><div className="team-map ct-map">
      <ReactFlow key={nodes.map(p=>p.id).join()} nodes={nodes} edges={edges} fitView fitViewOptions={{padding:0.1,maxZoom:1}}
        minZoom={0.08} deleteKeyCode={null} nodesConnectable={false} zoomOnScroll={false} preventScrolling={false}
        onNodeClick={(_,p)=>focus(p.id)} onNodesChange={changes=>{
          for(const c of changes)if(c.type==='position'&&c.position)move(old=>({...old,[c.id]:c.position!}))
        }}><Background/></ReactFlow>
    </div>
    <div className="ct-rows">{visible.map(({p,members,links})=><div key={p.id} className="ct-line" style={{paddingInlineStart:Math.min(5,graph.depth.get(p.id)!-1)*12}}>
      {rows.some(x=>x.owner===p.id)&&<button aria-label={(fold.has(p.id)?'Expand ':'Collapse ')+p.id} aria-expanded={!fold.has(p.id)}
        onClick={()=>{const n=new Set(fold);if(!n.delete(p.id)){n.add(p.id);focus(p.id)}setFold(n)}}>{fold.has(p.id)?'▸':'▾'}</button>}
      <button aria-pressed={active===p} onClick={()=>focus(p.id)}>{p.id} · {part(p).title}</button>
      {members.length>1?<small>{members.length} {l('agents','人')} · {members.filter(a=>a.waits.length).length} {l('waiting','等待')} · {members.filter(m=>rows.some(r=>r.owner===m.id)).length} {l('reviews planned','次计划复核')}</small>:
        rows.filter(x=>x.group===p.group).length>1&&<small>{l('Role','角色')} {p.group}</small>}
      {links.map(x=><button key={x.from+x.to} onClick={()=>{focus(x.to);setFold(new Set())}}>{x.from} → {x.to}</button>)}
    </div>)}</div></>:<ol>{graph.steps.map(s=><li key={s.key}><button onClick={()=>focus(s.id)}>{s.key}</button> {s.needs.length?l('after ','等待 ')+s.needs.join(', '):l('Ready first','可先做')}</li>)}</ol>}
    <div className="ct-box">
      <div className="ct-line">{lineage.map(p=><button key={p.id} onClick={()=>focus(p.id)}>{p.id} · {part(p).title}</button>)}</div>
      <strong>{detail.instruction}</strong><div>{l('Check','验收')} · {detail.acceptance}</div>
      <small>{l('Inputs','输入')} · {active.owner||l('Goal','目标')} {active.waits.join(' · ')} · {l('Read only · confirm account, model and text per round','只读 · 逐轮确认账号、模型和文字')}</small>
      <label>{heading} <select value={active.owner} onChange={e=>changeOwner(e.target.value)}>
        <option value="">{l('Root','顶层')}</option>{rows.filter(p=>p!==active).map(p=><option key={p.id} value={p.id}>{p.id} · {part(p).title}</option>)}</select></label>
      <details><summary>{l('Wait for deliverables','等待交付物')} · {active.waits.length}</summary>
        {rows.filter(p=>p!==active).map(p=><label key={p.id}><input type="checkbox" checked={active.waits.includes(p.id)} onChange={e=>{
          const waits=e.target.checked?[...active.waits,p.id]:active.waits.filter(id=>id!==p.id)
          set({reason:active.id+' ← '+(waits.join(', ')||'—'),people:replace({waits})})
        }}/>{p.id} · {part(p).instruction}</label>)}</details>
      <select aria-label={l('Assignment','分工')} value={job} onChange={e=>assign(e.target.value)}>{assignments.map(k=><option key={k} value={k}>{describe({...active,job:k},docs,zh).instruction}</option>)}</select>
      <div className="ct-line">{(['child','peer','same'] as const).map((mode,i)=><button key={mode} onClick={()=>edit(addMember(rows,active,mode,job))}>
        ＋ {l(['Child','Peer','Same role'][i],['下级','同级','同角色执行者'][i])}</button>)}
        <button onClick={()=>edit(replace({job}))}>{l('Replace assignment','替换分工')}</button>
        <button onClick={()=>set({reason:l('Remove and move direct reports up','移除并上移直属成员')+' · '+active.id,
          people:rows.filter(p=>p!==active).map(p=>p.owner===active.id?{...p,owner:active.owner}:p)})}>{l('Remove','移除')}</button></div>
      {pending&&<div className="ct-line">{pending.reason}<button onClick={()=>{edit(pending.people);set(undefined)}}>{l('Apply change','确认修改')}</button>
        <button onClick={()=>set(undefined)}>{l('Cancel','取消')}</button></div>}
    </div>
  </>
}
