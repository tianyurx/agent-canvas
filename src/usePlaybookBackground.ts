import {useEffect, useRef, useState} from 'react'
import {invoke} from '@tauri-apps/api/core'

const key='canvas.playbook-background.v1'
type Issue=''|'storage'|'unavailable'|'uncertain'
type Preference={enabled:boolean;issue:Issue}
function read(supported:boolean):Preference {
  try{return {enabled:supported&&localStorage.getItem(key)==='on',issue:''}}
  catch{return {enabled:false,issue:'storage'}}
}
function save(enabled:boolean,issue:Issue=''):Preference {
  try{
    if(enabled)localStorage.setItem(key,'on')
    else localStorage.removeItem(key)
    if(localStorage.getItem(key)===(enabled?'on':null))return {enabled,issue}
  }catch{ /* An unconfirmed preference can never enable window hiding. */ }
  try{localStorage.removeItem(key)}catch{ /* Warn that the choice could not be saved. */ }
  return {enabled:false,issue:issue==='uncertain'?issue:'storage'}
}

export function usePlaybookBackground(supported:boolean,active:boolean){
  const [preference,setPreference]=useState(()=>read(supported))
  const [pending,wait]=useState(false)
  // Keep the device preference through a pause, but only hide the window
  // after a successful library read and while a saved schedule is active.
  const requested=supported&&active&&preference.enabled
  const state=useRef({wanted:false,armed:false,running:false})
  useEffect(()=>{
    if(!supported)return
    const control=state.current
    // Serialize native changes. A pause or unmount during an enable must
    // send its disable after the outstanding reply, never race it.
    async function sync(){
      if(control.running||control.armed===control.wanted)return
      control.running=true
      wait(true)
      while(control.armed!==control.wanted){
        const enabled=control.wanted
        let actual:boolean|undefined
        try{actual=await invoke<boolean>('set_playbook_background',{enabled})}
        catch{ /* No acknowledgement. A lost enable may still have taken effect. */ }
        if(actual!==enabled){
          if(enabled&&actual!==false){
            try{actual=await invoke<boolean>('set_playbook_background',{enabled:false})}
            catch{ /* A full quit is the only confirmed way to stop. */ }
          }
          control.wanted=control.armed=false
          setPreference(save(false,actual===false?'unavailable':'uncertain'))
          break
        }
        control.armed=actual
      }
      control.running=false
      wait(false)
    }
    control.wanted=requested
    void sync()
    return ()=>{control.wanted=false;void sync()}
  },[supported,requested])
  return {...preference,pending,change:(enabled:boolean)=>{
    if(supported&&!state.current.running)setPreference(save(enabled))
  }}
}
