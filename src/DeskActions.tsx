import { useEffect, useState, useSyncExternalStore } from 'react'
import { Bot, CalendarClock, Send, Square } from 'lucide-react'
import type { AgentNode } from './nodes'
import { agentKey } from './nodes'
import { modeExplanation, nodeMode } from './agentMode'
import { profiles } from './profileData'
import { chatLanguage } from './CanvasComposer'
import { deskChatLabel, deskTime } from './DeskDrafts'
import { actionProblem, type DeskAction } from './deskActionRun'

const icons = { message: Send, start: Bot, stop: Square, pauseSchedule: CalendarClock }

// Requests other chats made through the desk tools. Each needs its own answer, and the whole text
// is shown, because that is exactly what will be sent.
export function DeskActions({ actions, nodes, approve, decline, refresh }: {
  actions: DeskAction[]; nodes: Map<string, AgentNode>
  approve: (action: DeskAction) => void; decline: (action: DeskAction) => void; refresh: () => void
}) {
  const zh = useSyncExternalStore(profiles.subscribe, chatLanguage)
  const l = (en: string, cn: string) => zh ? cn : en
  const [pressed, press] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const timer = window.setInterval(refresh, 4000)
    return () => window.clearInterval(timer)
  }, [refresh])
  if (!actions.length) return null
  const label = (id: string) => deskChatLabel(id, nodes, zh)
  const client = (id: string) => id === 'claude' ? 'Claude Code' : 'Codex'
  const kinds = {
    message: l('Send a message', '发送消息'), start: l('Start a new agent', '启动新 agent'),
    stop: l('Stop an agent', '停止 agent'), pauseSchedule: l('Pause a scheduled job', '暂停定时任务'),
  }
  const states = {
    waiting: l('Waiting for you', '等你确认'), running: l('Running', '进行中'), done: l('Done', '已完成'),
    declined: l('Declined', '已拒绝'), failed: l('Not done', '没有执行'), unconfirmed: l('Unconfirmed', '未确认'),
  }
  function effect(action: DeskAction) {
    if (action.kind === 'stop') return l('Ends the current turn. Work it has not saved is lost.', '结束当前这一轮，未保存的工作会丢失。')
    if (action.kind === 'pauseSchedule') return l('Resume it in its own app.', '要恢复请到它自己的应用里操作。')
    const quota = l('Uses your sign-in and quota.', '使用你的登录账户和额度。')
    if (action.kind === 'start') return `${modeExplanation(action.target, 'agent', zh, true)} ${quota} ${l('The reply goes back to the chat that asked.', '回复会交给提出请求的聊天。')}`
    if (action.target.startsWith('s:')) return `${l('Sent in Conductor with that chat’s own permissions.', '在 Conductor 里发送，使用那个聊天自己的权限。')} ${quota}`
    const provider = action.target.startsWith('l:') ? action.target.split(':')[1] : nodes.get(agentKey(action.target))?.agent?.provider ?? ''
    const scope = action.target.startsWith('l:') ? modeExplanation(provider, nodeMode(action.target, provider), zh) : ''
    return [scope, quota, l('The reply goes back to the chat that asked.', '回复会交给提出请求的聊天。')].filter(Boolean).join(' ')
  }
  const target = (action: DeskAction) => action.kind === 'start' ? client(action.target) : action.kind === 'pauseSchedule' ? action.name || action.target : label(action.target)
  const waiting = actions.filter(a => a.state === 'waiting')
  const rest = actions.filter(a => a.state !== 'waiting').reverse().slice(0, 10)
  const title = l('Requests from chats', '聊天提出的请求')
  return <section className="relay-drafts" aria-label={title}>
    <p className="relay-fine">{title} · {waiting.length}</p>
    {waiting.map(action => {
      const Icon = icons[action.kind]
      const problem = actionProblem(action, nodes.get(agentKey(action.target))?.agent ?? undefined, l)
      const answered = pressed.has(action.id)
      const answer = (run: (action: DeskAction) => void) => { press(ids => new Set(ids).add(action.id)); run(action) }
      return <div className="relay-row" key={action.id} role="group" aria-label={kinds[action.kind]}>
        <span className="relay-row-title"><Icon size={13} /> {kinds[action.kind]} · {deskTime(action.at, zh)}</span>
        <span>{l('Asked by', '提出者')}: {label(action.from)}</span>
        <strong>{l('Target', '目标')}: {target(action)}</strong>
        {action.text && <pre className="relay-text" tabIndex={0}>{action.text}</pre>}
        <small>{effect(action)}</small>
        {problem && <small className="relay-notice">{problem}</small>}
        <button type="button" className="toolbar-button" disabled={answered} onClick={() => answer(decline)}>{l('Decline', '拒绝')}</button>
        <button type="button" className="toolbar-button" disabled={answered || !!problem} onClick={() => answer(approve)}>{l('Approve once', '批准这一次')}</button>
      </div>
    })}
    {rest.map(action => <div className="relay-row" key={action.id}>
      <span className="relay-row-title">{kinds[action.kind]} · {states[action.state]}</span>
      <strong>{target(action)}</strong>
      <small>{l('Asked by', '提出者')}: {label(action.from)} · {deskTime(action.at, zh)}</small>
      {action.note && <small>{action.note}</small>}
    </div>)}
  </section>
}
