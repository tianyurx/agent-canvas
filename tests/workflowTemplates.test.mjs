import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {chatRoles,issues,validateWorkflow} from '../src/workflowDraft.ts'
import {difference} from '../src/workflowDifference.ts'

const list=JSON.parse(readFileSync(new URL('../templates/workflows/catalog.json',import.meta.url),'utf8'))
test('every template is valid, attributed and ready to run in a chat',()=>{
  assert.equal(new Set(list.map(t=>t.code)).size,list.length)
  for(const t of list){
    assert.match(t.code,/^[a-z0-9]+(-[a-z0-9]+)*$/)
    for(const w of [t.workflow,t.zh].filter(Boolean)){
      validateWorkflow(w)
      assert.ok(w.roles.length<=chatRoles,t.code)
      assert.deepEqual(issues(w,true),[],t.code)
      assert.ok(w.inputs.some(i=>i.required),t.code+' says what it needs')
      assert.equal(w.schedule,null);assert.ok(w.roles.every(r=>!r.setup))
    }
    if(t.url.startsWith('https://canvas.playrill.app/')){
      assert.equal(t.url,'https://canvas.playrill.app/templates.html#canvas/'+t.code)
      assert.equal(t.workflow.source.license,'Apache-2.0')
      assert.ok(t.workflow.roles.every(r=>r.marks.after==='source'))
    }else if(t.url){
      assert.match(t.url,/^https:\/\/github\.com\/paperclipai\/companies\/tree\/[0-9a-f]{40}\//)
      assert.equal(t.license,'MIT');assert.match(t.licenseText,/^MIT License[\s\S]*Copyright/)
      assert.ok(t.workflow.roles.every(r=>r.marks.after==='inferred'&&r.marks.instruction==='source'))
    }
  }
})
test('a change lists added, removed and edited roles, links and settings',()=>{
  const a=structuredClone(list.find(t=>t.code==='super-dev').workflow),b=structuredClone(a)
  b.roles=b.roles.filter(r=>r.id!=='release-engineer')
  b.roles.find(r=>r.id==='code-reviewer').setup={provider:'codex',model:'',effort:'low',tools:[],memory:''}
  b.roles.push({...structuredClone(b.roles[0]),id:'new',title:'New',after:['lead-engineer']})
  const d=difference(a,b)
  assert.deepEqual(d.roles,{'code-reviewer':'changed',new:'added','release-engineer':'removed'})
  assert.deepEqual([...d.links],['lead-engineer>new'])
  assert.deepEqual(d.lost,[['code-reviewer','release-engineer']])
  assert.deepEqual(d.lines.filter(x=>x.role==='code-reviewer').map(x=>[x.field,x.before,x.after]),[['provider','','codex'],['effort','','low']])
  assert.deepEqual(difference(a,structuredClone(a)),{roles:{},lines:[],links:new Set(),lost:[]})
})

test('gallery workflow snapshots match both reviewed source languages',async()=>{
  const {galleryWorkflows}=await import('../scripts/gallery-workflows.mjs')
  const gallery=galleryWorkflows()
  assert.equal(gallery.length,10)
  for(const entry of gallery){
    assert.deepEqual(list.find(t=>t.code===entry.code),entry)
    for(const w of [entry.workflow,entry.zh]){
      const source=JSON.parse(readFileSync(new URL('../templates/teams/canvas/'+entry.code+'/v'+w.source.version+'.'+w.language+'.json',import.meta.url)))
      assert.deepEqual(w.roles.map(({id,title,kind,instruction,acceptance,after})=>({id,title,kind,instruction,acceptance,after})),source.parts)
    }
  }
})
