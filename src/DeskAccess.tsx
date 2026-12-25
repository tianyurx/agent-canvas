import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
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

// Rows a person may be about to press must not move. Rows stay where they were first shown, also
// after they are answered or lapse, and rows that arrive later wait until the person asks for them.
export function useHeldRows<T extends { id: string }>(live: T[] | undefined) {
  const [held, hold] = useState<T[]>()
  // The first load after the panel opens is shown as it is.
  if (!held && live) hold(live)
  const shown = held ?? live ?? []
  const known = new Set(shown.map(row => row.id))
  const later = (live ?? []).filter(row => !known.has(row.id))
  return { shown, later: later.length, show: () => hold([...shown, ...later]) }
}

// The place where later requests are announced. It is always there, so announcing moves nothing.
export function DeskLater({ count, show, zh }: { count: number; show: () => void; zh: boolean }) {
  return <div className="relay-later" role="status">{count
    ? <button type="button" className="toolbar-button" onClick={show}>{zh ? `显示 ${count} 条新请求` : `Show ${count} new request${count > 1 ? 's' : ''}`}</button>
    : <span>{zh ? '新请求会先在这里提示。' : 'New requests are announced here.'}</span>}</div>
}

type Answer = 'allowed' | 'denied' | 'gone'

// Mounted each time the list opens, and reads its own data while it is open. `above` holds other
// requests to answer, `later` counts the ones that arrived since, and `below` holds past ones.
export function DeskAccess({ nodes, above, below, later: others, show: showOthers, changed }: {
  nodes: Map<string, AgentNode>; above: ReactNode; below: ReactNode; later: number; show: () => void; changed: () => void
}) {
  const zh = useSyncExternalStore(profiles.subscribe, chatLanguage)
  const l = (en: string, cn: string) => zh ? cn : en
  const [access, setAccess] = useState<DeskAccessState>()
  const [answers, setAnswers] = useState<ReadonlyMap<string, Answer | 'pending'>>(new Map())
  const pressed = useRef(new Set<string>())
  const refresh = useCallback(() => { readDeskAccess().then(setAccess, () => setAccess(old => old ?? empty)) }, [])
  useEffect(() => {
    refresh()
    const timer = window.setInterval(refresh, 4000)
    return () => window.clearInterval(timer)
  }, [refresh])
  const { shown, later, show } = useHeldRows(access?.requests)
  if (!isTauri() || !access) return null
  const label = (id: string) => deskChatLabel(id, nodes, zh)
  const mark = (id: string, answer: Answer | 'pending') => setAnswers(all => new Map(all).set(id, answer))
  function answer(id: string, allow: boolean) {
    if (pressed.current.has(id)) return
    pressed.current.add(id)
    mark(id, 'pending')
    decideDeskAccess(id, allow).then(state => { setAccess(state); mark(id, allow ? 'allowed' : 'denied'); changed() }, () => { mark(id, 'gone'); refresh() })
  }
  const waiting = new Set(access?.requests.map(request => request.id))
  const said = { pending: l('Saving…', '正在保存…'), allowed: l('Allowed', '已允许'), denied: l('Denied', '已拒绝'), gone: l('No longer waiting', '已不在等待') }
  const title = l('Chats asking to read other chats', '请求读取其他聊天')
  const grants = access?.grants ?? []
  // Deny comes first, nothing is focused automatically, and the buttons are plain buttons outside
  // any form, so a stray Enter cannot allow a read.
  return <>
    <DeskLater count={later + others} show={() => { show(); showOthers() }} zh={zh} />
    {above}
    {(!!shown.length || !!grants.length) && <section className="relay-drafts" aria-label={title}>
      <p className="relay-fine">{title} · {waiting.size}</p>
      {shown.map(request => {
        const state = answers.get(request.id) ?? (waiting.has(request.id) ? undefined : 'gone')
        return <div className="relay-row" key={request.id} role="group" aria-label={l('Read request', '读取请求')}>
          <span className="relay-row-title"><Eye size={13} /> {state ? said[state] : l('Asks to read', '请求读取')} · {deskTime(request.at, zh)}</span>
          <span>{l('Reader', '读取方')}: {label(request.from)}</span>
          <strong>{l('Wants to read', '想读取')}: {label(request.to)}</strong>
          <small>{l('Handed over: the newest turns after masking, at most about 6 KB per read and 30 KB per chat session. Shown to the reader as untrusted text. An Allow lasts 24 hours.',
            '交给对方的内容：遮盖之后最新的几轮内容，每次读取最多约 6 KB，每个聊天会话最多 30 KB，并标明为不可信文本。允许的有效期为 24 小时。')}</small>
          <div className="relay-answers">
            <button type="button" className="toolbar-button" disabled={!!state} onClick={() => answer(request.id, false)}>{l('Deny', '拒绝')}</button>
            <button type="button" className="toolbar-button" disabled={!!state} onClick={() => answer(request.id, true)}>{l('Allow', '允许')}</button>
          </div>
        </div>
      })}
      {grants.map(grant => <div className="relay-row" key={grant.id} role="group" aria-label={l('Allowed read', '已允许的读取')}>
        <span className="relay-row-title"><Eye size={13} /> {l('Allowed to read', '已允许读取')}</span>
        <span>{l('Reader', '读取方')}: {label(grant.from)}</span>
        <strong>{l('May read', '可读取')}: {label(grant.to)}</strong>
        <small>{l('Until', '有效至')} {deskTime(grant.until ?? grant.at, zh)}</small>
        <button type="button" className="toolbar-button" onClick={() => { revokeDeskAccess(grant.id).then(setAccess, refresh) }}>{l('Revoke', '撤销')}</button>
      </div>)}
    </section>}
    {below}
  </>
}
