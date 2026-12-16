import en from '../templates/teams/canvas/google-equity/v1.en.json?raw'
import cn from '../templates/teams/canvas/google-equity/v1.zh-CN.json?raw'
import {editable,readDocument} from './teamDocument'

export function googleExample(zh:boolean){
  const doc=readDocument(zh?cn:en)
  return {team:editable(doc),goal:doc.goal,description:doc.description}
}

// Display only. Never attach the answer key to a role, an export or a locked run.
// Source: https://www.sec.gov/Archives/edgar/data/1652044/000165204426000018/goog-20251231.htm
export function GoogleCase({zh}:{zh:boolean}){
  const l=(en:string,cn:string)=>zh?cn:en
  const rows=[
    [l('Total revenue','总营收'),'350,018','402,836'],
    [l('Google Search & other','Google 搜索及其他'),'198,084','224,532'],
    ['Google Cloud','43,229','58,705'],
    [l('Operating cash flow','经营现金流'),'125,299','164,713'],
    [l('Capital spending','资本开支'),'52,535','91,447'],
    [l('Consolidated diluted EPS (USD)','合并摊薄每股收益（美元）'),'8.04','10.81'],
  ]
  return <div className="google-case">
    <details>
      <summary>{l('Alphabet · FY2025 Form 10-K · View data','Alphabet · 2025 年报 · 查看财务数据')}</summary>
      <table>
        <thead><tr><th scope="col">{l('USD millions except EPS','单位为百万美元，每股收益除外')}</th><th scope="col">FY2024</th><th scope="col">FY2025</th></tr></thead>
        <tbody>{rows.map(([label,a,b])=><tr key={label}><th scope="row">{label}</th><td>{a}</td><td>{b}</td></tr>)}</tbody>
      </table>
      <small>SEC 0001652044-26-000018 · {l('Items 7 & 8 · Fixed historical data','第 7、8 项 · 固定历史数据')}</small>
    </details>
    <details>
      <summary>{l('Check your results · excluded from prompts','核对计算结果 · 不发送给模型')}</summary>
      <p>{l('Revenue rose 15.1%. Cloud grew faster (+35.8%), while Search & other (+13.4%) added more sales ($26,448m vs $15,476m).',
        '营收增长 15.1%。云业务增速更快（35.8%），搜索及其他增速为 13.4%，但新增营收更多（26,448 对 15,476 百万美元）。')}</p>
      <p>{l('Free cash flow rose only 0.7%, from $72,764m to $73,266m. Of the $39,414m increase in operating cash flow, $38,912m was offset by higher capital spending.',
        '自由现金流从 72,764 增至 73,266 百万美元，仅增长 0.7%。经营现金流增加 39,414 百万美元，资本开支也增加了 38,912 百万美元。')}</p>
      <p>{l('Using $10.81 of earnings per share, 20×, 25× and 30× imply $216.20, $270.25 and $324.30 per share. These are hypothetical scenarios only.',
        '每股收益 10.81 美元，假设市盈率分别为 20、25、30 倍，对应每股 216.20、270.25、324.30 美元。仅作情景演示，不代表现价或目标价。')}</p>
    </details>
  </div>
}
