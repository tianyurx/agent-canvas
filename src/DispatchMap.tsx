import { useRef } from 'react'
import { ArrowDown, GitMerge } from 'lucide-react'
import type { Device, Job } from './dispatch'
import './dispatchMap.css'

// The queue validates step order and predecessor IDs. Only draw recorded edges.
// Keep the accessible list equivalent even with small screens or long names.
export function DispatchMap({ jobs, devices, states }: {
  jobs: Job[]
  devices: Map<string,Device>
  states: Record<Job['state'],string>
}) {
  const root=useRef<HTMLDivElement>(null)
  if (jobs.length<2) return null
  const numbers=new Map(jobs.map((j,i)=>[j.id,i+1]))
  const layers:Job[][]=[]
  const depth=new Map<string,number>()
  for(const job of jobs){
    const level=Math.max(-1,...job.plan!.after.map(id=>depth.get(id)!))+1
    depth.set(job.id,level)
    ;(layers[level]??=[]).push(job)
  }
  function inspect(id:string){
    const project=root.current?.closest('.dp-project')
    const receipt=project?.querySelectorAll<HTMLElement>('article.dp-job')[(numbers.get(id)??0)-1]
    if(receipt?.dataset.job!==id)return
    receipt.focus({preventScroll:true})
    receipt.scrollIntoView({block:'nearest'})
  }
  return <div className="dm-map" ref={root} role="group" aria-label="Project map">
    <div className="dp-line"><b><GitMerge size={14}/> Project map</b><span>Tap a step for its receipt</span></div>
    {layers.map((layer,i)=><div className="dm-layer" key={i}>{layer.map(job=>{
      const parents=job.plan!.after.map(p=>numbers.get(p)).join(' + ')
      const device=devices.get(job.device??job.target!)
      return <button type="button" key={job.id} data-state={job.state} onClick={()=>inspect(job.id)}>
        {parents&&<span className="dm-parents"><ArrowDown aria-hidden size={13}/> After {parents}</span>}
        <strong dir="auto">{job.title}</strong>
        <span className="dm-device" dir="auto">{device?.label??'Unavailable'}</span>
        <span className="dp-state" data-state={job.state}>{states[job.state]}</span>
      </button>
    })}</div>)}
  </div>
}
