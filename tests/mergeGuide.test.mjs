import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mergeGuide,canMerge} from '../src/mergeGuide.ts'

const branches=['main','feature','part','extra','__proto__','other'].map((name,i)=>({name,sha:String(i+1).repeat(40)}))
const pr=(number,h,b,patch={})=>({number,head:branches[h].name,base:branches[b].name,sha:branches[h].sha,
  baseSha:branches[b].sha,title:'Example',state:'CLEAN',review:'APPROVED',draft:false,...patch})
const view=(pulls,patch={})=>mergeGuide({branches,pulls,truncated:false,defaultBranch:'main',...patch})

test('propose one approved base first, using current PR arrows, never labels or the order of the input',()=>{
  const base=pr(9,1,0),child=pr(2,2,1),extra=pr(1,3,0)
  const items=[child,extra,base]
  for(const rows of [items,[extra,base,child]]){
    const {next,items:all}=view(rows)
    assert.equal(next.pull.number,9)
    assert.equal(next.children,1)
    assert.equal(all[2].parent,9)
    assert.equal(all[2].hold,'parent')
  }
  assert.equal(view([base,extra]).next.pull.number,1)
  assert.equal(view([child]).items[0].hold,'base')
  assert.equal(view([pr(9,1,0,{draft:true}),child]).next,undefined)
  assert.equal(view([]).next,undefined)
  assert.equal(view([pr(1,4,0)]).next.pull.head,'__proto__')
})

test('withhold suggestions on missing approval, stale tips, checks, ambiguous targets, or cycles',()=>{
  for(const [patch,hold] of [
    [{state:'DIRTY',review:'CHANGES_REQUESTED'},'conflict'],[{state:'BLOCKED'},'blocked'],
    [{state:'UNSTABLE'},'checks'],[{state:'UNKNOWN'},'unknown'],[{state:'HAS_HOOKS'},'unknown'],
    [{review:'CHANGES_REQUESTED'},'changes'],[{state:'BEHIND'},'behind'],[{draft:true},'draft'],
    [{review:'UNKNOWN'},'approval'],[{review:'REVIEW_REQUIRED'},'approval'],[{review:'FUTURE'},'approval'],
    [{sha:branches[2].sha},'stale'],[{baseSha:branches[3].sha},'stale']
  ]){
    const {next,items}=view([pr(1,1,0,patch)])
    assert.equal(next,undefined)
    assert.equal(items[0].hold,hold)
  }
  const cycle=view([pr(2,1,2),pr(1,2,1),pr(3,3,1)])
  assert.ok(cycle.items.every(i=>i.hold==='cycle'))
  assert.equal(view([pr(1,1,0),pr(2,1,2)]).next,undefined)
  assert.equal(view([pr(1,0,1),pr(2,2,0)]).next,undefined)
  const unknown=pr(1,1,0,{review:'UNKNOWN'})
  assert.equal(canMerge(unknown,branches[1],branches[0]),true)
  assert.equal(view([unknown]).next,undefined)
})

test('do not recommend from partial or malformed records even with an unrelated clean PR',()=>{
  const clean=pr(1,1,0)
  const held=[
    view([clean],{truncated:true}),view([clean],{defaultBranch:''}),view([clean],{branches:[...branches,branches[0]]}),
    view([clean,pr(1,2,0)]),view([clean,pr(2,2,3,{base:'missing'})]),view([clean,pr(2,2,3,{head:'missing'})])
  ]
  for(const plan of held)assert.ok(plan.incomplete&&!plan.next)
  for(const sha of ['','0'.repeat(40),branches[0].sha,'ab','short']){
    const head={...branches[1],sha},p={...clean,sha}
    assert.equal(canMerge(p,head,branches[0]),false)
    assert.equal(view([p],{branches:[branches[0],head]}).next,undefined)
  }
})

test('blocked stacks retain the map’s base-first order even with reversed ids',()=>{
  const list=[pr(1,3,2),pr(2,2,1),pr(3,1,0,{state:'BLOCKED'})]
  const plan=view(list)
  assert.equal(plan.next,undefined)
  assert.deepEqual(plan.items.map(r=>r.pull.number),[3,2,1])
  assert.deepEqual(plan.items.map(r=>r.parent),[undefined,3,2])
})
