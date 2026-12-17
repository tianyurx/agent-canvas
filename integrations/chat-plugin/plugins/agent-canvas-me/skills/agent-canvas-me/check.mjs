// Validate a Me page draft against the server's rules. Reads JSON on stdin,
// prints a readable summary, exits 1 with every problem listed.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

export const CURRENCIES=['USD','CNY','EUR'] // canvas.playrill.app 0.4.1
const HEX=/^#[0-9a-fA-F]{6}$/

function text(v,max,label,errs,required=true){
  if(typeof v!=='string'||v.length>max||(required&&!v.trim())||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))errs.push(`${label}: 必填，最多 ${max} 字`)
}

export function pathOk(p){
  if(typeof p!=='string'||p.length>900||!/^[MLCZ 0-9]+$/.test(p))return false
  const t=p.split(' ');if(t[0]!=='M'||t.at(-1)!=='Z'||t.some(x=>x===''))return false
  let i=0
  while(i<t.length-1){
    const op=t[i];if(i&&op!=='C'&&op!=='L')return false
    const end=i+(op==='C'?7:3);if(end>=t.length)return false
    if(t.slice(i+1,end).some(n=>!/^\d{1,3}$/.test(n)||+n>100))return false
    i=end
  }
  return i>3
}

function art(a,label,errs){
  if(a==null)return
  if(!HEX.test(a.top)||!HEX.test(a.bottom))errs.push(`${label}: top/bottom 须为 #rrggbb`)
  if(!Array.isArray(a.layers)||a.layers.length<1||a.layers.length>32){errs.push(`${label}: layers 须 1–32 层`);return}
  a.layers.forEach((l,i)=>{
    if(!HEX.test(l?.fill))errs.push(`${label}.layers[${i}].fill 须为 #rrggbb`)
    if(!pathOk(l?.path))errs.push(`${label}.layers[${i}].path 只能用 M/L/C/Z 与 0–100 整数，以 M 开头、Z 结尾`)
  })
}

export function check(d){
  const errs=[]
  if(!d||typeof d!=='object')return ['需要一个 JSON 对象']
  text(d.name,45,'name',errs);text(d.headline,90,'headline',errs);text(d.expertise,500,'expertise',errs)
  const s=Array.isArray(d.services)?d.services:[]
  if(s.length<1||s.length>5)errs.push('services: 1–5 项')
  s.forEach((x,i)=>{
    text(x?.title,80,`services[${i}].title`,errs);text(x?.scope,350,`services[${i}].scope`,errs)
    if(!CURRENCIES.includes(x?.currency))errs.push(`services[${i}].currency: 只能是 ${CURRENCIES.join('/')}`)
    if(x?.price!=null&&x.price!==''&&!(typeof x.price==='string'&&/^[0-9]{1,6}(\.[0-9]{1,2})?$/.test(x.price)))errs.push(`services[${i}].price: 字符串如 "49" 或 "49.50"，询价用 null`)
  })
  art(d.portrait_art,'portrait_art',errs);art(d.banner_art,'banner_art',errs)
  const extra=Object.keys(d).filter(k=>!['name','headline','expertise','services','portrait_art','banner_art'].includes(k))
  if(extra.length)errs.push('多余字段: '+extra.join(', '))
  if(Buffer.byteLength(JSON.stringify(d))>32000)errs.push('总大小超过 32 KB，请精简插画')
  return errs
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const d=JSON.parse(readFileSync(0,'utf8')),errs=check(d)
  if(errs.length){console.error(errs.join('\n'));process.exit(1)}
  console.log(`OK · ${d.name} · ${d.services.map(x=>`${x.title}（${x.price?x.currency+' '+x.price:'询价'}）`).join('、')} · 插画 ${['portrait_art','banner_art'].filter(k=>d[k]).length}/2`)
}
