import test from 'node:test'
import assert from 'node:assert/strict'
import {matchesAfter,replaceAfter} from '../src/textScan.ts'

// The patterns these replace, built from strings so that no lookbehind is in the app's own code.
const numbers=()=>new RegExp('(?<![\\d.])-?\\d[\\d,]*(?:\\.\\d+)?','g')
const directive=()=>new RegExp('(?<![:\\\\]):{1,2}cite\\{p="([^"]+)"\\}','g')
let seed=5
const rnd=()=>{seed|=0;seed=seed+0x6d2b79f5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296}
const text=bits=>Array.from({length:Math.floor(rnd()*14)},()=>bits[Math.floor(rnd()*bits.length)]).join('')

test('numbers are found exactly as the lookbehind pattern found them',()=>{
  for(const fixed of ['','5-3','1,-2','.5','a.5','1.2.3','--7','12,345.60 and -0.5','0.88','x-88'])
    assert.deepEqual([...matchesAfter(fixed,/-?\d[\d,]*(?:\.\d+)?/g,/[\d.]/)].map(m=>[m.index,m[0]]),[...fixed.matchAll(numbers())].map(m=>[m.index,m[0]]),fixed)
  for(let n=0;n<20000;n++){
    const t=text(['1','2','0',',','.','-','-',' ','a'])
    assert.deepEqual([...matchesAfter(t,/-?\d[\d,]*(?:\.\d+)?/g,/[\d.]/)].map(m=>[m.index,m[0]]),[...t.matchAll(numbers())].map(m=>[m.index,m[0]]),JSON.stringify(t))
  }
})
test('a replacement skips matches after a refused character exactly as the lookbehind pattern did',()=>{
  const swap=t=>replaceAfter(t,/:{1,2}cite\{p="([^"]+)"\}/g,/[:\\]/,([raw,p])=>p==='keep'?raw:`<${p}>`)
  const old=t=>t.replace(directive(),(raw,p)=>p==='keep'?raw:`<${p}>`)
  for(let n=0;n<20000;n++){
    const t=text([':',':','\\','cite{p="a"}','cite{p="keep"}','cite{p=":cite{p="}','x',' ','\n'])
    assert.equal(swap(t),old(t),JSON.stringify(t))
  }
})

// WebKit before macOS 13.3 cannot compile a lookbehind. The built app compiles every pattern
// through the RegExp constructor, so refusing it there stands in for that system.
test('with lookbehind refused, routing, task kinds, quoted figures and file citations still answer',async()=>{
  const Real=globalThis.RegExp
  const Old=new Proxy(Real,{
    construct(target,args){if(/\(\?<[!=]/.test(String(args[0]?.source??args[0])))throw new SyntaxError('Invalid regular expression: invalid group specifier name');return Reflect.construct(target,args)},
    apply(target,self,args){if(/\(\?<[!=]/.test(String(args[0]?.source??args[0])))throw new SyntaxError('Invalid regular expression: invalid group specifier name');return Reflect.apply(target,self,args)},
  })
  globalThis.RegExp=Old
  try{
    assert.throws(()=>new RegExp('(?<!a)b'),SyntaxError)
    const core=await import('@blockrun/router-core')
    // The library does throw here, so the two callers below are answering without it.
    assert.throws(()=>core.classifyByRules('fix the login bug',undefined,8,core.DEFAULT_ROUTING_CONFIG.scoring),SyntaxError)
    const {classifyTask}=await import('../src/taskKinds.ts')
    assert.equal(classifyTask('please fix the crash on start'),'debug')
    assert.equal(classifyTask('implement a parser for this file format'),'code')
    assert.equal(classifyTask('hello there'),'general')
    const {recommend}=await import('../src/routing.ts')
    const route=recommend('claude','rename this variable','auto',null)
    assert.equal(route.level,'standard')
    assert.equal(route.reason,'Uncertain difficulty')
    assert.equal(recommend('claude','rename this variable','complex',null).level,'complex')
    const {quotes}=await import('../src/dailyReport.ts')
    assert.ok(quotes('亏损 −12.30','-12.30'))
    assert.equal(quotes('188','88.00'),false)
    const {replyCitations}=await import('../src/replyCitations.ts')
    const found=replyCitations('See ::codex-file-citation{path="/tmp/a.txt"} and \\:codex-file-citation{path="/tmp/b.txt"}.')
    assert.ok(found)
    assert.deepEqual(JSON.stringify(found).includes('a.txt'),true)
  }finally{globalThis.RegExp=Real}
})
