// A simulated cost service. It keeps its own list of accepted requests, as a real one would.
export function simulatedSaas(costs,{loseFirstReply=false,dropFirst=false,reply}={}){
  const jobs=new Map()
  const s={id:'sim-cost',submits:0,lookups:0,accepted:[],
    async submit(key,request){
      s.submits++
      if(dropFirst&&s.submits===1)throw Error('Connection lost before arrival')
      if(!jobs.has(key)){
        s.accepted.push({key,request:structuredClone(request)})
        jobs.set(key,{key,state:'done',reply:reply??{...request,cost:costs[request.shop],currency:'USD'}})
      }
      if(loseFirstReply&&s.submits===1)throw Error('Connection lost after arrival')
      return structuredClone(jobs.get(key))
    },
    async lookup(key){s.lookups++;return structuredClone(jobs.get(key)??null)},
  }
  return s
}
// One lock per key, like navigator.locks across windows.
export function memoryLedger(){
  const rows=new Map(),busy=new Map()
  return {
    async read(k){return rows.get(k)},
    async write(c){rows.set(c.key,structuredClone(c))},
    lock(k,work){
      const next=(busy.get(k)??Promise.resolve()).then(work,work)
      busy.set(k,next);return next
    },
  }
}
