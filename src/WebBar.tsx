import {useEffect,useState} from 'react'
import {invoke} from '@tauri-apps/api/core'
import {useLanguage} from './teamLanguage'
import {canvasWeb,watchWeb} from './canvasWeb'

// Says where this page comes from, and lets the person decide whether it may show their chats.
export function WebBar({client}:{client?:boolean}){
  const l=useLanguage(),[connected,set]=useState(true),[reason,because]=useState(canvasWeb?.reason??''),[sessions,allow]=useState<boolean>(),[error,warn]=useState(false)
  useEffect(()=>{
    void invoke<boolean>('web_sessions',{}).then(allow,()=>{})
    return watchWeb(()=>{set(canvasWeb!.connected);because(canvasWeb!.reason??'')})
  },[])
  // A page opened by hand, refreshed in another browser or bookmarked has no access link.
  if(!connected&&reason==='key')return <div className="web-bar" data-off role="alert"><span>{l('This page needs the link from your chat. Ask the chat to open Agent Canvas again, for example “Open my workflow in the browser”.',
    '这个页面需要聊天给出的链接才能使用。请让聊天再打开一次 Agent Canvas，例如说「在浏览器里打开我的工作流」。')}</span></div>
  if(!connected)return <div className="web-bar" data-off role="alert"><span>{l('The chat that serves this page is closed. Your workflows and results are saved. Ask any chat to open Agent Canvas again.',
    '提供这个页面的聊天已关闭。工作流和结果都已保存，让任意聊天再次打开 Agent Canvas 即可。')}</span></div>
  return <div className="web-bar"><span>{l('Agent Canvas in the browser. It runs on this computer while a chat is open.','Agent Canvas 网页版，在这台电脑上运行，聊天开着时可用。')}</span>
    {error&&<b role="alert">{l('Not saved','没有保存成功')}</b>}
    {sessions!==undefined&&!client&&<label><input type="checkbox" checked={sessions} onChange={e=>{
      const on=e.target.checked
      warn(false)
      void invoke<boolean>('web_sessions',{allow:on}).then(v=>{allow(v);location.reload()},()=>warn(true))}}/> {l('Show my local chats and their thinking on the canvas','在画布上显示我的本机会话和思考记录')}</label>}</div>
}
