import type { Agent, Detail, TokenMeter } from './types.ts'

export const tokens=(n?:number|null)=>n!=null&&Number.isSafeInteger(n)&&n>=0?n:null
const providers=new Map([
  ['claude','Claude Code'],['codex','Codex'],['antigravity','Antigravity'],['muse','Muse Code'],
  ['copilot','Copilot CLI'],['vscode','VS Code Chat'],['ollama','Ollama']
])
export const providerName=(id:string)=>providers.get(id.toLowerCase())??(id||'Other')

// Accounts are not attributable to historical sessions. Only top-level records
// participate in the platform view. Never add child totals to a parent's total.
export function sessionRows(agents:Agent[]){
  const seen=new Map<string,Agent>()
  for(const a of agents){
    if(a.kind==='child'||a.parent||a.history||a.status==='archived')continue
    const key=JSON.stringify([a.provider.toLowerCase(),a.sid||a.id])
    const previous=seen.get(key)
    if(!previous||(tokens(previous.total)==null&&tokens(a.total)!=null))seen.set(key,a)
  }
  return [...seen.values()]
}

export function sampleIds(agents:Agent[]){
  return sessionRows(agents).filter(a=>tokens(a.total)==null&&!a.id.startsWith('managed:')&&
    ['codex','claude','antigravity'].includes(a.provider.toLowerCase()))
    .sort((a,b)=>b.updated-a.updated).slice(0,48).map(a=>a.id)
}

export function managedMeter(provider:string,detail:Detail):TokenMeter|undefined{
  const rows=detail.events.flatMap(e=>e.usage?[e.usage]:[])
  if(!rows.length)return
  const sum=(k:'input'|'output'|'cached'|'cacheWrite')=>rows.every(r=>tokens(r[k])!=null)
    ?tokens(rows.reduce((v,r)=>v+r[k]!,0)):null
  let input=sum('input')
  const cached=sum('cached')
  if(provider.toLowerCase()==='claude'&&input!=null)
    input=tokens(input+(cached??0)+(sum('cacheWrite')??0))
  return {input,output:sum('output'),cached,total:null}
}

export function usageRows(agents:Agent[],meters:ReadonlyMap<string,TokenMeter>){
  type Rollup={provider:string; sessions:number; totals:number; total:number; pages:number;input:number|null;output:number|null;cached:number|null}
  const rows=new Map<string,Rollup>()
  for(const a of sessionRows(agents)){
    const provider=providerName(a.provider)
    const row:Rollup=rows.get(provider)??{provider,sessions:0,totals:0,total:0,pages:0,input:null,output:null,cached:null}
    rows.set(provider,row)
    row.sessions++
    const m=meters.get(a.id)
    const total=tokens(a.total)??tokens(m?.total)
    if(total!=null){
      if(tokens(row.total+total)!=null){row.total+=total;row.totals++}
    }else if(m&&(tokens(m.input)!=null||tokens(m.output)!=null)){
      row.pages++
      for(const k of ['input','output','cached'] as const){
        const n=tokens(m[k])
        if(n!=null)row[k]=tokens((row[k]??0)+n)
      }
    }
  }
  return [...rows.values()].sort((a,b)=>b.total-a.total||b.pages-a.pages||a.provider.localeCompare(b.provider))
}
