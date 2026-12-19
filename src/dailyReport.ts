import csv from 'papaparse'
import {DraftError,type Workflow} from './workflowDraft.ts'
import {nameLetters} from './nameLetters.ts'
import {matchesAfter} from './textScan.ts'

// commerce.daily.v1. Canvas does the arithmetic in whole cents. Agents explain the
// figures and never produce them, so the numbers cannot depend on who runs a role.
export const dailyRule='commerce.daily.v1'
const marker='[commerce.daily.v1]'
const maxRows=200
type Field='date'|'shop'|'sku'|'orders'|'sales'|'ads'|'cost'|'currency'
const names:Record<Field,string[]>={
  date:['date','日期'],shop:['shop','store','店铺'],sku:['sku','商品编码'],orders:['orders','订单数','订单'],
  sales:['sales','revenue','销售额'],ads:['ads','ad spend','广告费'],cost:['cost','total cost','成本','总成本'],currency:['currency','币种'],
}
export type GapCode='cost-missing'|'cost-date'|'cost-currency'|'cost-duplicate'|'cost-service'
export type Gap={code:GapCode;detail:string}
export type Line={date:string;shop:string;sku:string;currency:string;orders:number;sales:number;ads:number
  cost:number|null;costFrom:string;adsPerOrder:number|null;contribution:number|null;gap:Gap|null}
export type Report={shop:string;lines:Line[];ignored:string[]}
export type CostEntry={date:string;shop:string;sku:string;currency:string;cost:number}

const fail=(en:string,zh:string):never=>{throw new DraftError(en,zh)}
export const money=(cents:number)=>(cents<0?'-':'')+Math.floor(Math.abs(cents)/100)+'.'+String(Math.abs(cents)%100).padStart(2,'0')
// Accepts 1234.5 and 1,234.50. Refuses symbols, formulas, signs and a third decimal.
export function cents(raw:string):number|null{
  const m=/^(\d{1,12}|\d{1,3}(?:,\d{3}){1,3})(?:\.(\d{1,2}))?$/.exec(raw.trim())
  return m?Number(m[1].replaceAll(',',''))*100+Number((m[2]??'').padEnd(2,'0')):null
}
export function realDate(v:string){
  const d=/^\d{4}-\d{2}-\d{2}$/.test(v)?new Date(v+'T00:00:00Z'):null
  return !!d&&!isNaN(+d)&&d.toISOString().slice(0,10)===v
}
// A shop name is 1 to 40 letters, digits, spaces, dots, underscores and hyphens, and starts
// with a letter or digit. The letters come from a fixed table, not from this runtime's
// Unicode version, so the Rust side gives the same answer.
const letterRanges=nameLetters.split(' ').map(r=>{const [a,b='0']=r.split('-'),from=parseInt(a,36);return [from,from+parseInt(b,36)]})
function letter(cp:number){
  let lo=0,hi=letterRanges.length-1
  while(lo<=hi){const mid=(lo+hi)>>1,[a,b]=letterRanges[mid];if(cp<a)hi=mid-1;else if(cp>b)lo=mid+1;else return true}
  return false
}
export function shopName(v:string){
  const all=[...v]
  return all.length>=1&&all.length<=40&&all.every((c,i)=>letter(c.codePointAt(0)!)||(i>0&&' ._-'.includes(c)))
}
function table(raw:string,need:Field[],en:string,zh:string){
  const text=raw.trim()
  const first=text.split('\n',1)[0]
  const read=csv.parse(text,{delimiter:first.includes('\t')?'\t':',',skipEmptyLines:true,preview:maxRows+2})
  if(read.errors.length||read.data.length<2)fail(`${en}: use a header row and at least one data row.`,`${zh}：需要一行表头和至少一行数据。`)
  if(read.data.length>maxRows+1)fail(`${en}: use up to ${maxRows} rows.`,`${zh}：最多 ${maxRows} 行。`)
  const at=new Map<Field,number>(),ignored:string[]=[]
  read.data[0].forEach((h,i)=>{
    const name=h.replace(/^﻿/,'').trim()
    const field=(Object.keys(names) as Field[]).find(f=>names[f].includes(name.toLowerCase()))
    if(!field)return void ignored.push(name)
    if(at.has(field))fail(`${en}: the column ${name} appears twice.`,`${zh}：列「${name}」重复。`)
    at.set(field,i)
  })
  // A table pasted under a sentence fails here, so the message shows what was read as the header.
  const shown=[...read.data[0].join(', ')],firstRow=shown.slice(0,60).join('')+(shown.length>60?'…':'')
  for(const f of need)if(!at.has(f))fail(`${en}: add the column ${names[f][0]}. The first row must be the header. The first row read: ${firstRow}`,
    `${zh}：缺少列「${names[f].at(-1)}」。第一行必须是表头，现在读到的第一行是：${firstRow}`)
  return {ignored,rows:read.data.slice(1).map((row,i)=>{
    const where=i+2
    if(row.length!==read.data[0].length)fail(`${en}, row ${where}: the number of cells does not match the header.`,`${zh}第 ${where} 行：单元格数量与表头不一致。`)
    const get=(f:Field)=>at.has(f)?row[at.get(f)!].trim():''
    const date=get('date'),shop=get('shop'),sku=get('sku'),currency=get('currency').toUpperCase()
    if(!realDate(date))fail(`${en}, row ${where}: write the date as 2026-01-31.`,`${zh}第 ${where} 行：日期请写成 2026-01-31。`)
    if(!shopName(shop)||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(sku))
      fail(`${en}, row ${where}: check the shop and SKU.`,`${zh}第 ${where} 行：请检查店铺和 SKU。`)
    if(!/^[A-Z]{3}$/.test(currency))fail(`${en}, row ${where}: use a currency such as USD.`,`${zh}第 ${where} 行：币种请写成 USD 这样的代码。`)
    const amount=(f:Field)=>cents(get(f))??fail(`${en}, row ${where}: ${names[f][0]} is not a valid amount.`,`${zh}第 ${where} 行：「${names[f].at(-1)}」不是有效金额。`)
    return {date,shop,sku,currency,where,get,amount}
  })}
}
const key=(r:{date:string;shop:string;sku:string})=>[r.date,r.shop,r.sku].join('\n')

export function readCosts(raw:string):CostEntry[]{
  return table(raw,['date','shop','sku','cost','currency'],'Cost table','成本表').rows
    .map(r=>({date:r.date,shop:r.shop,sku:r.sku,currency:r.currency,cost:r.amount('cost')}))
}
export type CostNeed={date:string;shop:string;sku:string;currency:string}
// Answers for lines the sales table leaves open. Never a zero or an earlier day's value.
export function costFrom(entries:CostEntry[],from:string){
  return (need:CostNeed):{cost:number;from:string}|Gap=>{
    const same=entries.filter(e=>e.shop===need.shop&&e.sku===need.sku),hits=same.filter(e=>e.date===need.date)
    if(hits.length>1)return {code:'cost-duplicate',detail:from}
    if(!hits.length)return same.length?{code:'cost-date',detail:same.map(e=>e.date).sort().at(-1)!}:{code:'cost-missing',detail:''}
    return hits[0].currency===need.currency?{cost:hits[0].cost,from}:{code:'cost-currency',detail:hits[0].currency}
  }
}
export function calculate(sales:string,lookup:(need:CostNeed)=>{cost:number;from:string}|Gap=()=>({code:'cost-missing',detail:''})):Report{
  const {rows,ignored}=table(sales,['date','shop','sku','orders','sales','ads','currency'],'Sales table','销售表')
  const shops=[...new Set(rows.map(r=>r.shop))]
  if(shops.length>1)fail('One run covers one shop. Split the sales table.','一次运行只处理一个店铺，请拆分销售表。')
  const seen=new Set<string>()
  const lines=rows.map((r):Line=>{
    if(seen.has(key(r)))fail(`Sales table, row ${r.where}: this date and SKU appear twice.`,`销售表第 ${r.where} 行：同一日期和 SKU 重复。`)
    seen.add(key(r))
    const count=r.get('orders')
    if(!/^\d{1,9}$/.test(count))fail(`Sales table, row ${r.where}: orders must be a whole number.`,`销售表第 ${r.where} 行：订单数必须是整数。`)
    const orders=Number(count),sold=r.amount('sales'),ads=r.amount('ads')
    const found=r.get('cost')?{cost:r.amount('cost'),from:'sales'}:lookup({date:r.date,shop:r.shop,sku:r.sku,currency:r.currency})
    const cost='cost' in found?found.cost:null
    return {date:r.date,shop:r.shop,sku:r.sku,currency:r.currency,orders,sales:sold,ads,cost,costFrom:'cost' in found?found.from:'',
      adsPerOrder:orders?Math.floor((2*ads+orders)/(2*orders)):null,contribution:cost===null?null:sold-ads-cost,gap:'cost' in found?null:found}
  })
  return {shop:shops[0],lines,ignored}
}
export function gapText(g:Gap,l:(en:string,zh:string)=>string){
  return ({
    'cost-missing':l('cost missing','缺少成本'),
    'cost-date':l(`cost is for ${g.detail}, not this date`,`成本是 ${g.detail} 的，日期不符`),
    'cost-currency':l(`cost is in ${g.detail}`,`成本币种是 ${g.detail}，不一致`),
    'cost-duplicate':l('cost listed twice','成本重复'),
    'cost-service':l('cost service: '+g.detail,'成本服务：'+g.detail),
  })[g.code]
}
export function reportText(r:Report,zh:boolean){
  const l=(en:string,cn:string)=>zh?cn:en,unknown=l('unknown','未知')
  const rows=r.lines.map(x=>[x.date,x.sku,x.orders,money(x.sales),money(x.ads),x.adsPerOrder===null?l('no orders','无订单'):money(x.adsPerOrder),
    x.cost===null?unknown:money(x.cost),x.contribution===null?unknown:money(x.contribution),x.currency,x.gap?gapText(x.gap,l):''].join(' | '))
  return [marker,
    l('Calculated by Canvas. Quote these figures as they are. Do not recalculate them or fill in unknown values.',
      '由 Canvas 计算。请原样引用，不要重新计算，也不要补填未知数值。'),
    l('Shop: ','店铺：')+r.shop,
    l('Date | SKU | Orders | Sales | Ads | Ads per order | Cost | Contribution | Currency | Gap',
      '日期 | SKU | 订单数 | 销售额 | 广告费 | 每单广告费 | 成本 | 贡献额 | 币种 | 缺口'),
    ...rows,
    l('Contribution = sales − ads − cost','贡献额 = 销售额 − 广告费 − 成本')].join('\n')
}
// The saved table is always derived from the other inputs. A value sent by a chat is replaced.
export function figuresFor(sales:string,costs:string|undefined,zh:boolean){
  const entries=costs?.trim()?readCosts(costs):[]
  const report=calculate(sales,costFrom(entries,'costs'))
  // Another shop's numbers must not reach this run, even unused.
  if(entries.some(e=>e.shop!==report.shop))fail('The cost table includes another shop. Remove those rows.','成本表里有其他店铺的数据，请先移除。')
  return {report,text:reportText(report,zh)}
}
export function applyRules(w:Workflow,values:Record<string,string>):{values:Record<string,string>;report:Report|null}{
  if(!w.rules?.length)return {values,report:null}
  if(w.rules.some(r=>r!==dailyRule))fail('This version of Canvas does not know a calculation rule in this workflow.','当前版本的 Canvas 不认识这个工作流里的计算规则。')
  if(!w.inputs.some(i=>i.id==='sales')||!w.inputs.some(i=>i.id==='figures'&&!i.required))
    fail('The daily report rule needs an input named sales and an optional input named figures.','日报规则需要 sales 输入和可选的 figures 输入。')
  const {report,text}=figuresFor(values.sales??'',values.costs,w.language==='zh-CN')
  return {values:{...values,figures:text},report}
}
// Locked rounds keep the material but not the workflow, so the marker identifies derived text.
export const isFigures=(m:{id:string;text:string})=>m.id==='figures'&&m.text.startsWith(marker)
export function refreshFigures<T extends {id:string;text:string}>(items:T[]):T[]{
  const old=items.find(isFigures),sales=items.find(m=>m.id==='sales')
  if(!old||!sales)return items
  const text=figuresFor(sales.text,items.find(m=>m.id==='costs')?.text,old.text.includes('由 Canvas 计算')).text
  return items.map(m=>m===old?{...m,text}:m)
}
export type SavedLine={date:string;sku:string;adsPerOrder:string;cost:string;contribution:string;currency:string;gap:string}
// The table exactly as it was saved with a run and given to the chat. Nothing is calculated
// again here, so what the person sees is what the chat received.
export function savedFigures(figures:string):{shop:string;lines:SavedLine[]}|null{
  const all=figures.split('\n')
  if(all[0]!==marker||all.length<6)return null
  const lines=all.slice(4,-1).map(x=>x.split(' | ')).filter(c=>c.length===10)
    .map(c=>({date:c[0],sku:c[1],adsPerOrder:c[5],cost:c[6],contribution:c[7],currency:c[8],gap:c[9]}))
  return lines.length?{shop:all[2].replace(/^(Shop: |店铺：)/,''),lines}:null
}
// Reads the table back from a run record. Returns the figures a reply should quote.
export function keyFigures(figures:string):{label:string;cost:string|null;contribution:string|null;ads:string}[]{
  if(!figures.startsWith(marker))return []
  return figures.split('\n').slice(4,-1).map(x=>x.split(' | ')).filter(c=>c.length===10).map(c=>({label:c[0]+' · '+c[1],ads:c[5],
    cost:cents(c[6])===null?null:c[6],contribution:/^-?\d+\.\d\d$/.test(c[7])?c[7]:null}))
}
// A simple check for the reader. It finds a number in the reply, it does not judge the prose.
export function quotes(text:string,amount:string){
  const want=Math.round(Number(amount)*100)
  // A number does not start right after a digit or a dot.
  const numbers=matchesAfter(text.replace(/\d{4}-\d\d-\d\d/g,' ').replace(/\u2212/g,'-'),/-?\d[\d,]*(?:\.\d+)?/g,/[\d.]/)
  return [...numbers].some(n=>Math.round(Number(n[0].replaceAll(',',''))*100)===want)
}
