import { useSyncExternalStore } from 'react'
import { profiles } from './profileData'
import { chatLanguage } from './CanvasComposer'

export function useLanguage(){
  const zh=useSyncExternalStore(profiles.subscribe,chatLanguage)
  return (en:string,cn:string)=>zh?cn:en
}
