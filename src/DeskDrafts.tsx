import { useEffect, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { FilePenLine, X } from 'lucide-react'
import type { AgentNode } from './nodes'
import { agentKey } from './nodes'
import { profiles } from './profileData'
import { chatLanguage } from './CanvasComposer'

// A handoff a chat saved through the desk tools. Saving only stores text on this
// device. Nothing leaves until the person reviews it in the handoff dialog.
// `by` is the chat that saved it, as its host identified it to the tool. Empty when the host did not say.
export type DeskDraft = { id: string; by?: string; source: string; target: string; brief: string; goal?: string; nextAction?: string; at: number }

// A chat's title on the canvas, or a short id when it is not in view.
export function deskChatName(id: string | undefined, nodes: Map<string, AgentNode>, zh: boolean) {
  if (!id) return zh ? '没有表明身份的聊天' : 'A chat that did not identify itself'
  return nodes.get(agentKey(id))?.agent?.title || `${zh ? '聊天' : 'Chat'} ${id.replace(/^(s:|l:[a-z]+:)/, '').slice(0, 8)}`
}
export const deskTime = (at: number, zh: boolean) =>
  new Date(at).toLocaleString(zh ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export const readDeskDrafts = () => isTauri() ? invoke<DeskDraft[]>('desk_drafts') : Promise.resolve([])
export const clearDeskDraft = (id: string) => invoke<number>('desk_draft_clear', { id })

export function DeskDrafts({ drafts, nodes, open, dismiss, refresh }: {
  drafts: DeskDraft[]; nodes: Map<string, AgentNode>; open: (draft: DeskDraft) => void
  dismiss: (id: string) => void; refresh: () => void
}) {
  const zh = useSyncExternalStore(profiles.subscribe, chatLanguage)
  const l = (en: string, cn: string) => zh ? cn : en
  // The tools write while this panel is open, so look again from time to time.
  useEffect(() => {
    const timer = window.setInterval(refresh, 4000)
    return () => window.clearInterval(timer)
  }, [refresh])
  if (!drafts.length) return null
  const name = (id: string) => nodes.get(agentKey(id))?.agent?.title || l('Chat not in view', '画布上看不到这个聊天')
  const writer = (draft: DeskDraft) => deskChatName(draft.by, nodes, zh)
  return <section className="relay-drafts" aria-label={l('Drafts from chats', '聊天留下的交接草稿')}>
    <p className="relay-fine">{l('Drafts from chats', '聊天留下的交接草稿')} · {drafts.length}</p>
    {drafts.map(draft => {
      const ready = nodes.has(agentKey(draft.source)) && nodes.has(agentKey(draft.target))
      return <div className="relay-row" key={draft.id}>
        <span className="relay-row-title"><FilePenLine size={13} /> {l('Draft, not sent', '草稿，还没有发送')}</span>
        <span>{name(draft.source)}</span><strong>{name(draft.target)}</strong>
        <small>{l('Written by', '撰写者')} {writer(draft)} · {deskTime(draft.at, zh)}</small>
        <small>{draft.brief.slice(0, 120)}</small>
        <button className="toolbar-button" disabled={!ready} onClick={() => open(draft)}>{l('Review and hand off', '检查并交接')}</button>
        <button className="icon-button" aria-label={l('Dismiss this draft', '丢弃这份草稿')} onClick={() => dismiss(draft.id)}><X size={13} /></button>
      </div>
    })}
  </section>
}
