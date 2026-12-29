import { useEffect, useRef } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { conductorReady } from './ConductorComposer'
import { actionProblem, busyAgents, conductorBusy, letDeskActionThrough, outrun, readDeskActions, type DeskAction } from './deskActionRun'
import type { Snapshot, Space } from './types'

// A pass lets one chat go on for some hours without an approval of each step. The native side
// decides whether a pass covers a request and counts it; this file only looks for requests that
// may run now, also while the Handoffs panel is closed.
export type DeskReach = { kind: 'chat' | 'project'; id: string } | { kind: 'agents' }
export type DeskPass = { id: string; from: string; reach: DeskReach; name: string; at: number; until: number; left: number }
export type DeskPassChoice = { from: string; reach: DeskReach; name: string; hours: number; count: number }
export const passHours = [1, 4, 8, 12]
export const passCounts = [10, 30, 100]

export const readDeskPasses = () => invoke<DeskPass[]>('desk_passes')
export const addDeskPass = (choice: DeskPassChoice) => invoke<DeskPass[]>('desk_pass_add', { choice })
export const revokeDeskPass = (id: string) => invoke<DeskPass[]>('desk_pass_revoke', { id })

// Agents of one chat that may work at the same time under a pass, so it cannot use the quota at once.
const together = 3

// Two projects can have the same name, so the repository is named too.
export const projectName = (space: Space) => [space.project, space.repoLabel].filter(Boolean).join(' · ')

function covers(pass: DeskPass, action: DeskAction, project: string | undefined, rows: DeskAction[]) {
  if (pass.from !== action.from || action.at < pass.at) return false
  const { reach } = pass
  if (action.kind === 'start') return reach.kind === 'agents'
  if (action.kind === 'stop' || action.target.startsWith('managed:'))
    return reach.kind === 'agents' && rows.some(row => row.kind === 'start' && row.from === action.from && row.chat === action.target)
  return action.kind === 'message' && (reach.kind === 'chat' ? reach.id === action.target : reach.kind === 'project' && !!project && reach.id === project)
}

// When the last message to a chat ended. A scan from before that still shows the chat as idle.
const ended = new Map<string, number>()

async function look({ agents, spaces, scanned }: Snapshot, changed: () => void) {
  const passes = await readDeskPasses()
  if (!passes.length) return
  const rows = await readDeskActions()
  // One message at a time per chat. The next one waits for a fresh look at that chat.
  const taken = new Set(rows.filter(row => row.state === 'running').map(row => row.target))
  const working = new Map<string, number>()
  for (const action of rows.filter(row => row.state === 'waiting')) {
    const agent = agents.find(row => row.id === action.target)
    const project = spaces.find(space => space.id === agent?.space)?.projectKey
    if (!passes.some(pass => covers(pass, action, project, rows))) continue
    const message = action.kind === 'message'
    if (message && (taken.has(action.target) || (ended.get(action.target) ?? 0) >= scanned)) continue
    // Nobody checks whether the text still fits, so the chat that asked has to look again.
    if (message && outrun(action, agent)) {
      await invoke('desk_pass_return', { action, project })
      changed()
      continue
    }
    const turn = action.kind === 'start' || action.target.startsWith('managed:') && message
    const count = working.get(action.from) ?? busyAgents(rows, action.from)
    if (turn && count >= together) continue
    // Anything else that is in the way waits for the person.
    if (actionProblem(action, agent, en => en)) continue
    if (action.target.startsWith('s:')) {
      // Claimed only when it can go out at once, so Revoke and the end time stop everything that
      // has not been sent, and a missing Mac permission does not use up the pass.
      if (conductorBusy() || !await conductorReady(agent!)) continue
    }
    if (turn) working.set(action.from, count + 1)
    if (message) taken.add(action.target)
    // Not awaited: an agent may work for a long time.
    void letDeskActionThrough(action, agent, project).catch(() => undefined).finally(() => { ended.set(action.target, Date.now()); changed() })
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
