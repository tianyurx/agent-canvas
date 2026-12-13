import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Archive, RefreshCw } from 'lucide-react'
import { demoReceipts } from './demo'
import type { ReceiptPage, Relation } from './types'

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' })

// The parent keys this component by the ordered session pair. During pagination,
// keep the current snapshot stable until the user requests the latest records.
export function Receipts({ link }: { link: Relation }) {
  const { source, target, count, at } = link
  const [page, setPage] = useState<ReceiptPage | null>(null)
  const [request, setRequest] = useState<{before: number | null; at: number; count: number}>({before: null, at, count})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  const changed = request.at !== at || request.count !== count
  useEffect(() => {
    if (changed && (request.before === null || request.count > count)) {
      setPage(null)
      setRequest({before: null, at, count})
    }
  }, [changed, request, count, at])

  useEffect(() => {
    let active = true
    const { before } = request
    setLoading(true)
    setError(false)
    const read = isTauri()
      ? invoke<ReceiptPage>('receipts', {source, target, before})
      : Promise.resolve(demoReceipts(source, request.at, before))
    read.then(result => {
      if (!active) return
      setPage(previous => before !== null && previous
        ? { messages: [...previous.messages, ...result.messages], before: result.before }
        : result)
    }).catch(() => {
      if (active) setError(true)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [source, target, request])

  return <section className="receipts">
    <h3>Messages · newest first {page && <span>({page.messages.length} of {request.count})</span>}</h3>
    {changed && <button className="older-button" onClick={() => setRequest({before: null, at, count})}>
      <RefreshCw size={13} />Show latest messages
    </button>}
    {page?.messages.map(message => <article className="event receipt" key={message.index}>
      {message.at > 0 && <small>{date.format(message.at)}</small>}
      <div className="event-body">{message.text}</div>
    </article>)}
    {loading && <p className="inspector-hint" role="status">Loading messages…</p>}
    {error && <button className="older-button" onClick={() => setRequest({...request})}>Could not load messages. Retry</button>}
    {!loading && !error && page && (page.before !== null
      ? <button className="older-button" onClick={() => setRequest({...request, before: page.before})}>
        <Archive size={13} />Load older messages
      </button>
      : !page.messages.length && <p className="inspector-hint">No message text available.</p>)}
  </section>
}
