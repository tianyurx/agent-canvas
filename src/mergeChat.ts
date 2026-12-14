// Only offer a link to the guide for a single question. Chat never supplies
// a branch, PR number, repository or authorization for the review.
export function asksForMergeReview(text:string) {
  if(text.length>320 || /[\r\n]/.test(text))return false
  const q=text.normalize('NFKC').trim().toLowerCase().replace(/[?!.。]+$/u,'').replace(/\s+/gu,' ').trim()
  const en=q.replace(/^(?:please |(?:can|could|would) you )/,'')
  if(/^(?:review|check|show(?: me)?|suggest|plan|what is) (?:the |my )?(?:github )?(?:merges|(?:pr |branch )?merge (?:order|plan|conflicts|readiness))$/.test(en))return true
  if(/^(?:which|what) (?:github )?(?:prs?|pull requests?|branches) (?:can (?:i|we) merge|should (?:i|we) merge first|(?:is|are) ready to merge)(?: now)?$/.test(en))return true
  if(/^(?:can|does|will) (?:sprig|canvas|you) (?:auto[ -]?merge|automatically merge|merge) (?:github )?(?:prs|branches|pull requests)(?: automatically)?$/.test(q))return true

  const zh=q.replace(/ /g,'').replace(/^(?:请问|请)?(?:帮我|给我)?(?:看看|查看|看|检查|显示|列出|建议|规划)?(?:一下)?/,'')
  if(/^(?:github)?哪些(?:pr|分支|拉取请求)(?:现在)?(?:能|可以)(?:先)?合并$/.test(zh))return true
  if(/^(?:github)?(?:(?:pr|分支|版本)的?)?合并(?:顺序|建议|计划|冲突)(?:是什么)?$/.test(zh))return true
  if(/^(?:现在的?|当前的?)?(?:版本|分支|pr)合并(?:是不是)?(?:sprig|小枝|canvas)(?:也)?(?:能|会|可以)(?:尽量)?自动(?:做|处理|完成)(?:吗|么)?$/.test(zh))return true
  return /^(?:sprig|小枝|canvas|你)?(?:能|会|可以|能不能|会不会|是否会)(?:自动)?合并(?:github)?(?:分支|版本|pr|拉取请求)?(?:吗|么|呢)?$/.test(zh)
}
