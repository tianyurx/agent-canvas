import { RuleType } from 'markdown-to-jsx/react'
import { markdownLimit, visitProse } from './replyCitations.ts'
import type { Artifact } from './artifacts.ts'

type Evidence = 'plan'|'deliverable'|'write'|'citation'|'attachment'|'reference'|'bookmark'
export type Location = {path:string; kind:Evidence; relative:boolean; suggested:boolean}
const format = /\.(?:mdx?|txt|rtf|pdf|docx?|xlsx?|pptx?|csv|tsv|pages|key|numbers|html?|png|jpe?g|webp|gif|svg|mov|mp4|wav|mp3|zip|json|ya?ml|ipynb|tsx?|jsx?|rs|py|swift|css)$/i
const planning = /(?:^|[\/_. -])(?:plans?|planning|roadmap|requirements?|design|specs?|checklist|progress|handoff|readme|decisions?)(?:[\/_. -]|$)|规划|计划|方案|需求|清单|进度|设计|交接/i
const result = /(?:^|[\/_. -])(?:outputs?|deliverables?|results?|report|final|dist|release|export|dashboard|index)(?:[\/_. -]|$)|成品|成果|报告|交付|最终|定稿|看板/i
const priority:Record<Evidence,number>={plan:0,deliverable:1,write:2,citation:3,attachment:4,reference:5,bookmark:6}
const unsafe = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069?#*<>|…]|\.\.\.|(?:^|\/)(?:\.(?!context(?:\/|$))|credentials?[./_-]|secrets?[./_-]|id_rsa|tokens?[./_-]|node_modules\/)/i
const absolute = /^(?:\/|[a-z]:\/)/i

function pathText(raw:string) {
  const path=raw.replaceAll('\\','/').replace(/^\.\//,'')
  if(!path || path.length>4096 || path!==path.trim() || unsafe.test(path) ||
    path.includes('//') || path.slice(/^[a-z]:\//i.test(path)?2:0).includes(':') ||
    path.startsWith('~') || path.includes('"'))return
  return path
}

export function sourceFolder(raw?:string|null) {
  const dir=raw && pathText(raw)
  return dir && absolute.test(dir) && dir.length>1 ? dir : undefined
}

export function fileIndex() {
  const found=new Map<string,Location>()
  let limited=false
  function add(value:string,kind:Evidence) {
    const path=pathText(value)
    if(!path || !format.test(path))return
    const relative=!absolute.test(path)
    const suggested=kind!=='bookmark' && (kind!=='reference'||!relative||path.includes('/')||planning.test(path)||result.test(path))
    if(suggested && planning.test(path))kind='plan'
    else if((kind==='write'||kind==='reference')&&suggested&&result.test(path))kind='deliverable'
    const old=found.get(path)
    if(old && (old.suggested&&!suggested || old.suggested===suggested&&priority[old.kind]<=priority[kind]))return
    // A long run can report up to 32 pages of 64 writes. Leave room for
    // earlier plans even after several hundred recent build outputs.
    if(!old && found.size>=4096){limited=true;return}
    found.set(path,{path,kind,relative,suggested})
  }

  function linked(item:Artifact,kind:Evidence) {
    // Web addresses can contain private query parameters. Keep them opt-in.
    if(/^https?:\/\//i.test(item.address)){
      if(found.size>=4096){limited=true;return}
      if(!found.has(item.address))found.set(item.address,{path:item.address,kind:'bookmark',relative:false,suggested:false})
    }else add(item.address,kind)
  }

  function prose(text:string) {
    if(!/\.[a-z0-9]{2,5}\b/i.test(text))return text
    if(text.length>markdownLimit){limited=true;return text}
    const labels=new Map<string,string>()
    function reference(value:string,raw=value){
      const path=pathText(value)
      if(!path||!format.test(path))return false
      add(path,'reference')
      if(path.includes('/')&&labels.size<80)labels.set(raw,path.split('/').at(-1)!)
      return true
    }
    function plainLine(line:string){
      // An attachment row or quoted absolute path can contain spaces. Do
      // not invent a shorter relative path from its final words.
      const clean=line.trim().replace(/[.,;，。；]+$/,'')
      const path=clean.match(/^(?:[^/\\\n:：]{1,240}(?::\s+|：\s*))?["“'‘]?((?:[a-z]:)?[/\\][^"“”]+?)["”'’]?$/i)?.[1]
      if(path&&!/\s[/\\]/.test(path)&&!path.split(/\s+/).slice(0,-1).some(p=>format.test(p))){
        if(reference(path)||path.includes(' '))return
      }
      for(const piece of clean.split(/[\s，。；：、！？《》「」（）【】<>“”‘’]+/)){
        const value=piece.replace(/^[('"\[]+/,'').replace(/[.,;)'"\]]+$/,'')
        if(/[\\/]/.test(value))reference(value)
      }
    }
    try {
      visitProse(text,node=>{
        if(node.type===RuleType.codeInline){
          if(!node.text.includes(' ') || /^[^\s]*[\\/]/.test(node.text))reference(node.text)
        }else if((node.type===RuleType.link||node.type===RuleType.image)&&node.target){
          try {
            const value=decodeURI(node.target.replace(/^file:\/\/(?=\/)/i,''))
            reference(value.replace(/^\/([a-z]:\/)/i,'$1'),node.target)
          }catch { /* Invalid escape in this destination. */ }
        }else if(node.type===RuleType.text && /[\\/]/.test(node.text)){
          node.text.split(/\r?\n/).forEach(plainLine)
        }
      })
    }catch { limited=true }
    // Avoid sending an unchecked location twice via the original Markdown.
    for(const [raw,label] of [...labels].sort((a,b)=>b[0].length-a[0].length)){
      text=text.replaceAll(']('+raw+')',()=>'] · '+label)
        .replaceAll('](<'+raw+'>)',()=>'] · '+label)
        .replaceAll(raw,()=>label)
    }
    return text
  }

  function list(){
    const entries=[...found.values()].sort((a,b)=>Number(b.suggested)-Number(a.suggested)||priority[a.kind]-priority[b.kind])
    return {files:entries.slice(0,80),limited:limited||entries.length>80}
  }
  return {add,linked,prose,list}
}

export function locationLine(file:Location,zh:boolean) {
  const labels:Record<Evidence,string>=zh?
    {plan:'规划',deliverable:'成果',write:'写入',citation:'引用',attachment:'附件',reference:'提及',bookmark:'链接'}:
    {plan:'Plan',deliverable:'Deliverable',write:'Written',citation:'Cited',attachment:'Attachment',reference:'Mentioned',bookmark:'Link'}
  return labels[file.kind]+(file.relative?(zh?' · 相对路径':' · relative'):'')
}

export function withLocations(body:string,files:Location[],zh:boolean) {
  if(!files.length)return body
  return [body,'',zh?'文件和链接（来自 A，访问情况待核实）':'Files and links from A (access unverified)',
    ...files.map(f=>'- '+locationLine(f,zh)+' · '+f.path)].join('\n')
}
