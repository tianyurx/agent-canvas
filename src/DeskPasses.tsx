import { Timer } from 'lucide-react'
import type { AgentNode } from './nodes'
import { agentKey } from './nodes'
import { deskChatLabel, deskTime } from './DeskDrafts'
import type { DeskAction } from './deskActionRun'
import { passCounts, passHours, projectName, type DeskPass, type DeskPassChoice, type DeskReach } from './deskPasses'

export type DeskScope = { reach?: DeskReach; hours: number; count: number }
export const onlyThis: DeskScope = { hours: 8, count: 30 }

// How far an approval may reach. The narrowest comes first and is always preselected.
function reaches(action: DeskAction, nodes: Map<string, AgentNode>, l: (en: string, zh: string) => string) {
  const list: { reach?: DeskReach; label: string; name: string }[] = [{ label: l('Only this request', '只这一次'), name: '' }]
  // A chat that its host did not identify cannot hold a pass: nobody could say which chat it is.
  if (action.from.startsWith('p:')) return list
  const node = nodes.get(agentKey(action.target))
  if (action.kind === 'start') list.push({ reach: { kind: 'agents' }, label: l('This chat and the agents it starts', '这个聊天和它启动的 agent'), name: '' })
  if (action.kind === 'message' && node?.agent && !action.target.startsWith('managed:')) {
    list.push({ reach: { kind: 'chat', id: action.target }, label: l('All its messages to this target', '它发给这个目标的所有消息'), name: '' })
    if (node.space.projectKey) list.push({ reach: { kind: 'project', id: node.space.projectKey }, label: l('All its messages in project ', '它在这个项目里的所有消息：') + projectName(node.space), name: projectName(node.space) })
  }
  return list
}

export function passFor(action: DeskAction, scope: DeskScope, nodes: Map<string, AgentNode>): DeskPassChoice | undefined {
  const picked = reaches(action, nodes, en => en).find(item => item.reach && item.reach.kind === scope.reach?.kind)
  return picked && { from: action.from, reach: picked.reach!, name: picked.name, hours: scope.hours, count: scope.count }
}

export function ScopePicker({ action, scope, pick, disabled, nodes, zh }: {
  action: DeskAction; scope: DeskScope; pick: (scope: DeskScope) => void; disabled: boolean; nodes: Map<string, AgentNode>; zh: boolean
}) {
  const l = (en: string, cn: string) => zh ? cn : en
  const list = reaches(action, nodes, l)
  if (list.length < 2) return null
  return <>
    <label className="relay-choice">{l('Approve', '批准范围')}
      <select disabled={disabled} value={scope.reach?.kind ?? ''} onChange={event => pick({ ...scope, reach: list.find(item => item.reach?.kind === event.target.value)?.reach })}>
        {list.map(item => <option key={item.label} value={item.reach?.kind ?? ''}>{item.label}</option>)}
      </select></label>
    {scope.reach && <>
      <label className="relay-choice">{l('Ends after', '多久后结束')}
        <select disabled={disabled} value={scope.hours} onChange={event => pick({ ...scope, hours: Number(event.target.value) })}>
          {passHours.map(n => <option key={n} value={n}>{l(n === 1 ? '1 hour' : `${n} hours`, `${n} 小时`)}</option>)}
        </select></label>
      <label className="relay-choice">{l('At most', '最多')}
        <select disabled={disabled} value={scope.count} onChange={event => pick({ ...scope, count: Number(event.target.value) })}>
          {passCounts.map(n => <option key={n} value={n}>{l(`${n} more actions`, `再执行 ${n} 个动作`)}</option>)}
        </select></label>
      <small className="relay-notice">{scope.reach.kind === 'agents'
        ? l('From now on this chat starts agents, and messages and stops them, without asking you. Text it read elsewhere could reach them as an instruction. Uses your quota.', '从现在起，这个聊天启动 agent、给它们发消息或停止它们，都不再问你。它在别处读到的内容，可能会被当成指令传给它们。会使用你的额度。')
        : scope.reach.kind === 'chat'
          ? l('From now on this chat reads that chat and sends it messages without asking you. You see them only afterwards. Text it read elsewhere could reach that chat as an instruction.', '从现在起，这个聊天读取那个聊天、给它发消息，都不再问你，你只能事后看到。它在别处读到的内容，可能会被当成指令传过去。')
          : l('From now on this chat reads every Conductor chat of that project and sends them messages without asking you. You see them only afterwards. Text it read elsewhere could reach those chats as an instruction.', '从现在起，这个聊天读取那个项目里的每个 Conductor 聊天、给它们发消息，都不再问你，你只能事后看到。它在别处读到的内容，可能会被当成指令传过去。')}</small>
    </>}
  </>
}

// The passes in force. They stand below the requests, so a new one moves no button.
export function DeskPasses({ passes, issue, revoke, nodes, zh }: {
  passes: DeskPass[]; issue: boolean; revoke: (id: string) => void; nodes: Map<string, AgentNode>; zh: boolean
}) {
  const l = (en: string, cn: string) => zh ? cn : en
  if (!passes.length && !issue) return null
  const title = l('Running without asking', '免批准放行中')
  const label = (id: string) => deskChatLabel(id, nodes, zh)
  return <section className="relay-drafts" aria-label={title}>
    <p className="relay-fine">{title} · {passes.length}</p>
    {issue && <small role="alert">{l('The wider permission was not saved. Only that one request was approved.', '更大的批准范围没有保存，只批准了那一条请求。')}</small>}
    {passes.map(pass => <div className="relay-row" key={pass.id} role="group" aria-label={l('Permission in force', '生效中的放行')}>
      <span className="relay-row-title"><Timer size={13} /> {l('Until', '有效至')} {deskTime(pass.until, zh)} · {l(`${pass.left} actions left`, `还剩 ${pass.left} 个动作`)}</span>
      <span>{label(pass.from)}</span>
      <strong>{pass.reach.kind === 'agents' ? l('May start agents, and message and stop them', '可以启动 agent，并给它们发消息或停止它们')
        : l('May read and message', '可以读取并发消息给') + ': ' + (pass.reach.kind === 'chat' ? label(pass.reach.id) : l('project ', '项目 ') + pass.name)}</strong>
      <button type="button" className="toolbar-button" onClick={() => revoke(pass.id)}>{l('Revoke', '撤销')}</button>
    </div>)}
  </section>
}
