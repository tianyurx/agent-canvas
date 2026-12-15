// A portable text description. Only a local, explicit action may create a task.
export const kinds = ['analysis','design','code','writing','debug','review','general']
export const categories = ['engineering','research','content','commerce','operations','other']
export const maxBytes = 32768
const slug = s => typeof s === 'string' && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(s)
const line = (s,n) => typeof s === 'string' && s.length > 0 && s.length <= n && s.trim() === s &&
  !/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ud800-\udfff]/u.test(s)
const shape = (o,keys) => o && typeof o==='object' && !Array.isArray(o) &&
  Object.keys(o).length===keys.length && keys.every(k=>Object.hasOwn(o,k))
const requireField = (ok,key) => {if(!ok) throw new Error(key)}
export const family = v => v.publisher+'/'+v.name
export const pathOf = v => 'teams/'+family(v)+'/v'+v.version+'.'+v.language+'.json'
export function parseTeam(raw){
  requireField(typeof raw==='string' && new TextEncoder().encode(raw).length<=maxBytes,'32 KiB')
  let v
  try {v=JSON.parse(raw)} catch {throw new Error('JSON')}
  requireField(shape(v,['format','publisher','name','version','language','title','description','goal','category','permissions','parts']) && v.format==='canvas.team.v1','canvas.team.v1')
  requireField(Array.isArray(v.permissions) && !v.permissions.length,'permissions')
  requireField(slug(v.publisher),'publisher')
  requireField(slug(v.name),'name')
  requireField(Number.isSafeInteger(v.version) && v.version>0 && v.version<=999999,'version')
  requireField(['en','zh-CN'].includes(v.language),'language')
  requireField(categories.includes(v.category),'category')
  for (const [key,max] of [['title',64],['description',180],['goal',500]]) requireField(line(v[key],max),key)
  requireField(Array.isArray(v.parts) && v.parts.length>0 && v.parts.length<=4,'parts')
  const prev=new Set(),seen=new Set()
  v.parts.forEach((p,i)=>{
    const id='p'+(i+1)
    requireField(shape(p,['id','kind','title','instruction','acceptance','after']) && p.id===id,id)
    requireField(kinds.includes(p.kind),id+'.kind')
    requireField(Array.isArray(p.after) && p.after.length===new Set(p.after).size && p.after.every(k=>prev.has(k)),id+'.after')
    for (const [key,max] of [['title',80],['instruction',1200],['acceptance',240]]) requireField(line(p[key],max),id+'.'+key)
    const norm=p.instruction.replace(/\s+/g,' ').replace(/[.。]+$/,'').toLowerCase()
    requireField(norm && !seen.has(norm),id+'.instruction')
    seen.add(norm)
    prev.add(id)
  })
  // JSON.parse keeps only the last occurrence of a repeated key. The accepted
  // shape is flat apart from parts, so verify the raw key count outside strings.
  const keys=raw.replace(/"(?:[^"\\]|\\.)*"/g,'').split(':').length-1
  requireField(keys===Object.keys(v).length+v.parts.length*6,'duplicate key')
  return v
}

// Encode only dependencies that desktop 0.42.18 can represent in its brief.
// Keep the full JSON for all other graphs. Never approximate a dependency.
export function makeBrief(v){
  const zh=v.language==='zh-CN'
  const labels=zh?['步骤','任务目标','验收']:['Step ','Goal','Check']
  let wave=[],parents=[]
  const lines=[]
  for(const p of v.parts){
    const equal=ids=>ids.length===p.after.length && ids.every(id=>p.after.includes(id))
    let cut=''
    if(!equal(parents)){
      if(!wave.length || !equal(wave))return null
      parents=wave; wave=[]; cut=zh?'然后':'Then '
    }
    const text=[p.title,...(p.id==='p1'?[labels[1]+' · '+v.goal]:[]),p.instruction,labels[2]+' · '+p.acceptance].join(' | ')
    if(text.length>1080||text.includes('"'))return null
    lines.push(cut+labels[0]+p.id.slice(1)+' "'+text+'"')
    wave.push(p.id)
  }
  const brief=lines.join('\n')
  return brief.length<=1500?brief:null
}
