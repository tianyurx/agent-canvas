import { routeProblem, refsFor } from './projectPolicy'
import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import harnesses from './harnesses.json' with { type: 'json' }
import type { Agent } from './types'

type Choice = { label: string; description: string; grant: boolean }
type Field = { question: string; options: Choice[]; multi: boolean; free: boolean }
export type Question = {
  id: string; node: string; harness: string; expiresAt: number
  prompt: { title: string; detail: string; fields: Field[]; permission: boolean }
}
export type Response = { picks: number[]; text: string }
type Answer = { cancel: boolean; fields: Response[] }
const choice = (label: string, description: string, grant = false) => ({ label, description, grant })
function samples(): Question[] {
  const expiresAt = Date.now() + 3600000
  return [
    { node: 'orbit-main', harness: 'codex', id: 'demo-export', expiresAt, prompt: {
      title: 'Release export', detail: 'Choose the defaults for the new export menu.', permission: false,
      fields: [
        { question: 'Which format should be the default?', options: [
          choice('CSV', 'Open the report in a spreadsheet.'), choice('JSON', 'Keep nested fields for other tools.'),
        ], multi: false, free: true },
        { question: 'Which releases should appear?', options: [
          choice('Latest release', ''), choice('This quarter', ''), choice('All releases', ''),
        ], multi: false, free: false },
      ],
    } },
    { node: 'atlas-main', harness: 'claude', id: 'demo-layout', expiresAt, prompt: {
      title: 'Canvas layout', detail: 'I can simplify the session cards before the next review.', permission: false,
      fields: [{ question: 'Which details should stay visible?', multi: true, free: true, options: [
        choice('Agent status', 'Show which agents are working or waiting.'),
        choice('Last update', 'Show when the latest reply arrived.'),
        choice('Branch name', 'Keep the checkout visible on the card.'),
      ] }],
    } },
    { node: 'signal-main', harness: 'opencode', id: 'demo-review', expiresAt, prompt: {
      title: 'Read the release checklist', detail: 'Action     Read file\nPath       /demo/release/checklist.md', permission: true,
      fields: [{ question: 'Allow access to this file?', multi: false, free: false, options: [
        choice('Allow once', 'Read this file for the current request.', true), choice('Decline', 'Keep the file private.'),
      ] }],
    } },
  ]
}

// A changed prompt must invalidate both the draft and permission review, even
// for a provider that reuses the same title or request identifier.
export const identity = (row: Question) => JSON.stringify([row.id, row.node, row.harness, row.expiresAt, row.prompt])
export const provider = (row: Question) => harnesses.find(h => h.id === row.harness)?.name ?? row.harness
export const fresh = (row: Question) => row.expiresAt > Date.now()
export const complete = (row: Question, fields: Response[]) => fields.length === row.prompt.fields.length &&
  fields.length > 0 && fields.every(({ picks, text }, index) => {
    const field = row.prompt.fields[index]
    if (text) return !row.prompt.permission && !picks.length && field.free && !!text.trim() && text.length <= 1000
    return picks.length > 0 && (picks.length === 1 || (field.multi && !row.prompt.permission)) &&
      picks.every((i, n) => !!field.options[i] && (!n || picks[n - 1] < i))
  })

async function bounded<T>(pending: Promise<T>, ms: number) {
  let timer = 0
  try {
    return await Promise.race([pending, new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(Error('Timeout')), ms)
    })])
  } finally { clearTimeout(timer) }
}

export function useQuestions(native: boolean, agents: Agent[]) {
  const demo = !native && location.hash === '#questions'
  const [rows, setRows] = useState<Question[]>(() => demo ? samples() : [])
  const [open, setOpen] = useState(demo)
  const [selected, select] = useState(() => rows[0] ? identity(rows[0]) : '')
  const [notice, report] = useState('')
  const [offline, setOffline] = useState(false)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const attempted = useRef(new Set<string>())
  const reading = useRef<Promise<Question[] | undefined> | null>(null)
  const active = open || rows.length > 0
  const refresh = useCallback(() => {
    if (reading.current) return reading.current
    reading.current = bounded(invoke<Question[]>('pending_questions'), 4000).then(items => {
      const next = items.filter(item => fresh(item) && !attempted.current.has(item.id))
      setRows(prior => JSON.stringify(next) === JSON.stringify(prior) ? prior : next)
      // The selection key includes the full prompt so a changed request clears
      // its review. Release that text as soon as the prompt is withdrawn.
      select(prior => prior && !next.some(item => identity(item) === prior) ? 'closed' : prior)
      setOffline(false)
      return next
    }).catch(() => { setOffline(true); return undefined }).finally(() => { reading.current = null })
    return reading.current
  }, [])
  useEffect(() => {
    if (!native) return
    // A signal can arrive between the native read and IPC resolving with an
    // empty list. Always follow such a read once, even when polling is idle.
    let live = true
    const sync = () => {
      if (reading.current) void reading.current.then(() => { if (live) void refresh() })
      else void refresh()
    }
    void refresh()
    window.addEventListener('canvas-questions-changed', sync)
    window.addEventListener('focus', sync)
    return () => {
      live = false
      window.removeEventListener('canvas-questions-changed', sync)
      window.removeEventListener('focus', sync)
    }
  }, [native, refresh])
  useEffect(() => {
    if (!native || !active) return
    const timer = window.setInterval(refresh, 1000)
    return () => window.clearInterval(timer)
  }, [native, active, refresh])

  function show(node?: string) {
    const target = node ? rows.find(row => row.node === node) : rows[0]
    if (!target) return
    select(identity(target))
    report('')
    setOpen(true)
  }
  async function answer(row: Question, answer: Answer) {
    const key = identity(row)
    if (sending.current || attempted.current.has(row.id) || selected !== key || offline ||
      (answer.cancel ? answer.fields.length > 0 : !complete(row, answer.fields))) return
    sending.current = true
    setBusy(true)
    report('Checking the live request…')
    try {
      const current = native ? await refresh() : rows
      if (!fresh(row) || !current?.some(item => identity(item) === key)) {
        report('Request unavailable. Nothing was sent.')
        return
      }
      if(native&&!answer.cancel){
        const problem=routeProblem(refsFor('agent:'+row.node))
        if(problem){report(problem);return}
      }
      // Never retry after handing control to the bridge. A missing receipt
      // cannot establish whether the provider received a response.
      attempted.current.add(row.id)
      report('Queued for ' + provider(row) + '. Waiting for the connection…')
      if (native) await bounded(invoke<void>('answer_question', { id: row.id, answer }), 12000)
      else await new Promise(resolve => setTimeout(resolve, 200))
      const action = answer.cancel ? 'Cancellation' : row.prompt.permission ? 'Decision' : 'Reply'
      report(native ? action + ' forwarded to ' + provider(row) + '. Agent receipt and execution are unconfirmed.'
        : 'Demo · ' + action + ' simulated. Nothing was sent.')
    } catch {
      report('Delivery unconfirmed. Check the original session before taking further action.')
    } finally {
      if (attempted.current.has(row.id)) {
        setRows(current => current.filter(item => item.id !== row.id))
        select('')
        if (native) void refresh()
      }
      sending.current = false
      setBusy(false)
    }
  }
  return { rows, agents, open, show, selected, select, answer, notice, busy, offline, demo,
    close: () => { if (!sending.current) { select(''); setOpen(false) } } }
}
