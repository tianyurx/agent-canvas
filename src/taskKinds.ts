import { route, DEFAULT_ROUTING_CONFIG } from '@blockrun/router-core'

export const taskLabels = {
  code: 'Implementation', debug: 'Debugging', review: 'Code review', design: 'Architecture',
  writing: 'Writing & translation', analysis: 'Analysis', general: 'General',
}
export type TaskKind = keyof typeof taskLabels
export const priorityLabels = { balanced:'Balanced', speed:'Faster replies', cost:'Lower cost', local:'Local only' }
export type PlanPriority = keyof typeof priorityLabels
export const providerNames = { codex:'Codex', claude:'Claude Code', ollama:'Ollama' }
export type PlanProvider = keyof typeof providerNames
const reasons = {
  primary:'First choice', missing:'CLI missing', 'signed-out':'CLI signed out', unknown:'Access unconfirmed',
  quota:'Usage limit reached', billing:'API billing excluded', catalog:'Model list unavailable or expired', 'local-only':'Local only',
  model:'Preferred model unavailable', manual:'Your selection',
}
export type PlanReason = keyof typeof reasons
export type PlanRecord = {
  task:TaskKind; reason:PlanReason; priority:PlanPriority; preferred:PlanProvider; selected:PlanProvider
}

function member(value:unknown, dictionary:object) {
  return typeof value === 'string' && Object.hasOwn(dictionary,value)
}
export function isPlanRecord(value:unknown):value is PlanRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 5) return false
  const row = value as PlanRecord
  return member(row.task,taskLabels) && member(row.reason,reasons) && member(row.priority,priorityLabels)
    && member(row.preferred,providerNames) && member(row.selected,providerNames)
    && (row.priority !== 'local' || row.selected === 'ollama')
}

// These are editable planning hints. Never use prompt text to infer authorization or available tools.
const intents: [TaskKind,RegExp][] = [
  ['writing', /^(?:please\s+)?(?:translate|rewrite|summari[sz]e|proofread|polish)\b|^(?:请|帮我|请帮我)?(?:翻译|润色|改写|总结这)/i],
  ['review', /代码审查|审查.{0,16}(?:代码|提交|改动|变更|补丁|PR)|代码评审|审阅|评审|检查.{0,6}(?:代码|改动|风险)|\b(?:review|inspect (?:the )?(?:diff|patch)|audit (?:the )?code)\b/i],
  ['debug', /排查|修复|调试|报错|崩溃|复现|死锁|故障|闪退|根因|修好|\b(?:debug(?:ging)?|fix(?:ing)?|bugs?|crash(?:es)?|regression|diagnose|troubleshoot|failing|root cause)\b/i],
  ['design', /架构|技术方案|系统设计|设计方案|迁移方案|设计.{0,8}(?:系统|接口|协议)|\b(?:architecture|architect|system design|design (?:[a-z0-9-]+ ){0,5}(?:system|protocol|service|api|schema|architecture|pipeline)|migration plan|design doc)\b/i],
  ['analysis', /分析|统计|比较|对比|数据洞察|趋势|\b(?:analysis|analy[sz]e|compare|benchmark|statistics|datasets?|metrics)\b/i],
  ['writing', /翻译|润色|文案|撰写|写.{0,6}(?:邮件|文档|说明|文章|介绍)|总结|摘要|改写|\b(?:translation|translate|copywriting|summari[sz]e|rewrite|draft|release notes?|changelog|blog post|readme|documentation|email|proofread|polish)\b/i],
  ['code', /编程|写.{0,24}(?:代码|函数|脚本|测试)|实现|开发|重构|单测|新增|适配|编写|单元测试|\b(?:implement(?:ation)?|function|refactor|build|code|create|add|tests?|integrate|script|api|component|unit test)\b/i],
]
export function classifyTask(prompt:string):TaskKind {
  const text = prompt.slice(0,8000).trim()
  const intent = intents.find(([,pattern])=>pattern.test(text))?.[0]
  if (intent && intent !== 'code') return intent
  // Use only the upstream task hint. Its gateway candidates know nothing about this device.
  // The rule library compiles a lookbehind on first use, and WebKit before macOS 13.3 refuses
  // it. Without the hint the answer comes from the patterns above alone.
  let hint:string|undefined
  try { hint = route(text,undefined,2048,{config:DEFAULT_ROUTING_CONFIG,modelPricing:new Map()}).taskType } catch { hint = undefined }
  if (hint === 'debug') return 'debug'
  if (intent === 'code' || hint === 'code_edit' || hint === 'code_agent') return 'code'
  return hint === 'extraction' || hint?.startsWith('reasoning') ? 'analysis' : 'general'
}

export function planNote(plan:PlanRecord) {
  const from = providerNames[plan.preferred], to = providerNames[plan.selected]
  switch (plan.reason) {
    case 'primary': return to + ' was the first choice for this task.'
    case 'manual': return 'You chose ' + to + '. Compare the result with the suggested option on a similar task.'
    case 'local-only': return 'Kept this task on Ollama. Compare installed chat models locally before changing the privacy setting.'
    case 'billing': return from+' uses API billing. Automatic selection skips paid API profiles.'
    case 'quota': return from + ' reached its usage limit. Recheck after reset before the next task.'
    case 'missing': return from + ' CLI was not found. Check installation before the next task.'
    case 'signed-out': return from + ' CLI was signed out. Reconnect it in Accounts & usage for the next task.'
    case 'catalog': return from + ' had no fresh model list. Refresh models and limits before the next task.'
    case 'model': return 'Preferred model unavailable on ' + from + '. Check its model list before the next task.'
    case 'unknown': return from + ' access was unconfirmed. Check the client before using it next time.'
  }
}
