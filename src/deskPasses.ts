import { useEffect, useRef } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { actionProblem, letDeskActionThrough, readDeskActions, type DeskAction } from './deskActionRun'
import type { Agent, Snapshot, Space } from './types'
import { validRepository } from './workbenches'

// A pass lets one chat work in one project for some hours without an approval of each step. The
// native side decides whether a pass covers a request and counts it; this file only looks for
// requests that may run now, also while the Handoffs panel is closed.
export type DeskPass = { id: string; from: string; repository: string; name: string; agents: boolean; at: number; until: number; left: number }
export type DeskPassChoice = { from: string; repository: string; name: string; agents: boolean; hours: number; count: number }
export const passHours = [1, 4, 8, 12]
export const passCounts = [10, 30, 100]

export const readDeskPasses = () => invoke<DeskPass[]>('desk_passes')
export const addDeskPass = (choice: DeskPassChoice) => invoke<DeskPass[]>('desk_pass_add', { choice })
export const revokeDeskPass = (id: string) => invoke<DeskPass[]>('desk_pass_revoke', { id })

// Agents of one chat that may run at the same time under a pass, so it cannot use the quota at once.
const together = 3

export const projectOf = (space: Space | undefined) =>
  space?.source.toLowerCase() === 'conductor' && validRepository(space.repository) ? space.repository : ''

const started = (rows: DeskAction[], action: DeskAction) =>
  rows.some(row => row.kind === 'start' && row.from === action.from && row.chat === action.target)

function covers(pass: DeskPass, action: DeskAction, repository: string, rows: DeskAction[]) {
  if (pass.from !== action.from || action.at < pass.at) return false
  if (action.kind === 'start') return pass.agents
  if (action.kind === 'stop' || action.target.startsWith('managed:')) return pass.agents && started(rows, action)
  return action.kind === 'message' && !!repository && pass.repository === repository
}

// When the last message to a chat ended. A scan from before that still shows the chat as idle.
const ended = new Map<string, number>()

async function look({ agents, spaces, scanned }: Snapshot, changed: () => void) {
  const passes = await readDeskPasses()
  if (!passes.length) return
  const rows = await readDeskActions()
  const running = rows.filter(row => row.state === 'running')
  // One message at a time per chat. The next one waits for a fresh look at that chat.
  const taken = new Set(running.map(row => row.target))
  const starts = new Map<string, number>()
  for (const row of running) if (row.kind === 'start') starts.set(row.from, (starts.get(row.from) ?? 0) + 1)
  for (const action of rows.filter(row => row.state === 'waiting')) {
    const agent = agents.find(row => row.id === action.target)
    const repository = projectOf(spaces.find(space => space.id === agent?.space))
    if (!passes.some(pass => covers(pass, action, repository, rows))) continue
    if (action.kind === 'start' ? (starts.get(action.from) ?? 0) >= together : action.kind === 'message' && (taken.has(action.target) || (ended.get(action.target) ?? 0) >= scanned)) continue
    // A chat that is busy gets the message later. Anything else that is in the way waits for the person.
    if (actionProblem(action, agent, en => en)) continue
    if (action.kind === 'start') starts.set(action.from, (starts.get(action.from) ?? 0) + 1)
    else taken.add(action.target)
    // Not awaited: an agent may work for a long time.
    void letDeskActionThrough(action, agent, repository).catch(() => undefined).finally(() => { ended.set(action.target, Date.now()); changed() })
  }
}

// Runs after each scan of the chats that found waiting requests.
export function useDeskPasses(snapshot: Snapshot, changed: () => void) {
  const busy = useRef(false)
  useEffect(() => {
    if (!isTauri() || !snapshot.deskWaiting || busy.current) return
    busy.current = true
    look(snapshot, changed).catch(() => undefined).finally(() => { busy.current = false })
  }, [snapshot, changed])
}
