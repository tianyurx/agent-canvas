// Positions roles in run-order columns so that no link passes behind another role.
// A link that skips columns reserves a free lane in every column it crosses,
// the way layered graph drawing inserts placeholder nodes, and is drawn through it.
export type Lane={id:string;after:string[]}
export type Point={x:number;y:number}

export type Drawing={points:Point[];bends:Record<string,Point[]>}

export function lanes(roles:Lane[],columnStep:number,rowStep:number):Drawing{
  const column=new Map<string,number>()
  for(const r of roles)column.set(r.id,Math.max(0,...r.after.map(id=>(column.get(id)??0)+1)))
  // Each column lists roles and placeholders. A placeholder is the link it carries.
  type Slot={role?:string;link?:string;from:string[]}
  const width=Math.max(0,...column.values())+1
  const slots:Slot[][]=Array.from({length:width},()=>[])
  for(const r of roles)slots[column.get(r.id)!].push({role:r.id,from:[]})
  for(const r of roles)for(const id of r.after){
    const a=column.get(id)!,b=column.get(r.id)!
    for(let c=a+1;c<b;c++)slots[c].push({link:id+'>'+r.id,from:[]})
  }
  // What each slot hangs from in the previous column, to order it by its parents.
  const key=(s:Slot)=>s.role??s.link!
  for(const r of roles){
    const own=slots[column.get(r.id)!].find(s=>s.role===r.id)!
    own.from=r.after.map(id=>{
      const a=column.get(id)!,b=column.get(r.id)!
      return a+1<b?id+'>'+r.id:id
    })
  }
  for(let c=1;c<width;c++)for(const s of slots[c])if(s.link){
    const id=s.link.slice(0,s.link.indexOf('>'))
    s.from=[column.get(id)===c-1?id:s.link]
  }
  // Rows are counted from the middle of each column, as they are drawn.
  const place=new Map<string,number>()
  const settle=(col:Slot[])=>col.forEach((s,i)=>place.set(key(s),i-(col.length-1)/2))
  settle(slots[0])
  for(let c=1;c<width;c++){
    const centre=(s:Slot)=>{
      const seen=s.from.map(k=>place.get(k)).filter((n):n is number=>n!==undefined)
      return seen.length?seen.reduce((a,b)=>a+b,0)/seen.length:0
    }
    // Stable: equal centres keep the order roles were written in.
    slots[c]=slots[c].map((s,i)=>({s,i,at:centre(s)})).sort((p,q)=>p.at-q.at||p.i-q.i).map(o=>o.s)
    settle(slots[c])
  }
  const bends:Record<string,Point[]>={}
  for(let c=1;c<width;c++)for(const s of slots[c])if(s.link)(bends[s.link]??=[]).push({x:c*columnStep,y:place.get(s.link)!*rowStep})
  return {points:roles.map(r=>({x:column.get(r.id)!*columnStep,y:place.get(r.id)!*rowStep})),bends}
}
