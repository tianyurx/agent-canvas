import { useEffect, useState } from 'react'
import { ArrowUpRight, MessagesSquare } from 'lucide-react'
import type { Activity, Detail } from './types'
import { ActivityEvent, ReportResources } from './ReportChat'
import { browserUpdate } from './codexMessages'
import { chatLanguage } from './CanvasComposer'

// This read-only projection never enters the side chat's events, handoff or composer.
function lastMessage(events: Activity[]) {
  for (let i=events.length-1;i>=0;i--) {
    const row=events[i]
    if ((row.kind==='user' || row.kind==='assistant') && (row.report ?? row.text).trim()
      && !browserUpdate('codex',row) && !/^\s*<task-notification>/.test(row.text)) return row
  }
}

export function MainChatPreview({id,read,open,interval}:{
  id:string; read:(id:string,before:number|null)=>Promise<Detail>; open:()=>void; interval:number
}) {
  const zh=chatLanguage()
  const [message,setMessage]=useState<Activity|null>()
  useEffect(()=>{
    let live=true, pending=false
    async function refresh(){
      if(pending || !live)return
      pending=true
      try{
        let cursor:number|null=null
        for(let i=0;i<4 && live;i++){
          const page=await read(id,cursor)
          if(!live)return
          if(page.warning || page.source!=='codex')break
          const row=lastMessage(page.events)
          if(row){setMessage(row);return}
          if(page.before==null || page.before===cursor)break
          cursor=page.before
        }
        if(live)setMessage(null)
      }catch{if(live)setMessage(null)}
      finally{pending=false}
    }
    void refresh()
    const timer=window.setInterval(refresh,interval)
    return ()=>{live=false;window.clearInterval(timer)}
  },[id,read,interval])

  return <section className="main-chat-preview" data-latest-reply={message?true:undefined} aria-label={zh?'主会话预览':'Main chat preview'}>
    <button type="button" onClick={open}><MessagesSquare size={14}/>
      {zh?'主会话 · 最新消息':'Main chat · Latest message'}<ArrowUpRight size={13}/>
    </button>
    {message===undefined ? <p role="status">{zh?'正在读取主会话…':'Loading main chat…'}</p> :
      message===null ? <p>{zh?'暂时无法预览，请打开主会话查看。':'Preview unavailable. Open the main chat to check.'}</p> :
      <ReportResources.Provider value={null}>
        <ActivityEvent key={message.at} event={message} chat/>
      </ReportResources.Provider>}
  </section>
}
