import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {builtIns,readDocument,readTeamFile,readImports,updateImports,exportDocument,editable,
  officialIds,documentText,pathOf,maxBytes} from '../src/teamDocument.ts'
import {sampleTeam} from '../src/agentTeam.ts'
import {parseTeam} from '../templates/tools/team.mjs'

const files={}
for(const language of ['en','zh-CN'])for(const id of officialIds){
  const key='../templates/teams/canvas/'+id+'/v1.'+language+'.json'
  files[key]=readFileSync(new URL(key,import.meta.url),'utf8')
}
const examples=builtIns(files,'en')
const first=examples[0]
const json=doc=>JSON.stringify(doc)
const custom={publisher:'work-shop',name:'team_42',version:1,category:'research',goal:'Example',description:'Team',language:'en'}
for(const language of ['en','zh-CN'])test('shipped files and reviewed copies match the shared format · '+language,async()=>{
  const docs=builtIns(files,language)
  assert.equal(docs.length,10)
  const other=builtIns(files,language==='en'?'zh-CN':'en')
  for(const [i,d] of docs.entries()){
    assert.equal(d.language,language)
    assert.equal(d.category,other[i].category)
    assert.equal(d.publisher,'canvas')
    assert.equal(documentText(d),files['../templates/'+pathOf(d)])
    assert.deepEqual(await readTeamFile(new File([documentText(d)],'example.json')),d)
    const t=editable(d)
    assert.deepEqual(t.targets,d.parts.map(()=>null))
    assert.equal(t.priority,null)
    assert.equal(t.reviewSharing,true)
    assert.deepEqual(t.parts,d.parts)
    assert.equal(t.positions.length,d.parts.length)
    const out=exportDocument(t,{...custom,language,description:d.description,goal:d.goal})
    assert.deepEqual(parseTeam(documentText(out)),out)
    assert.deepEqual(readDocument(documentText(out)),out)
    assert.deepEqual(out.parts,d.parts)
    assert.equal(out.language,language)
  }
  const wrong={...files,['../templates/'+pathOf(docs[0])]:json(docs[1])}
  assert.throws(()=>builtIns(wrong,language))
})

test('no imported authority, invalid graphs, duplicate keys, unsafe characters or overlong fields',()=>{
  const invalid=patch=>assert.throws(()=>readDocument(json({...first,...patch})))
  for(const key of ['positions','schedule','account','approvals','targets','priority','model','reviewSharing',
      'history','files','conversation','prompt','__proto__','constructor','builtIn'])invalid({[key]:null})
  for(const permissions of [undefined,{},['network'],false])invalid({permissions})
  for(const publisher of ['../foo','x\n','-bot','B','a'.repeat(33)])invalid({publisher})
  for(const version of [0,1.1,1000000,'1'])invalid({version})
  invalid({language:'zh'})
  invalid({category:'finance'})
  invalid({format:'canvas.playbook.v1'})
  for(const goal of [' test','\n','a\nb','unsafe\u202e','mis\u2067','\ud800','\u0000','x'.repeat(501)])invalid({goal})
  const [p1,p2]=first.parts
  for(const patch of [{model:'another'},{after:['p1','p1']},{after:['p2']},{after:['p4']},{after:['p0']},{id:'p3'},
    {kind:'shell'},{instruction:p1.instruction.toUpperCase()+'。'},{instruction:'...'},{title:'x'.repeat(81)}]){
    invalid({parts:[p1,{...p2,...patch}]})
  }
  invalid({parts:[]})
  const raw=json(first)
  for(const duplicate of ['"permissions":["schedule"],','"\\u0070ermissions":["send"],','"publisher":"fake",']){
    assert.throws(()=>readDocument('{'+duplicate+raw.slice(1)),/duplicate key/i)
  }
  assert.throws(()=>readDocument(raw.replace('"p1",','"p9","id":"p1",')),/duplicate key/i)
  const quoted={...first,goal:'Input "keys": {"permissions":["x"]} <b>text</b>'}
  assert.deepEqual(readDocument(json(quoted)),quoted)
})

test('check bytes before reading, malformed UTF-8 fails closed, compact documents remain portable',async()=>{
  const raw=json(first)
  const exact=raw+' '.repeat(maxBytes-Buffer.byteLength(raw))
  assert.deepEqual(readDocument(exact),first)
  assert.throws(()=>readDocument(exact+' '),/32 KiB/)
  assert.throws(()=>readDocument(exact.slice(0,-1)+'一'),/32 KiB/)
  let reads=0
  await assert.rejects(readTeamFile({size:maxBytes+1,arrayBuffer(){reads++}}))
  assert.equal(reads,0)
  await assert.rejects(readTeamFile(new File([Uint8Array.of(0xff,0xfe)],'bad.json')))
  await assert.rejects(readTeamFile(new File(['<html>'],'bad.json')))
})

test('import identity includes publisher, ID, language and version, no implicit updates or stale removal',()=>{
  const variants=[first,{...first,version:2},{...first,publisher:'other'},builtIns(files,'zh-CN')[0]]
  let list
  for(const doc of variants)list=updateImports(list,doc)
  assert.deepEqual(readImports(list),variants.slice().reverse())
  assert.throws(()=>updateImports([json(first)],{...variants[3],category:'content'}),/Category mismatch/)
  const replaced={...first,goal:'Changed'}
  assert.throws(()=>updateImports(list,replaced,false))
  assert.throws(()=>updateImports(list,replaced,true))
  assert.throws(()=>readImports([...list,list[0]]))
  assert.throws(()=>readImports([...list,'broken']))
  const full=Array.from({length:40},(_,i)=>json({...first,version:i+2}))
  assert.throws(()=>updateImports(full,first))
  assert.equal(readImports(updateImports(list,first,true)).length,3)
  assert.equal(readImports(list).length,4)
})

test('export whitelists reviewed text and preserves dependencies after removing or reordering roles',()=>{
  const t=sampleTeam(true)
  const [lead,,writer,review]=t.parts
  lead.instruction+='。\n第二行'
  t.parts=[lead,writer,{...review,after:[writer.id]}]
  t.positions=t.positions.slice(0,3)
  t.priority='local'
  t.targets=[null,{provider:'codex',model:'private-pin',effort:'high'},null]
  t.reviewSharing=false
  const out=exportDocument(t,{...custom,language:'zh-CN',account:'extra',target:'secret'})
  assert.deepEqual(out.parts.map(p=>[p.id,p.after]),[['p1',[]],['p2',['p1']],['p3',['p2']]])
  assert.match(out.parts[0].instruction,/。 第二行$/)
  assert.doesNotMatch(json(out),/private-pin|extra|secret|positions|priority|reviewSharing|effort|target/)
  assert.throws(()=>exportDocument(t,{...custom,publisher:'canvas'}))
  assert.throws(()=>exportDocument(t,{...custom,category:'trading'}))
  assert.deepEqual(out.permissions,[])
  assert.equal(editable(out).reviewSharing,true)
})

for(const lang of ['en','zh-CN'])test('recompute the GOOGL case from role inputs · '+lang,()=>{
  const doc=builtIns(files,lang)[0]
  const [lead,growth,valuation,editor]=doc.parts
  assert.equal(doc.name,'google-equity')
  assert.match(doc.goal,/GOOGL.*2025.*10-K/)
  assert.deepEqual(doc.parts.map(p=>p.after),[[],['p1'],['p1'],['p2','p3']])
  const pairs=p=>p.instruction.match(/\d{2,3},\d{3}/g).map(v=>Number(v.replace(',','')))
  const [sales,now,op,opNow,capex,capexNow]=pairs(lead)
  const [,,search,searchNow,cloud,cloudNow]=pairs(growth)
  assert.deepEqual(pairs(growth),[sales,now,198084,224532,43229,58705])
  assert.deepEqual(pairs(lead),[350018,402836,125299,164713,52535,91447])
  // English says "subtract capex from cash flow", Chinese lists cash flow first.
  assert.deepEqual(pairs(valuation),lang==='en'?[capex,capexNow,op,opNow,sales,now]:[op,opNow,capex,capexNow,sales,now])
  const pct=(a,b)=>Number(((b/a-1)*100).toFixed(1))
  assert.deepEqual([pct(sales,now),pct(search,searchNow),pct(cloud,cloudNow)],[15.1,13.4,35.8])
  assert.deepEqual([searchNow-search,cloudNow-cloud,opNow-op,capexNow-capex],[26448,15476,39414,38912])
  const fcf=op-capex,fcfNow=opNow-capexNow
  assert.deepEqual([fcf,fcfNow,pct(fcf,fcfNow)],[72764,73266,0.7])
  assert.match(valuation.instruction,/10\.81.*20.*25.*30/)
  assert.deepEqual([20,25,30].map(x=>(10.81*x).toFixed(2)),['216.20','270.25','324.30'])
  assert.match(editor.instruction,/GOOGL/)
  assert.doesNotMatch(documentText(doc),/324\.30|270\.25|216\.20|73,266|72,764|0\.7%|35\.8%/)
})
