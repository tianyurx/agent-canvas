// Stand-ins for a lookbehind assertion. WebKit before macOS 13.3 cannot compile one, and a
// pattern compiled while the app loads would stop the whole window from opening there.
// Each match of `pattern` (a global pattern) counts only when the character before it does
// not match `refuse`. A refused match is retried one character later, as the engine would.
export function* matchesAfter(text:string,pattern:RegExp,refuse:RegExp):Generator<RegExpExecArray>{
  pattern.lastIndex=0
  for(let m:RegExpExecArray|null;(m=pattern.exec(text));){
    if(m.index>0&&refuse.test(text[m.index-1])){pattern.lastIndex=m.index+1;continue}
    if(!m[0].length)pattern.lastIndex=m.index+1
    yield m
  }
}
export function replaceAfter(text:string,pattern:RegExp,refuse:RegExp,replace:(match:RegExpExecArray)=>string){
  let out='',end=0
  for(const m of matchesAfter(text,pattern,refuse)){
    out+=text.slice(end,m.index)+replace(m)
    end=m.index+m[0].length
  }
  return out+text.slice(end)
}
