import { Cron } from 'croner'

export type Cadence = 'daily' | 'weekdays' | 'weekly'
export type Timing = { cadence: Cadence; day: number; time: string }
type Proposal = { timing: Timing; goal: string; assumed: boolean }

// Use the same validated expression for schedule comparisons and actual starts.
export function cronRule(timing: Timing): string | null {
  if (!timing) return null
  const { cadence, day, time } = timing
  if (!Number.isInteger(day) || day < 0 || day > 6 ||
      typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null
  const days = cadence === 'daily' ? '*' : cadence === 'weekdays' ? '1-5' : cadence === 'weekly' ? day : null
  if (days === null) return null
  const [hour, minute] = time.split(':').map(Number)
  return [minute, hour, '*', '*', days].join(' ')
}

// Croner uses the local clock, runs once in a fold and moves a gap to its
// first valid instant. Never start a timer while projecting a proposal.
export function nextStart(timing: Timing, after: number): number | null {
  const rule = cronRule(timing)
  if (!rule || !Number.isSafeInteger(after) || !Number.isFinite(+new Date(after))) return null
  try {
    const cron = new Cron(rule, { paused: true })
    const next = cron.nextRun(new Date(after))?.getTime()
    return next !== undefined && next > after ? next : null
  } catch {
    return null
  }
}

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const en = /\b(?:(?:each|every)\s+(day|morning|weekday|sunday|monday|tuesday|wednesday|thursday|friday|saturday)|daily|weekdays)(?:\s+morning)?\b/i
const zh = /^(?:每(?:天|日)|(?:每个?)?工作日|(?:每)?周一(?:到|至)周五|每个?(?:周|星期)([一二三四五六日天]))\s*(早上|早晨|上午|中午|下午|晚上|凌晨)?/
// Keep questions and schedule management in their existing chat paths.
const question = /[?？]|有哪些|是什么|是否|能否|如何|怎么|吗|几点|查看|列出|什么时候|^(?:may|is|are|do|does|did|will)\b|\b(?:what|when|where|why|which|who|how|can|could|would|should)\b/i
const management = /取消|暂停|删除|移除|停止|关闭|跳过|撤销|不要|不再|不能|不用|无需|别再|禁止|改为|改成|改到|\b(?:pause|cancel|stop|skip|delete|remove|disable|reschedule|change|never|not|no|don['’]t)\b/i
const qualified = /如果|除了|仅限|节假日|时区|北京时间|美东|美西|当地时间|交易日|[开收]盘[前后]|\b(?:except|unless|if|only|until|before|after|utc|gmt|[pmec][sd]?t|cet|bst|ist|timezone|holidays?)\b/i
const otherRule = /每[天日周月年]|每星期|每隔|每小时|每分钟|工作日|周[一二三四五六日天]|上午|下午|晚上|早上|凌晨|中午|[0-9一二三四五六七八九十]点|\d[:：]\d|\b(?:every|each|hourly|monthly|weekly|weekdays?|weekends?|morning|afternoon|evening|night|noon|midnight|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?)\b|\d\s*(?:am|pm)\b|\bat \d/i

function numeral(value: string) {
  if (/^\d+$/.test(value)) return Number(value)
  const digit = (s: string) => '零一二三四五六七八九'.indexOf(s.replace('两', '二'))
  const parts = /^([一二三四五]?)十([一二三四五六七八九]?)$/.exec(value)
  return parts ? (digit(parts[1]) || 1) * 10 + digit(parts[2]) : digit(value)
}

const pad = (n: number) => String(n).padStart(2, '0')

// Return an editable proposal, never a command. Match one recurrence at the
// beginning or end of the request. Leave unsupported qualifiers for manual entry.
export function readSchedule(input: string): Proposal | null {
  if (typeof input !== 'string' || input.length > 800 || input.includes('\0')) return null
  const text = input.trim()
    .replace(/^(?:请)?(?:帮我|给我|为我)?(?:(?:创建|新建|设定|设置)(?:一个)?(?:定时)?任务[，,:：]?)?\s*/, '')
    .replace(/^(?:please )?(?:schedule |(?:create|add) (?:a )?(?:recurring |scheduled )?task[: ,]+)?/i, '')
  if (question.test(text) || management.test(text) || qualified.test(text)) return null
  const cn = zh.exec(text)
  const match = cn ?? en.exec(text)
  if (!match) return null
  const prefix = text.slice(0, match.index).trim()
  const day = cn ? '日一二三四五六'.indexOf(cn[1] === '天' ? '日' : cn[1]) : weekdays.indexOf(match[1]?.toLowerCase())
  const cadence = day >= 0 ? 'weekly' : /工作日|周五|weekday/i.test(match[0]) ? 'weekdays' : 'daily'
  const part = cn ? cn[2] : /morning/i.test(match[0]) ? 'morning' : ''
  const morning = /早上|早晨|上午|凌晨|morning/.test(part)
  let rest = text.slice(match.index + match[0].length).trim()
  const clockText = rest.replace(/[０-９]/g, digit => digit.normalize('NFKC'))
  const clock = cn
    ? /^(?:在)?(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*(?:[:：](\d\d)(?!\d)|点(?:(\d{1,2}|[一二三四五六七八九十]{1,3}(?=分))分?|半)?)/.exec(clockText)
    : /^(?:at\s+)?(\d{1,2})(?::(\d\d))? *(am|pm)?\b/i.exec(clockText)
  let time = '08:00'
  if (clock) {
    let hour = numeral(clock[1])
    const minute = clock[2] ? Number(clock[2]) : cn && clock[3] ? numeral(clock[3]) :
      clock[0].endsWith('半') ? 30 : 0
    const meridiem = cn ? '' : clock[3]?.toLowerCase()
    if (hour < 0 || hour > 23 || minute < 0 || minute >= 60 || (meridiem && (hour < 1 || hour > 12))) return null
    if (meridiem) hour = hour % 12 + (meridiem === 'pm' ? 12 : 0)
    else if (part === '晚上' && hour === 12) return null
    else if (cn && /下午|晚上|中午/.test(part) && hour >= 1 && hour < 12 && !(part === '中午' && hour === 11)) hour += 12
    else if (!cn && !clock[2] && !morning) return null
    if ((part === '中午' && (hour < 11 || hour > 13)) || (morning && hour >= 12) || (/下午|晚上/.test(part) && hour < 12)) return null
    time = pad(hour) + ':' + pad(minute)
    rest = rest.slice(clock[0].length).trim()
  } else if ((part && !/早上|早晨|上午|morning/.test(part)) || /^(?:at\b|在?\d|在?[一二两三四五六七八九十]+点)/i.test(clockText)) return null
  if (cn && (/^(?:[、前后到至或和]|左右|[一二三四五六七八九十]+(?:分|刻))/.test(rest) ||
      (cadence === 'weekly' && !clock && !part && /^[一二三四五六日天]/.test(rest)))) return null
  if (prefix && !/^[.!。！]?$/.test(rest)) return null
  const goal = (prefix || rest).replace(/^[，,:：\s]+|[，,\s]+$/g, '')
  if (!goal || goal.length > 500 || !/[\p{L}\p{N}]/u.test(goal) || otherRule.test(goal) ||
      /^(?:[.\-–/到至或和不别\d]|(?:and|or|at|show|list|view|hide|schedules?|tasks?|jobs?)\b|的?(?:定时)?任务$|帮我$|计划$|定时$)/i.test(goal)) return null
  return { timing: { cadence, day: day < 0 ? 1 : day, time }, goal, assumed: !clock }
}
