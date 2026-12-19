// Rebuilds templates/workflows/catalog.json from a checkout of paperclipai/companies and our own teams:
//   node --experimental-strip-types scripts/workflow-templates.mjs <checkout>
// Package text is copied unchanged through the app's own reader. The run order, acceptance checks and
// the "what to work on" input are our reading of each COMPANY.md, and are marked as inferred.
import {execFileSync} from 'node:child_process'
import {readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fromTeam,ordered,validateWorkflow} from '../src/workflowDraft.ts'
import {galleryWorkflows} from './gallery-workflows.mjs'
import {readPackage} from '../src/workflowPackage.ts'

const root=process.argv[2]
const git=(...a)=>execFileSync('git',['-C',root,...a],{encoding:'utf8',maxBuffer:1<<26}).trim()
const commit=git('rev-parse','HEAD'),paths=git('ls-tree','-r','--name-only','HEAD').split('\n')
const here=p=>JSON.parse(readFileSync(new URL('../templates/'+p,import.meta.url),'utf8'))
// A revision is a new file with a higher number.
const newest=(file,lang)=>Math.max(...readdirSync(new URL(`../templates/teams/canvas/${file}/`,import.meta.url)).map(n=>new RegExp(`^v(\\d+)\\.${lang}\\.json$`).exec(n)).filter(Boolean).map(m=>Number(m[1])))
const then=(...ids)=>Object.fromEntries(ids.map((id,i)=>[id,i?[ids[i-1]]:[]]))
const chat=['The Codex or Claude Code chat you run it in. No other account.','运行它的 Codex 或 Claude Code 聊天，不需要其他账号。']
const also=(en,zh)=>[chat[0]+' '+en,chat[1]+zh]

const first=w=>ordered(w.roles).filter(r=>!r.after.length).map(r=>r.id)
const own=(code,file,change)=>{
  const make=lang=>{
    const t=file?here(`teams/canvas/${file}/v${newest(file,lang)}.${lang}.json`):{title:code,parts:here('workflows/research-brief.roles.json')[lang]},zh=lang==='zh-CN'
    const w=fromTeam({name:t.title,parts:t.parts,positions:[],targets:[],reviewSharing:true,priority:null},change.goal[+zh],zh)
    return validateWorkflow({...w,source:{...w.source,label:code},inputs:change.inputs(w,zh)})
  }
  return {code,title:change.title,about:change.about,needs:change.needs,publisher:'Agent Canvas',license:'',licenseText:'',url:'',
    workflow:{...make('en'),title:change.title[0]},zh:{...make('zh-CN'),title:change.title[1]}}
}
const daily={code:'shop-daily',title:['Daily shop report','跨境电商日报'],
  about:['Canvas calculates ads per order, cost and contribution. Four roles check and explain them.','Canvas 计算每单广告费、成本和贡献额，四个角色负责核对和解释。'],
  needs:also('A CSV of daily sales and ads, and a cost table if you have one.','还需要每天的销售和广告 CSV，有成本表更好。'),publisher:'Agent Canvas',license:'',licenseText:'',url:'',
  workflow:here('workflows/daily-report.en.json'),zh:here('workflows/daily-report.zh-CN.json')}
const packs={
  'clawteam-research-lab':['research-lab','自动化研究团队','文献调研、方法设计、数据分析，逐步得出结论。',then('ceo','literature-surveyor','methodology-designer','data-analyst')],
  'clawteam-capital':['invest-team','投资分析团队','五位分析师独立研究，风险经理汇总。只做研究，不构成投资建议。',{ceo:[],...Object.fromEntries(['buffett','growth','technical','fundamentals','sentiment'].map(x=>[x+'-analyst',['ceo']])),
    'risk-manager':['buffett','growth','technical','fundamentals','sentiment'].map(x=>x+'-analyst')}],
  superpowers:['super-dev','测试驱动开发团队','构思和计划、测试驱动实现、代码审核、发布。',then('ceo','lead-engineer','code-reviewer','release-engineer')],
  gstack:['gstack','产品工程团队','产品思路、技术方案、严格审查、发布、测试。',then('ceo','cto','staff-engineer','release-engineer','qa-engineer')],
  'redoak-review':['code-review','代码与设计审核团队','代码、界面设计、安全分别把关。',{ceo:[],'code-reviewer':['ceo'],'design-reviewer':['ceo'],'security-reviewer':['ceo'],
    'ci-integration-engineer':['code-reviewer','design-reviewer','security-reviewer']}],
  'taches-creative':['creative-team','创意策略团队','思维模型、研究、流程设计和质量审核。',then('ceo','strategy-director','research-lead','skills-architect','workflow-designer','quality-auditor')],
  'agentsys-engineering':['agentsys','软件工程流程','选任务、设计方案、实现、审核发布，另有专项研究。',{...then('ceo','cto','staff-engineer','qa-release-lead'),'research-perf-analyst':['ceo']}],
  'clawteam-engineering':['web-team','前后端开发团队','前后端并行开发，再测试和部署。',{ceo:[],'backend-developer':['ceo'],'frontend-developer':['ceo'],
    'qa-engineer':['backend-developer','frontend-developer'],'devops-engineer':['qa-engineer']}],
  'aeon-intelligence':['daily-intel','情报简报团队','研究、工程和链上分析，再汇总成简报。',{'research-analyst':[],'engineering-lead':[],'crypto-analyst':[],ceo:['research-analyst','engineering-lead','crypto-analyst']}],
  'minimax-studio':['digital-studio','数字工作室','网页应用、移动应用、视觉效果和文档制作。',{ceo:[],'app-engineer':['ceo'],'mobile-engineer':['ceo'],'graphics-engineer':['ceo'],'document-producer':['ceo']}],
}
const read=p=>readFileSync(join(root,p),'utf8')
const out=[
  own('research-brief',null,{title:['Research brief','研究简报'],
    about:['Reviews the papers and data you provide, finds gaps and proposes testable hypotheses.','梳理你提供的文献和数据，找出研究空白，提出可验证的假设。'],
    goal:['Review the supplied question, papers and data. Separate evidence from inference, find gaps and propose testable hypotheses. Use only the supplied material.','根据提供的问题、文献和数据，区分证据与推断，找出研究空白，提出可验证的假设。只使用提供的材料。'],
    needs:also('Your question, and paper excerpts or data as text.','还需要你的问题，以及文献摘录或数据文字。'),
    inputs:(w,zh)=>[{id:'material',label:zh?'问题和材料':'Question and material',hint:zh?'粘贴研究问题、文献摘要和数据':'Paste the question, abstracts and data',required:true,roles:w.roles.map(r=>r.id)}]}),
  own('us-stock','equity-lab',{title:['US stock research','美股研究'],
    about:['Checks a trading idea twice, after costs, and says whether it holds up. Research only, not advice.','把一个交易想法算两遍并扣除成本，判断是否站得住。只做研究，不构成投资建议。'],
    goal:['Test the supplied trading idea on the supplied data only. Include costs, keep a holdout and a simple control. No live data, accounts or orders.','只用提供的数据检验给出的交易想法，计入成本，保留检验段和简单对照。不访问实时行情、账户，不下单。'],
    needs:also('The rule, the price or return data and the trading cost, as text.','还需要规则、价格或收益数据、交易成本的文字材料。'),
    inputs:(w,zh)=>[{id:'material',label:zh?'规则和数据':'Rule and data',hint:zh?'粘贴规则、数据、成本和分段方式':'Paste the rule, data, costs and split',required:true,roles:w.roles.map(r=>r.id)}]}),
  daily,
  ...await Promise.all(Object.entries(packs).map(async([slug,[code,zhTitle,zhAbout,order]])=>{
    const inside=paths.filter(p=>p.startsWith(slug+'/')).map(p=>p.slice(slug.length+1))
    const used=inside.filter(p=>p==='COMPANY.md'||/^agents\/[^/]+\/AGENTS\.md$/.test(p)),licenseText=read(slug+'/LICENSE')
    if(!/^MIT License/.test(licenseText))throw Error(slug+' is not MIT')
    const url=`https://github.com/paperclipai/companies/tree/${commit}/${slug}`
    const w=await readPackage(used.map(path=>({path,text:read(slug+'/'+path)})),inside.filter(p=>!used.includes(p)))
    if(w.roles.some(r=>!order[r.id]))throw Error(slug+' has a role without an order')
    const workflow=validateWorkflow({...w,source:{...w.source,location:url,note:licenseText.split('\n').find(x=>/^Copyright/.test(x))??''},
      roles:w.roles.map(r=>({...r,after:order[r.id],acceptance:'Gives the full result and its evidence, and says what is not verified.',marks:{...r.marks,after:'inferred',acceptance:'inferred'}})),
      inputs:[{id:'brief',label:'What to work on',hint:'Describe this job and paste what the team needs',required:true,roles:w.roles.map(r=>r.id)}]})
    return {code,title:[w.title,zhTitle],about:[w.description||w.goal.split('\n')[0],zhAbout],
      needs:also('A description of the job. Skills named by the package are not installed.','还需要这次任务的说明。模板提到的技能不会安装。'),
      publisher:'paperclipai/companies · '+slug,license:'MIT',licenseText,url,workflow,zh:null}
  })),
  ...galleryWorkflows(),
]
if(new Set(out.map(t=>t.code)).size!==out.length)throw Error('Codes repeat')
writeFileSync(new URL('../templates/workflows/catalog.json',import.meta.url),JSON.stringify(out,null,1)+'\n')
console.log(out.map(t=>`${t.code} · ${t.workflow.roles.length} roles · first ${first(t.workflow)}`).join('\n'))
