import {test} from 'node:test'
import assert from 'node:assert/strict'
import {lanes} from '../src/workflowLayout.ts'

const W=216,H=84,NODE={w:176,h:46}
// True when a drawn link crosses the box of a role other than its two ends.
// Within a column a link is horizontal: at its lane if it has one, else it ends there.
function hidden(roles,{points,bends}){
  const where=new Map(roles.map((r,i)=>[r.id,points[i]]))
  for(const r of roles)for(const id of r.after){
    const a=where.get(id),b=where.get(r.id),lane=bends[id+'>'+r.id]??[]
    for(const [other,p] of where){
      if(other===id||other===r.id||p.x<=a.x||p.x>=b.x)continue
      const bend=lane.find(l=>l.x===p.x)
      if(!bend)return `${id}>${r.id} has no lane past ${other}`
      if(Math.abs(bend.y-p.y)<NODE.h)return `${id}>${r.id} passes behind ${other}`
    }
  }
  return ''
}

test('research brief: data analysis does not appear to feed research gaps', () => {
  const roles=[{id:'p1',after:[]},{id:'p2',after:['p1']},{id:'p3',after:[]},{id:'p4',after:['p2','p3']}]
  const drawn=lanes(roles,W,H),{points}=drawn
  assert.deepEqual(points.map(p=>p.x),[0,W,0,2*W])
  assert.equal(hidden(roles,drawn),'')
  // Run order is unchanged: both starting roles stay in the first column.
  assert.ok(points[0].y<points[2].y)
  assert.deepEqual(Object.keys(drawn.bends),['p3>p4'])
})

test('a link over two columns gets its own lane', () => {
  const roles=[{id:'a',after:[]},{id:'b',after:['a']},{id:'c',after:['b']},{id:'d',after:['c','a']},{id:'e',after:[]}]
  assert.equal(hidden(roles,lanes(roles,W,H)),'')
})

test('a simple chain stays on one line', () => {
  const roles=[{id:'a',after:[]},{id:'b',after:['a']},{id:'c',after:['b']}]
  assert.deepEqual(lanes(roles,W,H),{points:[{x:0,y:0},{x:W,y:0},{x:2*W,y:0}],bends:{}})
})

// Roles in run order, as the editor passes them.
function sorted(roles){
  const done=new Set(),out=[]
  while(out.length<roles.length)for(const r of roles)if(!done.has(r.id)&&r.after.every(id=>done.has(id))){done.add(r.id);out.push(r)}
  return out
}

test('every built-in template draws without hidden links', async () => {
  const {readFileSync}=await import('node:fs')
  const catalog=JSON.parse(readFileSync(new URL('../templates/workflows/catalog.json',import.meta.url)))
  for(const t of catalog){
    const roles=sorted(t.workflow.roles.map(r=>({id:r.id,after:r.after??[]})))
    assert.equal(hidden(roles,lanes(roles,W,H)),'',t.code)
  }
  assert.equal(catalog.length,13)
})
