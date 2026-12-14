import type { Runner } from './runtime.ts'
import type { Detail } from './types.ts'

type Thread = Pick<Runner, 'started' | 'busy' | 'queued' | 'stopping' | 'paused' | 'error'> & {
  detail: Pick<Detail, 'events' | 'warning'>; pending?: boolean
}

// This deliberately recognizes a narrow plain-text menu. Ambiguous replies
// stay in the transcript for the user to answer in their own words.
const approval = /\b(approv\w*|authori[sz]\w*|allow\w*|accept\w*|grant\w*|permit\w*|permission\w*|consent|confirm\w*|proceed|decline|reject|deny|access|trust|always|yes|no|ok(?:ay)?|cancel)\b|授权|批准|允许|许可|权限|同意|确认|拒绝|执行|运行|取消|放行|信任|是否|继续|始终/i
const command = /\b(tool|terminal|shell|command|script|sudo|bash|sh|zsh|cmd|powershell|git|curl|wget|npm|npx|pip|python\d*|node|docker|chmod|rm|exec\w*|run|install|push|commit|deploy|publish|delete|remove|overwrite|upload|password|secret|token)\b|工具|命令|脚本|终端|安装|提交|推送|部署|发布|删除|覆盖|上传|密码|密钥|令牌/i
const marker = /^(\(?[1-6A-Fa-f]\)|（[1-6A-Fa-f]）|[1-6A-Fa-f][.、:：）]) *(.*)$/
const plain = /^[A-Za-z0-9\p{Script=Han}][A-Za-z0-9\p{Script=Han} .,'’()，。、“”（）–-]*$/u

export function replyChoices(thread: Thread, draft: string): string[] {
  if (draft !== '' || !thread.started || thread.busy || thread.queued || thread.pending ||
      thread.stopping || thread.paused || thread.error || thread.detail.warning) return []
  const last = thread.detail.events.at(-1)
  if (!last || last.kind !== 'assistant' || last.error || last.text.length > 1800) return []
  const text = last.text.replaceAll('\r\n', '\n')
  if (approval.test(text) || command.test(text) || /^ {4}/m.test(text) || /\p{C}/u.test(text.replaceAll('\n', ''))) return []
  const lines = text.trim().split('\n').map(line => line.trim())
  const question = lines.findIndex(line => /[?？]$/.test(line))
  if (question < 0 || lines.length - question < 3 || lines.length - question > 7 ||
      !plain.test(lines[question].slice(0, -1)) || lines.slice(0, question).some(line => line && !plain.test(line))) return []

  const options: string[] = []
  let sequence = ''
  let style = ''
  for (const line of lines.slice(question + 1)) {
    const match = marker.exec(line)
    if (!match) return []
    const [, prefix, value] = match
    const index = prefix.match(/[1-6A-Fa-f]/)![0]
    const punctuation = prefix.replace(index, '')
    if (!options.length) {
      sequence = index === '1' ? '123456' : index === 'A' ? 'ABCDEF' : 'abcdef'
      style = punctuation
    }
    if (index !== sequence[options.length] || style !== punctuation ||
        (prefix.endsWith('.') && /^\d/.test(value) && !line.startsWith(prefix + ' ')) ||
        value.length > 64 || !plain.test(value) || /--|\w\.[A-Za-z]|\w\(/.test(value) ||
        /^(?:是的?|否|可以|确定|好的?|不允许|y|n|sure|go ahead)$/i.test(value) ||
        options.some(item => item.toLowerCase().replace(/ +/g, ' ') === value.toLowerCase().replace(/ +/g, ' '))) return []
    options.push(value)
  }
  return options
}
