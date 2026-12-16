export type TaskDraft = { name: string; goal: string }
export type ChatTaskDraft = TaskDraft & { message:string; zh:boolean; model?:string }

// Only explicit creation requests open the task editor. A title or goal is
// always data, even when it contains words like "pause" or "delete".
const createEn = /^(?:(?:can|could|would) you )?(?:please )?(?:(?:create|add|start|make) (?:me )?(?:(?:a|one) )?(?:new )?|new )(?:(?:main|canvas) )?(?:task|project|agent)\b/i
const createZh = /^(?:请问[，,]?\s*)?(?:你\s*)?(?:能不能|可不可以|能否|能|可以|请)?\s*(?:帮我|给我|为我)?\s*(?:创建|新建|新增|建立|建)\s*(?:一个|个)?\s*(?:新的?)?\s*(?:主\s*|main\s+)?(?:任务|项目|智能体|(?:task|project|agent)\b)/i
// Only strip a question ending when there is no task content. Keep punctuation
// in actual titles, goals and quoted text.
const emptyQuestion = /^(?:(?:给我|for me)\s*)?(?:可以吗|好吗|么|吗|嘛|呢|吧)?\s*[?？。!！]*$/i
const recurrence = /\b(?:schedule[dr]?|scheduling|recurring|daily|weekly|monthly|hourly|cron|every (?:\d+ |other )?(?:morning|afternoon|night|evening|minutes?|hours?|days?|weeks?|months?|weekdays?|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b|定时|排期|每天|每周|每月|每小时|每隔|每日|每星期|每分钟/i
const goalLabel = /(?:^|[,，。;；]\s*|\s+)(?:(?:goal|deliverables?|outcome)\s*(?:[:：]|is\b)|(?:目标|交付物|成果)\s*[:：是])/i

function unquote(value: string) {
  const pair = ['""', "''", '“”', '「」', '《》']
  return value.length >= 2 && pair.includes(value[0] + value.at(-1)) ? value.slice(1, -1).trim() : value
}

export function taskDraft(text: string): TaskDraft | null {
  const raw = text.trim()
  if (raw.length > 800) return null
  const command = createEn.exec(raw) ?? createZh.exec(raw)
  if (!command) return null
  const payload = raw.slice(command[0].length).trim()
  if (emptyQuestion.test(payload)) return { name:'', goal:'' }
  const named = /^(?:(?:named|called|titled)\b|(?:名称|名字)(?:叫做?|是|为)|叫做?|命名为)\s*/i
  const details = payload.replace(named, '').replace(/^[:：,，]\s*/, '')
  const label = goalLabel.exec(details)
  const title = label ? details.slice(0, label.index) : details
  // A project or explicitly named task may itself be about scheduling.
  if (!/(?:project|项目)$/i.test(command[0]) && !named.test(payload) && recurrence.test(title)) return null
  return {
    name: unquote(title.trim().replace(/\s+/g, ' ')),
    goal: label ? details.slice(label.index + label[0].length).trim() : '',
  }
}

// Direct, unscheduled goals are local drafts. The caller gives explicit
// commands, team planning and schedule intents precedence.
export function goalDraft(text:string):TaskDraft|null {
  const raw=text.trim()
  if(raw.length>500||/[?？]/.test(raw)||recurrence.test(raw))return null
  if(!/^(?:(?:请你?|麻烦)?(?:帮我|给我|为我)?(?:开发|设计|编写|撰写|起草|搭建|制作|实现|生成|优化|翻译|分析|写一)\s*\S+|(?:please )?(?:build|draft|design|write|implement|develop|translate|analy[sz]e)\s+\S+)/i.test(raw))return null
  const name=raw.replace(/\s+/g,' ').slice(0,64).replace(/[\ud800-\udbff]$/,'').trim()
  return {name,goal:raw}
}

// A fixed vocabulary keeps private schedule and agent text out of the input.
export function nextMessage(context: {
  zh: boolean; project?: boolean; selected: boolean; grouped: boolean; reviewing: boolean
}) {
  if (context.reviewing) return ''
  if (context.selected) return context.zh ? '查看所有分类' : 'Show all groups'
  if (context.grouped) return context.zh ? '第一类有哪些' : 'Show group 1'
  if (context.project) return context.zh ? '添加交付物' : 'Add a deliverable'
  return context.zh ? '创建任务' : 'Create a task'
}
