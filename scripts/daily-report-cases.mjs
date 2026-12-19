// Maintains tests/fixtures/dailyReport.cases.json, the cases both the front end and the
// Rust side must answer alike. Inputs live in the file. This script adds the cases below
// when they are missing and writes every expected answer from src/dailyReport.ts, which
// reads tables with the same library as the page.
//   node --experimental-strip-types scripts/daily-report-cases.mjs          rewrite the file
//   node --experimental-strip-types scripts/daily-report-cases.mjs --check  fail when it is out of date
//   node --experimental-strip-types scripts/daily-report-cases.mjs --fuzz 5000 /tmp/cases.json
//     writes damaged tables with this side's answers, for the ignored Rust test
//     `cases_from_a_file` (DAILY_REPORT_CASES=/tmp/cases.json cargo test cases_from_a_file -- --ignored)
import {readFileSync,writeFileSync} from 'node:fs'
import {figuresFor} from '../src/dailyReport.ts'

const file=new URL('../tests/fixtures/dailyReport.cases.json',import.meta.url)
const H='date,shop,sku,orders,sales,ads,currency'
const R='2026-12-15,Demo,A,25,1000,100,USD'
const B='2026-12-15,Demo,B,1,1,1,USD'
const C='date,shop,sku,cost,currency\n2026-12-15,Demo,A,950,USD'

// Tables that once split the two readers, and the neighbours of each.
const edges=[
  ['quoted last cell, CRLF rows',H+'\r\n2026-12-15,Demo,A,25,1000,100,"USD"\r\n'+B],
  ['line break inside a quoted header cell, CRLF rows, quoted last cell','"note\nx",'+H+'\r\n"a\nb",'+R.replace('USD','"USD"')],
  ['line break inside a quoted header cell, CRLF rows','"note\nx",'+H+'\r\n"a\nb",'+R+'\r\n"c",'+B],
  ['CRLF inside a quoted header cell, LF rows','"x\r\ny",'+H+'\n1,'+R],
  ['CR inside a quoted first cell, CR rows','"a\rb",'+H+'\r1,'+R],
  ['space after a closing quote, then a comma',H+'\n"2026-12-15" ,Demo,A,25,1000,100,USD'],
  ['spaces and a tab after a closing quote, then a comma',H+'\n"2026-12-15" \t ,Demo,A,25,1000,100,USD'],
  ['space after a closing quote, then a line break',H+'\n2026-12-15,Demo,A,25,1000,100,"USD" \n'+B],
  ['CR after a closing quote in an LF table',H+'\n2026-12-15,Demo,A,25,1000,100,"USD"\r\n'+B],
  ['text after a closing quote',H+'\n"2026-12-15"x,Demo,A,25,1000,100,USD'],
  ['lone CR inside an LF table',H+'\n'+R+'\r\n'+B+'\n2026-12-15,Demo,C,25,1000,100,USD'],
  ['quote in the middle of a cell','no"te,'+H+'\r\nx"y,'+R+'\r\n'],
  ['quote pairs that span CRLF lines','note,'+H+'\r\n5" a,'+R+'\r\n7" b,'+R.replace(',A,',',B,')],
  ['tab only inside a quoted first cell','"a\tb",'+H+'\n1,'+R],
  ['tab table with a quoted cell',H.replaceAll(',','\t')+'\n'+R.replaceAll(',','\t').replace('Demo','"Demo"')],
  ['quoted empty last cell',H+',note\n'+R+',""'],
  ['quoted cell, then a comma at the end',H+',note\n'+R+',"x",'],
  ['doubled quote at the end',H+',note\n'+R+',"a""'],
  ['doubled quotes inside a cell',H+',note\n'+R+',"say ""hi"" twice"'],
  ['quoted cell that never closes',H+'\n'+R+'\n"2026-12-15,Demo,B,1,1,1,USD'],
  ['blank lines between rows, with a quoted cell',H+'\n\n"2026-12-15",Demo,A,25,1000,100,USD\n\n'+B+'\n'],
  ['no-break space around an amount',H+'\n2026-12-15,Demo,A,25, 1000 ,100,USD'],
  ['U+0085 before an amount',H+'\n2026-12-15,Demo,A,25,\u00851000,100,USD'],
  ['ideographic space before an amount',H+'\n2026-12-15,Demo,A,25,　1000,100,USD'],
  ['U+180E before an amount',H+'\n2026-12-15,Demo,A,25,᠎1000,100,USD'],
  ['zero width space before an amount',H+'\n2026-12-15,Demo,A,25,​1000,100,USD'],
  ['byte order mark inside a cell',H+'\n2026-12-15,Demo,A,25,﻿1000,100,USD'],
  ['byte order mark after a leading blank line','\n﻿'+H+'\n'+R],
  ['U+0085 in a header name',H.replace('ads','\u0085ads')+'\n'+R],
  ['Kelvin sign in the sku header',H.replace('sku','sKu')+'\n'+R],
  ['dotted capital I in a shop name',H+'\n2026-12-15,İstanbul,A,25,1000,100,USD'],
  ['long s in a currency',H+'\n2026-12-15,Demo,A,25,1000,100,uſd'],
  ['shop name with a letter added in Unicode 15',H+'\n2026-12-15,\u{1e030}x,A,25,1000,100,USD'],
  ['shop name with a letter added in Unicode 16',H+'\n2026-12-15,\u{11b00}x,A,25,1000,100,USD'],
  ['shop name with a letter added in Unicode 17',H+'\n2026-12-15,\u{16ea0}x,A,25,1000,100,USD'],
  ['shop name with an unassigned code point',H+'\n2026-12-15,\u{50000}x,A,25,1000,100,USD'],
  ['shop name with an emoji',H+'\n2026-12-15,Shop\u{1f600},A,25,1000,100,USD'],
  ['shop name of 40 letters outside the basic plane',H+'\n2026-12-15,'+'\u{20000}'.repeat(40)+',A,25,1000,100,USD'],
  ['shop name of 41 letters',H+'\n2026-12-15,'+'a'.repeat(41)+',A,25,1000,100,USD'],
  ['shop name that starts with a space inside quotes',H+'\n2026-12-15," .Demo",A,25,1000,100,USD'],
  ['shop name that starts with a dot',H+'\n2026-12-15,.Demo,A,25,1000,100,USD'],
  ['year 0000, 29 February',H+'\n0000-02-29,Demo,A,25,1000,100,USD'],
  ['largest amounts',H+'\n2026-12-15,Demo,A,999999999,999999999999.99,999999999999.99,USD',C.replace('950','999,999,999,999.99')],
  ['cost cell of spaces, cost table used',H+',cost\n'+R+',   ',C],
  ['cost table of white space only',H+'\n'+R,'  \n '],
  ['empty cost table',H+'\n'+R,''],
  ['sentence above the header','Here is the table:\n'+H+'\n'+R],
].map(([name,sales,costs])=>({name,sales,...(costs===undefined?{}:{costs})}))

// Tables that mostly calculate, written the many ways a spreadsheet or a chat writes them.
function tables(count,seed){
  let a=seed
  const rnd=()=>{a|=0;a=a+0x6d2b79f5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296}
  const pick=l=>l[Math.floor(rnd()*l.length)],chance=p=>rnd()<p
  const amount=()=>{
    const whole=Math.floor(rnd()*pick([10,1000,100000,10000000]))
    const text=chance(0.3)?whole.toLocaleString('en-US'):String(whole)
    return text+pick(['','','.5','.50','.07','.99'])
  }
  const out=[]
  for(let n=1;n<=count;n++){
    const zh=chance(0.3),tab=chance(0.2),nl=pick(['\n','\n','\r\n','\r\n','\r']),shop=pick(['Demo','Shop 2','北岸店','Café-Nord','店_1'])
    const head=zh?['日期','店铺','商品编码','订单数','销售额','广告费','币种']:[pick(['date','Date']),pick(['shop','store']),pick(['sku','SKU']),'orders',pick(['sales','revenue']),pick(['ads','ad spend']),'currency']
    const withCost=chance(0.25),withNote=chance(0.2),currency=pick(['USD','EUR','cny'])
    if(withCost)head.push(zh?'成本':pick(['cost','total cost']))
    if(withNote)head.push(pick(['note','备注']))
    // A cell with the separator or a quote in it must be quoted. Others sometimes are.
    const cell=v=>{
      v=String(v)
      const must=v.includes(tab?'\t':',')||v.includes('"')||v.includes('\n')
      return must||chance(0.15)?'"'+v.replaceAll('"','""')+'"'+(chance(0.2)?' ':''):chance(0.1)?' '+v+' ':v
    }
    const rows=[],keys=[]
    for(let i=0,many=1+Math.floor(rnd()*6);i<many;i++){
      const date='2026-12-'+String(10+Math.floor(rnd()*4)),sku=pick(['A','B','C-1','sku_9','X.2'])
      if(keys.some(k=>k[0]===date&&k[1]===sku))continue
      keys.push([date,sku])
      const row=[date,shop,sku,chance(0.1)?0:Math.floor(rnd()*500),amount(),amount(),currency]
      if(withCost)row.push(chance(0.7)?amount():'')
      if(withNote)row.push(pick(['','ok','late, see "memo"','two\nlines']))
      rows.push(row)
    }
    const sep=tab?'\t':','
    const sales=[head,...rows].map(r=>r.map(cell).join(sep)).join(nl)+(chance(0.3)?nl:'')
    const c={name:'table '+n,sales}
    if(chance(0.6)){
      const lines=keys.filter(()=>chance(0.8)).map(([date,sku])=>[chance(0.15)?'2026-12-09':date,shop,sku,amount(),chance(0.1)?'GBP':currency.toUpperCase()])
      if(chance(0.1)&&lines.length)lines.push(lines[0])
      c.costs=[zh?['日期','店铺','商品编码','成本','币种']:['date','shop','sku','cost','currency'],...lines].map(r=>r.map(cell).join(sep)).join(nl)
    }
    if(zh)c.zh=true
    out.push(c)
  }
  return out
}

const answer=c=>{
  try{return {text:figuresFor(c.sales,c.costs,!!c.zh).text}}
  catch(e){if(!e||typeof e!=='object'||!('en' in e))throw e;return {en:e.en,zh:e.zh}}
}
const fuzz=process.argv.indexOf('--fuzz')
if(fuzz>0){
  // Take a table and insert, delete or swap the characters readers disagree about.
  let a=7
  const rnd=()=>{a|=0;a=a+0x6d2b79f5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296}
  const bits=['"','"','""',',','\n','\r','\r\n',' ','\t','\u00a0','\ufeff','x','1']
  const damage=text=>{
    const u=[...text]
    for(let k=1+Math.floor(rnd()*4);k>0;k--){
      const at=Math.floor(rnd()*(u.length+1)),bit=bits[Math.floor(rnd()*bits.length)]
      if(rnd()<0.7)u.splice(at,0,bit);else if(rnd()<0.5)u.splice(at,1);else u.splice(at,1,bit)
    }
    return u.join('')
  }
  const base=tables(200,99),out=[]
  for(let n=0;n<Number(process.argv[fuzz+1]);n++){
    const b=base[n%base.length],c={name:'damaged '+n,sales:damage(b.sales),...(b.costs===undefined?{}:{costs:rnd()<0.5?damage(b.costs):b.costs}),...(b.zh?{zh:true}:{})}
    out.push({...c,expect:answer(c)})
  }
  writeFileSync(process.argv[fuzz+2],JSON.stringify(out))
  console.log(out.length+' damaged cases, '+out.filter(c=>c.expect.text).length+' with figures')
  process.exit(0)
}
const old=JSON.parse(readFileSync(file,'utf8'))
const names=new Set(old.map(c=>c.name))
const all=[...old,...[...edges,...tables(90,20261218)].filter(c=>!names.has(c.name))]
  .map(({expect,...c})=>({...c,expect:answer(c)}))
const text=JSON.stringify(all,null,1)+'\n'
if(process.argv.includes('--check')){
  if(readFileSync(file,'utf8')!==text){console.error('tests/fixtures/dailyReport.cases.json is out of date. Run this script without --check.');process.exit(1)}
}else{
  writeFileSync(file,text)
  console.log(all.length+' cases, '+all.filter(c=>c.expect.text).length+' with figures')
}
