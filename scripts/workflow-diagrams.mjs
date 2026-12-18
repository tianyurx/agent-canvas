// Keep the chat plugin's read-only diagrams aligned with the bundled templates.
// Regenerate with node scripts/workflow-diagrams.mjs after updating catalog.json.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

const directory=new URL('../integrations/chat-plugin/plugins/agent-canvas/skills/agent-canvas-workflows/references/',import.meta.url)
const target=new URL('diagrams.md',directory)
const catalog=JSON.parse(readFileSync(new URL('../templates/workflows/catalog.json',import.meta.url),'utf8'))

// Use stable numeric node IDs. Only run dependencies belong in this view.
export function diagram(roles){
  const ids=new Map(roles.map((r,i)=>[r.id,'n'+(i+1)]))
  assert.equal(ids.size,roles.length)
  const lines=['flowchart LR']
  for(const role of roles){
    assert.match(role.title,/^[\p{L}\p{N} .·,&()’'/-]+$/u)
    lines.push('  '+ids.get(role.id)+'["'+role.title+'"]')
  }
  for(const role of roles)for(const parent of role.after){
    assert.ok(ids.has(parent))
    lines.push('  '+ids.get(parent)+' --> '+ids.get(role.id))
  }
  return lines.join('\n')
}

function reference(){
  const sections=['# Local team diagrams · 本地团队架构',
    'These are the original templates. Arrows show which results a role needs. Saved versions can differ.',
    '以下是内置模板原图。箭头表示上游结果传给下游角色。本机修改后的版本可能不同。']
  for(const t of catalog){
    sections.push('## '+t.code)
    for(const [i,w] of [t.workflow,t.zh].entries()){
      if(w)sections.push(t.title[i], '```mermaid\n'+diagram(w.roles)+'\n```')
    }
  }
  return sections.join('\n\n')+'\n'
}

export function checkDiagrams(){
  assert.equal(readFileSync(target,'utf8'),reference(),'Run node scripts/workflow-diagrams.mjs after updating the template catalog')
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  mkdirSync(directory,{recursive:true})
  writeFileSync(target,reference())
}
