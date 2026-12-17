import {DraftError,blankWorkflow,chatRoles,maxInstruction,validateWorkflow,type Role,type Workflow} from './workflowDraft.ts'
import {fingerprint,maxManifest,type PackageFile} from './workflowPackage.ts'

// Role files used by Claude Code subagent collections: a short header with a name, then instructions.
// Headers in the wild are loose, so only simple values are read and nothing is evaluated.
export type OnlineSource={repo:string;commit:string;license:string;about:string}
export const projectUrl=(s:OnlineSource,path='')=>`https://github.com/${s.repo}/tree/${s.commit}${path&&'/'+path}`
export const folderOf=(path:string)=>path.split('/').slice(0,-1).join('/')
export const fileName=(path:string)=>path.split('/').at(-1)!.replace(/\.md$/i,'')

export function readHead(raw:string){
  const m=/^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(raw)
  const rows=(m?.[1]??'').split(/\r?\n/),head=new Map<string,string[]>()
  let key=''
  for(const row of rows){
    const at=/^([A-Za-z_-]{1,40}):[ \t]*(.*)$/.exec(row)
    if(at){key=at[1].toLowerCase();head.set(key,at[2]?[at[2]]:[])}
    else if(key&&/^[ \t]/.test(row)||/^- /.test(row))head.get(key)?.push(row.trim())
  }
  const plain=(v:string)=>v.trim().replace(/^(["'])(.*)\1$/,'$2').trim()
  const word=(k:string)=>plain(head.get(k)?.[0]??'')
  const list=(k:string)=>(head.get(k)??[]).flatMap(v=>v.replace(/^- /,'').replace(/^\[|\]$/g,'').split(',')).map(plain).filter(Boolean)
  return {name:word('name'),model:word('model'),tools:[...new Set(list('tools'))],body:(m?m[2]:raw).replace(/^﻿/,'').replace(/\r\n?/g,'\n').trim()}
}
const clip=(s:string,n:number)=>s.slice(0,n).replace(/[\ud800-\udbff]$/,'').trim()
const tidy=(s:string)=>s.replace(/[\x00-\x1f\x7f]+/g,' ').trim()

export async function readRoles(files:PackageFile[],source:OnlineSource):Promise<Workflow>{
  if(!files.length)throw new DraftError('Choose at least one role.','请至少选择一个角色。')
  if(files.length>chatRoles)throw new DraftError(`Choose up to ${chatRoles} roles.`,`最多选择 ${chatRoles} 个角色。`)
  const zh=files.some(f=>/\p{Script=Han}/u.test(f.text.slice(0,2000))),l=(en:string,cn:string)=>zh?cn:en
  const ids=new Set<string>(),skipped:string[]=[]
  const roles=files.map((f,i):Role=>{
    if(f.text.length>maxManifest)throw new DraftError(`${f.path} is longer than ${maxManifest} characters.`,`${f.path} 超过 ${maxManifest} 个字符。`)
    const h=readHead(f.text),title=clip(tidy(h.name||fileName(f.path)),80)
    if(!h.body)throw new DraftError(f.path+' has no instructions.',f.path+' 没有职责正文。')
    if(h.body.length>maxInstruction)throw new DraftError(`${f.path} has ${h.body.length} characters. A role holds up to ${maxInstruction}. Leave it out, or ask a chat to shorten it.`,
      `${f.path} 有 ${h.body.length} 个字符，一个角色最多 ${maxInstruction} 个。请不选它，或让聊天帮你精简。`)
    const base=clip((h.name||fileName(f.path)).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,''),40).replace(/-+$/,'')||'role'
    let id=base
    for(let n=2;ids.has(id);n++)id=base+'-'+n
    ids.add(id)
    if(h.model)skipped.push(l(`${f.path} · model suggestion ${clip(h.model,60)}`,`${f.path} · 原文建议的模型 ${clip(h.model,60)}`))
    const tools=h.tools.map(t=>clip(tidy(t),120)).filter(Boolean).slice(0,24)
    return {id,title,instruction:h.body,kind:'general',after:i?['']:[],reportsTo:null,acceptance:l('Gives the full result and its evidence, and says what is not verified.','给出完整结果和依据，并说明哪些没有核实。'),
      output:'',skills:[],marks:{title:h.name?'source':'inferred',instruction:'source',kind:'inferred',after:'inferred',acceptance:'inferred',...(tools.length?{setup:'source' as const}:{})},
      ...(tools.length?{setup:{provider:'',model:'',effort:'',tools,memory:''}}:{})}
  })
  // The files state no order, so the roles follow the order in which they were chosen.
  roles.forEach((r,i)=>{r.after=i?[roles[i-1].id]:[]})
  const name=source.repo.split('/')[1]
  return validateWorkflow({...blankWorkflow(zh),title:clip(name,80),goal:l('Complete the job described in the material, each role building on the one before.','完成材料中说明的任务，每个角色在前一个角色的结果上继续。'),
    source:{kind:'template',label:clip(source.repo,120),version:source.commit.slice(0,12),license:clip(source.license,80),fingerprint:await fingerprint(files),
      location:projectUrl(source),note:l('Author not verified.','作者未经核实。')},
    roles,inputs:[{id:'brief',label:l('What to work on','这次要做什么'),hint:l('Describe this job and paste what the roles need','说明这次任务，粘贴角色需要的材料'),required:true,roles:roles.map(r=>r.id)}],gaps:[],skipped})
}
// Anything without role files: the chat reads the project and drafts the workflow.
export const askChat=(repo:string,licensed:boolean,zh:boolean)=>zh?
  `读一下 https://github.com/${repo}，把它的多智能体架构整理成一个 Agent Canvas 工作流，最多 12 个角色。写清每个角色的职责、顺序和验收条件，在说明里写上出处和许可，推断的内容要标出来。${licensed?'':'这个项目没有写明许可，请用自己的话概括方法，不要照抄原文。'}先给我看方案，我同意后再保存。`:
  `Read https://github.com/${repo} and turn its multi-agent architecture into an Agent Canvas workflow with at most 12 roles. State each role's job, order and acceptance check, put the address and licence in the description, and mark what you inferred.${licensed?'':' The project states no licence, so describe the method in your own words and do not copy its text.'} Show me the plan first and save it after I agree.`
