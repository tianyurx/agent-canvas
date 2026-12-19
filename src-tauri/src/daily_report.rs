//! commerce.daily.v1 in Rust. The same arithmetic as `src/dailyReport.ts`, in whole cents.
//! Both implementations run the cases in `tests/fixtures/dailyReport.cases.json`, so a change
//! to one must change the other. Agents explain these figures and never produce them.

use regex::Regex;
use crate::workflow_store::Workflow;
use std::collections::BTreeMap;
use std::sync::OnceLock;

pub const RULE: &str = "commerce.daily.v1";
const MARKER: &str = "[commerce.daily.v1]";
const MAX_ROWS: usize = 200;

/// A refusal in both languages, like `DraftError` in the front end.
#[derive(Debug, Clone, PartialEq)]
pub struct Fail {
    pub en: String,
    pub zh: String,
}

fn fail<T>(en: impl Into<String>, zh: impl Into<String>) -> Result<T, Fail> {
    Err(Fail { en: en.into(), zh: zh.into() })
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Field {
    Date,
    Shop,
    Sku,
    Orders,
    Sales,
    Ads,
    Cost,
    Currency,
}

const FIELDS: [Field; 8] = [
    Field::Date,
    Field::Shop,
    Field::Sku,
    Field::Orders,
    Field::Sales,
    Field::Ads,
    Field::Cost,
    Field::Currency,
];

impl Field {
    fn names(self) -> &'static [&'static str] {
        match self {
            Field::Date => &["date", "日期"],
            Field::Shop => &["shop", "store", "店铺"],
            Field::Sku => &["sku", "商品编码"],
            Field::Orders => &["orders", "订单数", "订单"],
            Field::Sales => &["sales", "revenue", "销售额"],
            Field::Ads => &["ads", "ad spend", "广告费"],
            Field::Cost => &["cost", "total cost", "成本", "总成本"],
            Field::Currency => &["currency", "币种"],
        }
    }
    fn en(self) -> &'static str {
        self.names()[0]
    }
    fn zh(self) -> &'static str {
        self.names().last().unwrap()
    }
}

/// JavaScript's `trim`: white space plus the byte order mark, without U+0085.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

/// Papaparse chooses the line break from the first lines of the text.
fn line_break(text: &str) -> &'static str {
    let r: Vec<&str> = text.split('\r').collect();
    let n: Vec<&str> = text.split('\n').collect();
    let n_first = n.len() > 1 && n[0].encode_utf16().count() < r[0].encode_utf16().count();
    if r.len() == 1 || n_first {
        return "\n";
    }
    let with_n = r.iter().filter(|x| x.starts_with('\n')).count();
    if with_n * 2 >= r.len() { "\r\n" } else { "\r" }
}

/// Reads delimited text like papaparse with `skipEmptyLines` and a preview of `MAX_ROWS + 2`.
/// None means the reader reported an error (a quote that does not open or close properly).
fn parse(text: &str, delim: char) -> Option<Vec<Vec<String>>> {
    let preview = MAX_ROWS + 2;
    let nl = line_break(text);
    let chars: Vec<char> = text.chars().collect();
    let nlc: Vec<char> = nl.chars().collect();
    let at = |i: usize, pat: &[char]| chars.len() >= i + pat.len() && chars[i..i + pat.len()] == *pat;
    let mut rows: Vec<Vec<String>> = vec![];
    if chars.is_empty() {
        return Some(rows);
    }
    let mut row: Vec<String> = vec![];
    let mut i = 0;
    loop {
        let mut field = String::new();
        let mut row_ends = false;
        if chars.get(i) == Some(&'"') {
            i += 1;
            loop {
                let Some(q) = (i..chars.len()).find(|&k| chars[k] == '"') else {
                    return None;
                };
                field.extend(&chars[i..q]);
                if q + 1 >= chars.len() {
                    i = chars.len();
                    row_ends = true;
                    break;
                }
                if chars[q + 1] == '"' {
                    field.push('"');
                    i = q + 2;
                    continue;
                }
                if chars[q + 1] == delim {
                    i = q + 2;
                    break;
                }
                if at(q + 1, &nlc) {
                    i = q + 1 + nlc.len();
                    row_ends = true;
                    break;
                }
                return None;
            }
        } else {
            let mut k = i;
            while k < chars.len() && chars[k] != delim && !at(k, &nlc) {
                k += 1;
            }
            field.extend(&chars[i..k]);
            if k >= chars.len() {
                i = k;
                row_ends = true;
            } else if chars[k] == delim {
                i = k + 1;
            } else {
                i = k + nlc.len();
                row_ends = true;
            }
        }
        row.push(field);
        if row_ends {
            rows.push(std::mem::take(&mut row));
            if rows.len() >= preview || i >= chars.len() {
                break;
            }
        } else if i >= chars.len() {
            // The text ends right after a delimiter: one more, empty, cell.
            row.push(String::new());
            rows.push(std::mem::take(&mut row));
            break;
        }
    }
    rows.retain(|r| !(r.len() == 1 && r[0].is_empty()));
    Some(rows)
}

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).unwrap())
}

/// Accepts 1234.5 and 1,234.50. Refuses symbols, formulas, signs and a third decimal.
pub fn cents(raw: &str) -> Option<i64> {
    static R: OnceLock<Regex> = OnceLock::new();
    let m = re(&R, r"^([0-9]{1,12}|[0-9]{1,3}(?:,[0-9]{3}){1,3})(?:\.([0-9]{1,2}))?$").captures(js_trim(raw))?;
    let whole: i64 = m[1].replace(',', "").parse().ok()?;
    let frac = m.get(2).map_or("", |f| f.as_str());
    Some(whole * 100 + format!("{frac:0<2}").parse::<i64>().ok()?)
}

pub fn money(cents: i64) -> String {
    let a = cents.abs();
    format!("{}{}.{:02}", if cents < 0 { "-" } else { "" }, a / 100, a % 100)
}

fn real_date(v: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    if !re(&R, r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$").is_match(v) {
        return false;
    }
    let (y, m, d): (i64, i64, i64) = (v[0..4].parse().unwrap(), v[5..7].parse().unwrap(), v[8..10].parse().unwrap());
    let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let days = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if leap { 29 } else { 28 },
        _ => return false,
    };
    (1..=days).contains(&d)
}

struct Row {
    date: String,
    shop: String,
    sku: String,
    currency: String,
    where_: usize,
    cells: Vec<(Field, String)>,
}

impl Row {
    fn get(&self, f: Field) -> &str {
        self.cells.iter().find(|(k, _)| *k == f).map_or("", |(_, v)| v.as_str())
    }
    fn amount(&self, f: Field) -> Result<i64, Fail> {
        match cents(self.get(f)) {
            Some(n) => Ok(n),
            None => fail(
                format!("row {}: {} is not a valid amount.", self.where_, f.en()),
                format!("第 {} 行：「{}」不是有效金额。", self.where_, f.zh()),
            ),
        }
    }
}

// Messages that name the table are completed by the caller of `amount`.
fn named(table: (&str, &str), f: Fail) -> Fail {
    // `amount` returns "row N: ..." in English and "第 N 行：..." in Chinese.
    Fail { en: format!("{}, {}", table.0, f.en), zh: format!("{}{}", table.1, f.zh) }
}

fn table(raw: &str, need: &[Field], en: &str, zh: &str) -> Result<(Vec<String>, Vec<Row>), Fail> {
    let text = js_trim(raw);
    let first = text.split('\n').next().unwrap_or("");
    let delim = if first.contains('\t') { '\t' } else { ',' };
    let read = parse(text, delim);
    let Some(data) = read.filter(|d| d.len() >= 2) else {
        return fail(
            format!("{en}: use a header row and at least one data row."),
            format!("{zh}：需要一行表头和至少一行数据。"),
        );
    };
    if data.len() > MAX_ROWS + 1 {
        return fail(format!("{en}: use up to {MAX_ROWS} rows."), format!("{zh}：最多 {MAX_ROWS} 行。"));
    }
    let mut at: Vec<(Field, usize)> = vec![];
    let mut ignored = vec![];
    for (i, h) in data[0].iter().enumerate() {
        let name = js_trim(h.strip_prefix('\u{feff}').unwrap_or(h));
        let lower = name.to_lowercase();
        let Some(f) = FIELDS.iter().copied().find(|f| f.names().contains(&lower.as_str())) else {
            ignored.push(name.to_string());
            continue;
        };
        if at.iter().any(|(k, _)| *k == f) {
            return fail(format!("{en}: the column {name} appears twice."), format!("{zh}：列「{name}」重复。"));
        }
        at.push((f, i));
    }
    for f in need {
        if !at.iter().any(|(k, _)| k == f) {
            return fail(format!("{en}: add the column {}.", f.en()), format!("{zh}：缺少列「{}」。", f.zh()));
        }
    }
    let mut rows = vec![];
    for (i, row) in data[1..].iter().enumerate() {
        let where_ = i + 2;
        if row.len() != data[0].len() {
            return fail(
                format!("{en}, row {where_}: the number of cells does not match the header."),
                format!("{zh}第 {where_} 行：单元格数量与表头不一致。"),
            );
        }
        let cells: Vec<(Field, String)> = at.iter().map(|(f, k)| (*f, js_trim(&row[*k]).to_string())).collect();
        let r = Row { date: String::new(), shop: String::new(), sku: String::new(), currency: String::new(), where_, cells };
        let (date, shop, sku) = (r.get(Field::Date).to_string(), r.get(Field::Shop).to_string(), r.get(Field::Sku).to_string());
        let currency = r.get(Field::Currency).to_uppercase();
        if !real_date(&date) {
            return fail(
                format!("{en}, row {where_}: write the date as 2026-01-31."),
                format!("{zh}第 {where_} 行：日期请写成 2026-01-31。"),
            );
        }
        static SHOP: OnceLock<Regex> = OnceLock::new();
        static SKU: OnceLock<Regex> = OnceLock::new();
        if !re(&SHOP, r"^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$").is_match(&shop)
            || !re(&SKU, r"^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$").is_match(&sku)
        {
            return fail(
                format!("{en}, row {where_}: check the shop and SKU."),
                format!("{zh}第 {where_} 行：请检查店铺和 SKU。"),
            );
        }
        static CUR: OnceLock<Regex> = OnceLock::new();
        if !re(&CUR, r"^[A-Z]{3}$").is_match(&currency) {
            return fail(
                format!("{en}, row {where_}: use a currency such as USD."),
                format!("{zh}第 {where_} 行：币种请写成 USD 这样的代码。"),
            );
        }
        rows.push(Row { date, shop, sku, currency, ..r });
    }
    Ok((ignored, rows))
}

#[derive(Debug, Clone, PartialEq)]
pub enum Gap {
    Missing,
    Date(String),
    Currency(String),
    Duplicate,
}

impl Gap {
    fn text(&self, zh: bool) -> String {
        let l = |en: String, cn: String| if zh { cn } else { en };
        match self {
            Gap::Missing => l("cost missing".into(), "缺少成本".into()),
            Gap::Date(d) => l(format!("cost is for {d}, not this date"), format!("成本是 {d} 的，日期不符")),
            Gap::Currency(c) => l(format!("cost is in {c}"), format!("成本币种是 {c}，不一致")),
            Gap::Duplicate => l("cost listed twice".into(), "成本重复".into()),
        }
    }
}

struct CostEntry {
    date: String,
    shop: String,
    sku: String,
    currency: String,
    cost: i64,
}

fn read_costs(raw: &str) -> Result<Vec<CostEntry>, Fail> {
    let (en, zh) = ("Cost table", "成本表");
    let (_, rows) = table(raw, &[Field::Date, Field::Shop, Field::Sku, Field::Cost, Field::Currency], en, zh)?;
    rows.into_iter()
        .map(|r| {
            let cost = r.amount(Field::Cost).map_err(|f| named((en, zh), f))?;
            Ok(CostEntry { date: r.date, shop: r.shop, sku: r.sku, currency: r.currency, cost })
        })
        .collect()
}

fn lookup(entries: &[CostEntry], r: &Row) -> Result<i64, Gap> {
    let same: Vec<&CostEntry> = entries.iter().filter(|e| e.shop == r.shop && e.sku == r.sku).collect();
    let hits: Vec<&&CostEntry> = same.iter().filter(|e| e.date == r.date).collect();
    if hits.len() > 1 {
        return Err(Gap::Duplicate);
    }
    let Some(hit) = hits.first() else {
        return Err(match same.iter().map(|e| e.date.as_str()).max() {
            Some(d) => Gap::Date(d.to_string()),
            None => Gap::Missing,
        });
    };
    if hit.currency == r.currency { Ok(hit.cost) } else { Err(Gap::Currency(hit.currency.clone())) }
}

struct Line {
    date: String,
    sku: String,
    currency: String,
    orders: i64,
    sales: i64,
    ads: i64,
    cost: Option<i64>,
    ads_per_order: Option<i64>,
    contribution: Option<i64>,
    gap: Option<Gap>,
}

struct Report {
    shop: String,
    lines: Vec<Line>,
}

fn calculate(sales: &str, entries: &[CostEntry]) -> Result<Report, Fail> {
    let (en, zh) = ("Sales table", "销售表");
    let (_, rows) = table(
        sales,
        &[Field::Date, Field::Shop, Field::Sku, Field::Orders, Field::Sales, Field::Ads, Field::Currency],
        en,
        zh,
    )?;
    let mut shops: Vec<&str> = vec![];
    for r in &rows {
        if !shops.contains(&r.shop.as_str()) {
            shops.push(&r.shop);
        }
    }
    if shops.len() > 1 {
        return fail("One run covers one shop. Split the sales table.", "一次运行只处理一个店铺，请拆分销售表。");
    }
    let mut seen: Vec<(&str, &str, &str)> = vec![];
    let mut lines = vec![];
    for r in &rows {
        let key = (r.date.as_str(), r.shop.as_str(), r.sku.as_str());
        if seen.contains(&key) {
            return fail(
                format!("Sales table, row {}: this date and SKU appear twice.", r.where_),
                format!("销售表第 {} 行：同一日期和 SKU 重复。", r.where_),
            );
        }
        seen.push(key);
        let count = r.get(Field::Orders);
        static COUNT: OnceLock<Regex> = OnceLock::new();
        if !re(&COUNT, r"^[0-9]{1,9}$").is_match(count) {
            return fail(
                format!("Sales table, row {}: orders must be a whole number.", r.where_),
                format!("销售表第 {} 行：订单数必须是整数。", r.where_),
            );
        }
        let orders: i64 = count.parse().unwrap();
        let named = |f| named((en, zh), f);
        let sold = r.amount(Field::Sales).map_err(named)?;
        let ads = r.amount(Field::Ads).map_err(named)?;
        let (cost, gap) = if !r.get(Field::Cost).is_empty() {
            (Some(r.amount(Field::Cost).map_err(named)?), None)
        } else {
            match lookup(entries, r) {
                Ok(c) => (Some(c), None),
                Err(g) => (None, Some(g)),
            }
        };
        lines.push(Line {
            date: r.date.clone(),
            sku: r.sku.clone(),
            currency: r.currency.clone(),
            orders,
            sales: sold,
            ads,
            cost,
            ads_per_order: if orders > 0 { Some((2 * ads + orders) / (2 * orders)) } else { None },
            contribution: cost.map(|c| sold - ads - c),
            gap,
        });
    }
    Ok(Report { shop: shops[0].to_string(), lines })
}

fn report_text(r: &Report, zh: bool) -> String {
    let l = |en: &'static str, cn: &'static str| if zh { cn } else { en };
    let unknown = l("unknown", "未知");
    let rows = r.lines.iter().map(|x| {
        [
            x.date.clone(),
            x.sku.clone(),
            x.orders.to_string(),
            money(x.sales),
            money(x.ads),
            x.ads_per_order.map_or(l("no orders", "无订单").to_string(), money),
            x.cost.map_or(unknown.to_string(), money),
            x.contribution.map_or(unknown.to_string(), money),
            x.currency.clone(),
            x.gap.as_ref().map_or(String::new(), |g| g.text(zh)),
        ]
        .join(" | ")
    });
    let mut out = vec![
        MARKER.to_string(),
        l(
            "Calculated by Canvas. Quote these figures as they are. Do not recalculate them or fill in unknown values.",
            "由 Canvas 计算。请原样引用，不要重新计算，也不要补填未知数值。",
        )
        .to_string(),
        format!("{}{}", l("Shop: ", "店铺："), r.shop),
        l(
            "Date | SKU | Orders | Sales | Ads | Ads per order | Cost | Contribution | Currency | Gap",
            "日期 | SKU | 订单数 | 销售额 | 广告费 | 每单广告费 | 成本 | 贡献额 | 币种 | 缺口",
        )
        .to_string(),
    ];
    out.extend(rows);
    out.push(l("Contribution = sales − ads − cost", "贡献额 = 销售额 − 广告费 − 成本").to_string());
    out.join("\n")
}

/// The figures table for a sales table and an optional cost table. Never trusts text from a chat.
pub fn figures_for(sales: &str, costs: Option<&str>, zh: bool) -> Result<String, Fail> {
    let entries = match costs {
        Some(c) if !js_trim(c).is_empty() => read_costs(c)?,
        _ => vec![],
    };
    let report = calculate(sales, &entries)?;
    if entries.iter().any(|e| e.shop != report.shop) {
        return fail("The cost table includes another shop. Remove those rows.", "成本表里有其他店铺的数据，请先移除。");
    }
    Ok(report_text(&report, zh))
}

/// The figures a run of this workflow needs, or None when it has no calculation rule.
/// A `figures` value in `values` is never read: it comes from the sales and cost tables only.
pub fn derive(w: &Workflow, values: &BTreeMap<String, String>) -> Result<Option<String>, String> {
    if w.rules.is_empty() {
        return Ok(None);
    }
    if w.rules.iter().any(|r| r != RULE) {
        return Err("This version of Canvas does not know a calculation rule in this workflow.".into());
    }
    if !w.inputs.iter().any(|i| i.id == "sales") || !w.inputs.iter().any(|i| i.id == "figures" && !i.required) {
        return Err("The daily report rule needs an input named sales and an optional input named figures.".into());
    }
    let sales = values.get("sales").map_or("", |s| s.as_str());
    figures_for(sales, values.get("costs").map(|s| s.as_str()), w.language == "zh-CN")
        .map(Some)
        .map_err(|f| if w.language == "zh-CN" { f.zh } else { f.en })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    // The same file is read by tests/dailyReport.test.mjs.
    const CASES: &str = include_str!("../../tests/fixtures/dailyReport.cases.json");

    #[test]
    fn every_shared_case_gives_the_same_answer_as_the_front_end() {
        let cases: Vec<Value> = serde_json::from_str(CASES).unwrap();
        assert!(cases.len() >= 60, "the fixture lost cases");
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let zh = c["zh"].as_bool().unwrap_or(false);
            let got = figures_for(c["sales"].as_str().unwrap(), c["costs"].as_str(), zh);
            match (&got, &c["expect"]) {
                (Ok(text), e) if e.get("text").is_some() => assert_eq!(text, e["text"].as_str().unwrap(), "{name}"),
                (Err(f), e) if e.get("en").is_some() => {
                    assert_eq!((f.en.as_str(), f.zh.as_str()), (e["en"].as_str().unwrap(), e["zh"].as_str().unwrap()), "{name}")
                }
                _ => panic!("{name}: got {got:?}, expected {}", c["expect"]),
            }
        }
    }

    #[test]
    fn the_known_case_loses_money_on_a_and_makes_it_on_b() {
        let sales = "date,shop,sku,orders,sales,ads,currency\n2026-12-15,Demo,A,25,1000,100,USD\n2026-12-15,Demo,B,20,1000,200,USD";
        let costs = "date,shop,sku,cost,currency\n2026-12-15,Demo,A,950,USD\n2026-12-15,Demo,B,550,USD";
        let text = figures_for(sales, Some(costs), false).unwrap();
        assert!(text.contains("2026-12-15 | A | 25 | 1000.00 | 100.00 | 4.00 | 950.00 | -50.00 | USD | \n"), "{text}");
        assert!(text.contains("2026-12-15 | B | 20 | 1000.00 | 200.00 | 10.00 | 550.00 | 250.00 | USD | \n"), "{text}");
    }
}
