import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createProfileStore,defaultProfile,productReport,validProfile,validReport} from '../src/profileData.ts'
const key='canvas.profile.v1'
const modelKey='canvas.insights.v1'
const off='{"enabled":false}'
const storage=()=>{
  const items=new Map()
  return {getItem:k=>items.get(k)??null,setItem:(k,s)=>items.set(k,s),items}
}
const sample={v:1,language:'zh',axis:'state',priority:'balanced',byTask:{code:'cost',debug:'speed',review:'local'}}
const report={v:1,attempts:6,replies:4,accepted:2,rework:1,fallbacks:1,assignments:4,hidden:2}

test('profile and report schemas accept only approved keys and fixed values',()=>{
  assert.ok(validProfile(defaultProfile))
  assert.ok(validProfile(sample))
  assert.ok(validReport(report))
  assert.ok(validReport({...report,assignments:1_000_000}))
  for(const extra of [null,[],undefined,new Date(),Object.create({v:1}),{},'unknown']){
    assert.equal(validProfile(extra),false)
    assert.equal(validReport(extra),false)
  }
  for(const patch of [{v:2},{language:'zh-CN'},{axis:'month'},{priority:'budget'},{prompt:'private'},
    {byTask:{debug:'unlimited'}},{byTask:{group:'local'}},{byTask:[]},{byTask:null},
    {byTask:JSON.parse('{"__proto__":"local"}')},{byTask:{constructor:'local'}},
    {byTask:{[Symbol('id')]:'cost'}},{toJSON:()=>({token:'private'})}]){
    assert.equal(validProfile({...sample,...patch}),false)
  }
  const hidden=Object.defineProperty({...sample},'other',{value:'private'})
  assert.equal(validProfile(hidden),false)
  for(const patch of [{v:2},{apiKey:'key'},{replies:8},{accepted:5},{fallbacks:7},
    {attempts:0},{hidden:1_000_001},{rework:-1},{replies:1.1},{assignments:NaN},{attempts:'6'}]){
    assert.equal(validReport({...report,...patch}),false)
  }
})

test('local defaults, task preferences, reload and snapshots preserve only fixed fields',()=>{
  const db=storage(), store=createProfileStore(db)
  assert.deepEqual(store.read(),{enabled:true,data:defaultProfile,assignments:0,hidden:0,error:''})
  assert.equal(db.items.size,0)
  const seen=[]
  const unsubscribe=store.subscribe(()=>seen.push(store.read()))
  store.update({language:'zh',axis:'state'})
  store.remember('code','cost')
  store.remember('debug','speed')
  store.remember('review','local')
  store.count('assignments')
  store.count('hidden')
  assert.equal(seen.length,6)
  assert.deepEqual(store.read().data,sample)
  assert.equal(db.items.size,1)
  assert.deepEqual(createProfileStore(db).read(),store.read())
  assert.throws(()=>{store.read().data.byTask.debug='cost'})
  const raw=db.getItem(key)
  store.update({axis:'bad',task:'private'})
  store.remember('credentials','speed')
  store.count('logs')
  store.restore({...sample,id:'private'})
  assert.equal(db.getItem(key),raw)
  unsubscribe()
  store.restore(defaultProfile)
  assert.equal(seen.length,6)
  assert.deepEqual(store.read().data,defaultProfile)
  assert.equal(store.read().assignments,1)
  store.clear()
  assert.equal(store.read().enabled,true)
  assert.equal(store.read().assignments+store.read().hidden,0)
})

test('opt-out purges counters and preferences and prevents implicit restoration or tracking',()=>{
  const db=storage(), store=createProfileStore(db)
  store.restore(sample)
  store.count('assignments')
  store.enable(false)
  assert.equal(db.getItem(key),off)
  const next=createProfileStore(db)
  next.restore(sample)
  next.remember('code','speed')
  next.update({axis:'source'})
  next.count('hidden')
  next.clear()
  assert.equal(db.getItem(key),off)
  assert.deepEqual(next.read(),{enabled:false,data:defaultProfile,assignments:0,hidden:0,error:''})
  next.enable(true)
  assert.equal(next.read().enabled,true)
  assert.deepEqual(next.read().data,defaultProfile)
})

test('inherit explicit model opt-out only until a separate preference is set',()=>{
  const db=storage()
  db.setItem(modelKey,off)
  const store=createProfileStore(db)
  assert.equal(store.read().enabled,false)
  store.count('assignments')
  assert.equal(db.getItem(key),null)
  store.enable(true)
  store.remember('review','local')
  assert.equal(createProfileStore(db).read().data.byTask.review,'local')
  assert.equal(db.getItem(modelKey),off)
  store.enable(false)
  db.setItem(modelKey,'{"enabled":true,"rows":[]}')
  assert.equal(createProfileStore(db).read().enabled,false)
})

test('stale windows cannot restore erased data or undo another window’s opt-out',()=>{
  const db=storage(), one=createProfileStore(db)
  one.restore(sample)
  const two=createProfileStore(db)
  one.clear()
  two.remember('design','local')
  assert.deepEqual(two.read().data,defaultProfile)
  one.enable(false)
  two.count('assignments')
  assert.equal(two.read().enabled,false)
  assert.equal(db.getItem(key),off)
  const empty=storage(), fresh=createProfileStore(empty)
  empty.setItem(modelKey,off)
  fresh.count('hidden')
  assert.equal(fresh.read().enabled,false)
  assert.equal(empty.getItem(key),null)
})

test('demo never touches storage, corrupt and unavailable storage fail closed',()=>{
  const broken={getItem(){throw Error('secret')},setItem(){throw Error('secret')}}
  const demo=createProfileStore(broken,true)
  demo.count('hidden')
  demo.restore(sample)
  assert.equal(demo.read().hidden,1)
  assert.deepEqual(demo.read().data,sample)
  for(const db of [null,broken,{getItem:()=>null,setItem(){}}]){
    const state=createProfileStore(db)
    state.count('hidden')
    assert.equal(state.read().enabled,false)
    assert.ok(state.read().error)
    assert.doesNotMatch(state.read().error,/secret/)
  }
  for(const raw of ['{','null','x'.repeat(2049),'{"enabled":false,"extra":1}',
    JSON.stringify({enabled:true,data:sample,assignments:0,hidden:-1})]){
    const db=storage()
    db.setItem(key,raw)
    const store=createProfileStore(db)
    assert.equal(store.read().enabled,false)
    assert.ok(store.read().error)
    store.enable(true)
    assert.equal(db.getItem(key),raw)
    store.clear()
    assert.equal(db.getItem(key),off)
  }
})

test('product feedback consists only of totals and excludes manual and local choices from fallback counts',()=>{
  const store=createProfileStore(null,true)
  store.restore(sample)
  store.count('hidden')
  store.count('assignments')
  const plans=['quota','manual','local-only','primary','catalog']
  const rows=plans.map((reason,i)=>({
    outcome:i===4?'stopped':'replied',check:['accepted','rework','accepted',null,null][i],
    title:'do not send',model:'private model',prompt:'no prompts',
    plan:{task:'code',priority:'balanced',preferred:'claude',selected:i===3?'claude':'codex',reason},
  }))
  const totals=productReport(rows,store.read())
  assert.deepEqual(totals,{v:1,attempts:5,replies:4,accepted:2,rework:1,fallbacks:2,assignments:1,hidden:1})
  assert.ok(validReport(totals))
  assert.deepEqual(productReport([],store.read()),{v:1,attempts:0,replies:0,accepted:0,rework:0,fallbacks:0,assignments:1,hidden:1})
})

test('routine default task choices leave preference sync and per-task overrides alone',()=>{
  const store=createProfileStore(storage())
  store.remember('code','balanced')
  assert.deepEqual(store.read().data.byTask,{})
  store.remember('code','speed')
  store.update({priority:'local'})
  store.remember('code','local')
  assert.deepEqual(store.read().data.byTask,{code:'speed'})
})
