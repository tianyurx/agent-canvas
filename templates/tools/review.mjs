// Read Git blobs directly. Never import modules or follow links in a template PR.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { parseTeam, pathOf, maxBytes, family } from './team.mjs'

const {BASE,AUTHOR,OWNER}=process.env
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:1024*1024})
assert.match(BASE,/^[a-f0-9]{40}$/)
assert(AUTHOR && OWNER)
const entries=git('diff','--no-renames','--name-status','-z',BASE,'HEAD').split('\0')
assert.equal(entries.pop(),'')
assert(entries.length>0 && entries.length%2===0)
const author=AUTHOR.toLowerCase()
const seen=new Map()
for(let i=0;i<entries.length;i+=2){
  const file=entries[i+1]
  assert.equal(entries[i],'A','Only add new files. Bump the version for a revision.')
  assert.match(file,/^templates\/teams\/[a-z0-9_-]+\/[a-z0-9_-]+\/v[0-9]+\.(en|zh-CN)\.json$/)
  assert.match(git('ls-tree','HEAD','--',file),/^100644 blob /)
  const blob='HEAD:'+file
  assert(Number(git('cat-file','-s',blob))<=maxBytes)
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(execFileSync('git',['cat-file','blob',blob]))
  const item=parseTeam(raw)
  assert.equal(file,'templates/'+pathOf(item))
  assert.equal(raw,JSON.stringify(item,null,2)+'\n','Use the file from the editor with two-space indentation and a final newline.')
  if(item.publisher==='canvas')assert.equal(author,OWNER.toLowerCase(),'The canvas namespace is reserved.')
  else assert.equal(item.publisher,author,'Use your lowercase GitHub login as publisher.')
  const key=family(item)+'@'+item.version
  if(seen.has(key))assert.equal(seen.get(key),item.category)
  seen.set(key,item.category)
  const other=blob.replace(/\.(en|zh-CN)\.json$/,item.language==='en'?'.zh-CN.json':'.en.json')
  if(git('ls-tree','HEAD','--',other.slice(5)))assert.equal(parseTeam(git('cat-file','blob',other)).category,item.category)
  console.log('Valid structure',file)
}
console.log('Review the instructions, sample data, authorship and expected results manually.')
