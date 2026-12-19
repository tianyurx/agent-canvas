// Fails when the built app contains a lookbehind assertion outside the places listed here.
// WebKit before macOS 13.3 cannot compile one. A pattern compiled while the app loads would
// leave an empty window there, and one compiled later throws where it is used.
// Runs at the end of `npm run build`. A new entry needs a way to continue without the pattern.
import {readdirSync,readFileSync} from 'node:fs'

const allowed=[
  // @blockrun/router-core builds this pattern when a rule is first used. Both callers,
  // src/routing.ts and src/taskKinds.ts, continue without the library when it throws.
  // The name the pattern is assigned to is chosen by the minifier and may contain a dollar sign.
  {name:'router-core word boundary',times:1,test:(before,after)=>/\\p\{N\}",[\w$]+=`$/.test(before)&&after.startsWith('(?<![${')},
  // The yaml package tries the pattern and has a second one ready.
  {name:'yaml, inside its own try and catch',times:3,test:(before,after)=>/try\{[^{}]{0,120}$/.test(before)&&/^[^{}]{0,120}\}catch\{/.test(after)},
]
export function check(dir){
  const found=[],seen=new Map()
  for(const file of readdirSync(dir).filter(f=>f.endsWith('.js'))){
    const text=readFileSync(new URL(file,dir),'utf8')
    for(const m of text.matchAll(/\(\?<[!=]/g)){
      const before=text.slice(Math.max(0,m.index-160),m.index),after=text.slice(m.index,m.index+160)
      const rule=allowed.find(a=>a.test(before,after))
      if(rule)seen.set(rule.name,(seen.get(rule.name)??0)+1)
      else found.push(`${file} at ${m.index}: ${before.slice(-60)}${after.slice(0,60)}`)
    }
  }
  for(const a of allowed)if((seen.get(a.name)??0)>a.times)found.push(`${a.name}: expected at most ${a.times}, found ${seen.get(a.name)}`)
  return found
}
if(import.meta.url===new URL(process.argv[1],'file:').href){
  const found=check(new URL('../dist/assets/',import.meta.url))
  if(found.length){console.error('A lookbehind assertion would break the app on macOS before 13.3:\n'+found.join('\n'));process.exit(1)}
}
