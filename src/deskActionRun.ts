import { invoke } from '@tauri-apps/api/core'
import runtime, { detect, startManagedChat } from './runtimeBridge'
import { conductorCandidate, conductorHeld, conductorReady, postConductor } from './ConductorComposer'
import { postSession, sessionActive, sessionCandidate, sessionHeld, sessionReply } from './SessionComposer'
import { refsFor } from './projectPolicy'
import { agentKey } from './nodes'
import type { Agent, Detail } from './types'

// What another chat asked for through the desk tools. `from` is that chat, as its host named it.
export type DeskAction = {
  id: string; kind: 'message' | 'start' | 'stop' | 'pauseSchedule'; from: string; target: string; name?: string; text?: string; at: number
  state: 'waiting' | 'running' | 'done' | 'declined' | 'failed' | 'unconfirmed'; chat?: string; note?: string; result?: string
}
type Settled = { state: 'done' | 'failed' | 'unconfirmed'; note?: string; result?: string; chat?: string }
type Managed = ReturnType<typeof runtime.read>[number]

export const readDeskActions = () => invoke<DeskAction[]>('desk_actions')
export const decideDeskAction = (action: DeskAction, approve: boolean) => invoke<DeskAction[]>('desk_action_decide', { action, approve })
const report = (id: string, value: Partial<Settled>) => invoke<DeskAction[]>('desk_action_report', { id, report: value })

const agentRow = (id: string) => runtime.read().find(row => row.id === id)

// Why this action cannot run right now, or an empty string. Shown beside a disabled Approve.
export function actionProblem(action: DeskAction, agent: Agent | undefined, l: (en: string, zh: string) => string) {
  if (action.kind === 'start' || action.kind === 'pauseSchedule') return ''
  if (action.target.startsWith('managed:')) {
    const row = agentRow(action.target)
    if (!row) return l('This agent is no longer in this window.', '这个 agent 已不在当前窗口。')
    if (action.kind === 'stop') return row.busy ? '' : l('This agent is not running.', '这个 agent 没有在运行。')
    if (row.busy || row.queued) return l('Wait until this agent finishes its turn.', '请等这个 agent 完成当前这一轮。')
    return row.paused || row.error ? l('This agent is paused. Open it and resume it first.', '这个 agent 已暂停。请先打开它并恢复。') : ''
  }
  if (action.kind !== 'message' || !agent) return l('This chat is not in view. Refresh or show its workspace.', '画布上看不到这个聊天。请刷新，或显示它的工作区。')
  if (agent.id.startsWith('s:')) {
    if (!conductorCandidate(agent)) return l('This Conductor chat is closed or changed.', '这个 Conductor 聊天已关闭或有变化。')
    if (conductorHeld(agent.id)) return l('An earlier message to this chat is not confirmed yet. Check it in Conductor.', '之前发给这个聊天的消息还没有确认送达，请在 Conductor 里查看。')
    return agent.status === 'idle' ? '' : l('Wait until this chat is idle.', '请等这个聊天空闲下来。')
  }
  if (!sessionCandidate(agent)) return l('The app cannot send to this chat.', '应用无法给这个聊天发消息。')
  if (sessionHeld(agent.id)) return l('An earlier message to this chat is not confirmed yet.', '之前发给这个聊天的消息还没有确认送达。')
  return sessionActive(agent, null) ? l('Wait until this chat finishes its turn.', '请等这个聊天完成当前这一轮。') : ''
}

// The reply to the turn that starts after `events` earlier events.
function managedReply(id: string, events: number): Promise<Settled> {
  return new Promise(resolve => {
    let stop = () => {}
    const look = () => {
      const row: Managed | undefined = agentRow(id)
      if (row && (row.busy || row.queued) && !row.paused) return
      if (row?.busy) return
      stop()
      const last = row?.detail.events.slice(events).at(-1)
      if (row && !row.error && last?.kind === 'assistant') resolve({ state: 'done', result: last.report ?? last.text, chat: id })
      else if (row?.unsentDraft || row?.error.startsWith('Not sent')) resolve({ state: 'failed', note: row.error, chat: id })
      else resolve({ state: 'unconfirmed', note: row?.error || 'No confirmed reply.', chat: row ? id : '' })
    }
    stop = runtime.subscribe(look)
    look()
  })
}

// The Conductor adapter works on one chat at a time, so approvals given in a row wait their turn.
let conductor: Promise<unknown> = Promise.resolve()
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = conductor.then(run)
  conductor = next.catch(() => undefined)
  return next
}

async function carryOut(action: DeskAction, agent: Agent | undefined): Promise<Settled> {
  const problem = actionProblem(action, agent, en => en)
  if (problem) return { state: 'failed', note: problem }
  const text = action.text ?? ''
  if (action.kind === 'start') {
    const client = (await detect()).find(item => item.id === action.target)
    if (!client?.installed) return { state: 'failed', note: 'This client is not installed.' }
    // The new agent keeps the project model rules of the chat that asked for it.
    const id = startManagedChat({ harness: client.id, model: '', title: text.split('\n')[0].slice(0, 60), projects: refsFor(agentKey(action.from)) }, text)
    const reply = managedReply(id, 0)
    // The chat that asked can follow or stop the agent while it runs. A failed note is not fatal.
    await report(action.id, { chat: id }).catch(() => undefined)
    return reply
  }
  if (action.kind === 'stop') {
    runtime.act(action.target, 'stop')
    return { state: 'done', note: 'Stop requested. Remote cancellation is not confirmed.' }
  }
  if (action.kind === 'pauseSchedule') {
    const inventory = await invoke<{ tasks: { id: string; state: string; pauseRevision?: string }[] }>('schedule_inventory')
    const task = inventory.tasks.find(item => item.id === action.target)
    if (task?.state !== 'active' || !task.pauseRevision) return { state: 'failed', note: 'This job is not active or changed.' }
    const receipt = await invoke<{ inventory: typeof inventory }>('pause_schedules', { targets: [{ id: task.id, revision: task.pauseRevision }] })
    return receipt.inventory.tasks.find(item => item.id === task.id)?.state === 'paused'
      ? { state: 'done', note: 'Paused.' } : { state: 'unconfirmed', note: 'Check the job in its own app.' }
  }
  if (action.target.startsWith('managed:')) {
    const before = agentRow(action.target)!.detail.events.length
    runtime.act(action.target, 'send', text)
    return managedReply(action.target, before)
  }
  if (action.target.startsWith('s:')) {
    if (!await conductorReady(agent!)) return { state: 'failed', note: 'Sending to Conductor is off, or Agent Canvas has no Accessibility permission. The person can turn it on in the chat’s message box.' }
    const sent = await inTurn(async () => postConductor(agent!, text))
    if (sent === 'sent') return { state: 'done', note: 'Sent. The reply appears in that chat.' }
    return sent === 'blocked' ? { state: 'failed', note: 'Conductor did not take the message. Nothing was sent.' }
      : { state: 'unconfirmed', note: 'Delivery unconfirmed. Check the chat in Conductor.' }
  }
  // A log can look quiet in the middle of a turn, so read its end first, as the message box does.
  const detail = await invoke<Detail>('detail', { id: agent!.id, before: null, handoff: false })
  if (!detail.events.length || sessionActive(agent!, detail)) return { state: 'failed', note: 'This chat has not finished its turn.' }
  const sent = await postSession(agent!, text)
  if (sent === 'sent') return { state: 'done', result: sessionReply(agent!.id) }
  return sent === 'blocked' ? { state: 'failed', note: 'Not sent. Check the chat.' } : { state: 'unconfirmed', note: 'Delivery unconfirmed. Check the original chat.' }
}

// The approval is recorded first, and only one approval of a request succeeds. An action that
// started is never run again: when its end is unknown it is reported as unconfirmed.
export async function approveDeskAction(action: DeskAction, agent: Agent | undefined, started: (rows: DeskAction[]) => void) {
  started(await decideDeskAction(action, true))
  let outcome: Settled
  try { outcome = await carryOut(action, agent) }
  // Sending functions throw only before anything is sent. A failed pause may have changed the file.
  catch (error) { outcome = { state: action.kind === 'pauseSchedule' ? 'unconfirmed' : 'failed', note: error instanceof Error ? error.message : typeof error === 'string' ? error : 'No confirmed result.' } }
  return report(action.id, outcome)
}
