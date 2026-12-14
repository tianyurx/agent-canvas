import { replyChoices } from './replyChoices.ts'
import './replyChoices.css'

export function ReplyChoices({ thread, draft, fill }: {
  thread: Parameters<typeof replyChoices>[0]; draft: string; fill: (text: string) => void
}) {
  const choices = replyChoices(thread, draft)
  if (!choices.length) return null
  return <section className="reply-choices" aria-label="Draft a reply">
    <strong>Draft a reply</strong>
    <div>{choices.map(text => <button type="button" key={text} onClick={() => fill(text)}>{text}</button>)}</div>
    <small>Review before sending. A new turn may cost extra.</small>
  </section>
}
