import { spaceRef } from './sidebarLayout.ts'
import type { Space } from './types.ts'

export const fields = ['decisions','todo','verify'] as const
export type Field = typeof fields[number]
export type Notes = Record<Field,string>
export const emptyNotes = ():Notes=>({decisions:'',todo:'',verify:''})
export const titles:Record<Field,[string,string]> = {decisions:['Decisions','决定'],todo:['To do','待办'],verify:['To verify','待验证']}
export const noteKey = (space:Space)=>'canvas.notes.v1.'+spaceRef(space)
export const hasNotes = (n:Notes)=>fields.some(f=>!!n[f].trim())
export const noteLimit = 8000

export function readNotes(space:Space):Notes {
  const raw=localStorage.getItem(noteKey(space))
  if(raw===null)return emptyNotes()
  const n=JSON.parse(raw)
  if(!n||!fields.every(f=>typeof n[f]==='string'&&n[f].length<=noteLimit))
    throw Error('Unrecognized workspace notes')
  return n
}

export function saveNotes(space:Space,base:Notes,next:Notes) {
  const current=readNotes(space)
  if(fields.some(f=>current[f]!==base[f]||next[f].length>noteLimit))return false
  const key=noteKey(space)
  if(hasNotes(next))localStorage.setItem(key,JSON.stringify(next))
  else localStorage.removeItem(key)
  window.dispatchEvent(new Event('canvas-notes'))
  return true
}

export function selectedNotes(n:Notes,chosen:Field[],zh:boolean) {
  return fields.filter(f=>chosen.includes(f)&&n[f].trim())
    .map(f=>titles[f][zh?1:0]+'\n'+n[f].trim()).join('\n\n')
}
