import { useSyncExternalStore } from 'react'
import { profiles } from './profileData'
import { canvasMemory } from './canvasMemory'
import type { PlanPriority, TaskKind } from './taskKinds'
import { planningHints } from './workStyle'

export function usePlanningHints(text:string, task:TaskKind|''='', manual:PlanPriority|null=null) {
  const profile=useSyncExternalStore(profiles.subscribe,profiles.read)
  const notes=useSyncExternalStore(canvasMemory.subscribe,canvasMemory.read)
  const hints=planningHints(text,profile.data,profile.enabled ? notes.workStyle : undefined,task,manual)
  function stillCurrent(){
    canvasMemory.refresh()
    const current=profiles.read()
    return current.data===profile.data && current.enabled===profile.enabled &&
      (!current.enabled || canvasMemory.read().workStyle===notes.workStyle)
  }
  return {...hints,stillCurrent,memoryDefault:profile.enabled && notes.workStyle?.priority}
}
