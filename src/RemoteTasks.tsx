import { useEffect, useRef, useSyncExternalStore } from 'react'
import { getAccount } from './CanvasProfile'
import { DispatchPanel } from './DispatchPanel'
import { demoDispatch } from './dispatchDemo'
import type { RemoteDraft, DispatchRPC } from './dispatch'
import './remoteTasks.css'

let simulation:DispatchRPC|undefined
export function RemoteTasks({draft,preview:browser,close,login}:{
  draft:RemoteDraft; preview:boolean; close:()=>void; login:()=>void
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const service=getAccount(browser)
  const session=useSyncExternalStore(service.subscribe,service.read)
  const preview=browser||import.meta.env.VITE_CANVAS_DISPATCH!=='1'
  const rpc=preview?(simulation??=demoDispatch()):service.dispatch
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  return <dialog ref={dialog} className="remote-dialog" aria-label="Device manager" onCancel={close}>
    {rpc && (preview||session.account) ? <>
      <div className="remote-caption">{preview?'Offline preview · Simulated devices and results. Nothing leaves this window.':
        'Private pilot · '+service.host+' · '+session.account}</div>
      <DispatchPanel key={session.account} draft={draft} rpc={rpc} onClose={close}/>
    </> : <div className="remote-intro">
      <h2>Remote tasks</h2>
      <p>{rpc?'Sign in with the same Canvas account as your computer or server. You can review each task before sending it.':
        'This local build has no remote queue. Use a dispatch-enabled Canvas build and connect a computer or server to your private pilot.'}</p>
      {rpc&&<button className="toolbar-button" onClick={login}>Canvas account</button>}
      <button className="toolbar-button" onClick={close}>Close</button>
    </div>}
  </dialog>
}
