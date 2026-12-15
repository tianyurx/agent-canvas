import test from 'node:test'
import assert from 'node:assert/strict'
import { contextFor, currentEndpoint, endpoint, handoffText } from '../src/handoffBrief.ts'
import { childKey } from '../src/scopePlan.ts'

const space={id:'studio',name:'Website',project:'Web',source:'conductor',branch:'dev'}
const agent={id:'root',space:'studio',sid:'one',title:'Release',provider:'codex',kind:'session',updated:10,routeRevision:'a'.repeat(64)}
const index={agents:[agent],spaces:[space],placements:new Map()}
const from=endpoint(index,'agent:root')
const user=text=>({kind:'user',text})
const reply=text=>({kind:'assistant',text})

test('quotes a single paired exchange, excluding generated instructions, tools, tracking and citation metadata',()=>{
  const file='.context/attachments/A1-x/chat-selection-2026-12-14_08-00-00.txt'
  const raw=['<system_instruction>','The user has attached these files. Read them before proceeding.',
    '- '+file+' (7 B)','</system_instruction>','','',file+' Review the page.'].join('\n')
  const events=[user('Earlier'),reply('Ready'),user(raw),{kind:'tool',text:'trace'},
    {...reply('Preview only'),report:['Done [UAC:'+'a'.repeat(32)+']','<oai-mem-citation>','<citation_entries>',
      'MEMORY.md:9-12|note=[Format check]','</citation_entries>','<rollout_ids>',
      '01234567-89ab-cdef-0123-456789abcdef','</rollout_ids>','</oai-mem-citation>'].join('\n')}]
  const context=contextFor({events},false)
  assert.equal(context.latest,'Request\nReview the page.\n\nReply\nDone')
  assert.equal(context.earlier,'Request\nEarlier\n\nReply\nReady')
  const text=handoffText(from,context.latest,'',false)
  assert.match(text,/> Reply\n> Done\n\nNext step\nBriefly acknowledge/)
  assert.doesNotMatch(text,/Earlier|trace|MEMORY|attachment|Preview/)
})

test('no stale reply for a new request, no accidental tool output or system error',()=>{
  const events=[user('Old'),reply('Previous answer'),user('New'),{kind:'system',text:'Private error',error:true}]
  assert.equal(contextFor({events},true).latest,'用户要求\nNew')
  assert.equal(contextFor({events:[reply('Report')]},true).latest,'回复\nReport')
  assert.throws(()=>contextFor({events,warning:'Partial log'},true))
  const latest=contextFor({events:[user('Start'),reply('😄'.repeat(3200)+'Finish')]},false).latest
  assert.ok(latest.length<5000&&latest.isWellFormed()&&latest.endsWith('Finish'))
  assert.ok(handoffText(from,latest,'下一步呢？',true).endsWith('下一步\n下一步呢？'))
})

test('preserves exact branch, provider and conversation identity across scans',()=>{
  assert.ok(currentEndpoint(index,from))
  for(const patch of [{sid:'two'},{routeRevision:'b'.repeat(64)},{updated:11},{provider:'claude'},{created:1}]){
    assert.equal(currentEndpoint({...index,agents:[{...agent,...patch}]},from),undefined)
  }
  assert.equal(currentEndpoint({...index,spaces:[{...space,branch:'main'}]},from),undefined)
  assert.equal(currentEndpoint({...index,agents:[agent,agent]},from),undefined)
  const child={...agent,kind:'child',parent:'other'}
  const linked={...agent,id:'managed:one',parent:child.id}
  const placement={continuation:childKey(child,space)}
  const directory={...index,agents:[child,linked],placements:new Map([[linked.id,placement]])}
  const route=endpoint(directory,'agent:root')
  assert.equal(route.chat.id,linked.id)
  assert.equal(currentEndpoint({...directory,placements:new Map()},route),undefined)
  assert.equal(currentEndpoint({...directory,agents:[child]},route),undefined)
  assert.equal(endpoint({...directory,placements:new Map([...directory.placements,['managed:two',placement]])},'agent:root'),undefined)
})
