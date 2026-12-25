// What the receiving agent cannot see in the code: why it was done this way, what already
// failed and how to tell that the work is right. Written by the person or by the chat that
// saved the draft. Empty notes add nothing to the brief.
export const noteKeys = ['decisions', 'rejected', 'verification'] as const
export type NoteKey = typeof noteKeys[number]
export type HandoffNotes = Partial<Record<NoteKey, string>>

type Copy = { heading: string; placeholder: string }
const en: Record<NoteKey, Copy> = {
  decisions: { heading: 'Decisions and reasons', placeholder: 'What was decided, and why?' },
  rejected: { heading: 'Tried or ruled out', placeholder: 'What failed or was dropped, and why?' },
  verification: { heading: 'How to verify', placeholder: 'Which command, test or result shows it works?' },
}
const zh: Record<NoteKey, Copy> = {
  decisions: { heading: '决定和理由', placeholder: '定了什么，为什么？' },
  rejected: { heading: '试过或放弃的做法', placeholder: '什么没成功或不采用，为什么？' },
  verification: { heading: '怎样验证', placeholder: '用哪条命令、测试或结果证明做对了？' },
}
export const noteCopy = (chinese: boolean) => chinese ? zh : en

export const noteSections = (notes: HandoffNotes, chinese: boolean) => noteKeys.flatMap(key => {
  const text = notes[key]?.trim()
  return text ? [`${noteCopy(chinese)[key].heading}\n${text}`] : []
})
