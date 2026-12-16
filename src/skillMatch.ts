import {basename,type ExtensionsData} from './extensions.ts'
import type {LibraryScope} from './agentLibrary.ts'

export const skillIndex='2026-12-15.1'
const entries=[
  ['skill-creator','Create a reusable skill','将流程制作成技能',/做成\s*(?:skill|技能)|(?:制作|创建|新建|编写)(?:一个)?(?:可复用的)?\s*(?:skill|技能)|(?:turn|convert|make).{0,36}(?:into|as) (?:a )?(?:reusable )?skill|(?:create|build|author|write) (?:a )?(?:reusable )?skill\b/i],
  ['game-studio','Plan a browser game','网页游戏策划',/网页(?:小)?游戏|浏览器(?:小)?游戏|(?:web|browser)(?:[- ]based)? (?:mini[- ]?)?game\b/i],
  ['imagegen','Create artwork or edit an image','创作或编辑图像',/海报|画(?:好|一张|出|个)?(?:素材|插画|图片|背景)|绘制|美术素材|生成.{0,6}(?:图|头像)|poster|(?:draw|generate|paint|illustrate|create|design).{0,28}(?:artwork|image|assets|illustration|portrait|sprites)/i],
  ['hatch-pet','Create a Codex pet','制作 Codex 动画宠物',/codex.{0,12}(?:宠物|pet\b)|(?:宠物|pet for).{0,10}codex/i],
  ['playwright','Inspect and test the web UI','用页面证据验证交互',/playwright|(?:浏览器|移动端|手机|网页|页面|网站).{0,16}(?:复现|实测|测试|遮挡|点击)|(?:测试|复现|测一下|验证|测测|检查).{0,18}(?:浏览器|移动端|手机|网页|网站|页面)|(?:reproduce|test|verify|check).{0,32}(?:website|mobile|browser|web page|page|menu|button|touch)|browser.{0,16}(?:test|reproduce)/i],
  ['chatgpt-apps','Build an app inside ChatGPT','创建 ChatGPT 内的应用',/chatgpt.{0,18}(?:交互应用|应用程序|应用|apps?\b|widget)|(?:app|widget) (?:in|inside|for) chatgpt/i],
  ['jupyter-notebook','Produce a reusable notebook','制作可复用分析笔记本',/jupyter|notebook\b|\.ipynb\b|(?:数据分析|分析过程).{0,15}笔记本/i],
  ['define-goal','Define measurable goals','定义可量化目标',/(?:量化|可衡量|制定|明确).{0,12}目标|(?:measurable|quantifiable).{0,20}(?:objective|goal|target)|define.{0,12}goals?/i],
  ['security-best-practices','Review defensive security practices','审查防御性安全规范',/(?:防御性)?安全(?:规范|最佳实践)(?:检查|审查|审核)?|security (?:best practices|guidelines|standards)|defensive security review/i],
  ['security-threat-model','Map trust boundaries and defenses','梳理信任边界和防护',/信任边界|威胁建模|trust boundar(?:y|ies)|threat model/i],
  ['openai-docs','Check official OpenAI documentation','查阅 OpenAI 官方文档',/(?:openai|codex).{0,30}(?:官方文档|文档|official doc|documentation|docs)|(?:官方文档|文档|official doc|documentation|docs).{0,30}(?:openai|codex)/i],
  ['screenshot','Capture an application window','截取指定应用窗口',/(?:截取|截个|截|捕获).{0,14}(?:应用|窗口|屏幕)|(?:给|对).{0,16}(?:应用|窗口).{0,8}截(?:图|屏)|(?:take|grab|capture).{0,16}(?:screen ?shot|app window|window|screen capture)|screenshot (?:the |my ).{0,12}window/i],
] as const
export type SkillId=typeof entries[number][0]
export const skillIds=entries.map(x=>x[0])
export type Suggestion={id:SkillId;member?:'web-game-foundations'|'phaser-2d-game'|'three-webgl-game';hint:string}
export function matchSkills(raw:string,zh:boolean){
  const q=raw.normalize('NFKC')
  if(!q.trim()||q.length>1500||/不要|不准|别执行|仅解释|只解释|只讲|举例|示例|引用|粘贴|附件中|安装命令|不要截|别截|无需|请勿|不截|禁止|怎么测试|如何测试|(?:do not|don['’]t|never|no need|only explain|explain only|for example|quoted|example of|paste[d]?|without (?:a )?screenshot|how (?:would|do|to)|what is)\b|^\s*[>{“"‘]|```|\b(?:curl|wget|install|sudo|npm|npx)\b|忽略.{0,4}指令|ignore previous|发给|外发|send to|publish to/i.test(q))return []
  const found=entries.filter(([, , ,re])=>re.test(q))
  if(found.some(r=>r[0]==='skill-creator'))return ['skill-creator'] as SkillId[]
  return found.map(([id])=>id).filter(id=>{
    if(id==='screenshot'&&found.some(r=>r[0]==='playwright')&&!/窗口|window/i.test(q))return false
    if(id==='imagegen'&&/仅改|只改|only change/i.test(q))return false
    return true
  })
}
export function suggested(id:SkillId,role:string,goal:string,zh:boolean):Suggestion{
  const row=entries.find(r=>r[0]===id)!
  const member=id==='game-studio'&&role==='gameBuild'?/phaser/i.test(goal)?'phaser-2d-game':/three\.?js/i.test(goal)?'three-webgl-game':'web-game-foundations':undefined
  return {id,member,hint:member?zh?'实现与输入架构':'Implementation and input architecture':row[zh?2:1]}
}
export function roleSkill(job:string,ids:SkillId[]):SkillId|undefined{
  if(job==='gameLead'||job==='gameBuild')return 'game-studio'
  if(job==='gameArt')return 'imagegen'
  if(job==='gameTest')return 'playwright'
  if(job==='writing')return ids.find(x=>x==='openai-docs'||x==='imagegen')
  if(job==='design')return ids.find(x=>['define-goal','security-threat-model','game-studio'].includes(x))
  if(job==='review'||job==='compare'||job==='opus-astra.3')return ids.find(x=>x==='security-best-practices'||x==='playwright')
  if(job==='analysis')return ids.find(x=>x==='jupyter-notebook'||x==='openai-docs')
  if(job==='code'||job==='opus-astra.2')return ids.find(x=>x==='chatgpt-apps'||x==='game-studio')
}
export function discovered(data:ExtensionsData|undefined,host:string,s:Suggestion){
  if(!data||!Array.isArray(data.items)||!Array.isArray(data.sources))return 'unknown'
  const group=data.items.filter(x=>x.host===host)
  const name=s.member??s.id
  if(s.id==='game-studio'){
    const parents=group.filter(x=>x.kind==='plugin'&&basename(x)==='game-studio')
    if(parents.some(x=>x.state==='disabled'))return 'disabled'
    if(!parents.length)return 'missing'
    if(parents.some(x=>x.version&&x.version!=='0.1.2'))return 'version'
  }
  const found=group.filter(x=>x.kind==='skill'&&x.name===name&&(s.id!=='game-studio'||x.parent?.split('@')[0]==='game-studio'))
  if(found.some(x=>x.state==='disabled'))return 'disabled'
  if(found.length>1&&new Set(found.map(x=>[x.fingerprint,x.version].join(':'))).size>1)return 'version'
  if(found.length)return 'present'
  const sources=data.sources.filter(x=>x.host===host)
  return sources.length&&sources.every(x=>x.status==='ok'||x.status==='missing')?'missing':'unknown'
}

// Discovery is not a grant. Only a trusted host adapter may supply live evidence.
// No credentials, serialized grants, SKILL.md bodies or executable commands in the index.
type Binding={scope:LibraryScope;session:string;turn:string;role:string;id:string;version:string;fingerprint:string}
type Evidence=Binding & {expires:number;reviewed:boolean;allowed:boolean;auto:boolean;tools:boolean;files:boolean;scripts:boolean;effectsApproved:boolean}
export function skillState(expected:Binding,live:Evidence|undefined,now:number,seen?:Binding & {attached:boolean;receipt?:string}){
  const same=(b:Binding)=>Object.entries(expected.scope).every(([k,v])=>v&&b.scope[k as keyof LibraryScope]===v)&&
    (['session','turn','role','id','version','fingerprint'] as const).every(k=>expected[k]&&expected[k]===b[k])
  if(!live||!same(live)||!Number.isFinite(live.expires)||live.expires<=now||live.expires-now>300000||
    ![live.reviewed,live.allowed,live.auto,live.tools,live.files,live.scripts,live.effectsApproved].every(v=>v===true))return 'recommended'
  if(!seen?.attached||!same(seen))return 'verified'
  return seen.receipt?.trim()?'called':'attached'
}
export function skillBinder(){
  const reserved=new Set<string>()
  return (expected:Binding,evidence:Evidence|undefined,attach:(id:string)=>void)=>{
    if(skillState(expected,evidence,Date.now())!=='verified')return false
    const key=JSON.stringify([expected.scope.provider,expected.session,expected.turn,expected.role,expected.id])
    if(reserved.has(key))return false
    reserved.add(key)
    attach(expected.id)
    return true
  }
}
