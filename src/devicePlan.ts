import { dispatchId, validDevice, validPlan, type Device, type Kind, type PlanSubmission, type Route } from './dispatch.ts'
import { splitProject, type Piece } from './projectSplit.ts'
import { taskLabels, type TaskKind } from './taskKinds.ts'

export type Priority = 'balanced' | 'cost' | 'speed'
type Preferences = { priority: Priority; deadline: number | null }
type Request = Preferences & {
  title: string; prompt: string; devices: Device[]; now: number; budget: number | null
  target?: string; localOnly?: boolean; kind?: Kind
}
type Timing = { start: number; seconds: number; reason: string }
export type DevicePlan = { submission: PlanSubmission; seconds: number; cents: number; steps: Timing[] }

// Exclude attached task and branch metadata from all local planning hints.
const objective = (goal: string) => goal.split('\n\nCanvas project context\n',1)[0].replace(/\nRepository [^\n]+\nBranch [^\n]+\nReviewed commit [a-f\d]{40,64}$/i,'')

// Only editable hints. Never derive a spending limit or permission to use an account from prose.
export function planHints(prompt: string, now: number): Preferences {
  const text = objective(prompt.slice(0,2000)).replace(/"[^"]*"|“[^”]*”|「[^」]*」|`[^`]*`/g,' ')
  const cheap = /省钱|省(?:费用|成本|开销)|(?:降低|减少|节约|控制|最低)(?:费用|成本|开销)|低成本|便宜|预算优先|\b(?:cheap(?:est|ly)?|low[ -]cost|save money|(?:save|cut|reduce|minimi[sz]e|lower) (?:the )?(?:costs?|fees?|expenses?|spending)|keep costs? (?:low|down))\b/i.test(text)
  const fast = /速度优先|尽快|越快越好|尽早|加急|最快|抓紧|\b(?:fastest|asap|as (?:quickly|soon|fast) as possible|prioriti[sz]e speed|urgent(?:ly)?)\b/i.test(text)
  const priority = cheap ? 'cost' : fast ? 'speed' : 'balanced'
  // Use the controller's wall clock. An already passed deadline must stay in the past.
  const tonight = /今晚|今天晚上|今夜|\b(?:tonight|end of (?:the )?day|eod)\b/i.test(text)
  const at = text.match(/(?:今晚|今天晚上|今天|今夜|\bby\b|\btonight\b)\s*(\d{1,2})(?:[:：](\d{2})(?:\s*(am|pm)\b)?|点(?:(\d{1,2})分?)?|\s*(am|pm)\b)/i)
  let deadline: number | null = null
  if (at) {
    let hour = Number(at[1])
    const minute = Number(at[2] ?? at[4] ?? 0)
    const meridian = at[3] || at[5]
    if (hour < 24 && minute < 60 && (!meridian || (hour >= 1 && hour <= 12))) {
      if (meridian) hour = hour % 12 + (meridian.toLowerCase() === 'pm' ? 12 : 0)
      else if (tonight && hour >= 1 && hour < 12) hour += 12
      deadline = new Date(now).setHours(hour,minute,0,0)
    }
  } else if (tonight) deadline = new Date(now).setHours(23,59,0,0)
  return {priority,deadline}
}

const kindOf: Record<TaskKind, Kind> = {
  code:'code', review:'code', debug:'code', analysis:'analysis', design:'analysis', writing:'writing', general:'general',
}

// The original goal is sent for context. Never turn the branch reference appended by
// Cloud branches into three extra tasks, or copy private instructions into retained titles.
function drafts(prompt: string, primary?: Kind) {
  const goal = prompt.trim()
  if (!goal || goal.length>2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(goal))
    throw Error('Provide 1–2,000 characters of plain text.')
  const source = objective(goal)
  const zh = /[\u3400-\u9fff]/.test(source)
  let pieces = splitProject(source)
  const resume = /^(?:(?:请|帮我|请帮我)?(?:接着|继续).{0,16}(?:开发|实现|项目)|(?:please )?(?:help me )?(?:continue|resume)\b.{0,36}\b(?:project|developing|development|building|coding)\b)/i
  const continuation=pieces.length===1 && resume.test(source)
  if (continuation) {
    // Reuse the same dependency parser and acceptance checks as the desktop planner.
    pieces = splitProject(zh
      ? '实现下一个可独立交付的改动，说明需要补充的项目背景。分析验收条件与回归风险。最后总结两个草稿，给出可交付的改动建议和未验证事项'
      : 'Implement the next self-contained change and flag missing context. Analyze acceptance criteria and release risks. Finally summarize both drafts with the proposed change and unverified items')
  }
  const ids = pieces.map(()=>dispatchId())
  return pieces.map((piece: Piece,i)=>{
    const kind = (i===0 && primary) || kindOf[piece.kind]
    const instruction = pieces.length===1 ? goal : (zh
      ? ['项目目标',goal,'只处理以下部分，用文字回答。不要声称已修改或验证实际项目。',piece.instruction,piece.acceptance]
      : ['Project goal',goal,'Return only this part as text. Do not claim edits or verification.',piece.instruction,piece.acceptance]
    ).join('\n')
    if (instruction.length>2000) throw Error('Shorten the project brief so each step fits 2,000 characters.')
    const parents = piece.after.map(id=>pieces.findIndex(p=>p.id===id))
    const label = continuation&&i===2?'Final handoff':continuation&&i===1?'Acceptance review':
      kind===kindOf[piece.kind] ? taskLabels[piece.kind] : taskLabels[kind]
    return {parents,step:{id:ids[i],title:(i+1)+' · '+label,kind,prompt:instruction,after:parents.map(index=>ids[index])}}
  })
}

type Runner = Device & {route: Route}
const integer = (n: number, min: number, max: number) => Number.isInteger(n) && n>=min && n<=max
function ready(d: Device): d is Runner {
  return validDevice(d) && d.state==='idle' && !!d.route && d.route.turns>0 && d.route.quota!==0
}

// Specialty is declared by the runner. A coding model name is a weak tie-break,
// never evidence of authorization, benchmark quality or price.
function fit(kind: Kind, d: Runner) {
  const match = d.specialty===kind
  const coding = kind==='code' && (d.route.runtime==='codex' || /coder|codegemma|codellama|codestral|devstral/i.test(d.model))
  const quota = d.route.quota
  const pressure = quota===null ? (d.route.runtime==='codex'?1:0) : quota<=10 ? 3 : quota<=25 ? 1 : 0
  const penalty = (match ? 0 : d.specialty==='general' ? 4 : 8) + pressure - Number(coding)
  const reason = [match ? 'Specialty match' : 'Alternate specialty',
    d.observed===undefined ? 'Declared time' : 'Observed average',
    quota===null ? (d.route.runtime==='codex' ? 'Quota unknown' : 'Local model') : quota+'% quota left',
  ].join(' · ')
  return {penalty,reason}
}

function better(rank: number[], best: number[]) {
  const i=rank.findIndex((v,i)=>v!==best[i])
  return i>=0 && rank[i]<best[i]
}

export function planDevices(input: Request): DevicePlan {
  const { devices, target, deadline, budget, priority, now } = input
  const title = input.title.trim() || 'Remote project'
  if (title.length>80 || /[\x00-\x1f\x7f]/.test(title)) throw Error('Check the project title.')
  if (!Number.isSafeInteger(now) || (deadline!==null && !integer(deadline,now+1,now+7*86400000)))
    throw Error('Choose a future deadline within seven days.')
  if (budget!==null && !integer(budget,0,400000)) throw Error('Choose an estimated budget between $0 and $4,000.')
  if (devices.length>16 || new Set(devices.map(d=>d.id)).size!==devices.length)
    throw Error('Refresh the device list before planning.')
  const work = drafts(input.prompt,input.kind)
  const pool = devices.filter(ready).filter(d=>(!target||target===d.id) && (!input.localOnly||d.route.runtime==='ollama'))
    .sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
  if (!pool.length) throw Error(target
    ? 'The selected device needs an eligible, idle runner with remaining allowance and quota.'
    : 'Connect an idle planning runner with remaining allowance and quota.')
  if (pool.reduce((n,d)=>n+d.route.turns,0)<work.length)
    throw Error('Insufficient step allowance. Connect a runner or simplify the project.')

  // At most 16^4 assignments. Evaluating the complete plan lets us reserve a
  // scarce runner for a later dependency or run cheaper work serially if it fits.
  const options = work.map(w=>pool.map(d=>fit(w.step.kind,d)))
  const durations = pool.map(d=>(d.observed ?? d.route.seconds)+4) // allow one poll for pickup
  const free = pool.map(()=>0), left = pool.map(d=>d.route.turns)
  const start:number[]=[], finish:number[]=[], chosen:number[]=[]
  const remainingSeconds = deadline===null ? Infinity : (deadline-now)/1000
  let rank: number[] | undefined
  let result: DevicePlan | undefined
  let exceeded = false, late = false
  function search(i:number, seconds:number, cents:number, penalty:number, preference:number) {
    if (i===work.length) {
      const score = priority==='cost' ? [cents,penalty,seconds,preference] :
        priority==='speed' ? [seconds,penalty,cents,preference] : [penalty,seconds,cents,preference]
      if (rank && !better(score,rank)) return
      rank=score
      result={
        submission:{id:planId,title,deadline,budget,steps:work.map(({step},n)=>{
          const {id,model,route} = pool[chosen[n]]
          return {...step,target:id,model,runtime:route.runtime,cents:route.cents}
        })},
        seconds,cents,steps:chosen.map((k,n)=>({start:start[n],seconds:durations[k],reason:options[n][k].reason})),
      }
      return
    }
    const available = work[i].parents.reduce((t,p)=>Math.max(t,finish[p]),0)
    for (let k=0;k<pool.length;k++) {
      if (!left[k]) continue
      const device = pool[k], previous = free[k]
      const cost = cents + device.route.cents
      if (budget!==null && cost>budget) { exceeded=true; continue }
      start[i] = Math.max(previous,available)
      finish[i] = start[i]+durations[k]
      if (finish[i]>=remainingSeconds) { late=true; continue }
      free[k]=finish[i]
      left[k]--
      chosen[i]=k
      search(i+1,Math.max(seconds,finish[i]),cost,penalty+options[i][k].penalty,preference-device.priority)
      left[k]++
      free[k]=previous
    }
  }
  const planId=dispatchId()
  search(0,0,0,0,0)
  if (!result) throw Error(exceeded && late ? 'No plan meets both the budget and deadline.' :
    exceeded ? 'No plan fits the estimated budget.' : 'No plan fits the deadline. Allow more time or connect a faster device.')
  if(!validPlan(result.submission)) throw Error('Check the project and selected devices before assigning.')
  return result
}
