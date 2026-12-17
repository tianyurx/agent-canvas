import test from 'node:test'
import assert from 'node:assert/strict'
import { catalog } from '../templates/check.mjs'
import { parseTeam,makeBrief,pathOf } from '../templates/tools/team.mjs'

const rows=catalog(),item=rows.find(row=>row.publisher==='canvas'&&row.name==='equity-lab'&&row.language==='en')
const amend=change=>{
  const copy=structuredClone(item)
  change(copy)
  return JSON.stringify(copy)
}

test('each published starter has matching locales and a usable project brief',()=>{
  for(const name of ['opening-review','google-equity','equity-lab','feedback-triage','dual-review','opus-astra','pricing-study','release-check','short-video','store-listing']){
    const pair=rows.filter(v=>v.publisher==='canvas'&&v.name===name&&v.version===1)
    assert.deepEqual(pair.map(v=>v.language).sort(),['en','zh-CN'])
    assert.deepEqual(pair[0].parts.map(p=>p.after),pair[1].parts.map(p=>p.after))
    for(const v of pair)assert.ok(makeBrief(v)?.length)
  }
  assert.equal(pathOf(item),'teams/canvas/equity-lab/v1.en.json')
})
test('the checkout brief keeps three independent reviews and grants no model access',()=>{
  for(const row of rows.filter(v=>v.publisher==='canvas'&&v.name==='opus-astra'&&v.version===1)){
    assert.deepEqual(row.parts.map(p=>p.after),[[],['p1'],['p1'],['p1']])
    assert.deepEqual(row.permissions,[])
    for(const p of row.parts)assert.ok(makeBrief(row).includes(p.acceptance))
    assert.equal(row.parts.filter(p=>p.title.startsWith('Astra')).length,3)
  }
})

test('an author can start with a single role and no permissions',()=>{
  const v=parseTeam(amend(v=>{v.publisher='new-author';v.parts.length=1}))
  assert.ok(makeBrief(v).includes(v.parts[0].acceptance))
  assert.deepEqual(v.permissions,[])
})
test('reject malformed, ambiguous and oversized template data',()=>{
  for(const malicious of [
    v=>v.format='other',v=>v.name='../team',v=>v.publisher='a/b',v=>v.version=0,
    v=>v.permissions.push('send'),v=>v.provider='codex',v=>v.schedule='today',
    v=>v.parts[1].target='existing',v=>v.parts[1].after=['p1','p1'],v=>v.parts[1].id='p1',
    v=>v.parts[0].after=['p4'],v=>v.parts[1].after=['p2'],v=>v.parts[1].after=['unknown'],
    v=>v.parts[2].instruction=v.parts[0].instruction,v=>v.parts.push(v.parts[0]),v=>v.parts=[],
    v=>v.title='hidden\u202e',v=>v.goal='next\nline',v=>v.parts[0].acceptance=''
  ])assert.throws(()=>parseTeam(amend(malicious)))
  for(const raw of ['{}','null','[]','{"x":',' '.repeat(32769)])assert.throws(()=>parseTeam(raw))
})
test('a lossy brief is withheld while the full JSON stays portable',()=>{
  for(const change of [v=>v.parts[3].after=['p2'],v=>v.goal='"quoted"',v=>v.parts[0].instruction='x'.repeat(1100)]){
    assert.equal(makeBrief(parseTeam(amend(change))),null)
  }
})

test('refuse repeated keys, including escaped spellings, without confusing colons in strings',()=>{
  const raw=amend(v=>v.description='Example "time: 10:00" with a slash \\ and colon:')
  assert.equal(parseTeam(raw).version,1)
  assert.throws(()=>parseTeam(raw.replace('{"format"', '{"permissions":["run"],"format"')),/duplicate key/)
  assert.throws(()=>parseTeam(raw.replace('"id":"p1"', '"\\u0069d":"p2","id":"p1"')),/duplicate key/)
})

test('the independent reviewer waits for one result without gaining authority',()=>{
  const pair=rows.filter(row=>row.publisher==='canvas'&&row.name==='dual-review'&&row.version===1)
  assert.equal(pair.length,2)
  for(const item of pair){
    assert.deepEqual(item.parts.map(p=>p.after),[[],['p1']])
    assert.equal(item.parts[1].kind,'review')
    assert.deepEqual(item.permissions,[])
    const brief=makeBrief(item)
    assert(brief.includes(item.parts[1].acceptance))
    assert(brief.includes(item.goal))
  }
})
