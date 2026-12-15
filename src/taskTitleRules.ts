import { nameKey, validName } from './nodeNames.ts'
import type { Agent } from './types.ts'

export type TitleMode='both'|'task'|'original'
export type SavedTitle={key:string; label:string; model:string}
export type Titles={mode:TitleMode; model:string; entries:SavedTitle[]}
export const titleStore='canvas.subagent-titles.v1'
export const defaults:Titles={mode:'both',model:'',entries:[]}
export const localModel=(name:unknown):name is string=>typeof name==='string'&&
  /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,127}$/.test(name)&&!/cloud|:\/\//i.test(name)

const unsafe=/[<>/=\\@{}|`]|\b(?:bearer|password|secret|token)\b|api[-_ ]?key|[_-](?:password|secret|token)|sk-|ghp_|密码|密钥|令牌|[a-z0-9]{25}|\d{7}|\b\S+\.(?:pdf|txt|docx?|xlsx?|md|json|png|jpg)\b/iu
const generic=/^(?:(?:codex|claude(?: code)?)\s*[·:-]\s*)?(?:(?:sub[ -]?)?agent|worker|assistant|general-purpose|explore|unknown|untitled|task|子智能体|子代理|未命名|助手|任务)(?:[ _#-]*\(?\d+\)?)?$/iu
export function canTitle(a:Agent){
  return a.kind==='child'&&!a.canvasBranch&&!a.sideOf&&!a.canvasName&&!a.previousTitle&&!!a.parent
}
function opaque(a:Agent){
  const name=a.title.trim()
  if(/^(?:reviewer|tester|architect|designer|planner|researcher|auditor|validator|developer|engineer|writer|translator|editor|inspector)$/i.test(name))return false
  return !name||name===a.sid||generic.test(name)||/^(?:agent-)?[a-f0-9-]{8,}$/i.test(name)||
    // Only accept name-like labels when a Codex spawn matches the actual parent.
    (a.provider==='codex'&&/^[A-Z][a-zA-Z'-]+(?: the \d+(?:nd|rd|th|st))?(?: \(\d+\))?$/.test(name))
}

export function safeTitle(s:unknown):s is string{
  return validName(s)&&typeof s==='string'&&!unsafe.test(s)&&!generic.test(s)&&!/[\p{Cf}]/u.test(s)&&
    Array.from(s).length<=(/\p{Script=Han}/u.test(s)?20:60)&&s.trim().split(/\s+/).length<=8
}

// This is the task_name supplied at spawn, not a guess from a conversation.
export function spawnLabel(a:Agent){
  const raw=a.spawnName
  if(!raw||a.provider!=='codex'||!canTitle(a)||!opaque(a)||raw.length>60||
    !/^[\p{L}\d_-]+$/u.test(raw)||!/\p{L}/u.test(raw)||unsafe.test(raw)||/^[a-f\d-]{8,}$/i.test(raw))return ''
  const human=raw.replace(/[_-]+/g,' ').trim().replace(/([a-z])(\d{2,})$/,'$1 $2')
    .replace(/\b(ui|ux|api|qa|ro|cli|css|html|pdf|sdk|ai)\b/gi,w=>w.toUpperCase())
    .replace(/^[a-z]/,w=>w.toUpperCase())
  return safeTitle(human)&&human.toLowerCase()!==a.title.trim().toLowerCase()?human:''
}

export function assignment(a:Agent){
  const text=a.taskHint?.trim()
  if(!canTitle(a)||!opaque(a)||!text||text.length>240||unsafe.test(text)||/[\p{Cc}\p{Cf}]/u.test(text))return
  const cleaned=text.replace(/^(?:(?:your (?:task|job) is to|please|task|assignment|you (?:will|should))\s*[:：]?\s+|(?:你的任务是|请你|请|负责|任务[：:])\s*)+/i,'')
    .replace(/[_-]+/g,' ').split(/(?:[，,。；;！!?？]|\.\s)/,1)[0].trim().replace(/[.。]+$/,'')
  if(!cleaned||cleaned===a.title||generic.test(cleaned))return
  const usable=!/^(?:you are\b|act as\b|你是|你负责的是|as a\b|only\b|do not\b|不要|仅限|禁止|只读)/i.test(cleaned)
  const direct=usable&&safeTitle(cleaned)?cleaned:''
  // Only shorten explicit actions. A role, greeting or constraint is not a task.
  let short=''
  if(usable&&!direct){
    if(/^(?:check|test|audit|verify|review|implement|fix|add|write|build|compare|research|update|design|investigate|analyze|validate|inspect|debug)\s/i.test(cleaned))
      short=cleaned.split(/\s+/).slice(0,7).join(' ').replace(/\s+(?:the|for|to|of|and|in|with|on|a|from)$/i,'')+'…'
    else if(/^(?:检查|验证|实现|测试|审查|排查|核对|设计|对比|修复|分析|调研|更新|整理|编写|构建|增加|完成)/.test(cleaned))
      short=Array.from(cleaned).slice(0,17).join('')+'…'
  }
  return {text,label:direct,fallback:safeTitle(short)?short:''}
}

// Keep derived names separate from the alias, the native name and outgoing message text.
export function taskKey(a:Agent,source?:string){
  let hash=0
  for(const c of source??'')hash=(Math.imul(hash,31)+c.codePointAt(0)!)>>>0
  return JSON.stringify([nameKey(a),a.parent,hash])
}
export function taskDisplay(a:Agent,label:string,mode:TitleMode){
  if(!canTitle(a)||!label||mode==='original'||label===a.title||!safeTitle(label))return a
  return {...a,taskTitle:label,taskDisplay:mode==='task'||!a.title.trim()?label:'（'+label+'）'+a.title}
}
export function parseTitles(raw:string|null):Titles{
  if(!raw)return defaults
  const data=JSON.parse(raw)
  if(!data||!['both','original','task'].includes(data.mode)||!(data.model===''||localModel(data.model))||
    !Array.isArray(data.entries)||data.entries.length>1000||
    data.entries.some((e:SavedTitle)=>!e||typeof e.key!=='string'||!(e.model===''||localModel(e.model))||
      !(e.label===''||safeTitle(e.label))))throw Error('Invalid task title settings')
  return data
}
export function saveTitle(state:Titles,item:SavedTitle){
  return {...state,entries:[item,...state.entries.filter(e=>e.key!==item.key)].slice(0,1000)}
}
export function titleFor(a:Agent,cache:Map<string,SavedTitle>,model:string){
  if(!canTitle(a))return
  const manual=cache.get(taskKey(a))
  if(manual)return {label:manual.label}
  const hint=assignment(a)
  if(!hint){
    const label=spawnLabel(a)
    return label?{label}:undefined
  }
  const key=taskKey(a,hint.text)
  const previous=cache.get(key)
  if(previous?.model===model)return {label:previous.label}
  return {label:hint.label||hint.fallback||spawnLabel(a),generate:!hint.label&&model?{key,text:hint.text}:undefined}
}
