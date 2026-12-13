import type { Inventory, Schedule } from './schedules.ts'

export type Axis = 'topic'|'source'|'state'|'frequency'
export type Group = { id:string; en:string; zh:string; tasks:Schedule[] }
export type Action = 'list'|'show'|'remove'|'hide'|'pause'|'restore'|'undo'|'help'|'refresh'|'delete'
type Reply = { action:Action; axis:Axis; group?:Group }
type Label = [key:string, en:string, zh:string, alias:RegExp]

// Use only the display name as a topic hint. A digest, prompt or task name never
// becomes part of a command. Keep fixed, disjoint buckets and expose every row.
const topics:Label[] = [
  ['build','Build & development','构建与开发',/构建(?:与开发)?|编译|开发|测试|编程|\b(?:build(?: & development|s)?|dev(?:elopment)?|ci|tests?|testing|lint|compile|compilation)\b/],
  ['release','Releases','发布',/发布|部署|上线|\b(?:releases?|deploy(?:ments?)?|publish(?:ing)?)\b/],
  ['finance','Finance & trading','金融与交易',/金融(?:与交易)?|交易|股票|财经|股市|美股|港股|行情|财报|投资|财务|理财|\b(?:finance(?: & trading)?|financial|trading|investments?|stocks?|portfolio|market|earnings|crypto|forex)\b/],
  ['backup','Backups','备份',/备份|归档|\b(?:backups?|archives?)\b/],
  ['monitoring','Monitoring','监控',/监控|监测|告警|预警|巡检|\b(?:monitor(?:ing)?|alerts?|health|uptime|watchdog)\b/],
  ['research','Research','研究',/研究|调研|分析|论文|\b(?:research|analysis|analytics|papers?)\b/],
  ['reports','Reports','报告',/报告|报表|日报|周报|月报|总结|摘要|简报|汇总|\b(?:reports?|reporting|digests?|summar(?:y|ies)|briefings?)\b/],
  ['other','Other','其他',/其他|其它|\b(?:other|uncategorized|miscellaneous)\b/],
]
const states:Label[] = [
  ['active','Active','已启用',/已?启用|活跃|\bactive\b/],
  ['paused','Paused','已暂停',/已暂停|已停用|\b(?:paused|disabled)\b/],
  ['unknown','Unverified','状态未知',/状态未知|未验证|\b(?:unknown|unverified)\b/],
]
const frequencies:Label[] = [
  ['daily','Daily','每天',/每天|每日|\b(?:daily|every day)\b/],
  ['weekdays','Weekdays','工作日',/工作日|周一到周五|\bweekdays?\b/],
  ['weekly','Weekly','每周',/每周|每星期|\b(?:weekly|every week)\b/],
  ['monthly','Monthly','每月',/每月|\b(?:monthly|every month)\b/],
  ['interval','Intervals','固定间隔',/(?:固定)?间隔|每小时|每分钟|\b(?:intervals?|hourly|minutely)\b/],
  ['once','One-time','一次性',/一次性|单次|\b(?:one[- ]time|once)\b/],
  ['custom','Other rules','其他规则',/其他规则|\b(?:other rules|custom)\b/],
]
const sources:Record<string,RegExp> = {
  codex:/\bcodex\b/, claude:/\bclaude(?: code)?\b/, cowork:/\bcowork\b/,
  antigravity:/\bantigravity\b/, openclaw:/\bopenclaw\b/, hermes:/\bhermes\b/,
  launchd:/\b(?:launchd|launchagents?)\b/, crontab:/\b(?:user )?crontab\b/,
  systemd:/\bsystemd(?: timers?)?\b/, windows:/\b(?:windows|task scheduler)\b/,
}

// Describe the stated recurrence, including paused jobs. No projection from
// next-run timestamps. Mixed rules and unsupported patterns stay visible.
function cadence(t:Schedule):string {
  if(t.ruleType==='once' || t.ruleType==='interval')return t.ruleType
  if(t.intervalMs || (t.rules?.length??0)>1)return 'custom'
  const rule=(t.rules?.[0]??t.rule).toUpperCase().trim()
  if(t.ruleType==='rrule'){
    const fields=new Map(rule.replace(/^RRULE:/,'').split(';').map(kv=>kv.split('=') as [string,string]))
    const freq=fields.get('FREQ'), days=fields.get('BYDAY')
    if(freq==='MINUTELY'||freq==='HOURLY')return 'interval'
    if(fields.has('INTERVAL') && fields.get('INTERVAL')!=='1')return 'custom'
    if(freq==='MONTHLY')return 'monthly'
    if(fields.has('BYMONTHDAY') || fields.has('BYMONTH'))return 'custom'
    if(freq==='DAILY'||freq==='WEEKLY'){
      if(days==='MO,TU,WE,TH,FR')return 'weekdays'
      return days || freq==='WEEKLY' ? 'weekly' : 'daily'
    }
  }
  if(t.ruleType==='cron'){
    const parts=rule.split(/\s+/)
    if(parts.length!==5)return 'custom'
    const [minute,hour,day,month,week]=parts
    if(month!=='*')return 'custom'
    if(day!=='*')return week==='*' && /^\d{1,2}$/.test(day)?'monthly':'custom'
    if(week==='1-5'||week==='MON-FRI'||week==='1,2,3,4,5')return 'weekdays'
    if(week!=='*')return /^[0-7A-Z,-]+$/.test(week)?'weekly':'custom'
    if(hour==='*' && /^(?:\*|\*\/\d+|\d+)$/.test(minute))return 'interval'
    if(/^\d{1,2}$/.test(hour)&&/^\d{1,2}$/.test(minute))return 'daily'
  }
  return 'custom'
}

const normalize=(value:string)=>value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ')
export function groupSchedules(inventory:Inventory,axis:Axis):Group[] {
  const groups=new Map<string,Group>()
  const labels=axis==='source' ? inventory.sources.map(s=>[s.id,s.label,s.label]) :
    axis==='state'?states:axis==='frequency'?frequencies:topics
  for(const [key,en,zh] of labels)groups.set(key,{id:axis+':'+key,en,zh,tasks:[]})
  for(const t of inventory.tasks){
    let key:string
    if(axis==='topic'){
      const name=normalize(t.name).replaceAll('_',' ')
      key=topics.find(row=>row[3].test(name))?.[0]??'other'
    }else key=axis==='frequency'?cadence(t):t[axis]
    if(!groups.has(key))groups.set(key,{id:axis+':'+key,en:key,zh:key,tasks:[]})
    groups.get(key)!.tasks.push(t)
  }
  return [...groups.values()].filter(group=>group.tasks.length)
}

const axes:[Axis,RegExp][]=[
  ['source',/来源|平台|按(?:照)?(?:工具|软件)|\b(?:by (?:the )?)?(?:sources?|platforms?|providers?|harnesses?)\b/],
  ['state',/状态|\b(?:state|status)(?:es)?\b/],
  ['frequency',/频率|周期|频次|\b(?:frequency|cadence|recurrence)\b/],
  ['topic',/主题|用途|按(?:照)?(?:类型|内容|分类)|\b(?:topics?|purposes?|by type)\b/],
]
const commands:[Action,RegExp][]=[
  ['hide',/隐藏|藏起来|收起|不显示|\bhide\b/],
  ['pause',/暂停|停掉|停用|停下|关闭|\b(?:pause|disable|stop)\b/],
  ['remove',/去掉|去除|移除|拿掉|移走|\b(?:remove|take out|drop)\b/],
]
const numbers=['一','二','三','四','五','六','七','八','九','十']
const ordinals=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth']
const position=/第\s*([一二三四五六七八九十]|\d{1,2})\s*(?:个?分类|组|类|个|项)?|\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b|#?\b(\d{1,2})(?:st|nd|rd|th)?\b/
const reference=/[这那](?:一?个|一)?(?:类|组|分类)|这些|这批|它们|当前(?:分类|组|类)|\b(?:them|those|these|this|that|it|selected|current)\b/
const candidates:[Axis,string,RegExp][]=[]
for(const [a,labels] of [['topic',topics],['state',states],['frequency',frequencies]] as const){
  for(const [key,,,alias] of labels)candidates.push([a,key,alias])
}
for(const [key,alias] of Object.entries(sources))candidates.push(['source',key,alias])
const question=/分类|分组|列表|整理|列出|有哪些|有什么|看看|查看|定时|排期|计划任务|任务|\b(?:schedules?|shedules?|tasks?|jobs?|categories|groups?|list|organize|categorize|summarize)\b/

// The remaining words must be harmless fillers. A second category, a condition,
// an exception or an unrecognized qualifier cannot silently broaden the scope.
function fillers(text:string){
  return !text.replace(/帮我|请|我想|我|把|将|给我|一下|所有|全部|全都|都|的|个|每个|定时|任务|排期|日程|分类|类别|类|组|里面|中|里|从|列表|有哪些|查看|显示|展开|看下|看看|看|哪些|有什么|整理|列出|下|吧|呢|吗|了|也|和我说|可以|能否|能|\b(?:please|can|could|you|show|tell|me|list|open|expand|what|which|is|are|in|from|the|my|all|of|every|everything|for|category|categories|groups?|ones?|jobs?|tasks?|schedules?|shedules?)\b|[\s?!.。,、，]/g,'')
}

export function interpret(text:string,inventory:Inventory,axis:Axis,groups:Group[],selected?:Group):Reply {
  const help:Reply={action:'help',axis}
  let query=normalize(text)
  if(!query||query.length>500||/不(?!显示)|别|无需|取消(?!隐藏)|除外|除了|保留|以外|\b(?:no|not|never|keep|except|without|exclude|excluding|only|unless|if|don['’]?t|can['’]?t)\b/.test(query))return help
  if(/删除|删掉|删了|清空|销毁|永久移除|永久去掉|\b(?:delete|erase|destroy|purge)\b/.test(query))return {action:'delete',axis}
  if(/^(?:请|帮我)?(?:撤销|撤回|回退|撤消)(?:上一步|上次操作|刚才的操作|上次暂停|暂停)?[!。]?$/i.test(query)||/^(?:please )?undo(?: (?:that|it|last action|(?:the )?(?:last )?pause))?[.!]?$/.test(query))return {action:'undo',axis}
  if(/^(?:请|帮我)?(?:恢复显示|显示隐藏|还原隐藏|取消隐藏|恢复隐藏|显示所有隐藏)(?:的)?(?:全部|所有)?(?:分类|列表|任务|组)?$/.test(query)||/^(?:please )?(?:unhide|show (?:all )?hidden|restore (?:all )?hidden)(?: all)?(?: groups| categories| tasks)?$/.test(query))return {action:'restore',axis}
  if(/^(?:请|帮我)?(?:刷新|重新扫描|重新加载)(?:一下|列表|任务|定时任务|排期)?$/.test(query)||/^(?:please )?(?:refresh|rescan|reload)(?: the)?(?: schedules| tasks| list)?$/.test(query))return {action:'refresh',axis}

  // A state label is not a request to pause anything.
  query=query.replace(/已(?:暂停|停用)|暂停的/g,' paused ')
  const command=commands.find(([,pattern])=>pattern.test(query))
  const action=command?.[0]??'show'
  if(command){
    if(/(?:这|那)(?:一?个|一项|项)任务|\b(?:this|that|one|single) (?:job|task|schedule)\b/.test(query))return help
    query=query.replace(command[1],' ')
  }
  const namedAxes=axes.filter(([,pattern])=>pattern.test(query))
  if(namedAxes.length>1)return help
  const requested=namedAxes[0]?.[0]
  const current=requested??axis
  const rows=(a:Axis)=>a===axis ? groups : groupSchedules(inventory,a)
  const match=position.exec(query)
  if(match){
    // "Pause two jobs" and "pause the first task" are not category requests.
    if(command && match[3] && !/\b(?:group|category)\s*#?\d|#|类|组|\d(?:st|nd|rd|th)\b/.test(query))return help
    if(command && /第[^类组]{1,5}任务|\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+(?:st|nd|rd|th)?) (?:task|schedule|job)\b/.test(query))return help
    const index=match[2]?ordinals.indexOf(match[2]):match[1]&&numbers.includes(match[1])?numbers.indexOf(match[1]):Number(match[1]??match[3])-1
    const group=rows(current)[index]
    if(!group||!fillers(query.replace(match[0],'')))return help
    return {action,axis:current,group}
  }
  if(reference.test(query)){
    const group=groups.find(g=>g.id===selected?.id)
    if(!group || !selected || current!==axis || !fillers(query.replace(reference,'')))return help
    if(group.tasks.length!==selected.tasks.length || group.tasks.some((t,i)=>t.id!==selected.tasks[i].id))return help
    return {action,axis,group}
  }
  for(const [a,key,alias] of candidates){
    if((requested&&requested!==a)||!alias.test(query))continue
    if(!fillers(query.replace(alias,' ')))continue
    const group=rows(a).find(g=>g.id===a+':'+key)
    if(group)return {action,axis:a,group}
  }
  if(command)return help
  return requested||question.test(query)?{action:'list',axis:current}:help
}
