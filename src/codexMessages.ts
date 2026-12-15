import type { Activity } from './types'

export function browserUpdate(source:string, event:Activity):string | null {
  if (source !== 'codex' || event.kind !== 'assistant' || event.error || event.codexPhase === 'final_answer') return null
  const raw = event.report ?? event.text
  if (raw.length > 1024) return null
  const match = /^::browser-complete\{title=("(?:[^"\\\r\n]|\\.)*")\}$/.exec(raw.trim())
  if (!match) return null
  try {
    const title:string = JSON.parse(match[1])
    return title.trim() && !/[\x00-\x1f\x7f]/.test(title) ? title : null
  } catch { return null }
}

export const isProgress = (source:string, event:Activity) =>
  event.kind === 'assistant' && !event.error &&
  (event.codexPhase === 'commentary' || browserUpdate(source,event) !== null)
