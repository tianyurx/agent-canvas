import { readdirSync,readFileSync,lstatSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseTeam,pathOf,family,makeBrief } from './tools/team.mjs'
import { splitProject,validatePieces } from '../src/projectSplit.ts'
import { strict as assert } from 'node:assert'

const path=file=>fileURLToPath(new URL(file,import.meta.url))
function walk(dir){
  return readdirSync(path(dir),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(entry=>{
    assert.match(entry.name,/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
    assert(!entry.isSymbolicLink() && (entry.isFile()||entry.isDirectory()))
    const name=dir+'/'+entry.name
    return entry.isDirectory()?walk(name):[name]
  })
}
export function catalog(){
  const rows=[], categories=new Map()
  assert(lstatSync(path('teams')).isDirectory())
  for(const file of walk('teams')){
    try{
      assert(lstatSync(path(file)).size<=32768)
      const data=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(path(file)))
      const item=parseTeam(data)
      assert.equal(file,pathOf(item))
      assert.equal(data,JSON.stringify(item,null,2)+'\n','Use the JSON downloaded from the template editor.')
      assert.deepEqual(validatePieces(item.parts),item.parts)
      const key=family(item)+'@'+item.version
      if(categories.has(key))assert.equal(item.category,categories.get(key))
      categories.set(key,item.category)
      const brief=makeBrief(item)
      if(brief){
        const actual=splitProject(brief)
        assert.deepEqual(actual.map(p=>p.after),item.parts.map(p=>p.after))
        for(const [i,p] of actual.entries()){
          assert(p.instruction.includes(item.parts[i].instruction))
          assert(p.instruction.includes(item.parts[i].acceptance))
        }
        assert(actual[0].instruction.includes(item.goal))
      }else if(item.publisher==='canvas')throw new Error('The included examples need a compatible brief')
      rows.push(item)
    }catch(error){throw new Error(file+' '+error.message,{cause:error})}
  }
  return rows
}
if(process.argv[1]===path('check.mjs'))console.log(catalog().length,'template files validated')
