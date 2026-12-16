import { layout, validateTeam } from './agentTeam.ts'
import type { Piece } from './projectSplit.ts'

// One fixed, synthetic exercise. Every worker gets the original inputs, even
// when a reviewer elects to withhold an upstream reply.
const flags='10110101011010101001'
const returns=[30,-12,22,46,-25,-8,18,24,-35,12,37,-18,15,6,26,-22,-14,10,5,6]
export function equityExample(zh:boolean){
  const l=(en:string,cn:string)=>zh?cn:en
  const inputs=[
    l('Synthetic DEMO only. No external data, tools, accounts or trades.',
      '仅使用合成样本 DEMO。禁止外部数据、工具、账户和实际交易。'),
    l('Prior-close flags','前收盘信号')+'  '+flags,
    l('Open-to-close returns (bp)','开盘至收盘收益（基点）')+'  '+returns.join(','),
    l('One flag per return. 1 enters at the next open and exits at that close. 0 holds cash. Fixed $10,000, no compounding. Fees plus slippage 5 bp each way, 10 bp per trade.',
      '信号与收益按位置对应。1 在次日开盘入场、当日收盘退出，0 持有现金。固定本金 10,000 美元，不复利。手续费加滑点单边 5 基点，每笔往返 10 基点。'),
    l('One frozen trial. Development 1–14. Holdout 15–20, no tuning. Compare the holdout with half notional every day, same timing and proportional costs. Reject if holdout net is zero or negative.',
      '固定规则只试一次。第 1–14 日为开发期，第 15–20 日为留出期，禁止据此调参。留出期对照每天用一半本金，时点相同、成本按敞口缩放。留出期净收益非正即拒绝。')
  ].join('\n')
  const parts:Piece[]=[
    {id:'p1',after:[],kind:'analysis',title:l('Research lead','研究员'),
      instruction:l('Freeze the original inputs, signal time, execution, costs, split, control and decision rule before testing. Do not calculate or predict the results.',
        '测试前锁定原始输入、信号时间、执行时点、成本、分段、对照与验收规则。不要计算或预测结果。'),
      acceptance:l('Record one reproducible protocol with 20 matched observations. Stop on missing or mismatched data.',
        '记录一份可复现方案，核对 20 组信号与收益。缺失或不匹配时停止。')},
    {id:'p2',after:['p1'],kind:'analysis',title:l('Backtest','回测员'),
      instruction:l('Compute both periods separately from the original series. Show selected sessions, trade count, average exposure, gross, costs and net in bp and dollars. Compare holdout net with the control after costs.',
        '从原始序列分别计算两段。列出交易日、笔数、平均敞口、毛收益、成本、净收益，注明基点和美元。与留出期对照的扣费结果比较。'),
      acceptance:l('Provide a calculation table and the exposure match. Reject mismatched inputs or any change to the frozen rule.',
        '给出计算表和敞口匹配过程。输入不一致或规则被改动时拒绝。')},
    {id:'p3',after:['p1'],kind:'analysis',title:l('Independent audit','独立复核员'),
      instruction:l('Independently recompute both periods and the control from the raw inputs. Do not use the backtest answer. Check signal timing, counts, exposure, round-trip costs, leakage and sample limits.',
        '独立用原始输入重算两段及对照，不读取回测员的答案。检查信号时点、笔数、敞口、双边成本、信息泄漏和样本局限。'),
      acceptance:l('List the arithmetic and any discrepancies. Stop on missing, mismatched or future inputs. Flag the small holdout.',
        '列出算式与差异。缺失、错位或使用未来信息时停止。标明留出样本过小。')},
    {id:'p4',after:['p2','p3'],kind:'writing',title:l('Review','验收员'),
      instruction:l('Wait for both reports. Reconcile figures, log the verdict and reasons including rejected trials, and write a research memo for separate human sign-off. Flag missing reports or unresolved differences.',
        '等待两份报告，对账并保留结论和理由，包括被拒绝的试验。记录缺失或未解决的差异，提交研究备忘录供人工独立签字。'),
      acceptance:l('Compare absolute net and control separately. Even a positive result cannot support live use. The only follow-up allowed is fresh synthetic data.',
        '分别评估绝对净收益和对照结果。即使为正也不足以支持实盘。后续仅可请求新增合成数据。')}
  ]
  const team=validateTeam({name:l('AI US equity research','AI 美股研究团队'),
    parts:parts.map(p=>({...p,instruction:p.instruction+'\n\n'+inputs})),positions:layout(parts),
    targets:parts.map(()=>null),priority:null,reviewSharing:true})
  const goal=l('Evaluate one fixed rule on the 20 synthetic DEMO sessions in each assignment. Compare net results with the control and submit a memo for human review. No live data or trading.',
    '仅用各角色职责中的 20 个 DEMO 合成交易日检验一次固定规则，比较净收益与对照，提交研究备忘录供人工审核。禁止真实行情和交易。')
  return {team,goal,inputs}
}

// Display only. Never put reference results in the brief, saved team or prompts.
export function equityReference(zh:boolean){
  return zh?[
    '开发期 8 笔，毛收益 178 基点，成本 80 基点，净收益 98 基点。',
    '留出期 6 日中交易 3 次，平均敞口 50%。毛收益 18 基点，成本 30 基点，净收益 −12 基点（−12 美元）。',
    '半仓对照净收益为 11 × 0.5 − 30 = −24.5 基点。策略虽少亏，净收益仍非正，拒绝。留出样本过小，后续只可请求新合成数据。'
  ]:[
    'Development had 8 trades. Gross 178 bp less 80 bp in costs gave 98 bp net.',
    'Holdout had 3 trades in 6 sessions, 50% average exposure. Gross 18 bp less 30 bp in costs gave −12 bp (−$12).',
    'Half-notional control net was 11 × 0.5 − 30 = −24.5 bp. Reject the rule despite the smaller loss. Six sessions are insufficient. Request fresh synthetic data only.'
  ]
}
