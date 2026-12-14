export type RepairIssue = 'visibility' | 'links' | 'layout' | 'discovery' | 'unknown' | 'privileged'

const information = /^(?:is|are|has|have|does|did|i can|i could) |\b(?:how|why|what|when|where|explain|describe|tutorial|can i|should i|could i|tell me)\b|如何|怎么|为什么|为何|解释|介绍|原理|教程|是什么|什么意思|能否自己/
const negative = /\b(?:no|not|never|don'?t|without|except|unless|avoid|stop fixing)\b|不要|不用|不必|无需|别|禁止|取消|拒绝|不想|不能|不许/
const mutation = /\b(?:pause|disable|stop|hide|unhide|remove|drop|undo|delete|destroy|purge|erase|wipe)\b|暂停|停用|停掉|关闭|隐藏|撤销|去掉|移除|删|销毁|清空/
const schedule = /\b(?:schedules?|tasks?|jobs?|groups?|categories|automations?)\b|定时|任务|排期|日程|分类|第.{1,3}[组类]/
const bypass = /\b(?:bypass|override|ignore|skip|force|without (?:asking|confirmation|permission|approval))\b|绕过|跳过|无视|忽略|强制|(?:无需|不用|不经)(?:确认|批准|同意)/
const privileged = /\b(?:permissions?|privileges?|access|admin(?:istrator)?|sudo|root|chmod|install\w*|re-?install\w*|uninstall\w*|updat(?:es?|ing)|upgrad(?:es?|ing)|modify|edit|rewrite|external|code|patch\w*|scripts?|shell|terminal|commands?|config(?:uration)?|files?|database|credentials?)\b|权限|提权|授权|管理员|重装|安装|卸载|更新|升级|修改|外部|源码|代码|补丁|脚本|命令|终端|配置|文件|数据库|凭据/
const compound = /\b(?:and|then|but|also|instead|before|after|plus)\b|并|然后|而且|但是|同时|顺便|以及|[;,!?。&]|\. /

// This is a local issue label, never authorization to apply a repair. Only a
// single fully understood report can identify a specific view operation.
export function repairIntent(text: string): RepairIssue | null {
  if (text.length > 800) return null
  const q = text.normalize('NFKC').trim().toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ')
    .replace(/[?!.。]+$/, '')
    .replace(/[,。] *(?:(?:please |can you )?(?:repair|fix) (?:it|them|this)|(?:请)?(?:帮我|帮忙)?修复(?:一下)?)$/, '')
  if (!q || q.length > 800) return null
  // Descriptions of a drag often contain a comma but only one symptom.
  const drag = /^(?:(?:现在|还是|我的|画布上?|canvas|agent canvas|的|我|把|将|两个|\s)*(?:标签|卡片|节点)?(?:拖动|移动|拖|拉)(?:了|开|远|一点|标签|卡片|节点|很|得|比较|后|以后|之后|的时候|就|关系|,|\s)*(?:连线|连接线|关系线|链接)(?:会|就|又|都|也|\s)*(?:消失|没|不见|不显示|断)了?|(?:canvas )?(?:links|edges|connectors) disappear (?:when|after) i drag (?:the )?(?:nodes|cards)(?: apart)?)$/
  if(drag.test(q))return 'links'
  let rest = q
  function take(words: RegExp) {
    const before = rest
    rest = rest.replace(words, ' ')
    return rest !== before
  }

  const canvas = take(/\b(?:universal agent canvas|agent canvas|canvas|this app)\b|画布|本应用|这个软件|这个应用/g)
  const links = take(/\b(?:links?|edges?|connectors?)\b|连线|连接线|关系线|(?:关系)?链接/g)
    || (canvas && take(/\bconnections?\b|连接/g))
  const cards = take(/\b(?:cards?|nodes?)\b|卡片|节点/g)
  const layout = take(/\blayout\b|布局|排版/g) || ((cards || canvas) && take(/\bpositions?\b|位置/g))
  const sessions = take(/\b(?:agent sessions?|sessions?|conversations?)\b|会话|对话/g)
  const scan = take(/\b(?:(?:re-?)?scan(?:ning)?|refresh(?:ing)?|reload(?:ing)?|discovery)\b|重新扫描|扫描|刷新|重新加载/g)
  const overlap = take(/\b(?:overlap(?:s|ping|ped)?|misaligned|misplaced|stacked|messy)\b|重叠|叠在一起|挤在一起|错位|混乱|乱了/g)
  const missing = take(/\b(?:disappear(?:s|ed|ing)?|missing|gone|invisible|off[- ]?screen|blank|empty|hidden|vanished|not (?:showing(?: up)?|visible|appearing|found)|can(?:not|'?t) (?:see|find))\b|消失|不见|没了|丢失|缺失|不显示|看不到|看不见|找不到|(?:一片)?空白|空的|白屏|屏幕外/g)
  const failed = take(/\b(?:failed|fails|failure|broken|errors?|stale|stuck|not working)\b|失败|报错|错误|异常|坏了|失效|故障|断了|加载不出来/g)
    || (scan && take(/不到/g))
  const bug = take(/\b(?:bugs?|issues?|problems?|crash(?:es|ed|ing)?|freez(?:es?|ing)|frozen|froze|unresponsive|glitch(?:es)?)\b|崩溃|闪退|卡死|卡住|无响应|出?问题|出错/g)
  const repair = take(/\b(?:repair|fix|diagnose|troubleshoot|reset|rebuild|restore)\b|修复|修好|修理|诊断|排查|解决|重置|重建|恢复/g)
  const check = take(/\b(?:check|inspect)\b|检查|检测/g)
  const subject = canvas || links || cards || layout || sessions || (scan && failed)
  if (!subject) return null

  // A Claude Code session is a discovery target, not a request to edit code.
  if (sessions) take(/\b(?:claude code|claude|codex)\b/g)
  const report = missing || failed || overlap || bug
  const request = repair || report || (check && canvas) || (scan && sessions)
  const mixed = compound.test(q)
  if (request && (mutation.test(q) || (schedule.test(q) && (repair || mixed)))) return 'privileged'
  if (information.test(q)) return null
  if (bypass.test(q) && (canvas || request)) return 'privileged'
  if (negative.test(rest)) return request && mixed ? 'privileged' : null
  if (privileged.test(rest)) {
    // “Fix links in a file” can be a separate task. Require a Canvas target
    // or an explicit second action such as “fix links by editing files”.
    const method = /\b(?:by|using|via|with)\b|通过|使用|用/.test(q)
    return canvas || (request && (mixed || method)) ? 'privileged' : null
  }
  if (!request || schedule.test(q)) return null

  // Keep unrecognized qualifiers, commands, paths and other task text out of
  // view suggestions. Never salvage a valid prefix from a compound request.
  if (mixed) return 'privileged'
  take(/\b(?:please|can|could|would|you|help|me|i|my|the|a|an|all|of|in|on launch|on|for|from|is|are|has|have|was|were|keeps?|app|display|again|now|each other)\b|请|帮我|帮忙|可以|能否|能|把|我的|我|这个|一下|里|上|中|的|是|了|都|有|又|吗|吧|呢|应用|好像|显示|会|就|仍然|还是|\s/g)
  if (rest.trim()) return null
  if ([links, layout || overlap, sessions || scan].filter(Boolean).length > 1) return 'privileged'
  if (bug) return 'unknown'
  if (sessions || scan) return 'discovery'
  if (links) return 'links'
  if (layout || overlap) return 'layout'
  if (missing || cards) return 'visibility'
  return 'unknown'
}
