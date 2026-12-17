import {teamLimit,type Team} from './agentTeam.ts'
import type {TeamDocument} from './teamDocument.ts'
import {isPublicCriterion} from './reviewPrivacy.ts'
import {unsafeTransfer} from './plannerReview.ts'
import {compileTeam,exact,fromPieces,type Person} from './teamGraph.ts'
import type {Piece} from './projectSplit.ts'

export const personalKey='canvas.chat-teams.v2'
export type Blueprint={name:string;people:Person[]}
export type Saved=Blueprint & {version:number}
export type Candidate=Blueprint & {origin:'example'|'personal'|'reviewed'|'legacy'|'draft';match:string;parts?:Piece[];version?:number}
export const projectKey=(id:string)=>{
  if(!/^[a-f0-9]{32}$/.test(id))throw Error('Select a task / 请先选择任务')
  return personalKey+'.draft.'+id
}
export function safeName(name:string){
  if(typeof name!=='string'||!name.trim()||name.length>48||!isPublicCriterion(name)||
    !/^[\p{L}\p{N} +·，、()（）&-]+$/u.test(name)||unsafeTransfer(name)||
    /合同|客户|账号|账户|customer|client|contract|account|https|[0-9]{4}|发送|send\b|执行|execute/i.test(name))
    throw Error('Choose a short, non-private name / 请使用简短、不含私密信息的名称')
  return name.trim()
}
export function blueprint(b:Blueprint){
  compileTeam(b.people)
  return {name:safeName(b.name),people:structuredClone(b.people)}
}
export function readPersonal(raw:unknown):Saved[]{
  if(raw===undefined)return []
  if(!Array.isArray(raw)||raw.length>teamLimit)throw Error('Library / 模板库')
  const keys=new Set<string>()
  return Array.from(raw,row=>{
    if(!exact(row,'name people version')||!Number.isSafeInteger(row.version)||row.version<1)throw Error('Invalid entry / 条目无效')
    const b=blueprint(row)
    const key=b.name+'#'+row.version
    if(keys.has(key))throw Error('Duplicate / 重复版本')
    keys.add(key)
    return {...b,version:row.version}
  })
}
export function writePersonal(raw:unknown,input:Blueprint){
  const all=readPersonal(raw),b=blueprint(input)
  const same=all.filter(r=>r.name===b.name)
  const found=same.find(r=>JSON.stringify(r.people)===JSON.stringify(b.people))
  if(found)return {rows:all,item:found,created:false}
  if(all.length>=teamLimit)throw Error('Library full (40) / 模板库已满（40）')
  const item={...b,version:1+Math.max(0,...same.map(r=>r.version))}
  return {rows:readPersonal([item,...all]),item,created:true}
}
export function undoPersonal(raw:unknown,entry:Saved){
  return readPersonal(raw).filter(s=>JSON.stringify(s)!==JSON.stringify(entry))
}
export type Auto={enabled:boolean;draft:Blueprint|null;revision:string}
export function readAuto(x:unknown):Auto{
  if(x===undefined)return {enabled:false,draft:null,revision:''}
  const a=x as Auto
  if(!exact(a,'draft enabled revision')||typeof a.enabled!=='boolean'||typeof a.revision!=='string'||
    a.draft!==null&&!exact(a.draft,'name people'))throw Error('Invalid draft / 草稿无效')
  return {...a,draft:a.draft&&blueprint(a.draft)}
}
export function setAuto(raw:unknown,expected:string,revision:string,change:boolean|Blueprint){
  const prior=readAuto(raw)
  if(prior.revision!==expected||typeof change!=='boolean'&&!prior.enabled)throw Error('Reopen this task / 请重新打开此任务')
  return {revision,enabled:typeof change==='boolean'?change:prior.enabled,draft:typeof change==='boolean'?prior.draft:blueprint(change)}
}

const terms:Record<string,RegExp>={
  'google-equity':/\bgoogl\b|(?:google|alphabet|谷歌).{0,15}(?:股票|财报|估值|美股|研报|股价|stock|equity|valuation|earnings)|(?:分析|研究|估值|股票|财报|stock|equity|valu(?:e|ation)|analy[sz]e).{0,12}(?:谷歌|alphabet|google)(?!\s*(?:ads|drive|maps|sheets|docs|广告|地图|文档|表格))/i,
  'equity-lab':/美股|回测|股票|量化|策略研究|equities|stock[s]?|equity|backtest|portfolio/i,
  'feedback-triage':/用户反馈|归类反馈|客诉|工单|反馈分流|customer comments|user reviews|support tickets?|feedback|bug triage/i,
  'pricing-study':/定价|调价|价格调研|付费意愿|比价|price[s]?|pricing|willingness to pay/i,
  'release-check':/发版|发布检查|上线前|上线验收|发布验收|rollout|release|launch readiness|preflight/i,
  'opening-review':/(?:2|两|二)\s*(?:秒|s)\s*跳出|(?:5|五)\s*秒\s*(?:留存|完播)|(?:短视频|抖音|片头|视频开头).{0,12}(?:预审|盲测|划走|留存|开头测试)|(?:预审|盲测|对比|测试).{0,12}(?:片头|视频开头|短视频开头|抖音开头)|(?:shorts?|reels?|tiktok|video|douyin).{0,24}(?:retention|swipe|hook test|opening review|early exits?)|(?:test|review|compare).{0,20}(?:video hooks?|video openings?)|2[- ]?(?:s|seconds?) (?:swipe|skip|bounce)/i,
  'short-video':/短视频|短片|分镜|短剧|脚本拍摄|storyboard|tiktok|\breels?\b|short[- ](?:form|video|clip)/i,
  'store-listing':/商店页|应用商店|上架文案|商品详情|商品页|app store|product page|listing|store page/i,
  'dual-review':/一个做.{0,3}一个审|监督者|独立复核|让\s*b\s*(?:检查|复核)\s*a|one builds|independent reviewer|(?:have|let) b (?:check|review) a/i,
  'opus-astra':/opus|astra|优惠券|结账验收|规划者|交叉检查|coupon|checkout|cross[- ]check|planner and workers/i,
}
export function catalog(docs:TeamDocument[],personal:Saved[],legacy:Team[],imports:TeamDocument[],zh:boolean):Candidate[]{
  const editions=new Map<string,TeamDocument>()
  for(const d of imports){
    const id=[d.publisher,d.name,d.version].join('/')
    if(!editions.has(id)||d.language===(zh?'zh-CN':'en'))editions.set(id,d)
  }
  return [
    ...personal.map(r=>({...r,origin:'personal' as const,match:r.name})),
    ...docs.map(d=>({name:d.name==='equity-lab'?(zh?'模拟策略回测':'Strategy backtest'):d.title,people:fromPieces(d.parts,d.name),origin:'example' as const,match:d.name,version:d.version})),
    ...legacy.map(t=>({name:t.name,people:fromPieces(t.parts),origin:'legacy' as const,match:t.name,parts:t.parts})),
    ...Array.from(editions.values(),d=>({name:d.title,people:fromPieces(d.parts),origin:'reviewed' as const,match:d.title,parts:d.parts,version:d.version})),
  ]
}
export function rankTeams(raw:string,items:Candidate[]){
  const q=raw.normalize('NFKC').toLowerCase()
  const last=/上次那套|上一个模板|last (?:team|template)/i.test(q)
  return items.flatMap(item=>{
    const name=item.name.normalize('NFKC').toLowerCase()
    const explicit=q.includes(name)
    const domain=item.origin==='example'?terms[item.match]?.exec(q)?.[0]:''
    const role=item.parts?.find(p=>p.title.length>=3&&q.includes(p.title.toLowerCase()))?.title
    const score=explicit?10:last&&item.origin==='personal'?8:domain?(item.match==='opening-review'?7:item.match==='google-equity'?6:5):role?3:0
    return score?[{item,score,why:explicit?item.name:domain||role||item.name}]:[]
  }).sort((a,b)=>b.score-a.score).slice(0,3)
}
export function generated(raw:string,zh:boolean):Candidate{
  if(/网页(?:小)?游戏|浏览器(?:小)?游戏|(?:web|browser)(?:[- ]based)? (?:mini[- ]?)?game\b/i.test(raw)){
    return {origin:'draft',match:'',name:zh?'网页游戏团队':'Browser game team',people:['gameLead','gameBuild','gameArt','gameTest'].map((job,i)=>({
      id:'p'+(i+1),group:'p'+(i+1),owner:i?'p1':'',job,waits:i===3?['p2']:[],
    }))}
  }
  const focus=/撰写|文案|文章|写作|文稿|write|writing|copywriting|blog/i.test(raw)?'writing':
    /修复|排错|bug|fix/i.test(raw)?'debug':/代码|开发|实现|implement|code/i.test(raw)?'code':'analysis'
  return {origin:'draft',match:'',name:zh?'自定义团队':'Custom team',people:['design',focus,'review'].map((job,i)=>({
    id:'p'+(i+1),group:'p'+(i+1),owner:i?'p1':'',job,waits:i===2?['p2']:[],
  }))}
}
// Interpret only the current user turn. Never pass assistant output, files or
// recommendations to this parser. Saving is an entire utterance, not a keyword.
export function teamIntent(text:string,active:boolean){
  const q=text.trim().replace(/模版/g,'模板').replace(/[。.！!]+$/,'')
  const topic=/模板|团队|分工|那套|\bteam\b|template|\bopus\b|\bastra\b/i.test(q)
  const domain=Object.values(terms).some(re=>re.test(q))
  if(!(active||topic||domain))return
  if(!active&&!topic&&/排期|定时|归类排期|schedule|playbook/i.test(q))return
  if(/别存|别保存|先不|不[要用]?保存|不存|仅预览|先看看|先给我看|不要发送|do(?:n't|n’t| not) save|preview only|no saving|^how |^can |^could |^(怎么|如何|能否|能不能|可不可以|可以)|[？?]/i.test(q))
    return topic||active||domain?{kind:'help' as const}:undefined
  if(/^(?:以后每次这种任务都自动存成模板|开启自动保存模板草稿|enable (?:team )?autosave)$/i.test(q))return {kind:'opt' as const}
  if(/^(?:撤回|撤销|undo)$/i.test(q)&&active)return {kind:'undo' as const}
  const save=/^(?:(?:请|帮我)?(?:把|将)?(?:这套|刚才的分工|当前分工|这个模板|它)?(?:保存到(?:模板)?库里?|保存为模板|存成模板|保存模板|保存)|save(?: this| the)?(?: team| template)?(?: to (?:my |the )?library)?)$/i.test(q)
  const named=/^(?:(?:请|帮我)?(?:把|将)?(?:这套|刚才的分工|当前分工|这个模板|它)?(?:保存为|另存为)|save(?: this| the)?(?: team| template)? as\s+)\s*(?:[“「"‘]([^”」"’]+)[”」"’]|([\p{L}\p{N} -]+))$/iu.exec(q)
  if((save||named)&&(active||topic))return {kind:'save' as const,name:named?.[1]||named?.[2]}
  if(/(?:保存|存成|save\b)/i.test(q))return {kind:'help' as const}
  if(/^(?:每组|每个组|给每组|add two|two (?:workers|agents) per)/i.test(q)&&/(?:两|2|two)/i.test(q))
    return {kind:'expand' as const,join:/等|wait|依赖|compare/i.test(q)}
  const add=/^(?:给|add (?:a )?child (?:to|under) )([a-z]\w*)\s*(?:加(?:一个|一名)?下级|添加子节点)?$/i.exec(q)
  if(active&&add)return {kind:'add' as const,id:add[1]}
  if(/^(?:查看|浏览)?(?:团队)?模板库$|^(?:list |show )?(?:team )?templates$/i.test(q))return {kind:'browse' as const}
  if(terms['opening-review'].test(q)&&/^(?:预审|盲测|对比|测试|test |compare )/i.test(q))return {kind:'pick' as const}
  if(terms['dual-review'].test(q)||topic||domain&&/^(?:帮我|请|验证|分析|做|研究|规划|检查|plan|help|check|verify|research|prepare|review|make|build|create|draft|study)/i.test(q))
    return {kind:'pick' as const}
}
