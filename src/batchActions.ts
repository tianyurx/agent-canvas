import { nameKey } from './nodeNames.ts'
import type { Agent } from './types.ts'
import type { Runner } from './runtime.ts'

export const archiveKey='canvas.archived-agents.v1'
export function readArchive(raw:string|null):Set<string>{
  if(raw===null)return new Set()
  const values=JSON.parse(raw)
  if(!Array.isArray(values)||!values.every(v=>typeof v==='string'))throw Error('Invalid agent archive')
  return new Set(values)
}

// Only opaque identity fields are retained. Do not persist titles, messages or drafts.
export function saveArchive(storage:Pick<Storage,'getItem'|'setItem'>, keys:string[], archive:boolean) {
  const next=readArchive(storage.getItem(archiveKey))
  for(const key of keys)archive?next.add(key):next.delete(key)
  storage.setItem(archiveKey,JSON.stringify([...next]))
  return next
}

export function resolveSelection(saved:Agent[],agents:Agent[]) {
  const byId=new Map<string,Agent|null>()
  for(const a of agents)byId.set(a.id,byId.has(a.id)?null:a)
  return saved.map(original=>{
    const current=byId.get(original.id)
    return current&&nameKey(current)===nameKey(original)&&current.kind===original.kind&&current.parent===original.parent
      ? current : undefined
  })
}

export function queueState(a:Agent|undefined,runners:readonly Runner[],pause:boolean) {
  if(!a)return 'missing'
  const row=runners.find(r=>r.id===a.id)
  if(!row||a.id!==a.sid||!a.id.startsWith('managed:'))return 'external'
  if(row.stopping||row.note?.outcome==='running'||(!pause&&row.error))return 'held'
  if(row.paused===pause)return 'unchanged'
  return 'ready'
}
