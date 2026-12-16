import type {Piece} from '../../src/projectSplit.ts'
export const categories:readonly ['engineering','research','content','commerce','operations','other']
export const maxBytes:number
export type TeamDocument={
  format:'canvas.team.v1'; publisher:string; name:string; version:number; language:'en'|'zh-CN'
  title:string; description:string; category:typeof categories[number]; goal:string
  permissions:never[]; parts:Piece[]
}
export function parseTeam(raw:string):TeamDocument
export function family(doc:TeamDocument):string
export function pathOf(doc:TeamDocument):string
export const kinds:readonly Piece["kind"][]
export function makeBrief(doc:TeamDocument):string|null
