import assert from 'node:assert/strict'
import test from 'node:test'
import { makeAccountPool, reviewKey } from '../src/accountPool.ts'
import { agentHold, manualAccount, otherAccounts, resolveAccount, sameAccount, scopeOf } from '../src/accountRoutes.ts'
import { checkPin, pinAccount, selectAccount } from '../src/accountSelection.ts'
import { approvalKey } from '../src/projectRun.ts'
import { makeRuntime } from '../src/runtime.ts'

const first='a'.repeat(64), second='b'.repeat(64), now=Date.now()
const catalog={models:[{id:'gpt-5.4',default:true,efforts:['medium']}],windows:[],at:now}
const signed={state:'signed-in',method:'subscription',identity:first,info:null}
const work={...signed,harness:'claude',profile:'1'.repeat(32),label:'Private label',at:now,auto:true,busy:'',note:''}
const harness={id:'claude',name:'Claude Code',installed:true,supported:true,model:'optional'}
const setup={harness:'claude',title:'Draft',model:'sonnet'}
const store=()=>({raw:null,reviews:null,getItem(key){return key===reviewKey?this.reviews:this.raw},
  setItem(key,value){if(key===reviewKey)this.reviews=value;else this.raw=value}})
const named=pool=>pool.read().rows.find(row=>row.profile!=='default')

test('named Auto does not outlive identity or method drift, including after failures and a storage refresh',async()=>{
  for(const [from,to] of [[first,second],[first,undefined],[undefined,first],[first,first]]){
    let result={...signed,identity:from}
    const storage=store()
    const pool=makeAccountPool(storage,async()=>{if(!result)throw Error('temporary');return result})
    await pool.login(pool.add('claude','Studio'))
    assert.equal(named(pool).identity,from)
    pool.allow(named(pool),true)
    await pool.check(named(pool))
    assert.equal(named(pool).auto,true)
    assert.doesNotMatch(storage.raw,/identity|method|[a-f0-9]{64}/)
    result=null
    await pool.check(named(pool))
    assert.equal(named(pool).state,'unknown')
    assert.equal(selectAccount(pool.read().rows,'claude',Date.now()),undefined)
    storage.raw+=' '
    pool.reload()
    result={...signed,identity:to,method:from===to?'account':'subscription'}
    await pool.check(named(pool))
    assert.equal(named(pool).identity,to)
    assert.equal(named(pool).auto,false)
    assert.equal(JSON.parse(storage.raw)[0].auto,false)
    assert.match(named(pool).note,/changed/)
    assert.equal(selectAccount(pool.read().rows,'claude',Date.now()),undefined)
    pool.allow(named(pool),true)
    assert.equal(selectAccount(pool.read().rows,'claude',Date.now()),named(pool))
    assert.match(named(pool).note,/window only/)
    const restored=makeAccountPool(storage,async()=>result)
    assert.equal(named(restored).identity,undefined)
    assert.equal(named(restored).state,'unknown')
  }
})

test('failed consent persistence leaves Auto off across subsequent probes and storage changes',async()=>{
  let result={...signed,autoBinding:'c'.repeat(64)}
  const storage=store()
  const pool=makeAccountPool(storage,async()=>result)
  await pool.check(pool.add('claude','Studio'))
  pool.allow(named(pool),true)
  storage.setItem=()=>{throw Error('storage failure')}
  result={...signed,identity:second}
  await pool.check(named(pool))
  assert.equal(named(pool).auto,false)
  assert.match(named(pool).note,/Could not save/)
  await pool.check(named(pool))
  storage.raw+=' '
  pool.reload()
  await pool.check(named(pool))
  assert.equal(named(pool).auto,false)
  assert.equal(selectAccount(pool.read().rows,'claude',Date.now()),undefined)
})

test('malformed or contradictory markers fail closed, and a stale probe cannot replace a newer login',async()=>{
  const pool=makeAccountPool(null,async()=>signed)
  const current=()=>pool.read().rows.find(r=>r.harness==='codex')
  const result={...signed,method:'account',info:{...catalog,identity:first}}
  pool.observe('codex',{...result,identity:undefined},now)
  assert.equal(current().identity,first)
  pool.observe('codex',{...result,identity:second,info:{...catalog,identity:second}},now-1)
  assert.equal(current().identity,first)
  const at=now+1000
  for(const identity of [null,{},'','raw account name','F'.repeat(64),first+'0',second]){
    pool.observe('codex',{...result,identity},at)
    assert.equal(current().identity,undefined)
    assert.equal(current().state,'unknown')
    assert.equal(current().info,null)
  }
  pool.observe('codex',result,at)
  assert.equal(current().identity,first)
  pool.invalidate('codex')
  assert.equal(current().identity,undefined)
  assert.equal(current().info,null)
})

test('default plans carry Claude status and Codex catalog identity while respecting newer manual checks',()=>{
  for(const provider of ['claude','codex']){
    const method=provider==='claude'?'subscription':'account'
    const row={...work,profile:'default',label:'Default',harness:provider,method,at:now-1000}
    const data={accounts:[row],auth:{[provider]:'signed-in'},checkedAt:now-100,methods:{[provider]:method},
      identities:provider==='claude'?{claude:second}:{}}
    const info=provider==='codex'?{...catalog,identity:second}:null
    const pick=resolveAccount(provider,data,info,now)
    assert.equal(pick.account.identity,second)
    assert.ok(!pick.summary.includes(second))
    const latest={...row,at:now,info:provider==='codex'?{...catalog,identity:first}:null}
    assert.equal(resolveAccount(provider,{...data,accounts:[latest]},info,now).account.identity,first)
  }
})

test('only the same provider and known login are treated as aliases for Continue elsewhere',()=>{
  const row={...work,profile:'default'}
  const other={...work,profile:'2'.repeat(32),identity:second}
  const anotherProvider={...row,harness:'codex'}
  const list=[row,work,other,anotherProvider]
  assert.deepEqual(otherAccounts(list,scopeOf(work),work.identity),[other,anotherProvider])
  assert.deepEqual(otherAccounts(list,scopeOf(work)),[row,other,anotherProvider])
})

test('signed-in approvals cannot inherit paid API consent, and method-only checks remain usable',()=>{
  const paid={...work,method:'api-key',identity:undefined}
  const pin=manualAccount(paid,now,'1.25',true)
  assert.equal(agentHold([paid],pin,now),'')
  assert.ok(agentHold([work],pin,now))
  assert.throws(()=>manualAccount(work,now,'1.25',true),/billing method changed/)
  assert.throws(()=>manualAccount({...paid,identity:'account'},now,'1.25',true))
  assert.throws(()=>manualAccount({...paid,identity:first},now,'1.25',true))
  assert.ok(agentHold([{...paid,identity:first}],{...pin,identity:first},now))
  assert.equal(Object.hasOwn(pin,'identity'),false)
  const legacy={...work,identity:undefined}
  assert.equal(checkPin([legacy],pinAccount(legacy),now),'')
  assert.equal(Object.hasOwn(pinAccount(legacy),'identity'),false)
})

test('a queued message cannot change login when a marker appears, disappears or changes',()=>{
  for(const [from,to] of [[first,second],[first,undefined],[undefined,first]]){
    const row={...work,identity:from},next={...work,identity:to}
    const pin=pinAccount(row)
    assert.ok(!sameAccount(pin,pinAccount(next)))
    assert.match(checkPin([next],pin,now),/changed/)
    let rows=[row]
    const calls=[]
    const runtime=makeRuntime({turn:async req=>{calls.push(req);return 'Reply'}},undefined,undefined,()=>rows)
    const id=runtime.create({...setup,account:pin},harness)
    runtime.act(id,'pause')
    runtime.act(id,'send','Keep this draft')
    rows=[next]
    runtime.act(id,'resume')
    const [runner]=runtime.read()
    assert.equal(runner.queued,1)
    assert.ok(runner.paused)
    assert.match(runner.error,/changed/)
    assert.equal(calls.length,0)
    assert.throws(()=>runtime.create({...setup,account:pin},harness),/changed/)
  }
})

test('project reuse and approval distinguish logins, and only the native binding receives the marker',async()=>{
  let rows=[work]
  const calls=[],measures=[]
  const meter={begin:()=>({}),finish:(_,sample)=>{measures.push(sample)}}
  const runtime=makeRuntime({turn:async req=>{calls.push(req);return 'Done'}},undefined,meter,()=>rows)
  const decision=row=>({
    prompt:'One approved step',account:pinAccount(row),
    route:{model:'sonnet',effort:'medium',level:'standard',reason:'Fixture'},
    record:{task:'writing',selected:'claude',preferred:'claude',reason:'primary',priority:'balanced'},
    basis:'Routing policy'
  })
  const start=(row,reuse)=>runtime.runPlanned(setup,harness,decision(row),
    reuse?'agent:project:100:b':'agent:project:100:a',reuse)
  await start(work).done
  const next={...work,identity:second}
  rows=[next]
  assert.notEqual(approvalKey({decision:decision(work)}),approvalKey({decision:decision(next)}))
  assert.throws(()=>start(next,runtime.read()[0]),/no longer matches/)
  assert.equal(calls.length,1)
  const [{account,...request}]=calls
  assert.deepEqual(account,{profile:work.profile,method:work.method,identity:first})
  assert.equal(measures.length,1)
  assert.ok(runtime.journal.read().records.length)
  const observed=JSON.stringify([request,measures,runtime.journal.read(),runtime.read()[0].detail])
  for(const privateValue of [first,work.label,work.profile])assert.ok(!observed.includes(privateValue))
})

for(const harness of ['codex','claude']){
  test(harness+' after restart accepts a rotated session marker only with the same named Auto review',async()=>{
    const current={...signed,method:harness==='codex'?'account':'subscription',
      info:harness==='codex'?catalog:null,autoBinding:'c'.repeat(64)}
    for(const scenario of ['same','changed','unavailable','signed out','API','corrupt','copied']){
      const storage=store()
      const pool=makeAccountPool(storage,async()=>current)
      await pool.check(pool.add(harness,'Team'))
      pool.allow(named(pool),true)
      assert.ok(!JSON.stringify(pool.read()).includes(current.autoBinding))
      assert.ok(!JSON.stringify([storage.reviews,storage.raw]).includes(first))
      const entry=JSON.parse(storage.reviews)[0]
      assert.deepEqual(Object.keys(entry).sort(),['harness','profile','tag'])
      assert.equal(JSON.parse(storage.raw)[0].auto,false)
      const rotated={...current,identity:second}
      if(scenario==='changed')rotated.autoBinding='d'.repeat(64)
      if(scenario==='unavailable')delete rotated.autoBinding
      if(scenario==='signed out')Object.assign(rotated,{state:'signed-out',method:'unknown',identity:undefined,autoBinding:undefined})
      if(scenario==='API')Object.assign(rotated,{method:'api-key',identity:undefined,autoBinding:undefined})
      if(scenario==='corrupt')storage.reviews='not-json'
      if(scenario==='copied')storage.reviews=JSON.stringify([{...entry,profile:'9'.repeat(32)}])
      const reboot=makeAccountPool(storage,async()=>rotated)
      const selected=()=>selectAccount(reboot.read().rows,harness,Date.now())
      assert.equal(selected(),undefined)
      await reboot.check(named(reboot))
      if(scenario==='same'){
        assert.equal(selected(),named(reboot))
        assert.equal(selected().identity,second)
        assert.ok(!JSON.stringify(pinAccount(selected())).includes(current.autoBinding))
        reboot.forget(selected())
        assert.deepEqual(JSON.parse(storage.reviews),[])
      }else{
        assert.equal(selected(),undefined)
        assert.equal(named(reboot).auto,false)
        assert.equal(named(reboot).label,'Team')
        if(scenario==='changed'){
          assert.match(named(reboot).note,/Auto turned off/)
          assert.deepEqual(JSON.parse(storage.reviews),[])
          reboot.allow(named(reboot),true)
          assert.equal(selected().identity,second)
          assert.equal(JSON.parse(storage.reviews)[0].tag,rotated.autoBinding)
        }
      }
    }
  })
}

test('old flags and method-only approvals need review after restart',async()=>{
  const storage=store()
  storage.raw=JSON.stringify([{harness:'claude',profile:work.profile,label:'Backup',auto:true}])
  const next=()=>makeAccountPool(storage,async()=>({...signed,identity:undefined}))
  const pool=next()
  assert.equal(named(pool).auto,false)
  assert.match(named(pool).note,/again/)
  await pool.check(named(pool))
  assert.equal(named(pool).auto,false)
  pool.allow(named(pool),true)
  assert.match(named(pool).note,/window only/)
  assert.equal(JSON.parse(storage.raw)[0].auto,false)
  assert.equal(named(next()).auto,false)
  assert.equal(storage.reviews,null)
})

test('failed manual revocation stays off in this window and a second window cannot race a completed revocation',async()=>{
  const current={...signed,autoBinding:'c'.repeat(64)}
  const storage=store()
  const pool=makeAccountPool(storage,async()=>current)
  await pool.check(pool.add('claude','Studio'))
  pool.allow(named(pool),true)
  const oldWrite=storage.setItem
  storage.setItem=()=>{throw Error('private detail')}
  assert.throws(()=>pool.allow(named(pool),false),/Could not save/)
  assert.equal(named(pool).auto,false)
  storage.setItem=oldWrite
  const gate=Promise.withResolvers()
  const pending=makeAccountPool(storage,()=>gate.promise)
  const wait=pending.check(named(pending))
  await new Promise(resolve=>setImmediate(resolve))
  pool.allow(named(pool),false)
  gate.resolve(current)
  await wait
  assert.equal(named(pending).auto,false)
  assert.equal(selectAccount(pending.read().rows,'claude',Date.now()),undefined)
})

test('a malformed review token is never mistaken for the session marker',async()=>{
  for(const autoBinding of [null,first,'x','a'.repeat(65),true,{}]){
    const pool=makeAccountPool(store(),async()=>({...signed,autoBinding}))
    await pool.check(pool.add('claude','Office'))
    assert.equal(named(pool).state,'unknown')
    assert.throws(()=>pool.allow(named(pool),true))
  }
})
