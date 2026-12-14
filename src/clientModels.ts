import { classifyTask, type TaskKind } from './taskKinds.ts'
import type { Override, Route } from './routing.ts'

export type ModelSelection = Override | { model:string }
export type ClientModels = { harness:string; current:string; models:readonly string[]; configId?:string }
const valid = (s:unknown):s is string => typeof s==='string' && s.length<=128 &&
  /^[a-z0-9][a-z0-9._:/@+-]*$/i.test(s) && !/^(sk-|ghp_|github_pat_|https?:)/i.test(s)
const qualified = /^([^()]+)\(([^()]+)\)$/
const nonChat = /embed|rerank|vision-only|image-only|text-to-image|speech-to-text|text-to-speech/i
const coder = /coder|codegemma|codellama|starcoder|codestral|devstral|(?:^|[-._:/])code(?:$|[-._:/(])/i
export const technicalTask = (task:TaskKind) => task==='code'||task==='debug'||task==='review'
export const codingTag = (model:string) => coder.test(model.split('(')[0])

// Ollama's native reader also excludes remote hosts and zero-size tags.
// IDs are hints only. No price, quota, entitlement or speed is inferred.
export function localModels(tags:readonly string[], technical:boolean) {
  return [...new Set(tags.filter(tag=>valid(tag)&&!/cloud/i.test(tag)&&!nonChat.test(tag)))]
    .sort((a,b)=>Number(codingTag(b)===technical)-Number(codingTag(a)===technical))
}

export function modelClient(id:string,protocol:string) {
  // The OpenClaw gateway requires its own isolated session key.
  return id==='ollama' || (protocol==='ACP' && id!=='openclaw')
}
function acpValue(value:unknown) {
  if(typeof value!=='string' || value.length>128)return false
  if(valid(value))return true
  const parts=qualified.exec(value)
  return !!parts && valid(parts[1]) && valid(parts[2])
}
export function clientModels(harness:string, raw:unknown):ClientModels|null {
  if(harness==='ollama'){
    if(!Array.isArray(raw)||raw.length>256)return null
    const models=localModels(raw,false)
    return models.length ? {harness,current:models[0],models} : null
  }
  if(!raw||typeof raw!=='object')return null
  const {models,current,configId}=raw as Record<string,unknown>
  if(!valid(configId)||typeof current!=='string'||!Array.isArray(models)||models.length>256||
    !models.includes(current)||!models.every(acpValue)||new Set(models).size!==models.length)return null
  // Do not silently switch to another provider-qualified model.
  const scope=(id:string)=>qualified.exec(id)?.[2] ?? (id.includes('/')?id.split('/')[0]:'')
  const allowed=models.filter(value=>!nonChat.test(value)&&scope(value)===scope(current))
  return allowed.includes(current) ? {harness,current,models:allowed,configId} : null
}

export function suggestModel(list:ClientModels,text:string,selection:ModelSelection='auto'):Route {
  const manual=typeof selection==='object' ? selection.model : undefined
  if(manual!==undefined&&!list.models.includes(manual))throw Error('Review the available model choices.')
  const kind=classifyTask(text)
  const technical=technicalTask(kind)
  const local=list.harness==='ollama'
  const preferred=technical ? list.models.find(codingTag) :
    (kind==='writing'||kind==='analysis') ? list.models.find(id=>!codingTag(id)) : undefined
  const model=manual ?? preferred ?? list.current
  const reason=manual ? 'Your selection' : list.models.length===1 ? 'Only available model' :
    technical && codingTag(model) ? 'Coding model name' : model!==list.current ? 'General model name' :
      local ? 'Local tag' : 'Client default'
  return {model,effort:'',reason,level:'standard'}
}
