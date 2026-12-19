// Regenerate just the first-party gallery without fetching third-party packages.
import {strict as assert} from 'node:assert'
import {readFileSync,writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {catalog} from '../templates/check.mjs'
import {fromTeam,validateWorkflow} from '../src/workflowDraft.ts'

const codes=JSON.parse(readFileSync(new URL('../templates/gallery/codes.json',import.meta.url)))
const evidence=[
  'Text review only. Paste the version, a summary of changes, test evidence as text and known issues. It names the evidence used and open risks. It does not read CI or approve a release. You decide. JUnit XML is picked by hand in the app.',
  '仅书面复核。请贴上版本号、变更摘要、文字形式的测试证据和已知问题。结论会写明所用证据和未解决的风险。不读取 CI，也不自动批准发布，由你决定。JUnit XML 须在桌面端手选。'
]
export function galleryWorkflows(){
  // A revision is a new file with a higher number. The catalog carries the newest one.
  const ours=catalog().filter(t=>t.publisher==='canvas')
  const teams=ours.filter(t=>!ours.some(o=>o.name===t.name&&o.language===t.language&&o.version>t.version))
  assert.deepEqual([...codes].sort(),[...new Set(teams.map(t=>t.name))].sort())
  return codes.map(code=>{
    const pair=['en','zh-CN'].map(lang=>teams.find(t=>t.name===code&&t.language===lang))
    const release=code==='release-check'
    const needs=release?evidence:['Type “sample” to use the included exercise. Text only, in this chat.','输入“示例”使用内置练习。在当前聊天中按文字执行。']
    const url='https://canvas.playrill.app/templates.html#canvas/'+code
    const [workflow,zh]=pair.map((t,i)=>{
      assert.deepEqual(t.permissions,[])
      const w=fromTeam({name:t.title,parts:t.parts},t.goal,!!i)
      return validateWorkflow({...w,source:{...w.source,label:code,location:url,version:String(t.version),license:'Apache-2.0'},
        inputs:[{id:release?'evidence':'material',required:true,roles:w.roles.map(r=>r.id),
          label:release?['Release summary, test evidence and known issues','变更摘要、测试证据和已知问题'][i]:['Exercise','练习'][i],hint:needs[i]}]})
    })
    return {code,title:pair.map(t=>t.title),about:pair.map(t=>t.description),needs,publisher:'Agent Canvas',
      license:'',licenseText:'',url,workflow,zh}
  })
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const path=new URL('../templates/workflows/catalog.json',import.meta.url)
  const original=JSON.parse(readFileSync(path))
  const keep=original.filter(t=>!codes.includes(t.code))
  assert(original.every(t=>!codes.includes(t.code)||t.url==='https://canvas.playrill.app/templates.html#canvas/'+t.code))
  writeFileSync(path,JSON.stringify([...keep,...galleryWorkflows()],null,1)+'\n')
}
