import test from 'node:test'
import assert from 'node:assert/strict'
import {examples,groupsFor,switchable,groupKey} from '../src/extensions.ts'

test('grouping keeps marketplaces and caches visible without inferring activation',()=>{
  const {items}=examples()
  const plugin=items.find(x=>x.kind==='plugin' && x.state==='enabled')
  const cache=items.find(x=>x.kind==='plugin' && x.version)
  const extra={...cache,id:'old',version:'1.0.0'}
  const [a]=groupsFor([plugin,cache,extra])
  assert.equal(a.rows.length,3)
  assert.equal(a.flag,'Multiple versions')
  assert.equal(a.hosts.length,1)
  assert.equal(groupsFor([cache])[0].flag,'Cache only')
  assert.equal(groupsFor([plugin,cache])[0].compare,false)
  assert.equal(groupsFor([cache,{...extra,name:'project-tools@second'}])[0].flag,'Different IDs')
  assert.equal(groupKey(plugin),'plugin:project-tools')
})
test('same names stay separate by kind and only complete file hashes establish matching skill bytes',()=>{
  const {items}=examples()
  const all=groupsFor(items)
  assert.equal(all.find(x=>x.name==='issues').flag,'Different transports')
  assert.equal(all.find(x=>x.name==='release-notes').flag,'Different files')
  const g=all.find(x=>x.name==='code-review')
  assert.equal(g.flag,'Matching files')
  const a={...g.rows[1],fingerprint:null}
  assert.equal(groupsFor([g.rows[0],a])[0].flag,'Same name')
  assert.equal(groupsFor([a,{...a,kind:'mcp'}]).length,2)
  assert.ok(items.filter(x=>x.parent).every(x=>items.find(p=>p.id===x.parent)?.kind==='plugin'))
})
test('do not offer switches for cached records, other tools, ambiguous scopes or inferred states',()=>{
  const {items}=examples()
  const switches=items.filter(switchable)
  assert.deepEqual(switches.map(s=>s.kind),['plugin','mcp'])
  const [plugin,mcp]=switches
  for(const change of [{state:'present'},{state:'unknown'},{state:'configured'},{host:'claude'},{parent:'x'},{source:'~/.codex/config.toml'},{kind:'skill'}])
    assert.equal(switchable({...mcp,...change}),false)
  assert.equal(switchable({...plugin,name:'bare'}),false)
})
