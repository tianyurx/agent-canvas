// A disposable rehearsal. Never send these examples to an agent or use a real storage adapter.
import { createCanvasMemory } from './canvasMemory.ts'
import { demoLibrary, type LibraryScenario } from './agentLibrary.ts'
import { readSkillEvaluation, sampleBaselineHash, sampleCandidateHash, sha256 } from './skillEvaluation.ts'
import { makeSkillFixture, type SkillProject, type SkillScenario } from './skillFixtures.ts'

type ReviewState = Readonly<{project:SkillProject; version:1|2; frozen:boolean; dismissed:boolean; revision:number; message:string; preference?:string; forgotten?:boolean}>
const accepted=new WeakSet<ReviewState>()
export function createRehearsal(project:SkillProject) {
  const memory=createCanvasMemory()
  const {files}=makeSkillFixture(project)
  // Canvas notes trim whitespace. Encode the exact file in this private
  // rehearsal history so even the last newline is verified on restore.
  const seed=()=>memory.save({memory:'',skills:[{id:'custom-check-handoff', name:'Check handoff',instructions:JSON.stringify(files['baseline_skill.md']!)}]})
  const storedHash=(text:string)=>sha256(JSON.parse(text))
  seed()
  let state:ReviewState=Object.freeze({project,version:1,frozen:false,dismissed:false,revision:0,message:''})
  let locked=false
  const listeners=new Set<()=>void>()
  function update(patch:Partial<ReviewState>) {
    accepted.delete(state)
    state=Object.freeze({...state,message:'',...patch,revision:state.revision+1})
    if(state.version===2)accepted.add(state)
    for(const notify of listeners)notify()
  }
  function clear(){
    memory.clear()
    seed()
    update({version:1,frozen:false,dismissed:false,preference:'',forgotten:false})
  }
  // The report has no persistence path. Only a confirmed action on a built-in
  // example can change this isolated in-memory copy. A new selection expires it.
  async function confirm(reviewed:ReviewState,scenario:SkillScenario,action:'accept'|'restore',current:()=>boolean) {
    const valid=()=>state===reviewed && !state.frozen && !state.dismissed && current()
    if(locked || !valid() || action!==(state.version===1?'accept':'restore') || scenario!=='improved')return false
    locked=true
    try {
      const {target,files}=makeSkillFixture(project,scenario)
      const report=await readSkillEvaluation(target,files)
      if(!valid() || report.status!=='reviewable' || !report.candidate || report.candidateSha256!==sampleCandidateHash)return false
      const prev=memory.read(), old=prev.skills[0]
      const baseline=action==='accept'?sampleBaselineHash:sampleCandidateHash
      const expected=action==='accept'?sampleCandidateHash:sampleBaselineHash
      if(await storedHash(old.instructions)!==baseline)return false
      const prior=prev.history[0]
      if(action==='restore' && (!prior?.skills[0] || await storedHash(prior.skills[0].instructions)!==sampleBaselineHash))return false
      if(!valid() || memory.read()!==prev)return false
      if(action==='restore')memory.restore(prior)
      else memory.save({memory:'',skills:[{...old,instructions:JSON.stringify(report.candidate)}]})
      const saved=memory.read()
      const actual=await storedHash(saved.skills[0].instructions)
      if(saved!==memory.read())return false
      if(!valid() || actual!==expected){
        memory.restore(saved.history[0])
        return false
      }
      update({version:action==='accept'?2:1,message:action==='accept'?'Sample v2 accepted. The next review needs a clean session.':'Sample v1 restored. The original digest matches.'})
      return true
    } finally {locked=false}
  }
  return {
    read:()=>state, subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}},
    confirm,clear,
    prefer:(text:string)=>update({preference:text.trim().slice(0,200)}),
    forgetPreference:()=>update({preference:'',forgotten:true}),
    freeze:()=>update({frozen:!state.frozen}),
    dismiss:()=>update({dismissed:true}),
    reopen:()=>update({dismissed:false}),
    library(scenario:LibraryScenario){
      const data=demoLibrary(scenario,project)
      if(state.version===2){
        data.request.skills=[{id:'check-handoff',version:'2'}]
        // The old task, skill and observed results stay attached to v1.
        for(const role of data.roles.filter(r=>r.scope.workspace===project)){
          role.skills=data.request.skills
          role.version='2'
          role.history=[]
        }
        if(scenario!=='missing')data.request.approvedSkills=data.request.skills
      }
      return data
    },
  }
}

export const receivingHosts=['Claude','Codex','Hermes'] as const
export type Receiver=typeof receivingHosts[number]
type Capability={
  host:Receiver; workspace:SkillProject; account:string; verified:boolean; allowed:boolean
  digest:string|null; tools:readonly string[]; permissions:readonly string[]
}
export function exampleReceiver(host:Receiver,project:SkillProject):Capability {
  return {host,workspace:project,account:'sandbox-'+project+'-'+host,verified:true,allowed:true,
    digest:sampleCandidateHash,tools:['mcp:list_tools'],permissions:['read-tool-list']}
}
// The receiving platform verifies its own local copy. Only an allowlisted
// procedure identifier is portable. No source identity, paths or instructions.
export function reviewCompatibility(project:SkillProject,state:ReviewState,target:Capability) {
  const hold=(reason:string)=>({reason,procedure:null})
  if(state.project!==project || state.version!==2 || !accepted.has(state))return hold('Review and accept the sample change first.')
  if(!receivingHosts.includes(target.host) || target.workspace!==project || !target.verified ||
    !target.allowed || target.account!=='sandbox-'+project+'-'+target.host)return hold('Verify the receiving project and account.')
  if(target.digest!==sampleCandidateHash)return hold('The receiving skill version is missing or different.')
  if(!target.tools.includes('mcp:list_tools'))return hold('The receiver cannot list MCP tools.')
  if(!target.permissions.includes('read-tool-list'))return hold('Permission to inspect tools is missing.')
  return {reason:'The receiver can use its own reviewed copy.',procedure:{id:'check-handoff',version:2,check:'verify-required-tools'} as const}
}

export function checkExampleHandoff(review:ReturnType<typeof reviewCompatibility>,required:string[],visible:string[]) {
  if(!review.procedure)return 'unverified'
  return required.every(id=>visible.includes(id))?'ready':'missing'
}
