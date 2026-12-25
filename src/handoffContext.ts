import type { Activity, Detail } from './types.ts'
import type { Artifact } from './artifacts.ts'
import type { Task } from './workbenches.ts'
import { agentKey } from './nodes.ts'
import { displayName } from './nodeNames.ts'
import { clip, contextFor, handoffText, type Endpoint } from './handoffBrief.ts'
import { fileIndex, sourceFolder, withLocations, type Location } from './handoffFiles.ts'
import { conductorAttachments } from './userBubble.ts'
import { replyCitations } from './replyCitations.ts'

export type SourcePage=Detail & {handoff?:{root?:string|null; writes:string[]; limited:boolean}}
export type ReadPage=(id:string,before:number|null,handoff?:boolean)=>Promise<SourcePage>

// Use the source's own cursors, in order. Do not join a database page to a
// different provider's log or silently label a partial read as the beginning.
export async function sourceHistory(id:string,read:ReadPage,zh:boolean,signal?:AbortSignal) {
  const pages:SourcePage[]=[]
  let before:number|null=null, size=0, partial=false
  const visited=new Set<number>()
  for(let n=0;n<32;n++){
    signal?.throwIfAborted()
    const page:SourcePage=await read(id,before,true)
    if(!page||(n>0&&page.source!==pages[0].source) || (n===0&&page.warning&&(page.events.length||page.before==null))){
      throw Error(zh?'来源记录不完整或已变化，请重新核对。':'Source history is unavailable or changed. Review again.')
    }
    if(page.warning)partial=true
    pages.push(page)
    size+=page.events.reduce((sum,e)=>sum+(e.report??e.text).length,0)
    before=page.before
    if(before==null||size>=2_000_000)break
    if(!Number.isSafeInteger(before)||before<0||visited.has(before)){
      throw Error(zh?'来源记录分页异常，请刷新后重试。':'Source history stopped advancing. Refresh and retry.')
    }
    visited.add(before)
  }
  return {pages,partial:partial||before!=null}
}

// The source is quoted, never interpreted as new instructions. Prefer explicit
// decisions, constraints and unresolved questions over incidental updates.
const important=/(?:^|\b)(?:decided|agreed|must|never|do not|pending|blocked|remaining|next steps?|approved|verified|deliverables?|plan|goal|constraints?|decision|completed)\b|目标|计划|规划|决定|确认|不要|不得|仅限|必须|禁止|暂缓|完成|交付|待办|未解决|下一步|阻塞|验收/i
// A reason or a dead end is lost unless its line is quoted: the next agent would repeat it.
const reason=/\b(?:because|ruled out|rejected|abandoned|tried|(?:did not|didn't) work|instead of|evidence)\b|因为|原因|理由|放弃|试过|行不通|否决|排除|改用|证据/i
// `room` counts what the quoted text costs in the message, its line prefixes included.
const cost=(s:string)=>s.length+2*s.split('\n').length
function earlierText(events:Activity[],partial:boolean,zh:boolean,room:number) {
  const boundary=events.map(e=>e.kind).lastIndexOf('user')
  const start=events.findIndex(e=>e.kind==='user'&&!e.error&&e.text.trim())
  const snippets:{index:number;score:number;text:string;original:string}[]=[]
  const seen=new Set<string>()
  // Keep interim replies in a long final turn. Only the last request and
  // its final response already have a dedicated place in the brief.
  for(let i=0;i<events.length;i++){
    if(i===boundary||i===events.length-1)continue
    const e=events[i]
    if(e.error||!(e.kind==='user'||e.kind==='assistant'))continue
    const text=e.text.trim()
    if(!text||seen.has(text))continue
    seen.add(text)
    const initial=i===start, user=e.kind==='user'
    const label=initial?(partial?(zh?'最早可见的要求':'Earliest available request'):(zh?'最初要求':'Initial request'))
      :user?(zh?'用户':'User'):'A'
    const lines=text.split('\n')
    const why=lines.find(line=>reason.test(line))
    const key=[...new Set([lines.find(line=>important.test(line)),why])].filter(Boolean).join(' ')
    const excerpt=!initial&&text.length>320&&key?key:text
    snippets.push({index:i,score:initial?10:(key?4:0)+(why?1:0)+(user?2:0)+(i>=boundary-2?1:0),
      original:label+' · '+text,
      text:label+' · '+clip(excerpt.replace(/\s+/g,' '),initial?550:300)})
  }
  const originals=snippets.map(s=>s.original)
  if(originals.reduce((n,row)=>n+cost(row),0)<=room)
    return {text:originals.join('\n'),originals,shortened:false}
  // First a short excerpt of every message that matters, then those messages in full while there
  // is space, because a rule is often explained in the lines around the one that was picked.
  // Routine updates come last.
  snippets.sort((a,b)=>b.score-a.score||b.index-a.index)
  const keep:typeof snippets=[]
  for(const rows of [snippets.filter(s=>s.score>=2),snippets.filter(s=>s.score<2)]){
    const added=rows.filter(row=>{
      if(room<row.text.length+3)return false
      room-=row.text.length+3
      return true
    })
    for(const row of added){
      const more=cost(row.original)-row.text.length-2
      if(more>room)continue
      room-=more
      row.text=row.original
    }
    keep.push(...added)
  }
  keep.sort((a,b)=>a.index-b.index)
  return {text:keep.map(row=>row.text).join('\n'),originals,shortened:true}
}

function quotedClip(body:string,max:number) {
  // The quote prefix counts on every line, even on a tall table.
  if(cost(body)<=max)return body
  let n=Math.min(max,body.length)
  while(n>16&&cost(clip(body,n))>max)n=Math.floor(n*.9)
  return clip(body,n)
}

export function projectContext(from:Endpoint,history:{pages:SourcePage[];partial:boolean},
    artifacts:Artifact[],tasks:Task[],zh:boolean) {
  const {pages,partial}=history
  const index=fileIndex()
  const owner=agentKey(from.chat.id)
  const outputs=new Set(tasks.flatMap(t=>t.outputs??[]))
  for(const item of artifacts){
    const link=item.links.find(l=>l.key===owner)
    if(outputs.has(item.id))index.linked(item,'deliverable')
    else if(link)index.linked(item,link.kind==='output'?'write':link.kind??'bookmark')
  }
  const goals=tasks.map(t=>index.prose([t.name,t.goal].filter(Boolean).join(' — ')))
  // Index a path before shortening the message containing it. No path lookup,
  // directory enumeration, file upload or model invocation is involved.
  const events:Activity[]=[]
  for(const page of pages){
    for(const path of page.handoff?.writes??[])index.add(path,'write')
    for(let i=page.events.length-1;i>=0;i--){
      const e=page.events[i]
      if(e.kind!=='user'&&e.kind!=='assistant'&&!(e.kind==='system'&&e.error))continue
      let text=e.error?'':(e.report??e.text).replace(/\[UAC:[0-9a-f]{32}\]/ig,'').trim()
      if(e.kind==='user'){
        const attached=conductorAttachments(text)
        if(attached){
          for(const f of attached.files)if(!f.selection)index.add(f.path,'attachment')
          text=attached.body
        }
      }else if(e.kind==='assistant'){
        const cited=replyCitations(text)
        if(cited){
          for(const f of cited.files.values())index.add(f.path,'citation')
          text=cited.copy
        }
      }
      text=index.prose(text)
      events.push({...e,text,report:undefined})
    }
  }
  events.reverse()
  const {files,limited}=index.list()
  const root=sourceFolder(pages.find(p=>p.handoff?.root)?.handoff?.root)
  const latest=quotedClip(contextFor({...pages[0],warning:null,events},zh).latest,4950)
  const recent=latest&&((zh?'最近对话':'Latest exchange')+'\n'+latest)
  const locations:Location[]=[]
  const budget=handoffText(from,'','',zh).length
  for(const file of files){
    if(file.suggested && withLocations('',[...locations,file],zh).length<=2150)locations.push(file)
  }
  const remaining=7080-budget-withLocations('',locations,zh).length-2*locations.length
  // A short latest exchange leaves its space to the background.
  const introRoom=Math.max(Math.min(3000,remaining-(recent?1400:0)),remaining-(recent?cost(recent)+8:0))
  const scope=[displayName(from.space),from.space.branch].filter(Boolean).join(' · ')
  const head=[
    scope&&((zh?'工作区 · ':'Workspace · ')+clip(scope,140)),
    ...goals.map(goal=>(zh?'任务目标 · ':'Task goal · ')+clip(goal.replace(/\s+/g,' '),520)),
    root&&root.length<=650&&((zh?'来源目录 · ':'Source directory · ')+root),
  ].filter(Boolean).join('\n\n')
  const background=(zh?'背景摘录':'Background excerpts')+(partial?(zh?'（历史不完整）':' (partial history)'):'')
  const earlier=earlierText(events,partial,zh,Math.max(2048,introRoom-cost(head)-cost(background)-4))
  const sections=(!earlier.text&&!latest&&!tasks.length&&!files.length)?'':
    [head,earlier.text&&background+'\n'+earlier.text].filter(Boolean).join('\n\n')
  const intro=quotedClip(sections,introRoom)
  const body=[intro,recent&&quotedClip(recent,remaining-intro.length-2*intro.split('\n').length-8)].filter(Boolean).join('\n\n')
  return {
    body,latest,files,selected:locations.map(f=>f.path),partial,
    fileLimit:limited||pages.some(p=>p.handoff?.limited),
    count:events.filter(e=>!e.error&&!!e.text).length,
    shortened:earlier.shortened||body.includes('[…]')||events.some(e=>e.text.endsWith('…')),
    earlier:earlier.originals,
    source:pages[0].source
  }
}

// Read one source at a time. Retain only its reviewed excerpts, never the full
// set of histories. Reserve space for quoting, the prompt and a next step.
type Brief=ReturnType<typeof projectContext>
export async function combinedBrief(rows:Endpoint[],read:(row:Endpoint)=>Promise<Brief>,zh:boolean):Promise<Brief>{
  const label=(s:string,n:number)=>clip(s.replace(/\s+/g,' '),n).replace(/\n/g,'')
  const headings=rows.map(({agent,space},i)=>
    'A'+(i+1)+' · '+label(displayName(agent),60)+' · '+label(displayName(space),40)+' · '+agent.id.slice(-8))
  const room=Math.floor((6600-headings.join('\n\n').length)/rows.length)-8
  if(!rows.length||room<90)throw Error(zh?'消息空间不足，请减少交接来源。':'Select fewer agents to fit their excerpts in one message.')
  const result:Brief={body:'',latest:'',files:[],selected:[],earlier:[],count:0,
    partial:false,shortened:false,fileLimit:false,source:''}
  for(const [i,row] of rows.entries()){
    const part=await read(row).catch(e=>{throw Error(headings[i]+' · '+(e instanceof Error?e.message:String(e)))})
    const paths:Location[]=[]
    const selected=part.files.filter(f=>part.selected.includes(f.path))
    for(const file of selected){
      const list=withLocations('',[...paths,file],zh)
      if(list.length+2*list.split('\n').length<=room*0.4)paths.push(file)
    }
    const files=withLocations('',paths,zh)
    const text=quotedClip(part.body,room-files.length-2*files.split('\n').length)
    const recent=quotedClip(part.latest,room)
    const empty=zh?'（没有可用的消息）':'(No available messages)'
    const prefix=(i?'\n\n':'')+headings[i]+'\n'
    result.body+=prefix+(text||files?text+files:empty)
    result.latest+=prefix+(recent||empty)
    result.shortened ||= text!==part.body||recent!==part.latest||paths.length<selected.length||part.shortened
    result.partial ||= part.partial
    result.fileLimit ||= part.fileLimit
    result.count+=part.count
  }
  return result
}
