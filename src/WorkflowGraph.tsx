import {useMemo} from 'react'
import {Background,MarkerType,Position,ReactFlow,type Node} from '@xyflow/react'
import {useLanguage} from './teamLanguage'
import {layout} from './agentTeam'
import {taskLabels} from './taskKinds'
import {issues,ordered,type Role,type Workflow} from './workflowDraft'
import {canvasWeb} from './canvasWeb'
import {difference} from './workflowDifference'

type Text=ReturnType<typeof useLanguage>
export const kindName=(k:string,l:Text)=>l(taskLabels[k as keyof typeof taskLabels],
  {code:'开发',debug:'调试',review:'审核',design:'设计',writing:'写作与翻译',analysis:'分析',general:'通用'}[k]??k)
const changeName=(s:string|undefined,l:Text)=>s==='added'?l('added','新增'):s==='removed'?l('removed','已删除'):s==='changed'?l('changed','有修改'):''

// `before` draws what changed since that version. `progress` draws a run.
export function Graph({workflow,view='after',active,select,connect,before,progress}:{workflow:Workflow;view?:'after'|'reportsTo';active?:string
  select:(id:string)=>void;connect?:(from:string,to:string)=>void;before?:Workflow;progress?:Record<string,{state:string;label:string}>}){
  const l=useLanguage()
  const {nodes,edges}=useMemo(()=>{
    const problems=new Set(progress||before?[]:issues(workflow,!!canvasWeb).map(i=>i.role))
    const d=before&&difference(before,workflow,view)
    const parents=(r:Role)=>view==='after'?r.after:r.reportsTo===null?[]:[r.reportsTo]
    const rows=ordered(workflow.roles.map(r=>({...r,after:parents(r)})))
    const points=layout(rows,216,84),low=Math.max(0,...points.map(p=>p.y))+84
    const gone=before?.roles.filter(r=>d!.roles[r.id]==='removed')??[]
    return {
      nodes:[...rows.map((r,i)=>({r,at:points[i]})),...gone.map((r,i)=>{
        // Near where it was: one column after the last role it waited for.
        const x=Math.max(-216,...parents(r).map(id=>points[rows.findIndex(n=>n.id===id)]?.x??-216))+216
        return {r,at:{x,y:low+84*gone.slice(0,i).filter(o=>parents(o).join()===parents(r).join()).length}}
      })].map(({r,at}):Node=>{
        const state=d?.roles[r.id],p=progress?.[r.id]
        const tail=state?' · '+changeName(state,l):p?' · '+p.label:problems.has(r.id)?l(' · check',' · 待确认'):''
        return {id:r.id,position:at,className:[r.id===active?'team-current':'',state?'wf-'+state:'',p?'wf-is-'+p.state:''].filter(Boolean).join(' '),
          ariaLabel:r.title+tail,sourcePosition:Position.Right,targetPosition:Position.Left,
          data:{label:<span title={r.title}><strong>{r.title}</strong><small>{p?p.label:kindName(r.kind,l)+tail}</small></span>}}
      }),
      edges:[...rows.flatMap(r=>r.after.map(source=>({source,target:r.id,state:d?.links.has(source+'>'+r.id)?'added':''}))),
        ...d?.lost.map(([source,target])=>({source,target,state:'removed'}))??[]].map(e=>{
        const color=e.state==='added'?'#62d6a0':e.state==='removed'?'#ef7d7d':'#9187cd'
        return {id:e.source+'>'+e.target,source:e.source,target:e.target,className:e.state&&'wf-link-'+e.state,animated:progress?.[e.target]?.state==='running',
          markerEnd:{type:MarkerType.ArrowClosed,color},style:{stroke:color,strokeWidth:e.state?2.2:1.6,strokeDasharray:e.state==='removed'||view!=='after'?'5 4':undefined}}
      }),
    }
  },[workflow,view,active,before,progress,l('en','zh')])
  return <div className="team-map wf-map" key={view+nodes.length}>
    <ReactFlow nodes={nodes} edges={edges} fitView fitViewOptions={{padding:0.16,maxZoom:1.1}} minZoom={0.1} maxZoom={1.6}
      nodesDraggable={false} nodesConnectable={!!connect} deleteKeyCode={null} zoomOnScroll={false} preventScrolling={false}
      onNodeClick={(_,n)=>select(n.id)} onConnect={c=>connect?.(c.source,c.target)}>
      <Background color="#373849" gap={15}/>
    </ReactFlow>
  </div>
}
