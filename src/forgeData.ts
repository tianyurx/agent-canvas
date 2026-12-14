import { invoke } from '@tauri-apps/api/core'
import type { Account, Branch, Host, Intent, Inventory, Local, Pull, Receipt, Repository, Target, Ticket } from './forgeTypes.ts'
import {newIdentifier} from './identifier.ts'
import type {Ref} from './workbenches.ts'

export const providers:Record<Host,string>={'github.com':'GitHub','gitlab.com':'GitLab','gitee.com':'Gitee','bitbucket.org':'Bitbucket'}
export function sourceFor(ref:Ref,label?:string){
  const kind=ref.repository.split(':')[0]
  const host=(Object.keys(providers) as Host[]).find(h=>h.startsWith(kind+'.'))
  const repo=ref.origin?.split('/').slice(1).join('/')||label
  return host&&repo?{host,repo,branch:ref.branch}:undefined
}
export function reviewURL(t:Target,pr?:Pull){
  const root='https://'+t.host+'/'+t.repo
  if(t.host==='github.com')return root+(pr?'/pull/'+pr.number:'/pulls')
  return root+({'gitlab.com':'/-/merge_requests','gitee.com':'/pulls','bitbucket.org':'/pull-requests'}[t.host])
}
export const titles={checkout:'Check out branch',push:'Push commits',create:'Create pull request',merge:'Merge pull request',agent:'Start GitHub agent'}
export const warnings={
  checkout:'Download this revision to a new private folder. Review the files before running code. Existing folders are left untouched.',
  push:'Publish committed changes from this checkout. Uncommitted edits stay local. Only fast-forward updates to the reviewed branch are allowed.',
  create:'Create an open pull request on GitHub. This can notify reviewers and trigger workflows.',
  merge:'Merge this exact head into the base branch with a merge commit. GitHub can advance the base during the request. Verify the receipt.',
  agent:'Send this brief to GitHub Copilot. It may use paid credits, edit code and open a pull request. The agent uses the latest base branch when it starts.',
}
export function sameIntent(a:Intent,b:Intent){
  // Native serialization includes nulls for absent optional fields.
  const branch=(v?:Branch)=>v?[v.name,v.sha]:null
  const values=(i:Intent)=>[i.action,i.target.host,i.target.repo,i.target.account,branch(i.branch),branch(i.base),
    i.pr&&[i.pr.number,i.pr.head,i.pr.sha,i.pr.base,i.pr.baseSha,i.pr.title,i.pr.review,i.pr.draft,i.pr.state],i.message,i.localSha]
  return JSON.stringify(values(a))===JSON.stringify(values(b))
}
export type Activity={number:number;id:string;state:string}
export interface Forge {
  activity(target:Target):Promise<Activity[]>
  reveal(target:Target,branch:string):Promise<void>
  accounts():Promise<Account[]>
  repos(account:string,page:number):Promise<Repository[]>
  read(target:Target):Promise<Inventory>
  local(target:Target,branch:string):Promise<Local|null>
  preview(intent:Intent):Promise<Ticket>
  apply(id:string):Promise<Receipt>
  cancel(id:string):Promise<void>
  open(address:string):Promise<void>
}
export const nativeForge:Forge={
  activity:target=>invoke('forge_activity',{target}),
  reveal:(target,branch)=>invoke('forge_reveal',{target,branch}),
  accounts:()=>invoke('forge_accounts'),
  repos:(account,page)=>invoke('forge_repos',{account,page}),
  read:target=>invoke('forge_read',{target}),
  local:(target,branch)=>invoke('forge_local',{target,branch}),
  preview:intent=>invoke('forge_preview',{intent}),
  apply:id=>invoke('forge_apply',{id}),
  cancel:id=>invoke('forge_cancel',{id}),
  open:address=>invoke('open_artifact',{address}),
}
export const exampleTarget:Target={host:'github.com',repo:'studio/relay',account:'alex'}
export function simulatedForge():Forge{
  const copies=new Map<string,Local>()
  const listings=new Map<string,Inventory>()
  const key=(t:Target,name:string)=>JSON.stringify([t.host,t.repo,t.account,name])
  copies.set(key(exampleTarget,'feat/session-graph'),{path:'Demo / Relay / Session graph',sha:'fe237810'.repeat(5)})
  let ticket:Ticket|undefined
  function inventory(t:Target):Inventory{
    const id=JSON.stringify([t.host,t.repo])
    const saved=listings.get(id)
    if(saved)return saved
    const branches=['main','feat/session-graph','feat/export','fix/labels','release/december','docs/onboarding','test/keyboard']
      .map((name,i)=>({name,sha:['4ef350d2','a5802cd3','679cd612','e1368cd8','7dac9e28','dc9a6ec7','59a87324'][i].repeat(5)}))
    const pull=(head:number,base:number,title:string,state:string,review:string):Pull=>({
      number:40+head,title,head:branches[head].name,base:branches[base].name,sha:branches[head].sha,baseSha:branches[base].sha,state,review,draft:false})
    const gh=t.host==='github.com'
    const snapshot={branches,defaultBranch:gh?'main':'',pulls:gh?[
      pull(1,0,'Connect session nodes','CLEAN','APPROVED'),pull(2,1,'Export a shared view','DIRTY','CHANGES_REQUESTED'),
      pull(3,0,'Keep labels visible','BLOCKED','REVIEW_REQUIRED')]:[],
      ownerType:gh?(t.repo.startsWith('studio/')?'Organization':'User'):'Public',private:gh,truncated:false}
    const result={key:t.host.split('.')[0]+':demo-'+(gh&&t.repo==='studio/relay'?'relay':Array.from(new TextEncoder().encode(id)).map(n=>n.toString(16)).join('').slice(0,90)),snapshot}
    listings.set(id,result)
    return result
  }
  return {
    async activity(){return [{number:41,id:'demo-agent',state:'completed'},{number:42,id:'second-agent',state:'in_progress'}]},
    async reveal(){throw Error('No real folder in the offline demo.')},
    async accounts(){return [{login:'alex',active:true},{login:'sam',active:false}]},
    async repos(account){return [{repo:'studio/relay',ownerType:'Organization',private:true},{repo:account+'/sample',ownerType:'User',private:true}]},
    async read(t){return structuredClone(inventory(t))},
    async local(t,b){return copies.get(key(t,b))??null},
    async open(){throw Error('Demo only. No website opened.')},
    async preview(intent){ticket={id:newIdentifier(),intent,path:['push','checkout'].includes(intent.action)?'Demo / '+intent.target.repo+' / '+intent.branch.name:''};return ticket},
    async cancel(){ticket=undefined},
    async apply(id){
      const current=ticket;ticket=undefined
      if(!current||current.id!==id)throw Error('Review again.')
      const {target:t,action,branch:b,pr,localSha,message,base}=current.intent
      const s=inventory(t).snapshot
      let reference=b.name
      if(action==='checkout')copies.set(key(t,b.name),{path:current.path,sha:b.sha})
      if(action==='push'&&localSha){
        s.branches.find(x=>x.name===b.name)!.sha=localSha
        for(const p of s.pulls){if(p.head===b.name)p.sha=localSha;if(p.base===b.name)p.baseSha=localSha}
      }
      if(action==='create'&&base)s.pulls.push({number:Math.max(44,...s.pulls.map(p=>p.number))+1,title:message!,head:b.name,sha:b.sha,base:base.name,baseSha:base.sha,state:'UNKNOWN',review:'UNKNOWN',draft:false})
      if(action==='merge')s.pulls=s.pulls.filter(p=>p.number!==pr?.number)
      if(action==='agent')reference='Task queued in the demo'
      return {outcome:'Simulated · '+titles[action],reference}
    }
  }
}
