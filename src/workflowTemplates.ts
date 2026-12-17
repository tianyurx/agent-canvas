import {validateWorkflow,type Workflow} from './workflowDraft.ts'

// The same catalogue the chat tools read, built by scripts/workflow-templates.mjs.
// Pairs are English, Chinese. `zh` is null where only the English original exists.
export type Template={code:string;title:[string,string];about:[string,string];needs:[string,string];publisher:string;license:string
  licenseText:string;url:string;workflow:Workflow;zh:Workflow|null}
export const templates=():Promise<Template[]>=>import('../templates/workflows/catalog.json').then(m=>m.default as unknown as Template[])
export const openTemplate=(t:Template,zh:boolean)=>validateWorkflow(structuredClone(zh&&t.zh||t.workflow))
export const sayTemplate=(code:string,zh:boolean)=>zh?`用 Agent Canvas 跑 ${code}`:`Run ${code} with Agent Canvas`
