import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { Bot, CalendarClock, Send, Square } from 'lucide-react'
import type { AgentNode } from './nodes'
import { agentKey } from './nodes'
import { modeExplanation, nodeMode } from './agentMode'
import { profiles } from './profileData'
import { chatLanguage } from './CanvasComposer'
import { deskChatLabel, deskTime } from './DeskDrafts'
import { DeskAccess, useHeldRows } from './DeskAccess'
import { DeskPasses, ScopePicker, onlyThis, passFor, type DeskScope } from './DeskPasses'
import { addDeskPass, readDeskPasses, revokeDeskPass, type DeskPass } from './deskPasses'
import { actionProblem, targetMoved, approveDeskAction, decideDeskAction, readDeskActions, type DeskAction } from './deskActionRun'

const icons = { message: Send, start: Bot, stop: Square, pauseSchedule: CalendarClock, moveSchedule: CalendarClock }

// Requests other chats made through the desk tools, together with their requests to read. Each needs
// its own answer unless the person lets the chat go on without asking, and the whole text is shown, because that is exactly what will be sent.
export function DeskInbox({ nodes, changed }: { nodes: Map<string, AgentNode>; changed: () => void }) {
  const zh = useSyncExternalStore(profiles.subscribe, chatLanguage)
  const l = (en: string, cn: string) => zh ? cn : en
  const [actions, setActions] = useState<DeskAction[]>()
  const [pressed, press] = useState<ReadonlySet<string>>(new Set())
  const once = useRef(new Set<string>())
  const [passes, setPasses] = useState<DeskPass[]>([])
  const [scopes, setScopes] = useState<ReadonlyMap<string, DeskScope>>(new Map())
  const [issue, setIssue] = useState(false)
  const refresh = useCallback(() => {
    readDeskActions().then(setActions, () => setActions(old => old ?? []))
    readDeskPasses().then(setPasses, () => undefined)
  }, [])
  useEffect(() => {
    if (!isTauri()) return
    refresh()
    const timer = window.setInterval(refresh, 4000)
    return () => window.clearInterval(timer)
  }, [refresh])
  const { shown, later, show } = useHeldRows(actions?.filter(a => a.state === 'waiting'))
  if (!isTauri() || !actions) return null
  function answer(action: DeskAction, approve: boolean) {
    if (once.current.has(action.id)) return
    once.current.add(action.id)
    press(ids => new Set(ids).add(action.id))
    const agent = nodes.get(agentKey(action.target))?.agent ?? undefined
    // A wider scope starts only once this approval is recorded, and covers only later requests.
    const wider = approve ? passFor(action, scopes.get(action.id) ?? onlyThis, nodes) : undefined
    const started = (rows: DeskAction[]) => {
      setActions(rows)
      setIssue(false)
      if (wider) addDeskPass(wider).then(setPasses, () => setIssue(true))
    }
    const done = approve ? approveDeskAction(action, agent, started) : decideDeskAction(action, false)
    done.then(setActions, refresh).finally(changed)
  }
  const label = (id: string) => deskChatLabel(id, nodes, zh)
  const client = (id: string) => id === 'claude' ? 'Claude Code' : 'Codex'
  const kinds = {
    message: l('Send a message', '发送消息'), start: l('Start a new agent', '启动新 agent'),
    stop: l('Stop an agent', '停止 agent'), pauseSchedule: l('Pause a scheduled job', '暂停定时任务'),
    moveSchedule: l('Move a scheduled job', '推迟定时任务'),
  }
  const states = {
    waiting: l('Waiting for you', '等你确认'), running: l('Running', '进行中'), done: l('Done', '已完成'),
    declined: l('Declined', '已拒绝'), failed: l('Not done', '没有执行'), unconfirmed: l('Unconfirmed', '未确认'),
  }
  function effect(action: DeskAction) {
    if (action.kind === 'stop') return l('Ends the current turn. Work it has not saved is lost.', '结束当前这一轮，未保存的工作会丢失。')
    if (action.kind === 'pauseSchedule') return l('Resume it in its own app.', '要恢复请到它自己的应用里操作。')
    if (action.kind === 'moveSchedule') return l(`Every run starts ${action.text} minutes later than now. To move it back, open Schedules or its own app.`, `以后每次都比现在晚 ${action.text} 分钟开始。要改回来，请到「定时任务」或它自己的应用里操作。`)
    const quota = l('Uses your sign-in and quota.', '使用你的登录账户和额度。')
    if (action.kind === 'start') return `${modeExplanation(action.target, 'agent', zh, true)} ${quota} ${l('The reply goes back to the chat that asked.', '回复会交给提出请求的聊天。')}`
    if (action.target.startsWith('s:')) return `${l('Sent in Conductor with that chat’s own permissions.', '在 Conductor 里发送，使用那个聊天自己的权限。')} ${quota}`
    const provider = action.target.startsWith('l:') ? action.target.split(':')[1] : nodes.get(agentKey(action.target))?.agent?.provider ?? ''
    const scope = action.target.startsWith('l:') ? modeExplanation(provider, nodeMode(action.target, provider), zh) : ''
    return [scope, quota, l('The reply goes back to the chat that asked.', '回复会交给提出请求的聊天。')].filter(Boolean).join(' ')
  }
  const target = (action: DeskAction) => action.kind === 'start' ? client(action.target) : action.kind === 'pauseSchedule' || action.kind === 'moveSchedule' ? [action.name, action.target].filter(Boolean).join(' · ') : label(action.target)
  const now = new Map(actions.map(action => [action.id, action.state]))
  const listed = new Set(shown.map(action => action.id))
  const rest = actions.filter(a => a.state !== 'waiting' && !listed.has(a.id)).reverse().filter((a, i) => a.pass || i < 10)
  const notes = new Map(actions.map(action => [action.id, action.note]))
  const title = l('Requests from chats', '聊天提出的请求')
  const above = !!shown.length && <section className="relay-drafts" aria-label={title}>
    <p className="relay-fine">{title} · {actions.filter(a => a.state === 'waiting').length}</p>
    {shown.map(action => {
      const Icon = icons[action.kind]
      const state = now.get(action.id)
      const open = state === 'waiting' && !pressed.has(action.id)
      const problem = open ? actionProblem(action, nodes.get(agentKey(action.target))?.agent ?? undefined, l) : ''
      const agent = nodes.get(agentKey(action.target))?.agent ?? undefined
      const moved = open && !problem && targetMoved(action, agent)
      // Only refusals from before this request, so the row never grows while it is open.
      const declined = actions.filter(a => a.state === 'declined' && a.at < action.at && a.kind === action.kind && a.from === action.from && a.target === action.target).length
      const status = open ? problem || (moved ? l('This chat had new activity after the request. Check it before you approve.', '提出请求之后，这个聊天又有新动静。批准前请先看一眼。') : l('Ready.', '可以执行。')) : notes.get(action.id) || (state ? states[state] : l('No longer waiting', '已不在等待'))
      return <div className="relay-row" key={action.id} role="group" aria-label={kinds[action.kind]}>
        <span className="relay-row-title"><Icon size={13} /> {kinds[action.kind]} · {open ? deskTime(action.at, zh) : state ? states[state] : l('No longer waiting', '已不在等待')}</span>
        <span>{l('Asked by', '提出者')}: {label(action.from)}</span>
        <strong>{l('Target', '目标')}: {target(action)}</strong>
        {action.text && action.kind !== 'moveSchedule' && <pre className="relay-text relay-whole" tabIndex={0}>{action.text}</pre>}
        {declined > 0 && <small>{l(`You declined ${declined} similar request${declined > 1 ? 's' : ''} from this chat in the last 24 hours.`, `过去 24 小时内，你拒绝过这个聊天的 ${declined} 条同类请求。`)}</small>}
        <small>{effect(action)}</small>
        <ScopePicker action={action} scope={scopes.get(action.id) ?? onlyThis} pick={scope => setScopes(all => new Map(all).set(action.id, scope))} disabled={!open} nodes={nodes} zh={zh} />
        <div className="relay-answers">
          <button type="button" className="toolbar-button" disabled={!open} onClick={() => answer(action, false)}>{l('Decline', '拒绝')}</button>
          <button type="button" className="toolbar-button" disabled={!open || !!problem} onClick={() => answer(action, true)}>{scopes.get(action.id)?.reach ? l('Approve and let through', '批准并放行') : l('Approve once', '批准这一次')}</button>
        </div>
        <small className={'relay-ready' + (problem || moved ? ' relay-notice' : '')}>{status}</small>
      </div>
    })}
  </section>
  const revoke = (id: string) => { revokeDeskPass(id).then(setPasses, refresh).finally(changed) }
  const below = <><DeskPasses passes={passes} issue={issue} revoke={revoke} nodes={nodes} zh={zh} />{!!rest.length && <section className="relay-drafts" aria-label={l('Past requests from chats', '聊天提出过的请求')}>
    <p className="relay-fine">{l('Past requests from chats', '聊天提出过的请求')}</p>
    {rest.map(action => <div className="relay-row" key={action.id}>
      <span className="relay-row-title">{kinds[action.kind]} · {states[action.state]}</span>
      <strong>{target(action)}</strong>
      <small>{l('Asked by', '提出者')}: {label(action.from)} · {deskTime(action.at, zh)}</small>
      {action.pass && <><small>{l('Ran without asking, under your permission.', '按你的放行执行，没有逐条询问。')}</small>{action.text && <pre className="relay-text" tabIndex={0}>{action.text}</pre>}</>}
      {action.note && <small>{action.note}</small>}
    </div>)}
  </section>}</>
  return <DeskAccess nodes={nodes} above={above} below={below} later={later} show={show} changed={changed} />
}
