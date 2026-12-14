import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'

export type DeviceValues = { hideGrid:boolean; highContrast:boolean; models:Record<string,string> }
type Version = { id:string; kind:string; at:number }
type Snapshot = { values:DeviceValues; versions:Version[] }
export const builtIn:DeviceValues = { hideGrid:false, highContrast:false, models:{} }
export const autoModel = '@auto'
export function validDefault(value:string) {
  return /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/.test(value) && !/^(sk-|ghp_|github_pat_|https?:)/i.test(value)
}
const persistent = isTauri() && /Macintosh|Mac OS/.test(navigator.userAgent)
// Keep a single presence bit in WebView storage. Fresh installs never probe Git.
// Advanced can re-open the archive after clearing WebView data.
const marker = 'canvas.device-settings.v1'
function hasArchive(){
  try{return persistent && localStorage.getItem(marker)==='saved'}catch{return false}
}
const read = (revision:string|null) => invoke<Snapshot>('device_settings',{revision})
export type DeviceSettings = ReturnType<typeof useDeviceSettings>

// No settings enter a prompt or a synced profile. Browser previews and
// portable clients without the Git backend keep changes in this window.
export function useDeviceSettings(){
  const [state,set] = useState<Snapshot>({values:builtIn,versions:[]})
  const [boot,finishBoot] = useState(hasArchive)
  const [busy,wait] = useState(boot)
  const [error,fail] = useState('')
  const [generation,refresh] = useState(0)
  const locked = useRef(false)
  const serial = useRef(0)
  const samples = useRef(new Map<string,DeviceValues>())
  useEffect(()=>{
    if (!persistent || (!boot && !generation)) return
    let live=true
    wait(true)
    read(null).then(next=>{
      if(!next?.values?.models || !Array.isArray(next.versions))throw Error()
      if(live){
        if(next.versions.length) localStorage.setItem(marker,'saved')
        set(next); fail('')
      }
    }).catch(()=>{if(live)fail('Device preferences unavailable. Check local Git and reload before changing defaults.')})
      .finally(()=>{if(live){finishBoot(false);wait(false)}})
    return ()=>{live=false}
  },[generation])
  async function save(values:DeviceValues, restore:string|null=null){
    if(busy||error||locked.current)return false
    locked.current=true
    wait(true)
    try{
      if(persistent){
        localStorage.setItem(marker,'saved')
        const expected=state.versions[0]?.id??null
        const result=await invoke<Snapshot>('save_device_settings',{expected,values,restore})
        if(!result?.versions?.[0]?.id||!result.values?.models)throw Error()
        set(result)
      }else{
        const id='session-'+(++serial.current)
        samples.current.set(id,values)
        const versions=[{id,at:Date.now(),kind:restore?'restore':'edit'},...state.versions]
        set({values,versions:versions.slice(0,100)})
        if(versions[100])samples.current.delete(versions[100].id)
      }
      return true
    }catch{
      fail('Save unconfirmed. Reload device settings and check the latest revision before retrying.')
      return false
    }finally{locked.current=false;wait(false)}
  }
  async function inspect(id:string){
    const values=persistent?(await read(id)).values:samples.current.get(id)
    if(!values?.models)throw Error()
    return values
  }
  return {...state,persistent,save,inspect,busy,boot,error,reload:()=>{wait(true);refresh(n=>n+1)}}
}
