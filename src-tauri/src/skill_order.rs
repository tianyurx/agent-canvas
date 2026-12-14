//! Project a narrow class of instruction differences without forwarding Markdown.
//! Never use this hint to choose the authoritative rule or execute a skill.
use serde::Serialize;

#[derive(Clone, Copy, Debug, Serialize)]
pub(crate) struct OrderRule {
    line: usize,
    field: &'static str,
    direction: &'static str,
}

const FIELDS: &[&str] = &[
    "sequence_no",
    "sequence_id",
    "order_id",
    "created_at",
    "updated_at",
    "timestamp",
    "order_date",
];

fn definition(line: &str) -> Option<(&'static str, &'static str)> {
    // Reject separate sentences and alternatives. A field mentioned in
    // a later publishing step is not necessarily the verification key.
    if line
        .trim_end_matches(['.', '。'])
        .contains(['.', '。', ';', '；', '|'])
    {
        return None;
    }
    let words: Vec<_> = line
        .split(|ch: char| !ch.is_ascii_alphanumeric() && ch != '_')
        .filter(|s| !s.is_empty())
        .collect();
    let english = words
        .windows(2)
        .any(|pair| matches!(pair[0], "last" | "final" | "latest") && pair[1] == "order");
    if !english
        && ![
            "最后一笔订单",
            "最后一单",
            "最后一个订单",
            "最后订单",
            "末笔订单",
            "最新订单",
        ]
        .iter()
        .any(|phrase| line.contains(phrase))
    {
        return None;
    }
    if words.iter().any(|w| {
        matches!(
            *w,
            "not"
                | "never"
                | "ignore"
                | "example"
                | "instead"
                | "or"
                | "don"
                | "avoid"
                | "without"
                | "except"
                | "unless"
                | "if"
        )
    }) || [
        "示例", "不要", "不是", "不得", "禁止", "或", "而非", "?", "？",
    ]
    .iter()
    .any(|w| line.contains(w))
    {
        return None;
    }
    // A single unambiguous field and extremum in one instruction only.
    let mut keys = words
        .iter()
        .filter_map(|w| FIELDS.iter().copied().find(|f| f == w));
    let field = keys.next()?;
    if keys.next().is_some() {
        return None;
    }
    let directions = words
        .windows(2)
        .filter_map(|pair| match (pair[0], pair[1]) {
            ("max" | "maximum" | "highest" | "largest", f) if f == field => Some("max"),
            ("min" | "minimum" | "lowest" | "smallest", f) if f == field => Some("min"),
            _ => None,
        });
    let compact = line.replace([' ', '\t', '‘', '’', '*', '(', ')', '`', '的'], "");
    let cn = [("最大", "max"), ("最小", "min")]
        .into_iter()
        .filter_map(|(word, dir)| {
            (compact.contains(&format!("{word}{field}"))
                || compact.contains(&format!("{field}{word}")))
            .then_some(dir)
        });
    let mut matches = directions.chain(cn);
    let direction = matches.next()?;
    matches.next().is_none().then_some((field, direction))
}

pub(crate) fn extract(text: &str) -> Option<OrderRule> {
    if text.len() > 64 * 1024 || !text.contains('_') && !text.contains("timestamp") {
        return None;
    }
    let mut found = None;
    let mut header = false;
    let mut fence = None;
    let mut comment = false;
    for (index, raw) in text.lines().enumerate() {
        let line = raw.trim();
        if index == 0 && line == "---" {
            header = true;
            continue;
        }
        if header {
            header = !matches!(line, "---" | "...");
            continue;
        }
        if let Some(marker) = fence {
            if line == marker {
                fence = None;
            }
            continue;
        }
        if comment || line.contains("<!--") {
            comment = !line.contains("-->");
            continue;
        }
        if line.starts_with("```") || line.starts_with("~~~") {
            let marker = line.as_bytes()[0];
            fence = Some(&line[..line.bytes().take_while(|c| *c == marker).count()]);
            continue;
        }
        if line.len() > 512
            || raw.starts_with("    ")
            || raw.starts_with('\t')
            || line.starts_with('>')
        {
            continue;
        }
        if let Some((field, direction)) = definition(&line.to_ascii_lowercase()) {
            if found.is_some() {
                return None;
            }
            found = Some(OrderRule {
                line: index + 1,
                field,
                direction,
            });
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_explicit_rules_only() {
        let rule = extract("---\ndescription: last order by maximum order_id\n---\n最后一笔订单按 sequence_no 最大的记录确定。").unwrap();
        assert_eq!(
            (rule.line, rule.field, rule.direction),
            (4, "sequence_no", "max")
        );
        let rule = extract("Final order = MIN(created_at)").unwrap();
        assert_eq!((rule.field, rule.direction), ("created_at", "min"));
        for text in [
            "Publish notes for the highest order_id",
            "Example: last order by max(order_id)",
            "Last order is not the highest order_id",
            "Last order by highest private_field",
            "Check the last order. Publish highest order_id separately.",
            "Last order by max(order_id) or max(sequence_no)",
            "Last order by max(order_id)\nLast order by max(sequence_no)",
            "~~~md\nLast order by max(order_id)\n~~~",
            "<!--\nLast order by max(order_id)\n-->",
            "> Last order by max(order_id)",
        ] {
            assert!(extract(text).is_none(), "{text}");
        }
    }
}
