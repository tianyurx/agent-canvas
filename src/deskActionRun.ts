import { invoke } from '@tauri-apps/api/core'
import runtime, { detect, startManagedChat } from './runtimeBridge'
import { conductorCandidate, conductorHeld, conductorReady, postConductor } from './ConductorComposer'
import { postSession, sessionActive, sessionCandidate, sessionHeld, sessionReply } from './SessionComposer'
import { refsFor, routeProblem } from './projectPolicy'
import type { PlannedOutcome } from './runtime'
import { agentKey } from './nodes'
import type { Agent, Detail } from './types'

// What another chat asked for through the desk tools. `from` is that chat, as its host named it.
export type DeskAction = {
  id: string; kind: 'message' | 'start' | 'stop' | 'pauseSchedule' | 'moveSchedule'; from: string; target: string; name?: string; text?: string; at: number
  state: 'waiting' | 'running' | 'done' | 'declined' | 'failed' | 'unconfirmed'; chat?: string; note?: string; result?: string; pass?: boolean
}
type Settled = { state: 'done' | 'failed' | 'unconfirmed'; note?: string; result?: string; chat?: string }

export const readDeskActions = () => invoke<DeskAction[]>('desk_actions')
export const decideDeskAction = (action: DeskAction, approve: boolean) => invoke<DeskAction[]>('desk_action_decide', { action, approve })
// A job file may have changed even when the call failed, so that end is never called a failure.
const scheduled = (action: DeskAction) => action.kind === 'pauseSchedule' || action.kind === 'moveSchedule'
const report = (id: string, value: Partial<Settled>) => invoke<DeskAction[]>('desk_action_report', { id, report: value })

// Text and replies move between the two chats, so the model rules of both projects apply.
const projects = (action: DeskAction) => [...new Set([...refsFor(agentKey(action.from)), ...refsFor(agentKey(action.target))])]
const agentRow = (id: string) => runtime.read().find(row => row.id === id)

// Whether the target had activity after the request was made, so the text may answer an older state.
export function targetMoved(action: DeskAction, agent: Agent | undefined) {
  if (action.kind !== 'message') return false
  const updated = action.target.startsWith('managed:') ? agentRow(action.target)?.at : agent?.updated
  return !!updated && updated > action.at
}

// Whether the target is working or did something since the request, so the text may not fit any more.
export function outrun(action: DeskAction, agent: Agent | undefined) {
  const row = action.target.startsWith('managed:') ? agentRow(action.target) : undefined
  return !!(row ? row.busy || row.queued : agent?.status === 'working') || targetMoved(action, agent)
}

// How many agents that this chat started work now. One that is just starting has no id yet.
export function busyAgents(rows: DeskAction[], from: string) {
  const mine = rows.filter(row => row.kind === 'start' && row.from === from)
  return mine.filter(row => row.chat ? agentRow(row.chat)?.busy || agentRow(row.chat)?.queued : row.state === 'running').length
}

// Why this action cannot run right now, or an empty string. Shown beside a disabled Approve.
export function actionProblem(action: DeskAction, agent: Agent | undefined, l: (en: string, zh: string) => string) {
  if (action.kind === 'start' || scheduled(action)) return ''
  if (action.target.startsWith('managed:')) {
    const row = agentRow(action.target)
    if (!row) return l('This agent is no longer in this window.', '这个 agent 已不在当前窗口。')
    if (action.kind === 'stop') return row.busy ? '' : l('This agent is not running.', '这个 agent 没有在运行。')
    if (row.busy || row.queued) return l('Wait until this agent finishes its turn.', '请等这个 agent 完成当前这一轮。')
    if (row.paused || row.error) return l('This agent is paused. Open it and resume it first.', '这个 agent 已暂停。请先打开它并恢复。')
    return routeProblem([...new Set([...row.projects ?? [], ...refsFor(agentKey(action.from))])], row) ?? ''
  }
  if (action.kind !== 'message' || !agent) return l('This chat is not in view. Refresh or show its workspace.', '画布上看不到这个聊天。请刷新，或显示它的工作区。')
  const rule = routeProblem(projects(action))
  if (rule) return rule
  if (agent.id.startsWith('s:')) {
    if (!conductorCandidate(agent)) return l('This Conductor chat is closed or changed.', '这个 Conductor 聊天已关闭或有变化。')
    if (conductorHeld(agent.id)) return l('An earlier message to this chat is not confirmed yet. Check it in Conductor.', '之前发给这个聊天的消息还没有确认送达，请在 Conductor 里查看。')
    return agent.status === 'idle' ? '' : l('Wait until this chat is idle.', '请等这个聊天空闲下来。')
  }
  if (!sessionCandidate(agent)) return l('The app cannot send to this chat.', '应用无法给这个聊天发消息。')
  if (sessionHeld(agent.id)) return l('An earlier message to this chat is not confirmed yet.', '之前发给这个聊天的消息还没有确认送达。')
  return sessionActive(agent, null) ? l('Wait until this chat finishes its turn.', '请等这个聊天完成当前这一轮。') : ''
}

// The reply to this one message. Other messages the person sends to the agent are never reported.
function settled(chat: string, turn: PlannedOutcome): Settled {
  if (turn.state === 'replied') return { state: 'done', result: turn.text, chat }
  if (turn.state === 'notSent') return { state: 'failed', note: turn.text || 'Not sent.', chat }
  return { state: 'unconfirmed', note: turn.text || 'No confirmed reply.', chat }
}

// A question from the agent is answered by the person in the app. Meanwhile the chat that asked
// is told why it waits, and nothing of the question itself.
async function followed(action: DeskAction, chat: string, turn: Promise<PlannedOutcome>): Promise<Settled> {
  let asks = false, open = true
  const look = () => {
    invoke<{ node: string }[]>('pending_questions').then(async rows => {
      const now = rows.some(row => row.node === chat)
      if (!open || now === asks) return
      asks = now
      await report(action.id, { chat, note: now ? 'The agent asked a question. It waits for the person to answer in Agent Canvas.' : '' })
    }).catch(() => undefined)
  }
  window.addEventListener('canvas-questions-changed', look)
  try { return settled(chat, await turn) }
  finally {
    open = false
    window.removeEventListener('canvas-questions-changed', look)
  }
}

// The Conductor adapter works on one chat at a time, so approvals given in a row wait their turn.
let conductor: Promise<unknown> = Promise.resolve()
let sending = 0
export const conductorBusy = () => sending > 0
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  sending++
  const next = conductor.then(run).finally(() => { sending-- })
  conductor = next.catch(() => undefined)
  return next
}

async function carryOut(action: DeskAction, agent: Agent | undefined, queue = inTurn): Promise<Settled> {
  const problem = actionProblem(action, agent, en => en)
  if (problem) return { state: 'failed', note: problem }
  const text = action.text ?? ''
  if (action.kind === 'start') {
    const client = (await detect()).find(item => item.id === action.target)
    if (!client?.installed) return { state: 'failed', note: 'This client is not installed.' }
    // The new agent keeps the project model rules of the chat that asked for it.
    let told!: (turn: PlannedOutcome) => void
    const turn = new Promise<PlannedOutcome>(resolve => { told = resolve })
    const id = startManagedChat({ harness: client.id, model: '', title: text.split('\n')[0].slice(0, 60), projects: refsFor(agentKey(action.from)) }, text, '', [], told)
    // The chat that asked can follow or stop the agent while it runs. A failed note is not fatal.
    await report(action.id, { chat: id }).catch(() => undefined)
    return followed(action, id, turn)
  }
  if (action.kind === 'stop') {
    runtime.act(action.target, 'stop')
    return { state: 'done', note: 'Stop requested. Remote cancellation is not confirmed.' }
  }
  if (scheduled(action)) {
    const inventory = await invoke<{ tasks: { id: string; state: string; pauseRevision?: string; revision?: string; rule: string }[] }>('schedule_inventory')
    const task = inventory.tasks.find(item => item.id === action.target)
    if (action.kind === 'moveSchedule') {
      if (task?.state !== 'active' || !task.revision) return { state: 'failed', note: 'This job is not active or changed.' }
      // The request was approved for the time shown in it, not for whatever the job was changed to since.
      if (!action.name?.endsWith(task.rule)) return { state: 'failed', note: 'The time of this job changed after the request. Ask again.' }
      const receipt = await invoke<{ inventory: typeof inventory }>('schedule_apply', { id: task.id, revision: task.revision, minutes: Number(text) })
      const rule = receipt.inventory.tasks.find(item => item.id === task.id)?.rule
      return rule && rule !== task.rule ? { state: 'done', note: `Moved ${text} minutes later. New rule: ${rule}` } : { state: 'unconfirmed', note: 'Check the job in its own app.' }
    }
    if (task?.state !== 'active' || !task.pauseRevision) return { state: 'failed', note: 'This job is not active or changed.' }
    const receipt = await invoke<{ inventory: typeof inventory }>('pause_schedules', { targets: [{ id: task.id, revision: task.pauseRevision }] })
    return receipt.inventory.tasks.find(item => item.id === task.id)?.state === 'paused'
      ? { state: 'done', note: 'Paused.' } : { state: 'unconfirmed', note: 'Check the job in its own app.' }
  }
  if (action.target.startsWith('managed:')) {
    const turn = new Promise<PlannedOutcome>(resolve => runtime.tell(action.target, text, refsFor(agentKey(action.from)), resolve))
    return followed(action, action.target, turn)
  }
  if (action.target.startsWith('s:')) {
    if (!await conductorReady(agent!)) return { state: 'failed', note: 'Sending to Conductor is off, or Agent Canvas has no Accessibility permission. The person can turn it on in the chat’s message box.' }
    const sent = await queue(async () => postConductor(agent!, text))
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
  return finish(action, () => carryOut(action, agent))
}

// The same for a request that a pass covers.
export async function letDeskActionThrough(action: DeskAction, agent: Agent | undefined, project: string | undefined) {
  const claim = () => invoke<DeskAction[]>('desk_pass_claim', { action, project })
  if (!action.target.startsWith('s:')) {
    await claim()
    return finish(action, () => carryOut(action, agent))
  }
  // Claimed inside the queue, right before it is sent.
  return inTurn(async () => {
    await claim()
    return finish(action, () => carryOut(action, agent, run => run()))
  })
}

async function finish(action: DeskAction, run: () => Promise<Settled>) {
  let outcome: Settled
  try { outcome = await run() }
  // Sending functions throw only before anything is sent. A failed schedule change may have changed the file.
  catch (error) { outcome = { state: scheduled(action) ? 'unconfirmed' : 'failed', note: error instanceof Error ? error.message : typeof error === 'string' ? error : 'No confirmed result.' } }
  return report(action.id, outcome)
}
