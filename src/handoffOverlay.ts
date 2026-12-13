import type { Handoff } from './types.ts'

export function handoffStage(record: Handoff) {
  if (record.replied !== null) return 'Reply'
  if (record.posted !== null) return 'Posted'
  return 'Draft'
}

export function newestHandoffs(records: Handoff[], highlighted: Handoff | null) {
  const pairs = new Map<string, Handoff>()
  const pairKey = (record: Handoff) => JSON.stringify([record.source, record.target])
  for (const record of records) {
    if (record.source === record.target) continue
    const key = pairKey(record)
    const prior = pairs.get(key)
    if (!prior || prior.at <= record.at) pairs.set(key, record)
  }
  if (highlighted && highlighted.source !== highlighted.target) {
    pairs.set(pairKey(highlighted), highlighted)
  }
  return Array.from(pairs.values()).sort((a, b) => {
    const active = Number(b.token === highlighted?.token) - Number(a.token === highlighted?.token)
    return active || b.at - a.at
  })
}
