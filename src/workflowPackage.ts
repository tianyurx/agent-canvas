import {isAlias,parseDocument,visit} from 'yaml'
import {DraftError,blankWorkflow,maxRoles,roleId,validateWorkflow,type Role,type Workflow} from './workflowDraft.ts'

// Reads an Agent Companies package or written steps into a draft. Everything in them is data:
// no link is opened, no skill is installed and no instruction is followed here.
export type PackageFile={path:string;text:string}
export const maxPackageFiles=2000,maxManifest=64_000,maxSteps=40_000
const fail=(en:string,zh:string):never=>{throw new DraftError(en,zh)}

export function safePath(path:string){
  return path.length<=300&&!/[\x00-\x1f\x7f\\]/.test(path)&&!/^(?:\/|[A-Za-z]:)/.test(path)&&!path.split('/').some(p=>p==='..'||p==='.'||p==='')
}
const manifest=/^agents\/([^/]+)\/AGENTS\.md$/
const tooMany=(n:number)=>fail(`This package has ${n} agents. The limit is ${maxRoles}.`,`模板包有 ${n} 个角色，上限 ${maxRoles} 个。`)
// Only these are read. The rest of the folder is listed by name.
export function pickManifests(paths:string[]){
  if(paths.length>maxPackageFiles)fail(`This folder has more than ${maxPackageFiles} files. Choose one company folder.`,`文件超过 ${maxPackageFiles} 个，请选择单个团队的文件夹。`)
  for(const p of paths)if(!safePath(p))fail('A file path in this package is not safe: '+JSON.stringify(p.slice(0,80)),'模板包里的文件路径不安全：'+JSON.stringify(p.slice(0,80)))
  const seen=new Set<string>()
  for(const p of paths){
    const k=p.normalize('NFC').toLowerCase()
    if(seen.has(k))fail('Two files have the same path: '+p.slice(0,80),'有两个文件路径相同：'+p.slice(0,80))
    seen.add(k)
  }
  const roots=paths.filter(p=>p==='COMPANY.md'||p.endsWith('/COMPANY.md')).map(p=>p.slice(0,-'COMPANY.md'.length))
  if(!roots.length)fail('This is not an Agent Companies package. COMPANY.md is missing.','这不是 Agent Companies 模板包，缺少 COMPANY.md。')
  if(roots.length>1)fail(`There are ${roots.length} companies here. Choose one folder: ${roots.slice(0,6).map(r=>r||'/').join(', ')}`,`这里有 ${roots.length} 个团队，请只选一个文件夹：${roots.slice(0,6).map(r=>r||'/').join('、')}`)
  const root=roots[0],inside=paths.filter(p=>p.startsWith(root)).map(p=>p.slice(root.length))
  const agents=inside.filter(p=>manifest.test(p)).sort()
  if(agents.length>maxRoles)tooMany(agents.length)
  return {root,company:'COMPANY.md',agents,
    others:[...inside.filter(p=>p!=='COMPANY.md'&&!manifest.test(p)),...paths.filter(p=>!p.startsWith(root))].filter(p=>!/(^|\/)\.DS_Store$/.test(p)).sort()}
}
function front(file:string,raw:string){
  if(raw.length>maxManifest)fail(`${file} is longer than ${maxManifest} characters.`,`${file} 超过 ${maxManifest} 个字符。`)
  const m=/^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(raw)
  if(!m)return fail(`${file} has no header between --- lines.`,`${file} 缺少 --- 之间的文件头。`)
  const doc=parseDocument(m[1],{uniqueKeys:true,schema:'core',merge:false,logLevel:'silent'})
  const problem=doc.errors[0]
  if(problem)fail(`${file}, line ${(problem.linePos?.[0].line??1)+1}: ${problem.code==='DUPLICATE_KEY'?'a key is repeated':'the header cannot be read'}.`,
    `${file} 第 ${(problem.linePos?.[0].line??1)+1} 行：${problem.code==='DUPLICATE_KEY'?'字段重复':'文件头无法读取'}。`)
  let bad=doc.warnings.length>0
  visit(doc,(_,node,path)=>{if(isAlias(node)||(node as {anchor?:string})?.anchor||path.length>12){bad=true;return visit.BREAK}})
  if(bad)fail(`${file} uses aliases, custom tags or deep nesting, which are not supported.`,`${file} 使用了别名、自定义标签或过深的嵌套，无法导入。`)
  const head=doc.toJS({maxAliasCount:0}) as Record<string,unknown>
  if(!head||typeof head!=='object'||Array.isArray(head))fail(`${file} has no fields in its header.`,`${file} 的文件头没有字段。`)
  return {head,body:m[2].replace(/\r\n?/g,'\n').trim()}
}
const word=(v:unknown)=>typeof v==='string'?v.trim():typeof v==='number'?String(v):''
const lines=(v:unknown)=>Array.isArray(v)?v.map(word).filter(Boolean):[]

export async function fingerprint(files:PackageFile[]){
  const data=new TextEncoder().encode(JSON.stringify(files.map(f=>[f.path,f.text]).sort()))
  return 'sha256:'+[...new Uint8Array(await crypto.subtle.digest('SHA-256',data))].map(b=>b.toString(16).padStart(2,'0')).join('')
}
export async function readPackage(files:PackageFile[],others:string[]=[]):Promise<Workflow>{
  const company=files.find(f=>f.path==='COMPANY.md')??fail('COMPANY.md is missing.','缺少 COMPANY.md。')
  const {head,body}=front('COMPANY.md',company.text),schema=word(head.schema)
  if(schema&&schema!=='agentcompanies/v1')fail(`This package uses ${schema.slice(0,40)}. Only agentcompanies/v1 is supported.`,`模板包版本是 ${schema.slice(0,40)}，目前只支持 agentcompanies/v1。`)
  const agents=files.filter(f=>manifest.test(f.path)).sort((a,b)=>a.path<b.path?-1:1)
  if(!agents.length)fail('No agents were found under agents/<name>/AGENTS.md.','没有找到 agents/<名称>/AGENTS.md。')
  if(agents.length>maxRoles)tooMany(agents.length)
  const zh=/\p{Script=Han}/u.test(company.text),l=(en:string,cn:string)=>zh?cn:en
  const gaps:string[]=[],skipped:string[]=[]
  const ignored=(file:string,h:Record<string,unknown>,known:string[])=>{
    const extra=Object.keys(h).filter(k=>!known.includes(k))
    if(extra.length)skipped.push(`${file} · ${extra.join(', ').slice(0,200)}`)
  }
  ignored('COMPANY.md',head,['name','description','slug','schema','version','license','goals'])
  if(!schema)gaps.push(l('The package does not state its format version.','模板包没有写明格式版本。'))
  if(!word(head.license))gaps.push(l('No licence is stated. Check the source before sharing.','没有写明许可，分享前请核对来源。'))
  const roles=agents.map((f):Role=>{
    const id=manifest.exec(f.path)![1],shown=JSON.stringify(id.slice(0,60))
    if(!roleId(id))fail('Agent folder names may use letters, digits, - and _: '+shown,'角色文件夹名只能用字母、数字、- 和 _：'+shown)
    const a=front(f.path,f.text),title=word(a.head.name)||word(a.head.title)
    if(!title)fail(f.path+' has no name.',f.path+' 缺少名称。')
    if(!a.body)fail(f.path+' has no instructions.',f.path+' 没有职责正文。')
    if(a.head.skills!==undefined&&!Array.isArray(a.head.skills))fail(f.path+': skills must be a list.',f.path+'：skills 必须是列表。')
    ignored(f.path,a.head,['name','title','slug','reportsTo','skills'])
    const boss=word(a.head.reportsTo)
    return {id,title,instruction:a.body,kind:'general',after:[],reportsTo:boss||null,acceptance:'',output:'',skills:[...new Set(lines(a.head.skills))],
      marks:{title:'source',instruction:'source',kind:'inferred',after:'missing',reportsTo:'source',acceptance:'missing',...(a.head.skills?{skills:'source' as const}:{})}}
  })
  const same=roles.filter((r,i)=>roles.findIndex(x=>x.title.toLowerCase()===r.title.toLowerCase())!==i)[0] as Role|undefined
  if(same)gaps.push(l('More than one role is called ','有多个角色名称相同：')+same.title.slice(0,80))
  for(const r of roles)if(r.reportsTo!==null&&!roles.some(x=>x.id===r.reportsTo))
    fail(`agents/${r.id}/AGENTS.md reports to ${r.reportsTo.slice(0,60)}, which is not in this package.`,`agents/${r.id}/AGENTS.md 汇报给 ${r.reportsTo.slice(0,60)}，但模板包里没有这个角色。`)
  const goals=lines(head.goals),about=word(head.description)
  let goal=goals.join('\n')
  if(!goal||goal.length>500){
    if(goal)skipped.push(l(`Goals (${goal.length} characters, over the limit)`,`目标（${goal.length} 个字符，超出上限）`))
    goal=about&&about.length<=500?about:l('Describe the outcome.','说明要完成的事情。')
    if(!about||about.length>500)gaps.push(l('Write the goal.','请填写目标。'))
  }
  if(about.length>400)skipped.push(l(`Description (${about.length} characters, over the limit)`,`说明（${about.length} 个字符，超出上限）`))
  if(body)skipped.push(l(`COMPANY.md text (${body.length} characters). It may describe the order of work.`,`COMPANY.md 正文（${body.length} 个字符），其中可能写了工作顺序。`))
  // The list stays complete up to its limit, then says how many more there are.
  const left=others.slice(0,150).map(p=>p.slice(0,280))
  if(others.length>left.length)left.push(l(`${others.length-left.length} more files`,`另外 ${others.length-left.length} 个文件`))
  return validateWorkflow({...blankWorkflow(zh),title:word(head.name)||fail('COMPANY.md has no name.','COMPANY.md 缺少名称。'),goal,description:about.length<=400?about.replace(/\s+/g,' '):'',
    source:{kind:'agent-companies',label:word(head.slug)||word(head.name).slice(0,120),version:word(head.version).slice(0,80),license:word(head.license).slice(0,80),
      fingerprint:await fingerprint(files),location:'',note:l('Author not verified.','作者未经核实。')},
    roles,inputs:[],gaps,skipped:[...skipped,...left]})
}

const bullet=/^\s{0,3}(?:(?:step|步骤)\s*)?(?:\d{1,2}|[一二三四五六七八九十]{1,3})\s*(?:[.)、．）]|[:：])\s*(\S.*)$/iu
const heading=/^\s{0,3}(?:#{1,4}\s+)?(?:step\s*\d{1,2}|第\s*(?:\d{1,2}|[一二三四五六七八九十]{1,3})\s*步|步骤\s*(?:\d{1,2}|[一二三四五六七八九十]{1,3}))\s*[.:：、\-—]?\s*(\S.*)$/iu
// Written steps become one role each, in the order written. Order is a reading of the text, so it is marked as inferred.
export function readSteps(raw:string,title:string,location=''):Workflow{
  const body=raw.replace(/^﻿/,'').replace(/\r\n?/g,'\n').trim()
  if(!body)fail('Paste the steps first.','请先粘贴步骤。')
  if(body.length>maxSteps)fail(`Paste up to ${maxSteps} characters.`,`最多粘贴 ${maxSteps} 个字符。`)
  if(!/\s/.test(body)&&/^https?:\/\//i.test(body))fail('Canvas does not open links. Paste the steps as text.','Canvas 不会打开链接，请粘贴步骤文字。')
  const zh=/\p{Script=Han}/u.test(body),l=(en:string,cn:string)=>zh?cn:en
  const intro:string[]=[],steps:string[][]=[]
  for(const row of body.split('\n')){
    const m=heading.exec(row)??bullet.exec(row)
    if(m)steps.push([m[1].trim()])
    else if(steps.length)steps.at(-1)!.push(row)
    else intro.push(row)
  }
  if(!steps.length)fail('No steps were found. Start each step on its own line, such as 1. Collect the data','没有识别到步骤。请让每一步单独成行，例如：1. 收集数据')
  if(steps.length>maxRoles)fail(`There are ${steps.length} steps. The limit is ${maxRoles}.`,`共有 ${steps.length} 个步骤，上限 ${maxRoles} 个。`)
  const roles=steps.map((s,i):Role=>{
    const full=s.join('\n').trim(),name=/^([^:：\n]{1,40})[:：]\s*\S/.exec(full)?.[1].replace(/[*_`#]/g,'').trim()
    return {id:'s'+(i+1),title:name||l('Step '+(i+1),'步骤 '+(i+1)),instruction:full,kind:'general',after:i?['s'+i]:[],reportsTo:null,acceptance:'',output:'',skills:[],
      marks:{title:name?'source':'inferred',instruction:'source',kind:'inferred',after:'inferred',acceptance:'missing'}}
  })
  const before=intro.join('\n').trim(),fits=!!before&&before.length<=500
  return validateWorkflow({...blankWorkflow(zh),title:title.trim()||l('Workflow from steps','从步骤整理的工作流'),goal:fits?before:l('Describe the outcome.','说明要完成的事情。'),
    source:{kind:'text',label:l('Pasted steps','粘贴的步骤'),version:'',license:'',fingerprint:'',location:location.trim(),note:l('Author and permission not verified.','作者和授权未经核实。')},
    roles,inputs:[],gaps:[...(fits?[]:[l('Write the goal.','请填写目标。')]),l('Check whether any steps can run at the same time.','请确认是否有步骤可以同时进行。')],
    skipped:before&&!fits?[l(`Introduction (${before.length} characters)`,`开头说明（${before.length} 个字符）`)]:[]})
}

// Existing agents become plain roles. Only what the person typed is kept: no chat, session, account or folder.
export type MemberRole={name:string;duty:string;boss:number|null}
export function readMembers(rows:MemberRole[],title:string,zh:boolean):Workflow{
  if(rows.length>maxRoles)fail(`Select up to ${maxRoles} agents.`,`最多选择 ${maxRoles} 个 Agent。`)
  const l=(en:string,cn:string)=>zh?cn:en
  return validateWorkflow({...blankWorkflow(zh),title:title.trim()||l('Workflow from agents','从 Agent 整理的工作流'),
    source:{kind:'agents',label:l('Agents on this canvas','本机画布上的 Agent'),version:'',license:'',fingerprint:'',location:'',note:''},
    roles:rows.map((r,i):Role=>({id:'r'+(i+1),title:r.name.trim(),instruction:r.duty.trim(),kind:'general',after:[],
      reportsTo:r.boss===null?null:'r'+(r.boss+1),acceptance:'',output:'',skills:[],
      marks:{title:'user',instruction:'user',kind:'inferred',after:'missing',acceptance:'missing',...(r.boss===null?{}:{reportsTo:'source' as const})}})),
    gaps:[l('Write the goal.','请填写目标。')]})
}
