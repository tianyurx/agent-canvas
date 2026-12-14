import test from 'node:test'
import assert from 'node:assert/strict'
import { relatedAgents } from '../src/relatedAgents.ts'
import { indexNodes, indexLinks } from '../src/relations.ts'
import { preservePositions, CARD_HEIGHT, CARD_WIDTH } from '../src/layout.ts'

const spaces = ['home','client','docs','unrelated','output'].map(id => ({
  id, name:'Same', branch:'main', source:id==='output' ? 'artifact' : 'conductor',
}))
const nodes = indexNodes(spaces,[
  ['root','home'],['child','home','root'],['sibling','home'],['peer','client'],
  ['peer-child','client','peer'],['other','docs'],['unrelated','unrelated'],
].map(([id,space,parent=null])=>({ id, space, title:'Same', parent, kind:parent?'child':'session' })))
const link = (source,target,kind='message',at=1)=>({
  source:'agent:'+source, target:kind==='artifact'?'space:'+target:'agent:'+target, kind, at, count:1,
})
const matches = (links, kind='', handoffs=[], scope, id='root') =>
  relatedAgents('agent:'+id,nodes,indexLinks(links,nodes).direct,handoffs,kind,scope)
const ids = records => records.map(r=>r.node.agent.id)

test('only immediate evidence in either direction, with waits first and one card per distinct identity',()=>{
  const wait = link('peer','root','wait')
  const links = [
    link('root','peer','message',50),link('sibling','root','request',20),wait,link('root','other','forward',30),
    link('child','root'),link('root','child','create'),link('peer','unrelated'),link('root','missing'),link('root','root'),
  ]
  assert.deepEqual(ids(matches(links)),['peer','other','sibling'])
  assert.equal(matches(links)[0].link, wait)
  assert.deepEqual(ids(matches(links,'message')),['peer'])
  assert.deepEqual(ids(matches(links,'structure')),[])
  assert.deepEqual(ids(matches(links,'',[],new Map([['agent:sibling','space:home']]))),['sibling'])
  assert.deepEqual(ids(matches([...links,link('child','peer-child')],'',[],undefined,'child')),['peer-child'])
})

test('shared artifact requires both owners and retains its identity without a fabricated direct link',()=>{
  const source = link('root','output','artifact')
  const owner = link('peer-child','output','artifact')
  assert.deepEqual(matches([source]),[])
  assert.deepEqual(matches([source,owner],'message'),[])
  const records = matches([source,owner,link('root','child')])
  assert.deepEqual(ids(records),['peer-child'])
  assert.equal(records[0].via,'space:output')
  assert.equal(records[0].link,owner)
  assert.equal(matches([source,owner,link('root','peer-child')])[0].via,undefined)
})

test('only an actual session handoff can add a preview, drafts never count as a posted handoff',()=>{
  const record = {source:'peer',target:'root',at:10,posted:8,replied:null,token:'receipt'}
  const draft = {...record,posted:null,at:12,token:'draft'}
  assert.deepEqual(ids(matches([],'handoff',[record])),['peer'])
  assert.deepEqual(matches([],'message',[record]),[])
  assert.deepEqual(matches([],'',[draft]),[])
  assert.deepEqual(matches([],'',[{...record,source:'peer-child'}]),[])
  assert.deepEqual(matches([],'',[{...record,target:'child'}],undefined,'child'),[])
})

test('temporary cards avoid occupied rows without moving an owner after a drag',()=>{
  const origin={x:1300,y:355}
  const previous=new Map([['root',origin],['child',{x:1600,y:355}]])
  const items=['root','child','a','b','c'].map((key,i)=>({key,position:{x:0,y:0},contextFor:i>1?'root':undefined}))
  const placed=preservePositions(items,previous)
  assert.deepEqual(placed.get('root'),origin)
  assert.deepEqual(preservePositions(items,placed),placed)
  for(const [id,p] of placed) for(const [other,q] of placed) {
    if(id!==other) assert.ok(Math.abs(p.x-q.x)>=CARD_WIDTH || Math.abs(p.y-q.y)>=CARD_HEIGHT)
  }
})
