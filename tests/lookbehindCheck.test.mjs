import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {check} from '../scripts/lookbehind-check.mjs'

function found(t,scripts){
  const dir=mkdtempSync(join(tmpdir(),'lookbehind-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  scripts.forEach((text,i)=>writeFileSync(join(dir,`index-${i}.js`),text))
  return check(pathToFileURL(dir+'/'))
}
// The routing rules library as a minifier writes it. The name before the pattern is the minifier's.
const library=name=>'var a="\\\\p{L}\\\\p{N}",'+name+'=`(?<![${a}])`,b=1;'
const yaml='function f(){try{return new RegExp("(?<=x)y")}catch{return /y/}}'

test('the listed places pass whatever name the minifier chose',t=>{
  for(const name of ['zK','$K','a$','_','$','K1'])assert.deepEqual(found(t,[library(name),yaml]),[],name)
})
test('a lookbehind anywhere else fails the build',t=>{
  assert.equal(found(t,['const quote=/(?<!\\\\)"/g']).length,1)
  assert.equal(found(t,['const before=new RegExp("(?<=a)b")']).length,1)
  // The library's pattern twice means a second copy that nothing was checked against.
  assert.equal(found(t,[library('a'),library('b')]).length,1)
  assert.deepEqual(found(t,['const plain=/a(?=b)|(?:c)|(?<name>d)/']),[])
})
