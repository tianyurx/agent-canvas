// Regenerate just the first-party gallery without fetching third-party packages.
import {strict as assert} from 'node:assert'
import {readFileSync,writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {catalog} from '../templates/check.mjs'
import {fromTeam,validateWorkflow} from '../src/workflowDraft.ts'

const codes=JSON.parse(readFileSync(new URL('../templates/gallery/codes.json',import.meta.url)))
const evidence=[
  'Text review only. Supply build/version, expected and observed CSV count, order and final ID, and evidence for tied timestamps. Withhold approval on a mismatch or missing evidence. JUnit files require manual desktop selection.',
  '仅书面验收。提供版本、CSV 预期与实际行数、顺序、末行 ID 和同时间戳测试证据。证据缺失或不符时不得通过。JUnit 文件须在桌面端手选。'
]
export function galleryWorkflows(){
  const teams=catalog().filter(t=>t.publisher==='canvas'&&t.version===1)
  assert.deepEqual([...codes].sort(),[...new Set(teams.map(t=>t.name))].sort())
  return codes.map(code=>{
    const pair=['en','zh-CN'].map(lang=>teams.find(t=>t.name===code&&t.language===lang))
    const release=code==='release-check'
    const needs=release?evidence:['Type “sample” to use the included exercise. Text only, in this chat.','输入“示例”使用内置练习。在当前聊天中按文字执行。']
    const url='https://canvas.playrill.app/templates.html#canvas/'+code
    const [workflow,zh]=pair.map((t,i)=>{
      assert.deepEqual(t.permissions,[])
      const goal=release?[
        'Review a 30-order CSV export losing the last row on tied timestamps. Proposed fix sorts by timestamp then sequence. Use only supplied text.',
        '书面复核 30 笔订单在时间戳相同时漏掉末行的案例。拟按时间和序号排序。仅用提供的文字。'
      ][i]+' '+needs[i]:t.goal
      const w=fromTeam({name:t.title,parts:t.parts},goal,!!i)
      return validateWorkflow({...w,source:{...w.source,label:code,location:url,version:'1',license:'Apache-2.0'},
        inputs:[{id:release?'evidence':'material',required:true,roles:w.roles.map(r=>r.id),
          label:release?['Release evidence','验收证据'][i]:['Exercise','练习'][i],hint:needs[i]}]})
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
