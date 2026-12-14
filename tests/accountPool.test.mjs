import test from 'node:test'
import assert from 'node:assert/strict'
import { accountKey, reviewKey, makeAccountPool } from '../src/accountPool.ts'
import { selectAccount } from '../src/accountSelection.ts'

const tick=()=>new Promise(resolve=>setImmediate(resolve))
const db=(raw=null)=>({
  raw,reviews:null,
  getItem(key){if(key===reviewKey)return this.reviews;assert.equal(key,accountKey); return this.raw},
  setItem(key,next){if(key===reviewKey){this.reviews=next;return}assert.equal(key,accountKey); this.raw=next},
})
const model={id:'gpt-5.4',default:true,efforts:['medium']}
const windowInfo={usedPercent:8,durationMins:300,resetsAt:null}
const info={models:[model],windows:[windowInfo]}
const signed={state:'signed-in',method:'account',info}
const out={state:'signed-out',method:'unknown',info:null}
const row=(pool,harness,profile='default')=>pool.read().rows.find(r=>r.harness===harness&&r.profile===profile)
const saved={harness:'codex',profile:'b'.repeat(32),label:'Work',auto:false}

test('only labels, destinations and a bound Auto choice survive a restart or a reload',async()=>{
  const store=db(), calls=[]
  const pool=makeAccountPool(store,async(kind,id)=>{calls.push([kind,id]);return {...signed,identity:'1'.repeat(64),autoBinding:'2'.repeat(64)}})
  assert.deepEqual(pool.read().rows.map(r=>[r.harness,r.profile,r.auto]),[['codex','default',true],['claude','default',true]])
  assert.equal(store.raw,null)
  const snapshots=[]
  const off=pool.subscribe(()=>snapshots.push(pool.read()))
  const added=pool.add('codex',' Work ')
  assert.match(added.profile,/^[0-9a-f]{32}$/)
  assert.equal(added.auto,false)
  assert.equal(added.label,'Work')
  assert.throws(()=>pool.allow(added,true))
  await pool.check(added)
  const checked=row(pool,'codex',added.profile)
  assert.equal(checked.state,'signed-in')
  assert.equal(selectAccount(pool.read().rows,'codex',Date.now()),undefined)
  pool.allow(checked,true)
  assert.equal(selectAccount(pool.read().rows,'codex',Date.now()).profile,added.profile)
  assert.deepEqual(calls,[['check',{harness:'codex',profile:added.profile}]])
  assert.deepEqual(JSON.parse(store.raw),[{...saved,profile:added.profile,auto:false}])
  assert.deepEqual(JSON.parse(store.reviews),[{harness:"codex",profile:added.profile,tag:"2".repeat(64)}])
  assert.ok(snapshots.length>=4)
  off()
  const last=snapshots.length
  pool.reload()
  const after=makeAccountPool(store,async()=>signed)
  const restored=row(after,'codex',added.profile)
  assert.equal(restored.auto,true)
  assert.equal(restored.state,'unknown')
  assert.equal(restored.method,'unknown')
  assert.equal(restored.at,0)
  assert.equal(restored.info,null)
  assert.equal(selectAccount(after.read().rows,'codex',Date.now()),undefined)
  after.allow(restored,false)
  pool.reload()
  assert.equal(row(pool,'codex',added.profile).auto,false)
  assert.equal(snapshots.length,last)
})

test('malformed or conflicting records never hydrate named profiles or overwrite stored data',()=>{
  const invalid=[null,{},[null],[{...saved,harness:'ollama'}],[{...saved,profile:'default'}],
    [{...saved,profile:'../work'}],[{...saved,label:'ＤＥＦＡＵＬＴ'}],[{...saved,label:' Work'}],
    [{...saved,auto:1}],[{...saved,method:'account'}],[{...saved,secret:'sensitive'}],
    [saved,{...saved,harness:'claude'}],[saved,{...saved,profile:'a'.repeat(32),label:'ＷＯＲＫ'}],
    Array.from({length:13},(_,i)=>({...saved,label:'User '+i,profile:i.toString(16).padStart(32,'0')}))]
  for(const raw of ['not-json',...invalid.map(entry=>JSON.stringify(entry))]){
    const store=db(raw), pool=makeAccountPool(store,async()=>out)
    assert.ok(pool.read().issue)
    assert.equal(pool.read().rows.length,2)
    assert.throws(()=>pool.add('codex','Client'))
    assert.equal(store.raw,raw)
    store.raw=null
    pool.reload()
    assert.equal(pool.read().issue,'')
    assert.equal(pool.add('codex','Client').auto,false)
  }
})

test('labels are distinct per provider, bounded and never used as profile IDs',()=>{
  const pool=makeAccountPool(null,async()=>out)
  for(const name of ['  ','default','Ｄｅｆａｕｌｔ','Work\u202eHome','x'.repeat(41),'sk-test','Bearer example']){
    assert.throws(()=>pool.add('codex',name))
  }
  assert.throws(()=>pool.add('other','Work'))
  const first=pool.add('codex','Work')
  assert.throws(()=>pool.add('codex','  ＷＯＲＫ '))
  assert.notEqual(first.profile,pool.add('claude','Work').profile)
  for(let i=0;i<10;i++)pool.add('claude','Office '+i)
  assert.throws(()=>pool.add('codex','Overflow'))
})

test('a stale editor refreshes before writing, storage failures cannot commit or expose diagnostics',()=>{
  const store=db()
  const first=makeAccountPool(store,async()=>out)
  const second=makeAccountPool(store,async()=>out)
  const original=first.add('claude','Studio')
  const oldRaw=store.raw
  assert.throws(()=>second.add('codex','New'))
  assert.equal(store.raw,oldRaw)
  assert.equal(row(second,'claude',original.profile).label,'Studio')
  second.forget(row(second,'claude',original.profile))
  assert.throws(()=>first.forget(original))
  assert.deepEqual(JSON.parse(store.raw),[])
  assert.equal(row(first,'claude',original.profile),undefined)
  const fault=()=>{throw Error('sensitive storage details')}
  for(const method of ['setItem','getItem']){
    const copy=db(), pool=makeAccountPool(copy,async()=>out)
    copy[method]=fault
    assert.throws(()=>pool.add('codex','Work'),error=>!error.message.includes('sensitive'))
    assert.equal(copy.raw,null)
    assert.equal(pool.read().rows.length,2)
    assert.doesNotMatch(JSON.stringify(pool.read()),/sensitive/)
  }
})

test('parallel refreshes serialize checks for a single CLI but allow Codex and Claude to run together',async()=>{
  const pending=Promise.withResolvers()
  const active=new Set(), calls=[]
  let overlap=false
  const pool=makeAccountPool(null,async(kind,{harness,profile})=>{
    if(active.has(harness))overlap=true
    active.add(harness)
    calls.push([kind,harness,profile])
    await pending.promise
    await tick()
    active.delete(harness)
    return harness==='claude'?{...signed,method:'subscription'}:signed
  })
  const a=pool.add('codex','Studio'), b=pool.add('claude','Studio')
  const first=pool.checkAll(), second=pool.checkAll()
  await tick()
  assert.deepEqual(active,new Set(['codex','claude']))
  pending.resolve()
  await Promise.all([first,second])
  assert.equal(overlap,false)
  assert.ok(pool.read().rows.every(r=>r.state==='signed-in'&&!r.busy))
  assert.ok(calls.some(c=>c[2]===a.profile))
  assert.ok(calls.some(c=>c[2]===b.profile))
  calls.length=0
  await pool.checkAll(r=>r.profile===a.profile)
  assert.deepEqual(calls,[['check','codex',a.profile]])
})

test('single checks share the bulk queue and revalidate row identity before starting',async()=>{
  const gate=Promise.withResolvers(), started=[]
  const pool=makeAccountPool(null,async(_kind,id)=>{
    started.push(id)
    await gate.promise
    return signed
  })
  const work=pool.add('codex','Work'), gone=pool.add('codex','Previous')
  const first=pool.check(row(pool,'codex'))
  const bulk=pool.checkAll(r=>r.profile===work.profile || r.harness==='claude')
  const queued=pool.check(gone)
  await tick()
  assert.deepEqual(started,[{harness:'codex',profile:'default'},{harness:'claude',profile:'default'}])
  pool.forget(gone)
  gate.resolve()
  await Promise.all([first,bulk,queued])
  assert.deepEqual(started.slice(2),[{harness:'codex',profile:work.profile}])
  const next=pool.add('codex','Secondary')
  const both=[pool.check(row(pool,'codex')),pool.check(next)]
  await Promise.all(both)
  assert.deepEqual(started.slice(-2),[{harness:'codex',profile:'default'},{harness:'codex',profile:next.profile}])
})

test('default observations ignore stale results and never overwrite a named profile',async()=>{
  const catalogs=[]
  const pool=makeAccountPool(null,async()=>signed,info=>catalogs.push(info))
  const named=pool.add('codex','personal')
  await pool.check(named)
  await pool.check(row(pool,'claude'))
  assert.equal(row(pool,'claude').info,null)
  assert.equal(catalogs.length,0)
  await pool.check(row(pool,'codex'))
  assert.deepEqual(catalogs.at(-1).models,info.models)
  const checked=row(pool,'codex')
  pool.observe('codex',out,checked.at-1)
  assert.equal(row(pool,'codex').state,'signed-in')
  pool.observe('codex',out,checked.at+1)
  assert.equal(row(pool,'codex').state,'signed-out')
  pool.invalidate('codex')
  assert.equal(catalogs.at(-1),null)
  pool.observe('codex',signed,Date.now()-60_000)
  assert.equal(row(pool,'codex').state,'unknown')
  assert.equal(row(pool,'codex',named.profile).state,'signed-in')
})

test('cancellation targets only the in-flight login and suppresses a late success',async()=>{
  const login=Promise.withResolvers(), calls=[]
  const store=db(),pool=makeAccountPool(store,async(kind,id)=>{
    calls.push([kind,id])
    return kind==='login'?login.promise:out
  })
  const a=pool.add('claude','Office'), b=pool.add('claude','Other')
  await pool.login(row(pool,'claude'))
  await pool.check(a)
  const pending=pool.login(row(pool,'claude',a.profile))
  await tick()
  const busy=row(pool,'claude',a.profile)
  assert.equal(busy.busy,'login')
  assert.throws(()=>pool.forget(busy))
  assert.throws(()=>pool.allow(busy,false))
  await pool.cancel(b)
  await pool.check(busy)
  await pool.cancel(busy)
  login.resolve(signed)
  await pending
  const after=row(pool,'claude',a.profile)
  assert.equal(after.state,'unknown')
  assert.equal(after.busy,'')
  assert.equal(after.info,null)
  assert.deepEqual(calls,['check','login','cancel'].map(kind=>[kind,{harness:'claude',profile:a.profile}]))
  pool.forget(after)
  assert.throws(()=>pool.forget(after))
  assert.throws(()=>pool.forget(row(pool,'claude')))
  assert.deepEqual(JSON.parse(store.raw).map(e=>e.profile),[b.profile])
  await pool.check(after)
  assert.equal(calls.length,3)
})

test('a stale cancel for the same profile cannot interrupt the next login',async()=>{
  const attempts=[Promise.withResolvers(),Promise.withResolvers()]
  let count=0, canceled=0
  const pool=makeAccountPool(null,async kind=>{
    if(kind==='login')return attempts[count++].promise
    if(kind==='cancel')canceled++
    return out
  })
  const {profile}=pool.add('claude','Studio')
  const current=()=>row(pool,'claude',profile)
  await pool.check(current())
  const first=pool.login(current()),old=current()
  await pool.cancel(old)
  attempts[0].resolve(out)
  await first
  await pool.check(current())
  const second=pool.login(current()),live=current()
  assert.notEqual(old,live)
  await pool.cancel(old)
  assert.equal(canceled,1)
  assert.equal(current(),live)
  attempts[1].resolve({...signed,method:'subscription',info:null})
  await second
  assert.equal(current().state,'signed-in')
})

test('a forgotten or invalidated profile cannot be revived by a late provider check',async()=>{
  const result=Promise.withResolvers(),store=db()
  const pool=makeAccountPool(store,()=>result.promise)
  const pending=pool.check(pool.add('codex','Work'))
  await tick()
  store.raw='[]'
  pool.reload()
  const next=pool.add('codex','Work')
  result.resolve(signed)
  await pending
  assert.equal(row(pool,'codex',next.profile).state,'unknown')
  assert.equal(pool.read().rows.length,3)
})

test('pending default checks and late sign-in reports cannot undo a newer invalidation',async()=>{
  const probe=Promise.withResolvers(), catalog=[]
  const pool=makeAccountPool(null,()=>probe.promise,entry=>catalog.push(entry))
  const pending=pool.check(row(pool,'codex'))
  await tick()
  pool.invalidate('codex')
  probe.resolve(signed)
  await pending
  assert.equal(row(pool,'codex').state,'unknown')
  assert.equal(row(pool,'codex').info,null)
  assert.equal(catalog.at(-1),null)
})

test('a named profile that changes authentication method drops out of Auto',async()=>{
  let result=signed
  const pool=makeAccountPool(null,async()=>result)
  const {profile}=pool.add('codex','Office')
  const current=()=>row(pool,'codex',profile)
  await pool.check(current())
  pool.allow(current(),true)
  assert.equal(selectAccount(pool.read().rows,'codex',Date.now()),current())
  result={...signed,method:'api-key'}
  await pool.check(current())
  assert.equal(current().method,'api-key')
  assert.equal(selectAccount(pool.read().rows,'codex',Date.now()),undefined)
  pool.allow(current(),false)
  assert.equal(current().auto,false)
})

test('Auto cannot be granted to API, unknown or exhausted profiles even after a successful login',async()=>{
  for(const reply of [out,{...signed,method:'api-key'},{...signed,method:'unknown'},
    {...signed,info:null},{...signed,info:{models:[model],windows:[{...windowInfo,usedPercent:100}]}}]){
    const pool=makeAccountPool(null,async()=>reply)
    const a=pool.add('codex','Studio')
    await pool.check(a)
    const checked=row(pool,'codex',a.profile)
    assert.throws(()=>pool.allow(checked,true))
    assert.equal(checked.auto,false)
  }
})

test('checks redact provider failures, unrecognized response fields and malformed snapshots',async()=>{
  const result={...signed,raw:'sensitive',info:{
    models:[{...model,extra:'sensitive'}],windows:[{...windowInfo,extra:'sensitive'}],
  }}
  const catalogs=[]
  const pool=makeAccountPool(null,async()=>result,v=>catalogs.push(v))
  await pool.check(row(pool,'codex'))
  assert.deepEqual(row(pool,'codex').info?.windows,info.windows)
  assert.doesNotMatch(JSON.stringify([pool.read(),catalogs]),/sensitive/)
  const unknown=makeAccountPool(null,async()=>({...signed,method:'sensitive provider detail',info:null}))
  await unknown.check(row(unknown,'codex'))
  assert.equal(row(unknown,'codex').method,'unknown')
  assert.doesNotMatch(JSON.stringify(unknown.read()),/sensitive/)
  for(const value of [null,{}, {state:'broken'}, {...signed,info:{models:[null],windows:[]}},Error('sensitive diagnostics')]){
    const client=makeAccountPool(null,async()=>{if(value instanceof Error)throw value;return value})
    await client.check(row(client,'codex'))
    assert.equal(row(client,'codex').info,null)
    assert.equal(row(client,'codex').busy,'')
    assert.equal(selectAccount(client.read().rows,'codex',Date.now()),undefined)
    assert.doesNotMatch(JSON.stringify(client.read()),/sensitive/)
  }
})
