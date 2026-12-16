import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bookmark,cloudKey,original,restore,readExport,mergeImports,listing,childThreads,cloudTree,localIndex,queueableCodeId,groupUnassigned} from '../src/cloudDirectory.ts'
const id='a0000000-0000-4000-8000-000000000001'
const id2='b0000000-0000-4000-8000-000000000002'
const base=bookmark('https://claude.ai/chat/'+id,'Main','Work')
const child=bookmark('https://claude.ai/chat/'+id2,'QA','',base)

test('Claude Code CLI links discard query parameters and ungrouped folders never override export metadata',()=>{
  const url='https://claude.ai/code/cse_01HJKLMNOPQRSTUVWXYZ'
  const row=bookmark(url+'?from=cli&m=0')
  assert.equal(original(row),url)
  assert.equal(original(bookmark('cse_01HJKLMNOPQRSTUVWXYZ')),url)
  assert.ok(queueableCodeId(row.id))
  assert.ok(!queueableCodeId('session_123'))
  assert.equal(localIndex([{id:'x',sid:row.id,provider:'claude'}]).get(cloudKey(row)).id,'x')
  const rows=readExport([{name:'conversations.json',data:[{uuid:id,name:'History',project:'Research'},{uuid:id2,name:'Report'}]}])
  assert.deepEqual(groupUnassigned(rows,'Lab').map(r=>r.project),['Research','Lab'])
  assert.equal(groupUnassigned(rows,'access_token=DEMO')[1].project,'')
})

test('allowlisted originals have no tracking, executable links or user-selected host',()=>{
  for(const prefix of ['codex/tasks','codex/cloud/tasks','remote']){
    assert.equal(original(bookmark('https://chatgpt.com/'+prefix+'/task_e_23')),'https://chatgpt.com/codex/cloud/tasks/task_e_23')
  }
  assert.equal(original(bookmark('https://claude.ai/code/session_123')),'https://claude.ai/code/session_123')
  for(const s of ['https://claude.ai@fake.example/chat/'+id,'https://claude.ai/chat/'+id+'?secret=a','file:///etc/passwd','https://evil.com/chat/'+id,'https://claude.ai/share/'+id,'https://chatgpt.com/remote/../../../abc','https://claude.ai/chat/../../'+id]){
    assert.throws(()=>bookmark(s),s)
  }
  assert.throws(()=>bookmark('https://claude.ai/code/session_abc','QA','',base))
})

test('local export keeps only metadata and explicit project and parent relationships',()=>{
  const rows=readExport([{name:'conversations.json',data:[
    {uuid:id,name:'Review',project_uuid:'p1',chat_messages:[{text:'PRIVATE'}],secret:'PRIVATE'},
    {uuid:id2,name:'Review',project_uuid:'p1',parent_conversation_uuid:id,permissions:'PRIVATE'}]},
    {name:'projects.json',data:[{uuid:'p1',name:'Sample project',docs:['PRIVATE']}]}])
  assert.equal(JSON.stringify(rows).includes('PRIVATE'),false)
  assert.equal(rows[1].project,'Sample project')
  const tree=cloudTree(rows,'Sample')
  assert.equal(tree.folders.size,1)
  assert.deepEqual(tree.children.get(cloudKey(rows[0])),[rows[1]])
  assert.equal(mergeImports(rows,[base])[0].title,'Review')
  assert.equal(mergeImports(rows,[base]).length,2)
  assert.equal(restore(JSON.stringify(rows)).length,2)
})

test('search preserves ancestors and orphans remain visible without invented parents',()=>{
  const tree=cloudTree([base,child],'QA')
  assert.equal(tree.shown.size,2)
  assert.equal(tree.children.get(cloudKey(base))[0].title,'QA')
  assert.equal([...cloudTree([child],'').folders.values()][0][0].id,id2)
  assert.throws(()=>restore(JSON.stringify([child,{...base,parent:id2}])))
  assert.throws(()=>restore(JSON.stringify([{...base,source:'managed',id:'sesn_bad'}])))
  assert.throws(()=>mergeImports([{...child,projectId:'one'}],[{...base,projectId:'two'}]))
})

test('identity requires a matching provider and ID, never a title or ambiguous local session',()=>{
  const row={provider:'claude',id:'local1',sid:id,title:'different'}
  assert.equal(localIndex([row]).get(cloudKey(base)),row)
  assert.equal(localIndex([{...row,provider:'codex'}]).get(cloudKey(base)),undefined)
  assert.equal(localIndex([row,{...row,id:'local2'}]).get(cloudKey(base)),null)
  assert.equal(localIndex([{...row,id:'managed:shadow'}]).size,0)
  assert.equal(localIndex([{...row,sid:id2,title:'Main'}]).get(cloudKey(base)),undefined)
})

test('ignore credential-like labels, exported URLs, sign-ins and fabricated reply flags',()=>{
  const [row]=readExport([{name:'tasks.json',data:{tasks:[{id:'task_123',title:'DB_PASSWORD=DEMO',environment_label:'access_token=DEMO',url:'https://fake.invalid',canSend:true,status:'idle'}]}}])
  assert.equal(row.title,'')
  assert.equal(row.project,'')
  assert.equal(row.status,'')
  assert.equal('canSend' in row,false)
  assert.equal(original(row),'https://chatgpt.com/codex/cloud/tasks/task_123')
  assert.throws(()=>listing('managed',{rows:[{id:'task_123'}],more:false}))
})

test('a managed primary has one node and nested child threads remain bound to the source',()=>{
  const [session]=listing('managed',{rows:[{id:'sesn_root',status:'idle',updated:'time'}],more:false}).rows
  const rows=[{id:'sthr_root',parent:''},{id:'sthr_child',parent:'sthr_root'},{id:'sthr_leaf',parent:'sthr_child'}]
  const kids=childThreads(session,{rows,more:false}).rows
  assert.equal(kids.length,2)
  assert.equal(kids[0].parent,'sesn_root')
  assert.equal(kids[1].parent,'sthr_child')
  const second={...session,id:'sesn_second'}
  const more=childThreads(second,{rows,more:false}).rows
  const tree=cloudTree([session,...kids,second,...more],'')
  assert.equal(tree.shown.size,6)
  assert.deepEqual(tree.children.get(cloudKey(kids[0])),[kids[1]])
  assert.deepEqual(tree.children.get(cloudKey(more[0])),[more[1]])
  assert.equal(original(kids[1]),'')
  assert.throws(()=>childThreads(session,{rows:[rows[0],{...rows[1],parent:'sthr_child'}],more:false}))
  assert.throws(()=>childThreads(session,{rows:[rows[0],rows[2]],more:false}))
  assert.throws(()=>childThreads(session,{rows:[rows[0],{...rows[1],parent:''}],more:false}))
})
