import { useEffect, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Eye } from 'lucide-react'
import type { AgentNode } from './nodes'
import { profiles } from './profileData'
import { chatLanguage } from './CanvasComposer'
import { deskChatName, deskTime } from './DeskDrafts'

// A chat may read itself and the chats in its own Conductor workspace through the desk tools.
// Reading any other chat needs the person's Allow here, per requesting chat and target chat.
// An Allow ends after 24 hours and can be revoked sooner.
export type DeskAccessEntry = { id: string; from: string; to: string; at: number; until?: number }
export type DeskAccessState = { requests: DeskAccessEntry[]; grants: DeskAccessEntry[] }

const empty: DeskAccessState = { requests: [], grants: [] }
export const readDeskAccess = () => isTauri() ? invoke<DeskAccessState>('desk_access') : Promise.resolve(empty)
export const decideDeskAccess = (id: string, allow: boolean) => invoke<DeskAccessState>('desk_access_decide', { id, allow })
export const revokeDeskAccess = (id: string) => invoke<DeskAccessState>('desk_access_revoke', { id })

export function DeskAccess({ access, nodes, decide, revoke, refresh }: {
  access: DeskAccessState; nodes: Map<string, AgentNode>
  decide: (id: string, allow: boolean) => void; revoke: (id: string) => void; refresh: () => void
}) {
  const zh = useSyncExternalStore(profiles.subscribe, chatLanguage)
  const l = (en: string, cn: string) => zh ? cn : en
  // Requests arrive while this panel is open, so look again from time to time.
  useEffect(() => {
    const timer = window.setInterval(refresh, 4000)
    return () => window.clearInterval(timer)
  }, [refresh])
  if (!access.requests.length && !access.grants.length) return null
  const name = (id: string) => deskChatName(id, nodes, zh)
  return <section className="relay-drafts" aria-label={l('Chats asking to read other chats', '请求读取其他聊天')}>
    <p className="relay-fine">{l('Chats asking to read other chats', '请求读取其他聊天')} · {access.requests.length}</p>
    {access.requests.map(request => <div className="relay-row" key={request.id}>
      <span className="relay-row-title"><Eye size={13} /> {l('Asks to read', '请求读取')}</span>
      <span>{name(request.from)}</span><strong>{name(request.to)}</strong>
      <small>{l('Allow lets the first chat read the newest turns of the second through the desk tools for 24 hours. Text from it is shown as untrusted.',
        '允许后，第一个聊天可在 24 小时内通过 desk 工具读取第二个聊天最新的几轮内容，并标明为不可信文本。')} · {deskTime(request.at, zh)}</small>
      <button className="toolbar-button" onClick={() => decide(request.id, true)}>{l('Allow', '允许')}</button>
      <button className="toolbar-button" onClick={() => decide(request.id, false)}>{l('Deny', '拒绝')}</button>
    </div>)}
    {access.grants.map(grant => <div className="relay-row" key={grant.id}>
      <span className="relay-row-title"><Eye size={13} /> {l('Allowed to read', '已允许读取')}</span>
      <span>{name(grant.from)}</span><strong>{name(grant.to)}</strong>
      <small>{l('Until', '有效至')} {deskTime(grant.until ?? grant.at, zh)}</small>
      <button className="toolbar-button" onClick={() => revoke(grant.id)}>{l('Revoke', '撤销')}</button>
    </div>)}
  </section>
}
