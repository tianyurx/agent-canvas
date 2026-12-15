// Display only. A transcript can describe an attachment, never grant file access.
// Fold only the complete, known Conductor preamble at the start of a user turn.
type Attachment = { path:string; name:string; size:string; selection:boolean }
const preamble = /^(?:[ \t]*\r?\n)*<system_instruction>\r?\nThe user has attached these files\. Read them before proceeding\.\r?\n/
const entry = /^- (\.context\/attachments\/[a-zA-Z0-9_-]+\/([^/\\<>\x00-\x1f\x7f]+)) \((\d+(?:\.\d+)? (?:[KMGT]i?)?B)\)$/
const selection = /^chat-selection-\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.txt$/

export function conductorAttachments(text:string) {
  const header = preamble.exec(text)
  if (!header) return null
  const end = text.indexOf('</system_instruction>',header[0].length)
  if (end < 0) return null
  const files:Attachment[] = []
  const paths = new Set<string>()
  const rows = text.slice(header[0].length,end).trimEnd().split(/\r?\n/)
  for (const row of rows) {
    const match = entry.exec(row)
    if (!match) return null
    const [,path,name,size] = match
    if (!name.trim() || name === '.' || name === '..' || paths.has(path)) return null
    files.push({path,name,size,selection:selection.test(name)})
    paths.add(path)
  }

  // Drop only exact repeated path tokens at the start. Preserve embedded
  // references, filename prefixes, code indentation and subsequent newlines.
  let body = text.slice(end + '</system_instruction>'.length).replace(/^(?:[ \t]*\r?\n)+/,'')
  if (body.startsWith(' ') && !body.startsWith('  ')) body = body.slice(1)
  const longestFirst = [...paths].sort((a,b)=>b.length-a.length)
  while (paths.size) {
    const path = longestFirst.find(p => paths.has(p) && body.startsWith(p) &&
      (body.length === p.length || /\s/.test(body[p.length])))
    if (!path) break
    paths.delete(path)
    body = body.slice(path.length).replace(/^(?:[ \t]*\r?\n)+|^[ \t]/,'')
  }
  return {body,files}
}
