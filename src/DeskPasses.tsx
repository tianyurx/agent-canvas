import { useEffect, useState } from 'react'
import { Timer } from 'lucide-react'
import type { AgentNode } from './nodes'
import { deskChatLabel, deskTime } from './DeskDrafts'
import { addDeskPass, passCounts, passHours, projectOf, readDeskPasses, revokeDeskPass, type DeskPass } from './deskPasses'

// Where the person lets one chat work in one project for a while without asking for each step.
// Nothing is chosen in advance. The passes in force come after the form, so adding one moves no button.
export function DeskPasses({ askers, nodes, zh }: { askers: string[]; nodes: Map<string, AgentNode>; zh: boolean }) {
  const l = (en: string, cn: string) => zh ? cn : en
  const [passes, setPasses] = useState<DeskPass[]>([])
  const [from, setFrom] = useState('')
  const [repository, setRepository] = useState('')
  const [hours, setHours] = useState(8)
  const [count, setCount] = useState(30)
  const [agents, setAgents] = useState(false)
  const [issue, setIssue] = useState('')
  useEffect(() => {
    const refresh = () => { readDeskPasses().then(setPasses, () => undefined) }
    refresh()
    const timer = window.setInterval(refresh, 4000)
    return () => window.clearInterval(timer)
  }, [])
  const projects = new Map<string, string>()
  for (const { space } of nodes.values()) {
    const key = projectOf(space)
    if (key && !projects.has(key)) projects.set(key, space.project)
  }
  const chats = askers.filter(id => nodes.has('agent:' + id))
  const ready = chats.includes(from) && projects.has(repository)
  const label = (id: string) => deskChatLabel(id, nodes, zh)
  function change(next: Promise<DeskPass[]>) {
    setIssue('')
    next.then(rows => { setPasses(rows); setFrom(''); setRepository(''); setAgents(false) },
      cause => setIssue(typeof cause === 'string' ? cause : l('Not saved. Try again.', '没有保存，请重试。')))
  }
  const title = l('Work without asking', '免批准放行')
  return <section className="relay-drafts" aria-label={title}>
    <p className="relay-fine">{title}</p>
    <div className="relay-row" role="group" aria-label={l('New permission', '新的放行')}>
      <small>{l('Lets one chat read and message the Conductor chats of one project for some hours, without your approval of each message. You see the messages only afterwards, under past requests. Text that chat read elsewhere could reach the others as an instruction. Keep this app open and the Mac awake.',
        '让一个聊天在几小时内读取一个项目里的 Conductor 聊天并给它们发消息，不用你逐条批准。你只能事后在「聊天提出过的请求」里看到这些消息。那个聊天在别处读到的内容，可能会被当成指令转发过去。应用要开着，Mac 要醒着。')}</small>
      <label className="relay-choice">{l('Chat', '聊天')}
        <select value={from} onChange={event => setFrom(event.target.value)}>
          <option value="">{chats.length ? l('Choose a chat', '选择聊天') : l('A chat appears here after its first request', '聊天提出第一条请求后会出现在这里')}</option>
          {chats.map(id => <option key={id} value={id}>{label(id)}</option>)}
        </select></label>
      <label className="relay-choice">{l('Project', '项目')}
        <select value={repository} onChange={event => setRepository(event.target.value)}>
          <option value="">{l('Choose a project', '选择项目')}</option>
          {[...projects].map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
      <label className="relay-choice">{l('Ends after', '多久后结束')}
        <select value={hours} onChange={event => setHours(Number(event.target.value))}>
          {passHours.map(n => <option key={n} value={n}>{l(n === 1 ? '1 hour' : `${n} hours`, `${n} 小时`)}</option>)}
        </select></label>
      <label className="relay-choice">{l('At most', '最多')}
        <select value={count} onChange={event => setCount(Number(event.target.value))}>
          {passCounts.map(n => <option key={n} value={n}>{l(`${n} actions`, `${n} 个动作`)}</option>)}
        </select></label>
      <label className="relay-check"><input type="checkbox" checked={agents} onChange={event => setAgents(event.target.checked)} />
        {l('It may also start new agents, and message and stop those', '也可以启动新 agent，并给它们发消息或停止它们')}</label>
      <button type="button" className="toolbar-button" disabled={!ready}
        onClick={() => change(addDeskPass({ from, repository, name: projects.get(repository)!, agents, hours, count }))}>{l('Let this chat through', '放行这个聊天')}</button>
      <small className="relay-ready" role="status">{issue || l('Uses your sign-in and quota. Only requests made from now on. Scheduled jobs always ask. So do the permission prompts of each chat.', '使用你的登录账户和额度。只对放行之后提出的请求有效。定时任务始终要你批准，各个聊天自己的权限提问也一样。')}</small>
    </div>
    {passes.map(pass => <div className="relay-row" key={pass.id} role="group" aria-label={l('Permission in force', '生效中的放行')}>
      <span className="relay-row-title"><Timer size={13} /> {l('Works without asking until', '免批准，有效至')} {deskTime(pass.until, zh)}</span>
      <span>{label(pass.from)}</span>
      <strong>{l('Project', '项目')}: {pass.name}</strong>
      <small>{l(`${pass.left} actions left.`, `还剩 ${pass.left} 个动作。`)} {pass.agents ? l('May start agents.', '可以启动 agent。') : ''}</small>
      <button type="button" className="toolbar-button" onClick={() => change(revokeDeskPass(pass.id))}>{l('Revoke', '撤销')}</button>
    </div>)}
  </section>
}
