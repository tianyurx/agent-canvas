import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { shortlist } from '../scripts/check-chat.mjs'
const catalog=JSON.parse(readFileSync(new URL('../templates/workflows/catalog.json',import.meta.url)))
const templates=catalog.map(({workflow,...t})=>({...t,roles:workflow.roles.length}))
test('starter choices use three distinct catalog codes, in both languages',()=>{
  const primary={research:'research-brief',software:'super-dev',web:'web-team',product:'gstack',commerce:'shop-daily',finance:'us-stock',creative:'creative-team',news:'daily-intel',general:'research-brief'}
  for(const [topic,code] of Object.entries(primary))for(const lang of ['en','zh-CN']){
    const items=shortlist(templates,topic,lang)
    assert.equal(items.length,3)
    assert.equal(new Set(items.map(t=>t.code)).size,3)
    assert.equal(items[0].code,code)
    for(const t of items)assert.ok(t.name && t.purpose && t.inputs && Number(t.roles)>0)
  }
})
test('no fabricated or duplicate suggestions when codes are missing',()=>{
  const [first,...rest]=templates
  const group=shortlist([...rest,...rest],'research')
  assert.ok(!group.some(t=>t.code===first.code))
  assert.throws(()=>shortlist([first,first,first]))
  assert.throws(()=>shortlist(templates,'unrecognized'))
})
