import { useEffect, useMemo, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import type { Found, SourceGroup } from './artifacts'
import type { Agent, Detail } from './types'
import { agentKey } from './nodes'

const native = isTauri()
const preferenceKey = 'canvas.discover-artifacts.v1'
const sampleTime = Date.now()
const sample: SourceGroup[] = [
  {id: 'atlas-main', items: [
    {address: '/demo/design/canvas.png', at: sampleTime - 12000, kind: 'output'},
    {address: 'http://localhost:4173/release', at: sampleTime - 25000, kind: 'reference'},
  ]},
  {id: 'orbit-main', items: [
    {address: 'http://localhost:4173/release', at: sampleTime - 8000, kind: 'reference'},
    {address: '/demo/design/canvas.png', at: sampleTime - 5000, kind: 'reference'},
  ]},
  {id: 'atlas-layout', items: [
    {address: '/demo/design/canvas.png', at: sampleTime - 45000, kind: 'output'},
  ]},
]
const codeSample:SourceGroup[]=[
  {id:'atlas-main',items:[
    {address:'/demo/relay/src/Canvas.tsx',kind:'output',at:sampleTime-5000},
    {address:'/demo/relay/src/Canvas.css',kind:'output',at:sampleTime-9000},
  ]},
  {id:'orbit-main',items:[
    {address:'/demo/relay/src/Canvas.tsx',kind:'output',at:sampleTime-75000},
    {address:'/demo/relay/tools/export.py',kind:'output',at:sampleTime-16000},
  ]},
]
type Thread = { id: string; detail: Detail }
type Row = SourceGroup & { focused: boolean; revision: string; checked: number; updated: number; requested: number }
function getPreference() {
  if (!native) return ['#setup','#welcome','#viewer','#artifacts','#artifact-paths','#code','#tasks'].includes(location.hash) || location.protocol === 'file:'
  try { return localStorage.getItem(preferenceKey) !== 'off' } catch { return false }
}

export function useArtifactSources(available: boolean, agents: Agent[], managed: Thread[], selected: string | null, scanned: number) {
  const [enabled, setEnabled] = useState(getPreference)
  const [warning, warn] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [requested, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const cache = useRef(new Map<string,Row>())
  const visits = useRef<string[]>([])
  const active = native ? enabled && available : enabled
  const [hidden, setHidden] = useState(new Set<string>())

  function toggle() {
    warn('')
    if (native) {
      try { localStorage.setItem(preferenceKey, enabled ? 'off' : 'on') }
      catch { warn('Could not save this preference on the device.') }
    }
    setEnabled(value => !value)
    setHidden(new Set())
  }

  // Never expose cached output under a different conversation, even for one render.
  const plan = useMemo(() => {
    const threads = new Map(managed.map(t => [t.id,t.detail]))
    return agents.map(agent => ({
      id:agent.id, selected:agentKey(agent.id) === selected, child:agent.kind==='child', updated:agent.updated,
      detail:threads.get(agent.id),
      revision:JSON.stringify([agent.provider,agent.sid,agent.space,agent.routeRevision]),
    })).sort((a,b) => b.updated-a.updated)
  },[agents, managed, selected, requested])
  useEffect(() => {
    if (!native || !active) {
      cache.current.clear()
      visits.current = []
      setRows(previous => previous.length ? [] : previous)
      setBusy(false)
      return
    }
    const current = plan.find(t => t.selected && !t.detail)
    if (current) visits.current = [current.id,...visits.current.filter(x=>x!==current.id)].slice(0,12)
    const eligible = plan.filter(t=>!t.detail)
    const ids = new Set([
      ...eligible.filter(t=>!t.child).slice(0,36).map(t=>t.id),
      ...eligible.filter(t=>t.child).slice(0,12).map(t=>t.id),
      ...visits.current,
    ])
    // Selection can change scan order, but must never displace a recent owner.
    const targets = plan.filter(t=>t.detail || ids.has(t.id))
      .sort((a,b) => Number(b.selected)-Number(a.selected))
    const versions = new Map(targets.map(t=>[t.id,t.revision]))
    const memo = cache.current
    let dirty = false
    for (const [id,row] of memo) if (versions.get(id) !== row.revision) {
      memo.delete(id)
      dirty = true
    }
    if (dirty) setRows([...memo.values()])
    const now = Date.now()
    const pending = targets.filter(t => {
      const prior = memo.get(t.id)
      if (!prior || t.updated !== prior.updated || prior.requested !== requested) return true
      if (t.detail) return false
      // Promote a warmed background entry on first selection. A background
      // refresh must not immediately erase its deeper page evidence.
      if (t.selected && !prior.focused) return true
      return (!prior.focused || t.selected) && now-prior.checked >= 60000
    })
    if (!pending.length) { setBusy(false); return }
    let live = true
    let timer = 0
    let errors = false
    async function scan() {
      const batch = pending.splice(0,6)
      const hosts = batch.filter(t => !t.detail)
      const found = new Map<string,Found[]>()
      try {
        if (hosts.length) {
          const response = await invoke<SourceGroup[]>('artifact_sources',{ids:hosts.map(t=>t.id),focused:hosts.find(t=>t.selected)?.id ?? null})
          for (const group of response) found.set(group.id,group.items)
        }
        for (const t of batch) if (t.detail && live) {
          const replies = t.detail.events.filter(e=>e.kind === 'assistant' && !e.error)
            .slice(-12).reverse().map(e=>[e.text.slice(-12000),e.at])
          found.set(t.id, replies.length ? await invoke<Found[]>('reply_artifacts',{replies}) : [])
        }
      } catch { errors = true }
      if (!live) return
      for (const t of batch) {
        const items = found.get(t.id) ?? []
        memo.set(t.id,{id:t.id,focused:t.selected && found.has(t.id),revision:t.revision,items,checked:Date.now(),updated:t.updated,requested})
      }
      setRows([...memo.values()])
      if (pending.length) timer = window.setTimeout(scan,90)
      else {
        setBusy(false)
        if (errors) warn('Some recent outputs could not be checked. Try scanning again.')
      }
    }
    setBusy(true)
    timer = window.setTimeout(scan,70)
    return () => { live = false; clearTimeout(timer) }
  },[plan,active,scanned,requested])
  const groups = useMemo(() => {
    if (!active) return []
    const versions = new Map(plan.map(row => [row.id,row.revision]))
    return native ? rows.filter(r=>versions.get(r.id) === r.revision) :
      (['#tasks','#code'].includes(location.hash)?[...codeSample,...sample]:sample).filter(r=>versions.has(r.id))
  }, [active,plan,rows])

  return { active, available:available || !native, groups, busy, warning, toggle, hidden,
    hide(address: string) { setHidden(before => new Set(before).add(address)) },
    rescan() { warn(''); setHidden(new Set()); refresh(value=>value+1) },
  }
}
