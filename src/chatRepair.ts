import type { Repair } from './assistantPlan.ts'
import type { Bug, Delivery } from './bugReports.ts'
import type { RepairIssue } from './repairIntent.ts'

export type Check = {
  available:boolean; filtered:boolean; nodes:number; edges:number; drawn:number
  offscreen:number; overlap:boolean; warning:boolean; sources:number
}
export type FixResult={
  report:Bug
  before?:Check
  after?:Check
  reply:string
  undo?:symbol
  delivery?:Promise<Delivery>
}
export type Repairs={
  enabled:boolean; toggle:(on:boolean)=>void; error:boolean
  run:(issue:RepairIssue,zh:boolean,checkOnly?:boolean)=>Promise<FixResult>
  undo?:(id:symbol)=>boolean
  current?:symbol
  review:()=>void; account:()=>void; view:()=>void
}
export function chooseRepair(issue:RepairIssue,d:Check):Repair|undefined {
  if(issue==='privileged')return
  if(issue==='discovery')return 'refresh'
  if(issue==='layout')return d.available && d.overlap?'layout':undefined
  if(issue==='visibility' || issue==='links'){
    if(d.filtered)return 'clear'
    if(d.available && (d.offscreen || issue==='links' && d.edges))return 'fit'
    if(!d.nodes || d.warning || issue==='links' && !d.edges)return 'refresh'
    return
  }
  // A general check must preserve intentional filtering, zoom and manual placement.
  if(d.warning || (!d.filtered && !d.nodes))return 'refresh'
  if(d.available && d.nodes && (d.offscreen===d.nodes || d.drawn<d.edges))return 'fit'
}

export function verifiedRepair(issue:RepairIssue,action:Repair,before:Check,after:Check){
  if(after.warning)return false
  if(action==='refresh'){
    if(issue==='links')return after.drawn>before.drawn
    if(issue==='visibility')return after.nodes-after.offscreen>before.nodes-before.offscreen
    return before.warning && after.sources>0 || after.sources>before.sources
  }
  if(!after.available)return false
  if(action==='layout')return before.overlap && !after.overlap && after.nodes===before.nodes
  if(action==='clear' && after.filtered)return false
  if(issue==='links' || (issue==='unknown' && before.drawn<before.edges)){
    return after.drawn>before.drawn && after.drawn===after.edges
  }
  return after.nodes-after.offscreen>before.nodes-before.offscreen
}

export function describeRepair(b:Bug,zh:boolean,disabled=false){
  const l=(en:string,cn:string)=>zh?cn:en
  if(disabled)return l('Automatic repairs are off. Turn them on to try a local fix.','自动修复已关闭。开启后可以尝试本机修复。')
  if(b.outcome==='blocked')return l('I stopped before changing anything. Review the request first. Changes to software or permissions need your approval.',
    '未执行更改。请先核对请求，修改软件或权限需要你授权。')
  if(b.outcome==='failed')return l('I couldn’t complete the check. Open diagnostics to inspect the problem.','没能完成检查，请打开诊断查看原因。')
  if(b.outcome==='unresolved')return l('I checked this view and its sources. I can’t confirm the cause. What did you expect to see?',
    '已检查当前视图和数据源，暂时无法确认原因。你原本希望看到什么？')
  const applied=b.action==='fit'?l('Recentered the view and recalculated links.','已重新居中并计算连线。'):
    b.action==='layout'?l('Rebuilt the layout.','已重排画布。'):
    b.action==='clear'?l('Cleared the view filters.','已清除视图筛选。'):
    l('Rescanned the current sources.','已重新扫描当前数据源。')
  if(b.outcome==='applied')return applied+l(' I couldn’t verify the reported problem was fixed. Check the canvas or open diagnostics.','尚无法确认问题已解决，请查看画布或打开诊断。')
  return applied+(b.action==='layout'?l(' The cards no longer overlap.','已确认卡片不再重叠。'):
    b.action==='refresh'?l(' Session discovery recovered.','已确认会话扫描恢复。'):
    b.issue==='links'?l(' More links are drawn now.','已确认显示的连线增加。'):
    l(' More cards or links are visible.','已确认有更多卡片或连线可见。'))
}

const key='canvas.repair.v1'
export function readAutoRepair(){
  try{
    const value=localStorage.getItem(key)
    return {enabled:value===null||value==='on',error:value!==null&&value!=='on'&&value!=='off'}
  }catch{return {enabled:false,error:true}}
}
export function setAutoRepair(on:boolean){
  try{
    localStorage.setItem(key,on?'on':'off')
    if(readAutoRepair().enabled===on && localStorage.getItem(key)===(on?'on':'off'))return {enabled:on,error:false}
  }catch{ /* Fail closed. */ }
  return {enabled:false,error:true}
}

type Runtime={
  inspect():Check
  apply(action:Repair,id:symbol):boolean
  refit(id:symbol):boolean
  refresh():Promise<unknown>
  current():symbol|undefined
  revision():unknown
  send(b:Bug):Promise<Delivery>
}
export async function runCheck(issue:RepairIssue,zh:boolean,build:string,enabled:boolean,r:Runtime,checkOnly=false):Promise<FixResult>{
  const report:Bug={v:1,build,issue,action:'none',outcome:'unresolved'}
  if(!enabled){
    report.outcome='blocked'
    return {report,reply:describeRepair(report,zh,true)}
  }
  let recentered=false
  let undo:symbol|undefined,before:Check|undefined,after:Check|undefined
  try{
    before=r.inspect()
    const action=chooseRepair(issue,before)
    if(issue==='privileged'){
      report.outcome='blocked'
      return {report,reply:describeRepair(report,zh)}
    }
    if(!action && checkOnly){
      const reply=zh?'未发现需要自动修复的问题。请描述你看到的异常，例如「连线消失了」。':
        'No automatic fix needed. If something looks wrong, describe it here, for example “My links disappeared”.'
      return {report,reply,before}
    }
    if(action){
      report.action=action
      if(action==='refresh'){
        // Join an existing read without expanding the user's source selection.
        let timer:ReturnType<typeof setTimeout>|undefined
        try{
          const result=await Promise.race([r.refresh(),new Promise(resolve=>{
            timer=setTimeout(()=>resolve(false),8_000)
          })])
          if(result!==true)throw Error()
        }finally{clearTimeout(timer)}
      }else{
        const token=Symbol()
        if(!r.apply(action,token))throw Error()
        undo=token
      }
      const revision=r.revision()
      // Let React and XYFlow commit measured nodes and their SVG paths.
      await new Promise(resolve=>setTimeout(resolve,180))
      after=r.inspect()
      // A newly unfiltered graph can still lie entirely outside a narrow
      // viewport. Only adjust it while the original empty view is recoverable.
      if(action==='clear' && issue==='visibility' && before.nodes===0 && after.available &&
         after.nodes>0 && after.offscreen===after.nodes && !after.filtered && undo && r.refit(undo)){
        recentered=true
        await new Promise(resolve=>setTimeout(resolve,180))
        after=r.inspect()
      }
      const sameView=action==='refresh' || (r.current()===undo && (action==='clear'||r.revision()===revision))
      report.outcome=sameView && verifiedRepair(issue,action,before,after)?'verified':'applied'
    }
  }catch{report.outcome='failed'}
  // A delayed or missing receipt must not keep the user waiting for a repair.
  const reply=describeRepair(report,zh)+(recentered?(zh?' 同时已将视图居中。':' I also recentered the view.'):'')
  return {reply,report,undo,before,after,delivery:r.send(report)}
}
