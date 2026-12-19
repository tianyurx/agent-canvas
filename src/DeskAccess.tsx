import { useEffect, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Eye } from 'lucide-react'
import type { AgentNode } from './nodes'
import { profiles } from './profileData'
import { chatLanguage } from './CanvasComposer'
import { deskChatLabel, deskTime } from './DeskDrafts'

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
  const label = (id: string) => deskChatLabel(id, nodes, zh)
  // Deny comes first, nothing is focused automatically, and the buttons are plain buttons outside
  // any form, so a stray Enter cannot allow a read.
  return <section className="relay-drafts" aria-label={l('Chats asking to read other chats', '请求读取其他聊天')}>
    <p className="relay-fine">{l('Chats asking to read other chats', '请求读取其他聊天')} · {access.requests.length}</p>
    {access.requests.map(request => <div className="relay-row" key={request.id} role="group" aria-label={l('Read request', '读取请求')}>
      <span className="relay-row-title"><Eye size={13} /> {l('Asks to read', '请求读取')} · {deskTime(request.at, zh)}</span>
      <span>{l('Reader', '读取方')}: {label(request.from)}</span>
      <strong>{l('Wants to read', '想读取')}: {label(request.to)}</strong>
      <small>{l('Handed over: the newest turns after masking, at most about 6 KB per read and 30 KB per chat session. Shown to the reader as untrusted text. An Allow lasts 24 hours.',
        '交给对方的内容：遮盖之后最新的几轮内容，每次读取最多约 6 KB，每个聊天会话最多 30 KB，并标明为不可信文本。允许的有效期为 24 小时。')}</small>
      <button type="button" className="toolbar-button" onClick={() => decide(request.id, false)}>{l('Deny', '拒绝')}</button>
      <button type="button" className="toolbar-button" onClick={() => decide(request.id, true)}>{l('Allow', '允许')}</button>
    </div>)}
    {access.grants.map(grant => <div className="relay-row" key={grant.id} role="group" aria-label={l('Allowed read', '已允许的读取')}>
      <span className="relay-row-title"><Eye size={13} /> {l('Allowed to read', '已允许读取')}</span>
      <span>{l('Reader', '读取方')}: {label(grant.from)}</span>
      <strong>{l('Wants to read', '想读取')}: {label(grant.to)}</strong>
      <small>{l('Until', '有效至')} {deskTime(grant.until ?? grant.at, zh)}</small>
      <button type="button" className="toolbar-button" onClick={() => revoke(grant.id)}>{l('Revoke', '撤销')}</button>
    </div>)}
  </section>
}
