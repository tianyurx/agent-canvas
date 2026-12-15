import { createContext, useContext, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react'
import { ArrowUp, Maximize2 } from 'lucide-react'
import { isTauri } from '@tauri-apps/api/core'
import sprig from '../docs/chat-sprig/compact.svg'
import { profiles } from './profileData'
import { nextMessage } from './taskChat'
import './canvasDock.css'

// One window-local draft for both entry points. Only the composers subscribe.
// An empty string means the user erased a message. Don't offer to send a default.
function useDraftState() { return useState<string>() }
const DraftContext = createContext<ReturnType<typeof useDraftState> | null>(null)
export function CanvasDraftProvider({children}:{children:ReactNode}) {
  const draft = useDraftState()
  return <DraftContext.Provider value={draft}>{children}</DraftContext.Provider>
}
export function useCanvasDraft() {
  return useContext(DraftContext)!
}

export function chatLanguage() {
  const language = profiles.read().data.language
  return (!isTauri() && ['#chat-zh','#organize-zh'].includes(location.hash)) ||
    (language === 'system' ? navigator.language.startsWith('zh') : language === 'zh')
}

type ComposerProps = {
  zh:boolean
  box?:Ref<HTMLTextAreaElement>
  disabled?:boolean
  hint:string
  placeholder:string
  send:(text:string)=>void
  onEdit?:()=>void
  dock?:{expand:()=>void; next:ReactNode}
  scoped?:{value:string; edit:(value:string)=>void; action:string}
}

export function CanvasComposer({zh,box,disabled,hint,placeholder,send,onEdit,dock,scoped}:ComposerProps) {
  const shared = useCanvasDraft()
  const [draft,edit] = scoped ? [scoped.value,scoped.edit] as const : shared
  const composing = useRef(false)
  const suggestion = draft === undefined && !disabled ? hint : ''
  const text = draft ?? suggestion
  const hintId = dock ? 'dock-suggestion' : 'chat-suggestion'
  const expand = zh ? '展开 Canvas 对话' : 'Open full Canvas chat'
  const submit = () => {
    if (!disabled && !composing.current && text.trim()) send(text)
  }
  return <form className={dock ? 'canvas-dock' : 'chat-composer'} onSubmit={event=>{
    event.preventDefault()
    submit()
  }}>
    {dock && <button type="button" className="dock-expand" title={expand} aria-label={expand} onClick={dock.expand}>
      <img src={sprig} alt="" width={23} height={23}/><span>Canvas chat</span><Maximize2 size={12}/>
    </button>}
    <textarea ref={box} rows={dock ? 1 : 2} maxLength={800} aria-label={scoped?'Message':dock ? (zh ? '问问小枝' : 'Ask Sprig') : 'Message Canvas'}
      disabled={disabled} aria-describedby={suggestion ? hintId : undefined}
      placeholder={suggestion || placeholder} value={draft ?? ''}
      onChange={e=>{edit(e.target.value);onEdit?.()}}
      onCompositionStart={()=>{composing.current=true;edit(draft ?? '')}}
      onCompositionEnd={()=>{composing.current=false}}
      onKeyDown={e=>{
        if(e.key!=='Enter' || e.shiftKey || composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode===229)return
        e.preventDefault()
        if(e.repeat)return
        if(suggestion)edit(suggestion)
        else submit()
      }}/>
    {suggestion && <small id={hintId} className={dock ? 'dock-hint' : 'chat-suggestion'}>
      {dock ? (zh ? '↵ 填入' : '↵ to fill') : (zh ? '回车填入 · 点发送直接使用' : 'Enter to fill · Click to send')}
    </small>}
    {dock?.next}
    <button type="submit" disabled={disabled || !text.trim()} aria-label={scoped?.action??(dock ? (zh ? '发送给小枝' : 'Send to Sprig') : 'Send message')}
      title={scoped?.action??(suggestion ? (zh ? '发送「'+suggestion+'」' : 'Send “'+suggestion+'”') : (zh ? '发送消息' : 'Send message'))}>
      {scoped?.action}<ArrowUp size={19}/>
    </button>
  </form>
}

export function CanvasDock({project,open,next}:{project:boolean;open:(mode:'chat'|'send')=>void;next:ReactNode}) {
  const zh = useSyncExternalStore(profiles.subscribe,chatLanguage)
  const [,edit] = useCanvasDraft()
  return <CanvasComposer zh={zh} dock={{expand:()=>open('chat'),next}}
    placeholder={zh ? '问问小枝…' : 'Ask Sprig…'}
    hint={nextMessage({zh,project,selected:false,grouped:false,reviewing:false})}
    send={text=>{edit(text);open('send')}}/>
}
