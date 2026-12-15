import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Download, ShieldCheck } from 'lucide-react'
import { chatLanguage } from './CanvasComposer'
import releases from './cliReleases.json'
import './cliInstall.css'

type Tool=keyof typeof releases
export const cliTools:Tool[]=['codex','claude']
const supported=isTauri() && /Macintosh|Mac OS/.test(navigator.userAgent)
const listeners=new Set<()=>void>()
let running:Tool|null=null
let revision=0
const subscribe=(cb:()=>void)=>{listeners.add(cb);return ()=>{listeners.delete(cb)}}
const update=()=>listeners.forEach(cb=>cb())
export const useCliRevision=()=>useSyncExternalStore(subscribe,()=>revision)

function reason(code:string,zh:boolean) {
  switch(code){
    case 'busy':return zh?'另一项安装正在进行。':'Another installation is running.'
    case 'download':return zh?'无法下载，请检查网络后重试。':'Download failed. Check your connection and retry.'
    case 'checksum':case 'signature':case 'version':
      return zh?'无法核实版本或签名，安装已停止。请更新 Canvas。':'Version or signature verification failed. Installation stopped. Update Canvas.'
    case 'extract':return zh?'无法解压工具，请确认磁盘空间后重试。':'Could not unpack the CLI. Check free disk space and retry.'
    case 'folder':case 'exists':
      return zh?'已有命令或安装目录不可用。请检查 ~/.local/bin 中的文件与权限。':'A command already exists or the installation folder is unavailable. Check ~/.local/bin and its permissions.'
    default:return zh?'无法确认安装结果。请先重新检测。':'Installation unconfirmed. Check again before retrying.'
  }
}

export function CliInstall({id,onReady}:{id:string;onReady?:()=>void}){
  const [review,setReview]=useState(false)
  const [error,setError]=useState('')
  const pending=useSyncExternalStore(subscribe,()=>running)
  const ref=useRef<HTMLDialogElement>(null)
  const zh=chatLanguage()
  useEffect(()=>{
    if(!review)return
    const dialog=ref.current!
    dialog.showModal()
    return ()=>dialog.close()
  },[review])
  if(!supported || (id!=='codex' && id!=='claude'))return null
  const {name,version,source}=releases[id]
  const label=zh?'安装 '+name+' CLI':'Install '+name+' CLI'
  const progress=zh?'正在下载并核验…':'Downloading and verifying…'
  async function start(tool:Tool){
    if(running)return
    running=tool
    setError('')
    update()
    try{
      try{
        await invoke('runtime_install_cli',{tool,version,confirmed:true})
      }catch(err){
        // Another installer may have finished between detection and confirmation.
        if(err!=='exists')throw err
      }
      const available=await invoke<string[]>('runtime_detect')
      if(!available.includes(tool))throw 'exists'
      revision++
      setReview(false)
      onReady?.()
    }catch(err){setError(reason(String(err),zh))}
    finally {running=null;update()}
  }
  return <>
    <button className="toolbar-button cli-install" type="button" disabled={!!pending}
      onClick={()=>{setError('');setReview(true)}}><Download size={13}/>{pending===id?progress:label}</button>
    {!review&&error&&<p className="cli-notice" role="alert">{error}</p>}
    {review&&createPortal(<dialog ref={ref} className="cli-review" aria-label={label}
      onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();e.stopPropagation();setReview(false)}}>
      <h3><Download size={18}/>{label}</h3>
      <p>{zh?'从官方渠道下载并安装到当前 Mac 用户。':'Download from the publisher for this Mac user.'}</p>
      <dl>
        <dt>{zh?'版本':'Version'}</dt><dd>{name} {version}</dd>
        <dt>{zh?'来源':'Source'}</dt><dd>{source}</dd>
        <dt>{zh?'命令':'Command'}</dt><dd>~/.local/bin/{id}</dd>
      </dl>
      <p className="cli-trust"><ShieldCheck size={16}/>{zh?'核验校验值和开发者签名。保留已有命令，不修改终端配置。':'Checks the file hash and developer signature. Preserves existing commands and shell settings.'}</p>
      <p>{zh?'下载会连接服务商。安装后会重新检测，登录和发送消息需另行操作。':'The download contacts the provider. Canvas rechecks the CLI after installation. Sign-in and sending messages are separate actions.'}</p>
      <p>{zh?'Canvas 可直接使用。若终端找不到命令，请将 ~/.local/bin 加入 PATH。':'Canvas can use it directly. For Terminal, you may need to add ~/.local/bin to PATH.'}</p>
      {error&&<p role="alert">{error}</p>}
      {pending&&<p role="status">{progress}</p>}
      <footer>
        <button type="button" className="toolbar-button" onClick={()=>setReview(false)}>
          {pending?(zh?'后台继续':'Continue in background'):(zh?'取消':'Cancel')}</button>
        {!pending&&<button type="button" className="handoff-button" onClick={()=>void start(id)}>
          {zh?'确认安装':'Confirm install'}</button>}
      </footer>
    </dialog>,document.body)}
  </>
}
