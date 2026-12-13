export type ExtensionKind = 'plugin' | 'mcp' | 'skill'
export type Extension = {
  id: string; kind: ExtensionKind; host: string; name: string; source: string
  state: 'enabled' | 'disabled' | 'configured' | 'present' | 'unknown'
  fingerprint: string | null; transport: string | null; version: string | null
  parent?: string | null; nested?: boolean
}
export type ExtensionsData = {
  items: Extension[]
  sources: { id:string; host:string; label:string; status:'missing'|'ok'|'partial'|'unavailable'; count:number }[]
}
const hosts:Record<string,string> = {
  codex:'Codex', claude:'Claude Code', 'claude-desktop':'Claude Desktop', vscode:'VS Code',
  cursor:'Cursor', copilot:'GitHub Copilot', gemini:'Gemini CLI', opencode:'OpenCode',
  shared:'Shared skills',codebuddy:'CodeBuddy',trae:'Trae','trae-cn':'Trae CN',qoder:'Qoder','qoder-cn':'Qoder CN',
  qwen:'Qwen Code',kiro:'Kiro CLI',lingma:'Lingma',minimax:'MiniMax Code',windsurf:'Windsurf', antigravity:'Antigravity', openclaw:'OpenClaw', hermes:'Hermes', pi:'Pi',
}
export const hostLabel = (id:string) => hosts[id] ?? id
export const kindLabels = {plugin:'Plugins',mcp:'MCP',skill:'Skills'}
export const basename = (item:Extension) => item.kind==='plugin' ? item.name.split('@')[0] : item.name
export const groupKey = (item:Extension) => item.kind + ':' + basename(item).normalize('NFC').toLowerCase()
export const inCache = (item:Extension) => item.source==='$CODEX_HOME/plugins/cache'
export const switchable = (item:Extension) => item.host==='codex' && item.source==='$CODEX_HOME/config.toml'
  && !item.parent && (item.state==='enabled' || item.state==='disabled')
  && (item.kind==='mcp' || (item.kind==='plugin' && item.name.includes('@')))

function describe(kind:ExtensionKind, items:Extension[], hostCount:number) {
  const distinct = (key:'version'|'fingerprint'|'transport'|'name') => new Set(items.map(i=>i[key]).filter(Boolean)).size
  if(kind==='skill' && items.length>1) {
    if(distinct('fingerprint')>1) return 'Different files'
    if(items.every(i=>i.fingerprint)) return 'Matching files'
  }
  if(kind==='plugin' && distinct('name')>1) return 'Different IDs'
  if(kind==='plugin' && distinct('version')>1) return 'Multiple versions'
  if(kind==='mcp' && distinct('transport')>1) return 'Different transports'
  if(hostCount>1 || (kind==='mcp' && items.length>1)) return 'Same name'
  if(items.every(inCache)) return 'Cache only'
  return ''
}
export function groupsFor(items:Extension[]) {
  const groups = new Map<string,Extension[]>()
  for(const item of items) {
    const id=groupKey(item)
    const rows=groups.get(id)
    if(rows) rows.push(item)
    else groups.set(id,[item])
  }
  return [...groups].map(([key,rows])=>{
    const kind=rows[0].kind
    const hosts=[...new Set(rows.map(r=>r.host))]
    const flag=describe(kind,rows,hosts.length)
    return {key,name:basename(rows[0]),kind,rows,hosts,flag,
      compare:hosts.length>1 || Boolean(flag && flag!=='Cache only')}
  }).sort((a,b)=>Number(b.compare)-Number(a.compare) ||
    Number(b.flag.startsWith('Different'))-Number(a.flag.startsWith('Different')) || a.name.localeCompare(b.name))
}

export function examples():ExtensionsData {
  const items:Extension[]=[]
  const codex='$CODEX_HOME/config.toml', cache='$CODEX_HOME/plugins/cache'
  function add(host:string,kind:ExtensionKind,name:string,source:string,state:Extension['state'],extra:Partial<Extension>={}) {
    const id='ex-'+items.length
    items.push({id,kind,name,source,host,state,version:null,transport:null,fingerprint:null,...extra})
    return id
  }
  add('codex','plugin','project-tools@studio',codex,'enabled')
  const pack=add('codex','plugin','project-tools@studio',cache,'present',{version:'2.4.0'})
  add('claude','plugin','project-tools@studio','~/.claude/settings.json','enabled')
  add('codex','skill','release-notes',cache,'present',{fingerprint:'beta',parent:pack})
  add('claude','skill','release-notes','~/.claude/skills','present',{fingerprint:'alpha'})
  add('codex','mcp','issues',cache,'present',{transport:'http',parent:pack})
  add('claude','mcp','issues','~/.claude.json','configured',{transport:'stdio'})
  add('codex','mcp','design',codex,'disabled',{transport:'http'})
  add('vscode','mcp','design','~/.config/Code/User/mcp.json','configured',{transport:'http'})
  add('codex','plugin','browser-checks@studio',cache,'present',{version:'1.3.0'})
  add('shared','skill','code-review','~/.agents/skills','present',{fingerprint:'original'})
  add('gemini','skill','code-review','~/.gemini/skills','present',{fingerprint:'original'})
  add('hermes','skill','weekly-digest','~/.hermes/skills','present')
  const sources=new Map<string,ExtensionsData['sources'][number]>()
  for(const item of items) {
    const id=item.host+':'+item.source
    const source=sources.get(id)??{id,host:item.host,label:item.source,status:'ok',count:0}
    source.count++
    sources.set(id,source)
  }
  return {items,sources:[...sources.values()]}
}
