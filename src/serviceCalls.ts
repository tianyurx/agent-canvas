import {cents,realDate,type CostNeed,type Gap} from './dailyReport.ts'

// Extension point for outside services that answer one narrow question. Only simulated
// services use it today. Canvas sends the approved fields and accepts one exact answer shape.
export const costFields=['shop','date','sku'] as const
export type CostRequest={shop:string;date:string;sku:string}
export type Receipt={key:string;state:'done'|'pending'|'refused';reply?:unknown}
export type CostService={
  id:string
  submit(key:string,request:CostRequest):Promise<Receipt>
  lookup(key:string):Promise<Receipt|null>
}
export type Grant={service:string;shop:string;revoked:boolean}
export type Call={key:string;service:string;shop:string;state:'sent'|'done'|'refused';cost:number|null;currency:string}
export type Ledger={read(key:string):Promise<Call|undefined>;write(call:Call):Promise<void>;lock<T>(key:string,work:()=>Promise<T>):Promise<T>}

const gap=(detail:string):Gap=>({code:'cost-service',detail})
// One question has one key, whichever window, executor or retry asks it.
export const callKey=(workflow:string,service:string,n:CostRequest)=>['cost',workflow,service,n.shop,n.date,n.sku].map(encodeURIComponent).join(':')

function answer(reply:unknown,n:CostNeed):{cost:number;currency:string}|Gap{
  const r=reply as Record<string,unknown>
  // Extra text, such as a request for the full order table, is never passed on.
  if(!r||typeof r!=='object'||Object.keys(r).sort().join()!=='cost,currency,date,shop,sku'||typeof r.cost!=='string'||typeof r.currency!=='string')
    return gap('unexpected reply')
  if(r.shop!==n.shop||r.sku!==n.sku)return gap('answered for another item')
  if(typeof r.date!=='string'||!realDate(r.date))return gap('unexpected reply')
  if(r.date!==n.date)return {code:'cost-date',detail:r.date}
  if(!/^[A-Z]{3}$/.test(r.currency))return gap('unexpected reply')
  if(r.currency!==n.currency)return {code:'cost-currency',detail:r.currency}
  const cost=cents(r.cost)
  return cost===null?gap('unexpected reply'):{cost,currency:r.currency}
}
export async function askCost(ledger:Ledger,service:CostService,grant:()=>Grant|undefined,workflow:string,n:CostNeed):Promise<{cost:number;from:string}|Gap>{
  const request:CostRequest={shop:n.shop,date:n.date,sku:n.sku},key=callKey(workflow,service.id,request)
  return ledger.lock(key,async()=>{
    const g=grant()
    if(!g||g.revoked||g.service!==service.id||g.shop!==n.shop)return gap('not authorized')
    const base={key,service:service.id,shop:n.shop}
    const before=await ledger.read(key)
    if(before?.state==='done'&&before.cost!==null&&before.currency===n.currency)return {cost:before.cost,from:service.id}
    let receipt:Receipt|null=null
    try{
      // A lost reply may still have been accepted. Ask about it before sending again.
      if(before)receipt=await service.lookup(key)
      if(!receipt){
        await ledger.write({...base,state:'sent',cost:null,currency:''})
        receipt=await service.submit(key,request)
      }
    }catch{return gap('no reply yet')}
    if(receipt.key!==key)return gap('unexpected reply')
    if(receipt.state==='pending')return gap('no reply yet')
    const found=receipt.state==='done'?answer(receipt.reply,n):gap('declined')
    // Access can end while a call is open. A late answer is then not used.
    const still=grant()
    if(!still||still.revoked||still.shop!==n.shop)return gap('not authorized')
    if('cost' in found){
      await ledger.write({...base,state:'done',...found})
      return {cost:found.cost,from:service.id}
    }
    await ledger.write({...base,state:'refused',cost:null,currency:''})
    return found
  })
}
