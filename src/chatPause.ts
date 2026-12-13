import { isSystem, type Inventory, type Schedule } from './schedules.ts'

export const pauseLimit=30
export const reviewLife=5*60_000
export const undoLife=10*60_000
export type PauseReceipt={inventory:Inventory;undo:string}

// Ownership and permission checks stay in the native writer. Only reviewed ids
// with a matching per-file revision can reach that writer.
export function pauseChoices(data:Inventory,group:Schedule[]) {
  const ids=new Set(data.tasks.map(t=>t.id))
  const incomplete=ids.size!==data.tasks.length ||
    data.sources.some(s=>!isSystem(s.id) && ['partial','unavailable'].includes(s.status)) ||
    data.tasks.some(t=>!isSystem(t.source) && t.state==='unknown')
  if(incomplete)return []
  return group.filter(t=>data.tasks.includes(t) && t.state==='active' && !!t.id && !!t.pauseRevision
    && ['claude','cowork','codex'].includes(t.source)
    && data.sources.some(s=>s.id===t.source && s.status==='ok'))
}
export function verified(data:Inventory,expected:Schedule[],state:'active'|'paused') {
  return expected.length>0 && expected.every(t=>{
    const matches=data.tasks.filter(r=>r.id===t.id)
    const row=matches[0]
    return matches.length===1 && row.state===state && row.source===t.source && row.profile===t.profile &&
      row.name===t.name && row.kind===t.kind && row.ruleType===t.ruleType && row.rule===t.rule &&
      row.scope===t.scope && row.contentKey===t.contentKey && row.timeZone===t.timeZone &&
      data.sources.some(s=>s.id===t.source && s.status==='ok')
  })
}
export function demoPause(data:Inventory,targets:Schedule[]):PauseReceipt {
  return {undo:'demo-pause', inventory:{...data,tasks:data.tasks.map(task=>targets.includes(task)
    ? {...task,state:'paused',pauseRevision:null,revision:null}:task)}}
}
