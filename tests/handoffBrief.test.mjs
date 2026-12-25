import test from 'node:test'
import assert from 'node:assert/strict'
import { contextFor, currentEndpoint, endpoint, handoffText } from '../src/handoffBrief.ts'
import { childKey } from '../src/scopePlan.ts'
import { projectContext, sourceHistory } from '../src/handoffContext.ts'
import { withLocations } from '../src/handoffFiles.ts'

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
  const project=projectContext(from,{pages:[{events}],partial:false},[],[],false)
  assert.match(project.body,/Initial request · Earlier\nA · Ready/)
  assert.deepEqual(project.files,[])
  assert.doesNotMatch(project.body,/attachment|MEMORY|Preview|UAC:|trace/)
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

test('project brief includes only A and its assigned task outputs, even when citations precede the currently loaded page',async()=>{
  const a={id:'o',address:'/studio/final report.xlsx',links:[]}
  const b={id:'x',address:'/studio/other.pdf',links:[{key:'agent:not-root',kind:'output'}]}
  const task={name:'Release',goal:'Prepare the final draft',outputs:['o']}
  const read=[]
  const history=await sourceHistory('root',async(id,before,handoff)=>{
    read.push([id,before,handoff])
    return before==null?{events:[reply('Pending approval.'),user('Anything else?')],before:10,source:'codex',handoff:{root:'/studio',writes:['out/guide.pdf']}}:
      {events:[user('Plan for March'),reply('[Plan](/studio/Plan%20v1.md) :codex-file-citation{path="/studio/Q1 (2).docx" purpose="source"}'),
        user('Do not distribute.'),{kind:'tool',text:'secret tool text /tmp/a.pdf'}],source:'codex',before:null}
  },false)
  assert.deepEqual(read,[['root',null,true],['root',10,true]])
  const review=projectContext(from,history,[a,b],[task],false)
  assert.match(review.body,/Task goal · Release — Prepare the final draft[\s\S]+Initial request · Plan for March[\s\S]+Do not distribute[\s\S]+Pending approval/)
  assert.doesNotMatch(review.body,/other\.pdf|secret|codex-file|\/studio\/Plan/)
  assert.equal(review.latest,'Request\nAnything else?')
  assert.deepEqual(new Set(review.selected),new Set(['/studio/Plan v1.md','out/guide.pdf','/studio/final report.xlsx','/studio/Q1 (2).docx']))
  assert.equal(review.files[0].kind,'plan')
  assert.equal(review.files.find(f=>f.path==='out/guide.pdf').relative,true)
})

test('recognized locations stay whole and the default handoff fits with quotes, long replies and many files',()=>{
  const events=[user('最初的目标'),reply('初稿')]
  for(let i=0;i<50;i++)events.push(user('update '+i),reply('update '+i+' done'))
  events.push(user('不要发布'),reply('好的'),user('最新进展？'),reply('😄\n'.repeat(4500)+'Done'))
  const writes=['/workspace/规划.md','/workspace/成果.pdf',...Array.from({length:75},(_,i)=>'/workspace/'+i+'x'.repeat(128)+'.jpg')]
  const r=projectContext(from,{pages:[{events,handoff:{writes,root:'/workspace'}}],partial:false},[],[],true)
  const selected=r.files.filter(f=>r.selected.includes(f.path))
  const message=handoffText(from,withLocations(r.body,selected,true),'',true)
  assert.match(message,/最初的目标[\s\S]+不要发布[\s\S]+最新进展[\s\S]+Done[\s\S]+规划\.md[\s\S]+成果\.pdf/)
  assert.ok(r.shortened&&message.isWellFormed()&&message.length<8000&&selected.length<writes.length)
  assert.ok(selected.every(f=>message.includes(f.path)&&!f.path.includes('…')))
})

test('scope stays narrow and hidden files, examples, URLs and tool errors do not become automatic locations',()=>{
  const text=['`docs/规划.md`','```','[not a file](/tmp/ignored.pdf)','```','[site](https://example.com/info.pdf)'].join('\n')
  const r=projectContext(from,{pages:[{events:[user('Draft a plan'),reply(text)],handoff:{
    root:'/work',writes:['/work/.env.json','/work/docs/../ignore.md','/work/secret.txt','/work/output/report.pdf','/work/output/report.pdf']
  }}],partial:true},[],[],false)
  assert.deepEqual(r.selected,['docs/规划.md','/work/output/report.pdf'])
  assert.ok(r.partial)
})

test('bounded history indicates incomplete coverage and fails closed on source or cursor changes',async()=>{
  const page={events:[user('older')],source:'a',before:101}
  const history=await sourceHistory('root',async(_,before)=>({...page,before:(before??1000)-1}),false)
  assert.equal(history.pages.length,32)
  assert.ok(history.partial)
  await assert.rejects(sourceHistory('root',async()=>page,false),/stopped advancing/)
  await assert.rejects(sourceHistory('root',async(_,before)=>({...page,source:before?'other':'a'}),false),/changed/)
  await assert.rejects(sourceHistory('root',async()=>({...page,warning:'unreadable'}),false),/unavailable/)
})

test('older gaps are disclosed, interim plans survive, and an empty chat cannot send workspace metadata alone',async()=>{
  const history=await sourceHistory('root',async(_,before)=>before==null?
    {events:[user('Build a demo'),reply('Plan: use a read-only sample'),reply('Ready')],source:'a',before:41}:
    {events:[user('Old note')],source:'a',warning:'An oversized event was skipped',before:null},false)
  const brief=projectContext(from,history,[],[],false)
  assert.ok(brief.partial)
  assert.match(brief.body,/Earliest available request · Old note[\s\S]+read-only sample[\s\S]+Build a demo[\s\S]+Ready/)
  assert.equal(brief.latest,'Request\nBuild a demo\n\nReply\nReady')
  assert.equal(projectContext(from,{pages:[{events:[]}],partial:false},[],[],false).body,'')
})

test('a plan on the oldest page outranks hundreds of recently written files',()=>{
  const pages=Array.from({length:10},(_,i)=>({events:[user('Update '+i)],handoff:{
    writes:Array.from({length:60},(_,j)=>'/build/'+i+'-'+j+'.js')
  }}))
  pages.push({events:[user('Original idea')],handoff:{writes:['/project/design/roadmap.md']}})
  const brief=projectContext(from,{pages,partial:false},[],[],false)
  assert.equal(brief.selected[0],'/project/design/roadmap.md')
  assert.ok(brief.fileLimit)
})

test('plain file rows retain full paths with spaces, Unicode and Windows drive letters',()=>{
  const events=[user('Plan: /work/Project One/起点/规划 2.md\n“/work/Archive 1/results/Report (v2).docx”'),
    reply('C:\\Projects\\Site Map\\final.docx\n[Guide](</work/Studio A/guide.pdf>)')]
  const r=projectContext(from,{pages:[{events}],partial:false},[],[],false)
  assert.deepEqual(new Set(r.selected),new Set(['/work/Project One/起点/规划 2.md','/work/Archive 1/results/Report (v2).docx',
    'C:/Projects/Site Map/final.docx','/work/Studio A/guide.pdf']))
  assert.doesNotMatch(r.body,/\/work\/|Projects|C:|Studio A|\]\(guide/)
})

test('the line that gives a reason or a dead end is quoted from a long reply, next to the decision',()=>{
  const filler='Routine detail about the page. '.repeat(20)
  const long=[filler.repeat(12),'Decided: keep one SQLite file.',filler,'A server was ruled out because it needs an operator.',filler].join('\n')
  const events=[user('Start'),reply(long),...Array.from({length:12},(_,n)=>reply(n+' '+filler)),user('Go on'),reply('Done')]
  const {body}=projectContext(from,{pages:[{events}],partial:false},[],[],false)
  assert.match(body,/A · Decided: keep one SQLite file\. A server was ruled out because it needs an operator\./)
})

test('space the latest exchange does not need keeps whole messages, within the same limit',()=>{
  const rule='We tried the largest remainder first.\n'+'The bank returned the file. '.repeat(12)+'\nSo the last line takes the whole rest, also for refunds.'
  const events=[user('Split the invoice'),reply(rule),user('Go on'),reply('Done')]
  const brief=extra=>projectContext(from,{pages:[{events:[...events.slice(0,2),...extra,...events.slice(2)]}],partial:false},[],[],false)
  const many=Array.from({length:40},(_,n)=>reply(n+' Routine detail about the page. '.repeat(12)))
  const crowded=brief(many)
  assert.ok(crowded.shortened)
  assert.match(crowded.body,/also for refunds\./)
  for(const last of ['Done','Long answer. '.repeat(600)]){
    events[3]=reply(last)
    assert.ok(handoffText(from,brief(many).body,'Continue',false).length<=8000)
  }
})
