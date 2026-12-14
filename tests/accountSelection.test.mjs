import test from 'node:test'
import assert from 'node:assert/strict'
import { accountHold, checkPin, pinAccount, remaining, selectAccount } from '../src/accountSelection.ts'
import { setSnapshot } from '../src/routing.ts'

const now=1_789_000_000_000
const id=n=>String(n).repeat(32)
const models=[{id:'default-model',default:true,efforts:['low','medium']},
  {id:'other-model',default:false,efforts:['high']}]
const info=(...usage)=>({at:now,models,windows:usage.map(usedPercent=>({usedPercent,resetsAt:null,durationMins:300}))})
const codex=(profile='default',usage=[70,40])=>({
  harness:'codex',profile,label:profile==='default'?'Default':'Work',auto:true,method:'account',
  state:'signed-in',busy:'',at:now,note:'',info:info(...usage),
})
const claude={...codex(),harness:'claude',method:'subscription',info:null}
const pick=(rows,profile)=>selectAccount(rows,'codex',now,profile)

test('Auto preserves the CLI default and only falls back within the requested provider and explicit grants',()=>{
  const ordinary=codex('default',[99]), named=codex(id(1),[2]), disabled={...codex(id(2),[0]),auto:false}
  assert.equal(pick([named,ordinary,disabled]),ordinary)
  const held=[claude,codex('default',[35,100]),disabled]
  assert.equal(pick(held),undefined)
  assert.equal(selectAccount(held,'claude',now),claude)
  assert.equal(pick([...held,named],'auto'),named)
  assert.equal(pick([...held,named],'default'),undefined)
  assert.equal(pick([...held,named],disabled.profile),disabled)
  assert.equal(pick([...held,named],id(8)),undefined)
  assert.equal(pick([ordinary],''),undefined)
})

test('fallback ranks by the tightest remaining window, breaks ties stably and does not mutate input',()=>{
  const low=codex(id(1),[1,99]), high=codex(id(2),[12,35]), tie=codex(id(3),[35,17])
  const unknown=codex(id(4),[])
  assert.equal(remaining(low,now),1)
  assert.equal(remaining(high,now),65)
  assert.equal(remaining(unknown,now),null)
  assert.equal(remaining(claude,now),null)
  assert.equal(remaining(codex('default',[120]),now),0)
  assert.equal(pick(Object.freeze([tie,unknown,low,high])),high)
  assert.equal(pick([high,low,unknown,tie]),high)
  assert.equal(pick([unknown]),unknown)
  assert.equal(pick([unknown,low]),low)
})

test('unavailable, ambiguous and malformed accounts are never substituted for a reviewed destination',()=>{
  const row=codex(id(1))
  const pin=pinAccount(row)
  for(const state of ['unknown','signed-out']){
    assert.equal(pick([{...row,state}]),undefined)
    assert.throws(()=>pinAccount({...row,state}))
  }
  for(const busy of ['check','login','cancel']){
    assert.ok(checkPin([{...row,busy}],pin,now))
    assert.throws(()=>pinAccount({...row,busy}))
  }
  for(const profile of ['','auto','../default',id('A'),id(2)+'0','default/1','é',null]){
    const invalid={...row,profile}
    assert.equal(pick([invalid]),undefined)
    assert.throws(()=>pinAccount(invalid))
  }
  assert.equal(pick([row,{...row,label:'Different'}]),undefined)
  assert.ok(checkPin([row,row],pin,now))
  assert.ok(checkPin([{...row,method:'subscription'}],pin,now))
  assert.ok(checkPin([{...row,label:'Renamed'}],pin,now))
  assert.ok(checkPin([{...row,profile:id(2)}],pin,now))
  assert.ok(checkPin([{...claude,profile:row.profile,label:row.label,method:row.method}],pin,now))
  assert.ok(checkPin([],pin,now))
  assert.equal(checkPin([{...row,auto:false}],pin,now),'')
  assert.deepEqual(pin,{harness:'codex',label:'Work',method:'account',profile:id(1)})
})

test('an API key never silently converts a subscription turn into billed work',()=>{
  for(const base of [codex(),claude]){
    for(const method of ['api-key','unknown','unexpected']){
      const row={...base,method}
      assert.equal(selectAccount([row],row.harness,now),undefined)
      assert.equal(selectAccount([row],row.harness,now,row.profile),undefined)
      assert.equal(remaining(row,now),null)
      assert.throws(()=>pinAccount(row))
      assert.ok(checkPin([row],pinAccount(base),now))
    }
    assert.match(accountHold({...base,method:'api-key'},now),/billing/)
  }
})

test('login and quota checks age independently, including reset boundaries and malformed windows',()=>{
  const row=codex()
  assert.equal(accountHold(row,now+299_999),'')
  assert.equal(accountHold(claude,now+299_999),'')
  for(const at of [now+1,now-300_000,0,NaN,Infinity]){
    for(const candidate of [{...row,at},{...row,info:{...row.info,at}},{...claude,at}]){
      assert.ok(accountHold(candidate,now))
      assert.equal(remaining(candidate,now),null)
    }
  }
  for(const window of [{usedPercent:90,resetsAt:now/1000},{usedPercent:2,resetsAt:NaN},
    {usedPercent:NaN,resetsAt:null},{usedPercent:-1,resetsAt:null},null]){
    const bad={...row,info:{...row.info,windows:[window]}}
    assert.ok(accountHold(bad,now))
    assert.equal(remaining(bad,now),null)
  }
  const future={...row,info:{...row.info,windows:[{usedPercent:99,resetsAt:now/1000+1}]}}
  assert.equal(remaining(future,now),1)
  assert.ok(accountHold(future,now+1000))
  assert.match(accountHold(codex('default',[50,100]),now),/limit reached/)
})

test('a pinned model and effort use this profile’s fresh catalog only',()=>{
  const row=codex(id(2)),pin=pinAccount(row)
  const route={model:'other-model',effort:'high'}
  setSnapshot(info(100))
  try{
    assert.equal(checkPin([row],pin,now,route),'')
    assert.ok(checkPin([row],pin,now,{...route,effort:'low'}))
    assert.ok(checkPin([row],pin,now,{model:'other',effort:''}))
    assert.equal(checkPin([row],pin,now,{model:'',effort:''}),'')
    setSnapshot(info(0))
    for(const bad of [null,{...info(),windows:null},{...info(),models:[null]},{...info(),models:[]},info(100)]){
      assert.ok(checkPin([{...row,info:bad}],pin,now,route))
    }
    const noDefault={...row,info:{...row.info,models:[models[1]]}}
    assert.ok(accountHold(noDefault,now))
    assert.equal(accountHold(noDefault,now,route),'')
  }finally{setSnapshot(null)}
})
