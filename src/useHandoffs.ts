import { requireExternal } from './projectPolicy'
import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { applyObservations, canHandoff, historyKey, markedDraft, maxRecords, newRecord, restoreHistory, pendingRoute, revision, type Observation, type RouteReview } from './handoffs'
import type { Agent, Handoff, ReviewResult } from './types'

const native = isTauri()
function readHistory() {
  try {
    return { records: native ? restoreHistory(localStorage.getItem(historyKey)) : [], issue: '' }
  } catch {
    return { records: [], issue: 'Could not read local handoff history. New entries will stay in memory.' }
  }
}

export function useHandoffs(agents: Agent[], scanned: number) {
  const [initial] = useState(readHistory)
  const [records, setRecords] = useState<Handoff[]>(initial.records)
  const [storageIssue, setStorageIssue] = useState(initial.issue)
  const [checkIssue, setCheckIssue] = useState('')
  const pending = useRef(false)
  const checking = useRef(false)
  useEffect(() => {
    if (!native || initial.issue || records === initial.records) return
    try {
      if (records.length) localStorage.setItem(historyKey, JSON.stringify(records))
      else localStorage.removeItem(historyKey)
      setStorageIssue('')
    } catch {
      setStorageIssue('Could not save the change to local history. It may be lost on restart.')
    }
  }, [records, initial])

  // The scan clock also drives verification. Completed records retain their historical
  // timestamps even when the original event later drops out of the bounded query.
  useEffect(() => {
    if (!native || !scanned || checking.current) return
    const open = new Set(agents.filter(canHandoff).map(a => a.id))
    const items = records.filter(h => !h.replied && open.has(h.target)).map(({ token, target }) => ({ token, target }))
    if (!items.length) { setCheckIssue(''); return }
    checking.current = true
    void invoke<Observation[]>('handoff_status', { items }).then(results => {
      setCheckIssue('')
      setRecords(previous => applyObservations(previous, results))
    }).catch(() => setCheckIssue('Waiting to recheck Conductor. Showing the last recorded evidence.'))
      .finally(() => { checking.current = false })
  }, [agents, scanned, records])

  async function prepare(source: string, target: string, text: string, review: RouteReview) {
    if (pending.current) throw new Error('A handoff is already opening.')
    if (source === target || ![source, target].every(id => canHandoff(agents.find(a => a.id === id)))) {
      throw new Error('Select two different open Conductor sessions.')
    }
    const { sourceRevision, targetRevision, acknowledged } = review
    if (!sourceRevision || !targetRevision ||
        sourceRevision !== revision(agents.find(a => a.id === source), !native) ||
        targetRevision !== revision(agents.find(a => a.id === target), !native)) {
      throw new Error('The handoff route changed. Check both sessions again.')
    }
    if (pendingRoute(records, source, target).key !== acknowledged) {
      throw new Error('Earlier handoffs changed. Review their status before continuing.')
    }
    requireExternal(source,target)
    const record = newRecord(source, target)
    const draft = markedDraft(text, record.token)
    pending.current = true
    try {
      if (native) {
        const receipt = await invoke<{ opened: boolean }>('prepare_handoff', {
          source, target, sourceRevision, targetRevision, text: draft, token: record.token,
        })
        if (!receipt.opened) record.openFailed = true
      }
      setRecords(previous => [record, ...previous].slice(0, maxRecords))
      return record
    } finally { pending.current = false }
  }

  function review(token: string, result: ReviewResult | null) {
    const at = Date.now()
    setRecords(previous => previous.map(row => {
      if (row.token !== token || !row.replied) return row
      const next = { ...row }
      if (result) next.review = { result, at }
      else delete next.review
      return next
    }))
  }
  function forget(token: string) {
    setRecords(previous => previous.filter(row => row.token !== token))
  }
  function simulate(record: Handoff) {
    if (native) return
    const now = Date.now()
    setRecords(previous => applyObservations(previous, [{
      token: record.token, posted: record.posted ?? now, replied: record.posted ? now : null,
    }]))
  }
  return { records, prepare, review, forget, simulate, issue: storageIssue || checkIssue }
}
