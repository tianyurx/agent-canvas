import { parser, RuleType, type MarkdownToJSX } from 'markdown-to-jsx/react'
import { replaceAfter } from './textScan.ts'

export const markdownLimit = 131072
export type ReplyFile = { name:string; path:string }
type MemorySource = { reference:string; note:string }

// Keep the host syntax out of Markdown. A filename may itself contain brackets,
// emphasis, table dividers or a URL. Only a complete recorded path is a label.
// A directive does not start right after a colon or a backslash. See textScan.ts.
const fileDirective = /:{1,2}codex-file-citation\{[ \t]*path="([^"\x00-\x1f\x7f]+)"(?:[ \t]+purpose="[a-zA-Z_-]+")?[ \t]*\}/g
const memoryStart = '<oai-mem-citation>'
function memorySources(tail:string) {
  const block = /^<oai-mem-citation>\s*<citation_entries>([^<]+)<\/citation_entries>\s*(?:<rollout_ids>[\da-fA-F\s-]*<\/rollout_ids>\s*)?<\/oai-mem-citation>\s*$/.exec(tail)
  if (!block) return null
  const sources:MemorySource[] = []
  for (const line of block[1].trim().split(/\r?\n/)) {
    const match = /^([^|\r\n]+:\d+(?:-\d+)?)\|note=\[(.*)\]$/.exec(line.trim())
    if (!match) return null
    sources.push({reference:match[1],note:match[2]})
  }
  return sources
}

export const citationSlot = /(\uE000\d+\uE001)/g
// Let the existing Markdown parser decide which markers are in prose. In
// particular, examples in inline/fenced code and link labels stay literal.
export function visitProse(markdown:string, inspect:(node:MarkdownToJSX.ASTNode)=>void) {
  function visit(nodes:MarkdownToJSX.ASTNode[]) {
    for (const node of nodes) {
      inspect(node)
      switch (node.type) {
        case RuleType.orderedList: case RuleType.unorderedList:
          node.items.forEach(visit)
          break
        case RuleType.table:
          node.header.forEach(visit)
          node.cells.forEach(row=>row.forEach(visit))
          break
        case RuleType.paragraph: case RuleType.heading: case RuleType.blockQuote: case RuleType.textFormatted:
          visit(node.children)
      }
    }
  }
  visit(parser(markdown,{disableParsingRawHTML:true,forceBlock:true}))
}

function proseSlots(markdown:string) {
  const found = new Set<string>()
  visitProse(markdown,node=>{
    if(node.type===RuleType.text) for(const slot of node.text.match(citationSlot) ?? []) found.add(slot)
  })
  return found
}

export function replyCitations(text:string) {
  if (text.length > markdownLimit || text.includes('\uE000') ||
      (!text.includes(':codex-file-citation{') && !text.includes(memoryStart))) return null
  const start = text.lastIndexOf(memoryStart)
  const memory = start >= 0 && (!start || text[start-1] === '\n') ? memorySources(text.slice(start)) : null
  const candidates = new Map<string,{raw:string; file:ReplyFile}>()
  const body = replaceAfter(memory ? text.slice(0,start) : text,fileDirective,/[:\\]/,([raw,path])=>{
    const name = path.split(/[/\\]/).pop()
    if (!name?.trim() || name === '.' || name === '..' || /^[a-z][\w+.-]*:\/\//i.test(path)) return raw
    const slot = '\uE000' + candidates.size + '\uE001'
    candidates.set(slot,{raw,file:{name,path}})
    return slot
  })
  if (!candidates.size && !memory) return null
  try {
    const footer = '\uE000' + candidates.size + '\uE001'
    const prose = proseSlots(memory ? body + footer : body)
    const files = new Map<string,ReplyFile>()
    const markdown = body.replace(citationSlot,slot=>{
      const {raw,file} = candidates.get(slot)!
      if (!prose.has(slot)) return raw
      files.set(slot,file)
      return slot
    })
    const sources = memory && prose.has(footer) ? memory : null
    if (!files.size && !sources) return null
    const formatted = sources ? markdown.trimEnd() : markdown + (memory ? text.slice(start) : '')
    const copy = formatted.replace(citationSlot,slot=>files.get(slot)!.name)
    return {body:formatted,copy,files,sources}
  } catch {
    return null
  }
}
