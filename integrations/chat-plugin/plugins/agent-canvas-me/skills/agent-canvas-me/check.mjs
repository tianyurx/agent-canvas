// Validate a Me page draft against the server's rules. Reads JSON on stdin,
// prints a readable summary, exits 1 with every problem listed.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

export const CURRENCIES=['USD','GBP','EUR','CAD','AUD','NZD','CNY']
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

// Page look (canvas.playrill.app with page-look): tokens and blocks only, no HTML.
export const THEMES=['','t0','t1','t2','t3','t4','t5','t6','t7','t8','t9','t10','t11','dark']
export const FONTS=['','serif','round','mono'],CORNERS=['','square','pill']
export const HEADS=['squircle','round','tall','wide','blob','drop']
export const EARS=['none','antenna','cat','bear','bunny','headset','bee','bow','sprout','horns','nightcap','band','chef']
export const EYES=['oval','dot','happy','sleepy','glasses','wink','star','heart','screen']
export const MOUTHS=['smile','grin','open','o','flat']
export const PROPS=['bag','bars','book','browser','bubble','bug','bulb','card','cards','check','chefhat','cloud','d20','dice','dumbbell','gear','gift','glass','globe','grid','heart','magnifier','megaphone','mic','moonbook','moonstar','note','pen','pin','pot','pulse','quill','slide','sprout','star','tag','tie','trend','yinyang']
export const SCENES=['none','plain','dots','stars','hearts','rays','tags','lines','steps','nodes','waves']
export const CARD_KINDS=['link','course','product','video','newsletter','community','social','event','book']
export const SECTIONS=['services','links','story','about','faq','text1','text2','text3']
// Direct payment links skip Me's buyer protection; short links hide where they go. The server refuses both.
const PAY=/^(www\.)?(paypal\.me|buy\.stripe\.com|donate\.stripe\.com|checkout\.stripe\.com|venmo\.com|account\.venmo\.com|cash\.app|revolut\.me|monzo\.me|qr\.alipay\.com|pay\.weixin\.qq\.com)$/i
const SHORT=/^(www\.)?(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly|shorturl\.at|rb\.gy|t\.ly|s\.id|tiny\.cc|dub\.sh|url\.cn|dwz\.cn)$/i

export function look(l,errs){
  if(l==null)return
  if(typeof l!=='object'||Array.isArray(l)){errs.push('look: an object');return}
  const one=(v,list,label)=>{if(v!=null&&!list.includes(v))errs.push(`${label}: one of ${list.filter(Boolean).join(', ')}`)}
  const list=(v,n,label)=>{if(v==null)return[];if(!Array.isArray(v)||v.length>n){errs.push(`${label}: at most ${n} items`);return[]}return v}
  one(l.theme,THEMES,'look.theme');one(l.font,FONTS,'look.font');one(l.corners,CORNERS,'look.corners');one(l.banner,SCENES,'look.banner')
  if(l.night!=null&&typeof l.night!=='boolean')errs.push('look.night: true or false')
  if(l.mascot!=null){const m=l.mascot
    if(typeof m!=='object'){errs.push('look.mascot: an object')}else{
      if(!Number.isInteger(m.hue)||m.hue<0||m.hue>359)errs.push('look.mascot.hue: a whole number 0-359')
      one(m.head,HEADS,'look.mascot.head');one(m.ears,EARS,'look.mascot.ears');one(m.eyes,EYES,'look.mascot.eyes');one(m.mouth,MOUTHS,'look.mascot.mouth');one(m.prop,PROPS,'look.mascot.prop')}}
  list(l.cards,12,'look.cards').forEach((c,i)=>{
    text(c?.title,70,`look.cards[${i}].title`,errs)
    let u=null;try{u=new URL(c?.url)}catch{}
    if(!u||u.protocol!=='https:'||u.username||u.password||(u.port&&u.port!=='443'))errs.push(`look.cards[${i}].url: a full https:// link the creator gave you`)
    else if(PAY.test(u.hostname)||/^(www\.)?paypal\.com$/i.test(u.hostname)&&/^\/(paypalme|donate|ncp\/payment)/.test(u.pathname)||/^wise\.com$/i.test(u.hostname)&&u.pathname.startsWith('/pay'))errs.push(`look.cards[${i}].url: payment links aren't allowed (buyers pay for the creator's work through Me)`)
    else if(SHORT.test(u.hostname))errs.push(`look.cards[${i}].url: use the full address, not a short link`)
    one(c?.kind??'link',CARD_KINDS,`look.cards[${i}].kind`)
    if(c?.note!=null&&c.note!=='')text(c.note,160,`look.cards[${i}].note`,errs,false)
    if(c?.price!=null&&c.price!==''&&!/^((?:[A-Z]{3} )?[0-9]{1,6}(?:\.[0-9]{1,2})?(?: ?[A-Z]{3})?|[$£€¥][0-9]{1,6}(?:\.[0-9]{1,2})?|free|Free|FREE|免费)$/.test(c.price))errs.push(`look.cards[${i}].price: like "$49", "USD 49" or "Free"`)
  })
  if(l.story!=null){text(l.story?.body,2000,'look.story.body',errs);if(l.story?.title)text(l.story.title,60,'look.story.title',errs)}
  list(l.faq,8,'look.faq').forEach((x,i)=>{text(x?.q,140,`look.faq[${i}].q`,errs);text(x?.a,600,`look.faq[${i}].a`,errs)})
  list(l.texts,3,'look.texts').forEach((x,i)=>{if(x&&Object.keys(x).length){text(x.title,60,`look.texts[${i}].title`,errs);text(x.body,1500,`look.texts[${i}].body`,errs)}})
  list(l.order,8,'look.order').forEach((k,i)=>{if(!SECTIONS.includes(k))errs.push(`look.order[${i}]: one of ${SECTIONS.join(', ')}`)})
  list(l.hidden,7,'look.hidden').forEach((k,i)=>{if(!SECTIONS.includes(k)||k==='services')errs.push(`look.hidden[${i}]: one of ${SECTIONS.slice(1).join(', ')} (services are always shown)`)})
  const known=['theme','font','corners','mascot','banner','night','cards','story','faq','texts','order','hidden']
  const extra=Object.keys(l).filter(k=>!known.includes(k));if(extra.length)errs.push('look: unexpected fields '+extra.join(', ')+' (no HTML, CSS or scripts)')
}

// English version (canvas.playrill.app 0.4.16+): when the page isn't written in English,
// `lang` names its language and `en` mirrors only its words, by position. Prices,
// links and currencies are never translated; a missing English field shows the original.
export function english(d,errs){
  if(d.lang!=null&&d.lang!==''&&!LANGUAGES.includes(d.lang))errs.push(`lang: one of ${LANGUAGES.join(', ')}`)
  const e=d.en;if(e==null)return
  if(typeof e!=='object'||Array.isArray(e)){errs.push('en: an object');return}
  const opt=(v,n,label)=>{if(v!=null&&v!=='')text(v,n,label,errs,false)}
  const rows=(v,n,label)=>{if(v==null)return[];if(!Array.isArray(v)||v.length>n){errs.push(`${label}: at most ${n} items, in the same order as the original`);return[]}return v}
  const obj=(v,label,keys)=>{if(v==null)return{};if(typeof v!=='object'||Array.isArray(v)){errs.push(`${label}: an object`);return{}}const x=Object.keys(v).filter(k=>!keys.includes(k));if(x.length)errs.push(`${label}: unexpected fields ${x.join(', ')} (prices and links are never translated)`);return v}
  obj(e,'en',['name','headline','expertise','services','about','look','of'])
  opt(e.name,45,'en.name');opt(e.headline,90,'en.headline');opt(e.expertise,500,'en.expertise')
  rows(e.services,(d.services||[]).length,'en.services').forEach((x,i)=>{obj(x,`en.services[${i}]`,['title','scope']);opt(x?.title,80,`en.services[${i}].title`);opt(x?.scope,350,`en.services[${i}].scope`)})
  const a=obj(e.about,'en.about',['skills','hours','samples']),da=d.about||{}
  rows(a.skills,(da.skills||[]).length,'en.about.skills').forEach((x,i)=>opt(x,30,`en.about.skills[${i}]`))
  opt(a.hours,60,'en.about.hours')
  rows(a.samples,(da.samples||[]).length,'en.about.samples').forEach((x,i)=>{obj(x,`en.about.samples[${i}]`,['title','note']);opt(x?.title,80,`en.about.samples[${i}].title`);opt(x?.note,140,`en.about.samples[${i}].note`)})
  const l=obj(e.look,'en.look',['story','faq','texts','cards']),dl=d.look||{}
  const st=obj(l.story,'en.look.story',['title','body']);opt(st.title,60,'en.look.story.title');opt(st.body,2000,'en.look.story.body')
  rows(l.faq,(dl.faq||[]).length,'en.look.faq').forEach((x,i)=>{obj(x,`en.look.faq[${i}]`,['q','a']);opt(x?.q,140,`en.look.faq[${i}].q`);opt(x?.a,600,`en.look.faq[${i}].a`)})
  rows(l.texts,(dl.texts||[]).length,'en.look.texts').forEach((x,i)=>{obj(x,`en.look.texts[${i}]`,['title','body']);opt(x?.title,60,`en.look.texts[${i}].title`);opt(x?.body,1500,`en.look.texts[${i}].body`)})
  rows(l.cards,(dl.cards||[]).length,'en.look.cards').forEach((x,i)=>{obj(x,`en.look.cards[${i}]`,['title','note']);opt(x?.title,70,`en.look.cards[${i}].title`);opt(x?.note,160,`en.look.cards[${i}].note`)})
}

// Service settings (step 2b): the AI suggests them, the creator confirms.
export const SERVICE_KEYS=['title','scope','price','currency','days','revisions','run','ai_only','kind','mode','rounds']
export function service(x,i,errs){
  if(!x||typeof x!=='object')return
  const L=`services[${i}]`,int=(v)=>v==null||v===''?null:(typeof v==='number'||/^[0-9]+$/.test(v))?+v:NaN
  const days=int(x.days),rev=int(x.revisions),rounds=int(x.rounds)
  if(days!==null&&!(Number.isInteger(days)&&days>=1&&days<=30))errs.push(`${L}.days: a whole number 1-30`)
  if(rev!==null&&!(Number.isInteger(rev)&&rev>=0&&rev<=5))errs.push(`${L}.revisions: a whole number 0-5`)
  if(x.run!=null&&!['assisted','agent'].includes(x.run))errs.push(`${L}.run: assisted or agent`)
  if(x.ai_only!=null&&typeof x.ai_only!=='boolean')errs.push(`${L}.ai_only: true or false`)
  if(x.ai_only&&x.run!=='agent')errs.push(`${L}.ai_only: only for run "agent"`)
  const kind=x.kind??'delivery'
  if(!['delivery','consult'].includes(kind))errs.push(`${L}.kind: delivery or consult`)
  if(kind==='consult'){
    if(!['rounds','time','mixed'].includes(x.mode))errs.push(`${L}.mode: rounds (answers), time or mixed (both); say which one the creator chose`)
    else if(x.mode!=='time'&&!(Number.isInteger(rounds)&&rounds>=1&&rounds<=100))errs.push(`${L}.rounds: answers included, 1-100`)
  }else if(x.mode!=null||x.rounds!=null)errs.push(`${L}: mode and rounds are only for kind "consult"`)
  const extra=Object.keys(x).filter(k=>!SERVICE_KEYS.includes(k));if(extra.length)errs.push(`${L}: unexpected fields ${extra.join(', ')}`)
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
    service(x,i,errs)
  })
  art(d.portrait_art,'portrait_art',errs);art(d.banner_art,'banner_art',errs);about(d.about,errs);look(d.look,errs);english(d,errs)
  const extra=Object.keys(d).filter(k=>!['name','headline','expertise','services','portrait_art','banner_art','about','look','lang','en'].includes(k))
  if(extra.length)errs.push('Unexpected fields: '+extra.join(', '))
  if(Buffer.byteLength(JSON.stringify(d))>32000)errs.push('Over 32 KB in total; simplify the artwork')
  return errs
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const d=JSON.parse(readFileSync(0,'utf8')),errs=check(d)
  if(errs.length){console.error(errs.join('\n'));process.exit(1)}
  console.log(`OK · ${d.name} · ${d.services.map(x=>`${x.title} (${x.price?x.currency+' '+x.price:'ask for a quote'})`).join(', ')} · artwork ${['portrait_art','banner_art'].filter(k=>d[k]).length}/2${d.lang&&d.lang!=='en'?` · ${d.lang} page, English version ${d.en?'included':'MISSING (add en, step 4d)'}`:''}`)
}
