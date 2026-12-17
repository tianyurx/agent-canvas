// Send a checked draft to the creator's private candidate slot. JSON on stdin:
// {"code":"<32 hex from the studio>","confirmed":true,"draft":{...}}
// Never publishes. Never pass the code as an argument or write it to a file.
import {readFileSync} from 'node:fs'
import {check} from './check.mjs'

const BASE='https://canvas.playrill.app'
// Test hook: only a loopback service can replace the public address.
const base=process.env.ME_SYNC_BASE&&/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(process.env.ME_SYNC_BASE)?process.env.ME_SYNC_BASE:BASE
const input=JSON.parse(readFileSync(0,'utf8'))
if(!/^[0-9a-f]{32}$/.test(input.code||'')||input.confirmed!==true){console.error('需要创作者本人确认同步，以及工作台给出的 32 位配对码。');process.exit(2)}
const errs=check(input.draft)
if(errs.length){console.error(errs.join('\n'));process.exit(1)}
const res=await fetch(base+'/me/transfer/',{method:'POST',headers:{'Content-Type':'application/json','X-Me-Pair':input.code},body:JSON.stringify(input.draft),redirect:'error',signal:AbortSignal.timeout(20000)})
const why={400:'内容未通过校验',403:'请求过于频繁或被拒绝，稍后再试',409:'配对码已过期、已用过，或工作台草稿在配对后又改过。请在工作台重新生成配对码'}
if(res.status!==201){console.error(`未送达（${res.status}）：${why[res.status]||'服务暂不可用'}。重试前先在 ${base}/me/receive/ 看是否已经收到。`);process.exit(1)}
console.log(`已送到私人候选区，没有公开。请 10 分钟内打开 ${base}/me/receive/ 查看、采用，再在工作台确认发布。`)
