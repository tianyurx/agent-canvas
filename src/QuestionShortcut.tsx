import { createContext, useContext } from 'react'
import type { useQuestions } from './questionInbox'

// Keep live requests reachable even inside a modal locked by a running turn.
type Shortcuts = Pick<ReturnType<typeof useQuestions>, 'rows' | 'show'>
export const QuestionContext = createContext<Shortcuts | null>(null)

export function QuestionShortcut({ node }: { node?: string }) {
  const inbox = useContext(QuestionContext)
  if (!inbox?.rows.some(row => !node || node === row.node)) return null
  return <button type="button" className="toolbar-button" onClick={() => inbox.show(node)}>Answer question</button>
}
