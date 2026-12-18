// Validate a Me page draft against the server's rules. Reads JSON on stdin,
// prints a readable summary, exits 1 with every problem listed.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

export const CURRENCIES=['USD','CNY','EUR'] // canvas.playrill.app 0.4.1
const HEX=/^#[0-9a-fA-F]{6}$/

function text(v,max,label,errs,required=true){
  if(typeof v!=='string'||v.length>max||(required&&!v.trim())||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))errs.push(`${label}: required, at most ${max} characters`)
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
  if(!HEX.test(a.top)||!HEX.test(a.bottom))errs.push(`${label}: top and bottom must be #rrggbb`)
  if(!Array.isArray(a.layers)||a.layers.length<1||a.layers.length>32){errs.push(`${label}: 1 to 32 layers`);return}
  a.layers.forEach((l,i)=>{
    if(!HEX.test(l?.fill))errs.push(`${label}.layers[${i}].fill must be #rrggbb`)
    if(!pathOk(l?.path))errs.push(`${label}.layers[${i}].path: only M/L/C/Z and integers 0-100, starting with M and ending with Z`)
  })
}

export const LANGUAGES=['ar','bn','cs','da','de','el','en','es','fa','fi','fil','fr','he','hi','hu','id','it','ja','ko','ms','nl','no','pl','pt','ro','ru','sv','sw','ta','th','tr','uk','ur','vi','yue','zh']
export const LEVELS=['basic','conversational','fluent','native']
export const TOOLS=['codex','claude_code','gemini_cli','chatgpt','claude','gemini','cursor','n8n','zapier','make']
const URL_OK=/^https?:\/\/[^\s]{3,190}$/

// Optional details (canvas.playrill.app 0.4.8+). All fields optional; location and
// local time are public only with show_location: true; wants and min_budget are private.
export function about(a,errs){
  if(a==null)return
  if(typeof a!=='object'||Array.isArray(a)){errs.push('about: an object');return}
  const opt=(v,n,label)=>{if(v!=null&&v!=='')text(v,n,label,errs,false)}
  const list=(v,n,label)=>{if(v==null)return[];if(!Array.isArray(v)||v.length>n){errs.push(`${label}: at most ${n} items`);return[]}return v}
  if(a.country!=null&&a.country!==''&&!/^[A-Za-z]{2}$/.test(a.country))errs.push('about.country: a two-letter country code such as US, GB or CN')
  opt(a.city,60,'about.city')
  if(a.timezone!=null&&a.timezone!==''&&!/^([A-Za-z_]+(\/[A-Za-z0-9_+\-]+){1,2}|UTC)$/.test(a.timezone))errs.push('about.timezone: an IANA time zone such as Asia/Shanghai')
  if(a.show_location!=null&&typeof a.show_location!=='boolean')errs.push('about.show_location: true or false (only the creator decides)')
  list(a.languages,5,'about.languages').forEach((l,i)=>{if(!LANGUAGES.includes(l?.code))errs.push(`about.languages[${i}].code: one of ${LANGUAGES.join(', ')}`);if(l?.level!=null&&!LEVELS.includes(l.level))errs.push(`about.languages[${i}].level: one of ${LEVELS.join(', ')}`)})
  list(a.skills,10,'about.skills').forEach((s,i)=>text(s,30,`about.skills[${i}]`,errs))
  list(a.tools,TOOLS.length,'about.tools').forEach((t,i)=>{if(!TOOLS.includes(t))errs.push(`about.tools[${i}]: one of ${TOOLS.join(', ')}`)})
  list(a.samples,5,'about.samples').forEach((x,i)=>{text(x?.title,80,`about.samples[${i}].title`,errs);if(!URL_OK.test(x?.url||''))errs.push(`about.samples[${i}].url: a full https:// link the creator gave you`);opt(x?.note,140,`about.samples[${i}].note`)})
  list(a.links,3,'about.links').forEach((u,i)=>{if(!URL_OK.test(u||''))errs.push(`about.links[${i}]: a full https:// link`)})
  opt(a.hours,60,'about.hours');opt(a.wants,300,'about.wants')
  if(a.min_budget!=null&&a.min_budget!==''&&!(typeof a.min_budget==='string'&&/^[0-9]{1,6}(\.[0-9]{1,2})?$/.test(a.min_budget)&&['USD','GBP','EUR','CAD','AUD','NZD','CNY'].includes(a.min_currency)))errs.push('about.min_budget: a string like "50" with min_currency')
  const known=['country','city','timezone','show_location','languages','skills','tools','samples','links','hours','wants','min_budget','min_currency']
  const extra=Object.keys(a).filter(k=>!known.includes(k));if(extra.length)errs.push('about: unexpected fields '+extra.join(', '))
}

export function check(d){
  const errs=[]
  if(!d||typeof d!=='object')return ['Expected a JSON object']
  text(d.name,45,'name',errs);
  if(typeof d.name==='string'&&/your name|creator name|placeholder|\[name\]|^name$|你的名字|姓名|名字/i.test(d.name.trim()))errs.push('name: use a real public name, not a placeholder; ask the creator for it')
  text(d.headline,90,'headline',errs);text(d.expertise,500,'expertise',errs)
  const s=Array.isArray(d.services)?d.services:[]
  if(s.length<1||s.length>5)errs.push('services: 1 to 5 items')
  s.forEach((x,i)=>{
    text(x?.title,80,`services[${i}].title`,errs);text(x?.scope,350,`services[${i}].scope`,errs)
    if(!CURRENCIES.includes(x?.currency))errs.push(`services[${i}].currency: one of ${CURRENCIES.join('/')}`)
    if(x?.price!=null&&x.price!==''&&!(typeof x.price==='string'&&/^[0-9]{1,6}(\.[0-9]{1,2})?$/.test(x.price)))errs.push(`services[${i}].price: a string like "49" or "49.50", or null to ask for a quote`)
  })
  art(d.portrait_art,'portrait_art',errs);art(d.banner_art,'banner_art',errs);about(d.about,errs)
  const extra=Object.keys(d).filter(k=>!['name','headline','expertise','services','portrait_art','banner_art','about'].includes(k))
  if(extra.length)errs.push('Unexpected fields: '+extra.join(', '))
  if(Buffer.byteLength(JSON.stringify(d))>32000)errs.push('Over 32 KB in total; simplify the artwork')
  return errs
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const d=JSON.parse(readFileSync(0,'utf8')),errs=check(d)
  if(errs.length){console.error(errs.join('\n'));process.exit(1)}
  console.log(`OK · ${d.name} · ${d.services.map(x=>`${x.title} (${x.price?x.currency+' '+x.price:'ask for a quote'})`).join(', ')} · artwork ${['portrait_art','banner_art'].filter(k=>d[k]).length}/2`)
}
