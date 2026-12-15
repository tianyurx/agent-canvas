import { routeProblem } from './projectPolicy'
import { useLayoutEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { intentModel, intentPrompt, readIntent, type ChatIntent } from './chatIntent'
import { newIdentifier } from './identifier'

type Job = { node:string; token:string; timer:number; started:boolean }
type Result = { intent:ChatIntent; model:string }

// A one-turn local agent only. Never retry a prompt with an online provider.
export function useChatIntent(open:boolean, tags:readonly string[] | null | undefined,
  deliver:(raw:string,result?:Result)=>void) {
  const [enabled,enable]=useState(isTauri)
  const [problem,warn]=useState('')
  const [reading,setReading]=useState(false)
  const active=useRef<Job | null>(null)
  const latest=useRef(deliver)
  useLayoutEffect(()=>{latest.current=deliver})
  function cancel(){
    const job=active.current
    if(!job)return
    active.current=null
    window.clearTimeout(job.timer)
    if(job.started)void invoke('runtime_stop',{node:job.node,token:job.token}).catch(()=>{})
    setReading(false)
  }
  useLayoutEffect(()=>{if(!open)cancel();return cancel},[open])

  function submit(text:string){
    const raw=text.trim()
    if(!open||!raw||active.current)return
    warn('')
    if(!enabled || raw.length>800){deliver(raw);return}
    const job:Job={node:'managed:'+newIdentifier(),token:newIdentifier(),started:false,timer:0}
    active.current=job
    setReading(true)
    function finish(result?:Result) {
      if(active.current!==job)return
      window.clearTimeout(job.timer)
      active.current=null
      setReading(false)
      latest.current(raw,result)
    }
    job.timer=window.setTimeout(()=>{
      if(active.current!==job)return
      cancel()
      latest.current(raw)
    },20000)
    async function classify():Promise<Result|undefined>{
      const model=intentModel(tags??await invoke<string[]>('ollama_models'))
      if(!model||active.current!==job)return
      const issue=routeProblem([],{harness:'ollama',model})
      if(issue){cancel();warn(issue);return}
      job.started=true
      const request={node:job.node,token:job.token,harness:'ollama',model,history:[],
        prompt:intentPrompt(raw),parseIntent:true}
      const reply=await invoke<{text:string;model:string}>('runtime_turn',{request})
      if(reply.model!==model)return
      const intent=readIntent(reply.text,raw)
      if(intent)return {intent,model}
    }
    void classify().then(finish,()=>finish())
  }
  return {enabled,enable,reading,submit,cancel,problem}
}
