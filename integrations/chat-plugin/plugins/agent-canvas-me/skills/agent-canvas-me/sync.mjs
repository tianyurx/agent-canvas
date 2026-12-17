// Send a checked draft to the creator's private candidate slot. JSON on stdin:
// {"code":"<32 hex from the studio>","confirmed":true,"draft":{...}}
// Never publishes. Never pass the code as an argument or write it to a file.
import {readFileSync} from 'node:fs'
import {check} from './check.mjs'

const BASE='https://canvas.playrill.app'
// Test hook: only a loopback service can replace the public address.
const base=process.env.ME_SYNC_BASE&&/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(process.env.ME_SYNC_BASE)?process.env.ME_SYNC_BASE:BASE
const input=JSON.parse(readFileSync(0,'utf8'))
if(!/^[0-9a-f]{32}$/.test(input.code||'')||input.confirmed!==true){console.error('Needs the creator to confirm this sync, and the 32-character pairing code from the studio.');process.exit(2)}
const errs=check(input.draft)
if(errs.length){console.error(errs.join('\n'));process.exit(1)}
const res=await fetch(base+'/me/transfer/',{method:'POST',headers:{'Content-Type':'application/json','X-Me-Pair':input.code},body:JSON.stringify(input.draft),redirect:'error',signal:AbortSignal.timeout(20000)})
const why={400:'the draft did not pass validation',403:'too many requests or refused; try again later',409:'the pairing code expired, was already used, or the studio draft changed after pairing. Get a new code in the studio'}
if(res.status!==201){console.error(`Not delivered (${res.status}): ${why[res.status]||'service unavailable'}. Before retrying, check ${base}/me/receive/ in case it arrived.`);process.exit(1)}
console.log(`Sent as a private candidate, not published. Within 10 minutes open ${base}/me/receive/ to review and adopt it, then publish from the studio.`)
