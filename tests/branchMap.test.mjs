import test from 'node:test'
import assert from 'node:assert/strict'
import {branchMap, filterBranches} from '../src/branchRelations.ts'

const branch=name=>({name,sha:'0123456789abcdef0123456789abcdef01234567'})
const pr=(head,base,number=1,changes={})=>({
  number,head,base,sha:branch(head).sha,baseSha:branch(base).sha,
  title:'Merge '+head,state:'CLEAN',review:'APPROVED',draft:false,...changes
})
const map=(names,pulls,local=[])=>branchMap(names.map(branch),pulls,'main',new Set(local))
const names=rows=>rows.map(row=>row.branch.name)
const flags=(row,i=0)=>row.links[i].flags.map(f=>f.text)

test('proposed merges connect exact names in stable base-first stacks with no extra links from shared commits',()=>{
  const branches=['Topic','topic','docs','main','docs/sub','other']
  const pulls=[pr('docs','main',3),pr('Topic','docs',1),pr('other','main',2)]
  const data=map(branches,pulls,['topic'])
  assert.equal(data.outside,0)
  assert.deepEqual(data,map(branches.reverse(),pulls.reverse(),['topic']))
  assert.deepEqual(names(data.rows),['main','docs','Topic','other','docs/sub','topic'])
  assert.deepEqual(data.rows.map(r=>r.rails),[[],[true],[true,false],[false],[],[]])
  assert.deepEqual(names(data.rows.filter(r=>r.local)),['topic'])
  assert.deepEqual(names(data.rows.filter(r=>r.isDefault)),['main'])
  assert.deepEqual(names(data.rows.filter(r=>r.links.length)),['docs','Topic','other'])
})

test('cycles, self-links, multiple targets, missing bases and omitted heads remain distinguishable',()=>{
  const data=map(['main','b','__proto__','toString','alpha','orphan','solo'],[
    pr('b','main',5),pr('b','alpha',3),pr('__proto__','toString',7),pr('toString','__proto__',6),
    pr('alpha','main',2),pr('orphan','missing',1),pr('not-here','main',4),pr('solo','solo',8),
  ])
  assert.equal(data.outside,1)
  assert.equal(data.rows.length,7)
  assert.deepEqual(names(data.rows.filter(r=>r.cycle)),['__proto__','solo','toString'])
  const multiple=data.rows.find(r=>r.branch.name==='b')
  assert.deepEqual(multiple.links.map(l=>l.pull.base),['alpha','main'])
  assert.deepEqual(multiple.rails,[])
  const orphan=data.rows.find(r=>r.branch.name==='orphan')
  assert.ok(flags(orphan).includes('Base outside list'))
  assert.ok(orphan.attention)
})

test('unknown, approval and merge status are independent and stale approvals are suppressed',()=>{
  const row=map(['main','fix'],[
    pr('fix','main',1,{draft:true,state:'DIRTY',review:'CHANGES_REQUESTED'}),
    pr('fix','main',2,{state:'BLOCKED',review:'REVIEW_REQUIRED'}),
    pr('fix','main',3,{sha:'changed'}),
    pr('fix','main',4,{baseSha:'changed'}),
    pr('fix','main',5,{state:'NEW_STATUS',review:'FUTURE_DECISION'}),
    pr('fix','main',6,{state:'BEHIND'}),
  ]).rows[1]
  assert.deepEqual(flags(row),['Draft','Conflict','Changes requested'])
  assert.deepEqual(flags(row,1),['Blocked','Review required'])
  assert.deepEqual(flags(row,2),['Revision changed'])
  assert.deepEqual(flags(row,3),['Revision changed'])
  assert.deepEqual(flags(row,4),['Merge unknown','Review unknown'])
  assert.deepEqual(flags(row,5),['Behind base','Approved'])
  assert.equal(row.attention,true)
})

test('filters consider the branch, exact local state, target, commit, PR number and title',()=>{
  const data=map(['main','api','web'],[
    pr('web','main',42,{title:'Landing page',review:'REVIEW_REQUIRED'}),
    pr('api','main',15)
  ],['api'])
  const list=(f,q='')=>names(filterBranches(data.rows,f,q))
  assert.deepEqual(list('pulls','MAIN'),['web','api'])
  assert.deepEqual(list('attention'),['web'])
  assert.deepEqual(list('local'),['api'])
  assert.deepEqual(list('local','#42'),[])
  assert.deepEqual(list('all','landING '),['web'])
  assert.deepEqual(list('all','#15'),['api'])
  assert.deepEqual(list('all','01234567'),['main','web','api'])
  assert.deepEqual(list('pulls','api'),['api'])
  assert.deepEqual(list('all','none'),[])
})

test('large inventories bound the rail width and retain every branch and proposed merge',()=>{
  for(const size of [500,1100]){
    const labels=Array.from({length:size},(_,i)=>String(i))
    const data=map(['main',...labels],labels.map((name,i)=>pr(name,i?labels[i-1]:'main',i+1)))
    assert.equal(data.rows.length,size+1)
    assert.equal(data.rows.filter(r=>r.links.length===1).length,size)
    assert.ok(data.rows.every(r=>r.rails.length<=4))
    assert.equal(data.flat,size>1000)
  }
})
