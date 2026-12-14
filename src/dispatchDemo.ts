import {dispatchId,userDispatch,type Dashboard,type PlanSubmission} from './dispatch.ts'

// Synthetic UI preview only. It never receives an authenticated transport.
export function demoDispatch(clock=Date.now) {
  const board:Dashboard={devices:[
    {id:dispatchId(),label:'Studio Mac',model:'qwen3-coder:30b',priority:7,specialty:'code',state:'idle',
      route:{runtime:'ollama',turns:8,seconds:76,cents:0,quota:null}},
    {id:dispatchId(),label:'Linux server',model:'gemma3:12b',priority:4,specialty:'general',state:'idle',
      route:{runtime:'ollama',turns:10,seconds:60,cents:0,quota:null},observed:53},
    {id:dispatchId(),label:'Travel laptop',model:'qwen3:8b',priority:5,specialty:'writing',state:'offline'},
    {id:dispatchId(),label:'Build Mac',model:'gpt-5-codex',priority:8,specialty:'code',state:'idle',
      route:{runtime:'codex',turns:2,seconds:27,cents:4,quota:38}},
  ],jobs:[]}
  const started=new Map<string,number>()
  const submitted=new Map<string,string>()
  return userDispatch(async(action,p)=>{
    const {jobs,devices}=board
    if(action==='clear'){
      if(jobs.some(j=>['queued','running','stopping'].includes(j.state)))throw Error()
      board.jobs=[]; board.devices=[];submitted.clear()
      return structuredClone(board)
    }
    if(action==='plan'){
      const plan=p as PlanSubmission
      const {id,title,deadline,budget,steps}=plan
      if(submitted.has(id)){
        if(submitted.get(id)!==JSON.stringify(plan))return {rejected:'changed'}
      }else{
        if(deadline!==null&&deadline<=clock())return {rejected:'deadline'}
        if(jobs.length+steps.length>100)return {rejected:'capacity'}
        const uses=new Map<string,number>()
        for(const step of steps){
          const d=devices.find(it=>it.id===step.target)
          if(!d?.route||d.state!=='idle'||d.route.quota===0)return {rejected:'unavailable'}
          if(step.model!==d.model||step.runtime!==d.route.runtime||step.cents!==d.route.cents||
            jobs.some(j=>j.id===step.id))return {rejected:'changed'}
          const count=1+(uses.get(d.id)??0)
          if(count>d.route.turns)return {rejected:'unavailable'}
          uses.set(d.id,count)
        }
        submitted.set(id,JSON.stringify(plan))
        for(const d of devices)if(d.route)d.route.turns-=uses.get(d.id)??0
        steps.forEach((s,index)=>jobs.unshift({id:s.id,title:s.title,kind:s.kind,target:s.target,device:null,
          state:'queued',result:null,created:clock(),plan:{id,title,deadline,budget,index,after:s.after}}))
      }
    }
    if(action==='submit'&&!jobs.some(j=>j.id===p.id)){
      if(jobs.length>=100||p.target&&!devices.some(d=>d.id===p.target&&d.state!=='revoked'&&d.route?.runtime!=='codex'))throw Error()
      const {id,title,kind,target}=p as Pick<Dashboard['jobs'][number],'id'|'title'|'kind'|'target'>
      jobs.unshift({id,title,kind,target,device:null,state:'queued',result:null,created:clock()})
    }
    const revoked=action==='revoke'?devices.find(d=>d.id===p.id):null
    if(revoked)revoked.state='revoked'
    for(const j of [...jobs].reverse()){
      if(j.state!=='running'&&j.state!=='queued')continue
      if((action==='cancel'&&j.id===p.id)||(revoked&&(j.device===revoked.id||j.target===revoked.id))||
        (j.plan?.deadline&&clock()>=j.plan.deadline)||j.plan?.after.some(id=>jobs.some(k=>k.id===id&&k.state==='cancelled'))){
        j.state='cancelled'
      }else if(j.state==='running'&&clock()-started.get(j.id)!>=4500){
        j.state='completed'
        j.result=j.plan?.after.length?'Preview complete. Prior drafts were combined into one handoff.':
          'Preview complete. A connected device would return its model response here.'
      }else continue
      started.delete(j.id)
    }
    const occupied=new Set(jobs.filter(j=>j.state==='running').map(j=>j.device))
    const reserved=new Set(jobs.filter(j=>j.plan&&j.state==='queued').map(j=>j.target))
    for(const j of [...jobs].reverse()){
      if(j.state!=='queued'||j.plan?.after.some(id=>!jobs.some(k=>k.id===id&&k.state==='completed')))continue
      const score=(d:Dashboard['devices'][number])=>(d.specialty===j.kind?20:d.specialty==='general'?10:0)+d.priority
      const d=devices.filter(d=>(d.state==='idle'||d.state==='busy')&&!occupied.has(d.id)&&(!j.target||j.target===d.id)
        &&(j.plan||(!reserved.has(d.id)&&d.route?.runtime!=='codex'))).sort((a,b)=>score(b)-score(a))[0]
      if(d){j.device=d.id;j.state='running';occupied.add(d.id);started.set(j.id,clock())}
    }
    for(const d of devices)if(['idle','busy'].includes(d.state))d.state=occupied.has(d.id)||reserved.has(d.id)?'busy':'idle'
    return structuredClone(board)
  })
}
