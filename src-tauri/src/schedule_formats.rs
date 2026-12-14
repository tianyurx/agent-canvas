//! Narrow edits to an existing local start or active flag. Parse once for meaning
//! and once for byte ranges. Never serialize a settings file back over itself.
use jsonc_parser::{ast::Value as Node, parse_to_ast};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy)]
enum Timing<'a> {
    Later(u16),
    At(&'a str),
}
fn clock(hour: &str, minute: &str, timing: Timing<'_>) -> Option<(String, String)> {
    fn number(s: &str) -> Option<u16> {
        if !(1..=2).contains(&s.len()) || !s.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        s.parse().ok()
    }
    let (h, m) = (number(hour)?, number(minute)?);
    if h >= 24 || m >= 60 {
        return None;
    }
    let shift = match timing {
        Timing::Later(delta) => delta,
        Timing::At(at) => {
            let (h, m) = at.split_once(':')?;
            return (number(h)? < 24 && number(m)? < 60).then(|| (h.to_owned(), m.to_owned()));
        }
    };
    if !matches!(shift, 5 | 10 | 15 | 30 | 60 | 90 | 120) {
        return None;
    }
    let start = h * 60 + m + shift;
    (start < 24 * 60).then(|| {
        (
            format!("{:0width$}", start / 60, width = hour.len()),
            format!("{:0width$}", start % 60, width = minute.len()),
        )
    })
}

fn local(row: &Value) -> bool {
    ["timezone", "timeZone", "time_zone", "tz", "fireAt"]
        .iter()
        .all(|&k| row.get(k).is_none())
}

#[cfg(test)]
fn shift_rule(rule: &str, minutes: u16) -> Option<String> {
    retime_rule(rule, Timing::Later(minutes))
}
fn retime_rule(rule: &str, minutes: Timing<'_>) -> Option<String> {
    let (prefix, body) = rule.split_at(if rule.starts_with("RRULE:") { 6 } else { 0 });
    let mut parts = HashMap::new();
    for part in body.split(';') {
        let (key, value) = part.split_once('=')?;
        if parts.insert(key, value).is_some() {
            return None;
        }
        match (key, value) {
            ("BYHOUR" | "BYMINUTE", _)
            | ("FREQ", "DAILY" | "WEEKLY")
            | ("INTERVAL", "1")
            | ("BYSECOND", "0" | "00") => (),
            ("BYDAY", days) => {
                let mut seen = HashSet::new();
                for day in days.split(',') {
                    if !matches!(day, "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU")
                        || !seen.insert(day)
                    {
                        return None;
                    }
                }
            }
            _ => return None,
        }
    }
    if *parts.get("FREQ")? == "WEEKLY" && !parts.contains_key("BYDAY") {
        return None;
    }
    let (hour, minute) = clock(parts.get("BYHOUR")?, parts.get("BYMINUTE")?, minutes)?;
    let mut next = prefix.to_owned();
    for (i, part) in body.split(';').enumerate() {
        if i != 0 {
            next.push(';');
        }
        match part.split_once('=')?.0 {
            "BYHOUR" => next.push_str(&format!("BYHOUR={hour}")),
            "BYMINUTE" => next.push_str(&format!("BYMINUTE={minute}")),
            _ => next.push_str(part),
        }
    }
    Some(next)
}

enum Edit<'a> {
    Shift(Timing<'a>),
    SetActive(bool),
}
impl Edit<'_> {
    fn current(&self) -> bool {
        !matches!(self, Self::SetActive(true))
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn restore_clock(source: &str, text: &str, id: &str, time: &str) -> Option<String> {
    let edit = Edit::Shift(Timing::At(time));
    match source {
        "codex" => edit_codex(text, id, edit),
        "claude" | "cowork" => edit_claude(text, id, edit),
        _ => None,
    }
}

// Extract only numeric tokens, with their original zero padding.
#[cfg(target_os = "macos")]
pub(crate) fn clock_value(source: &str, text: &str, id: &str) -> Option<String> {
    let (hour, minute) = match source {
        "codex" => {
            let row = toml::from_str::<Value>(text).ok()?;
            if row["id"] != id {
                return None;
            }
            let rule = row["rrule"].as_str()?;
            let raw = rule.strip_prefix("RRULE:").unwrap_or(rule);
            let get = |prefix: &str| {
                raw.split(';')
                    .find_map(|part| part.strip_prefix(prefix))
                    .map(str::to_owned)
            };
            (get("BYHOUR=")?, get("BYMINUTE=")?)
        }
        "claude" | "cowork" => {
            let doc = serde_json::from_str::<Value>(text).ok()?;
            let row = doc["scheduledTasks"]
                .as_array()?
                .iter()
                .find(|item| item["id"] == id)?;
            let mut fields = row["cronExpression"].as_str()?.split_ascii_whitespace();
            let minute = fields.next()?;
            (fields.next()?.to_owned(), minute.to_owned())
        }
        _ => return None,
    };
    let time = format!("{hour}:{minute}");
    (restore_clock(source, text, id, &time)? == text).then_some(time)
}

pub(crate) fn set_active(source: &str, text: &str, id: &str, active: bool) -> Option<String> {
    match source {
        "codex" => edit_codex(text, id, Edit::SetActive(active)),
        "claude" | "cowork" => edit_claude(text, id, Edit::SetActive(active)),
        _ => None,
    }
}

pub(crate) fn codex(text: &str, id: &str, minutes: u16) -> Option<String> {
    edit_codex(text, id, Edit::Shift(Timing::Later(minutes)))
}

fn edit_codex(text: &str, id: &str, edit: Edit<'_>) -> Option<String> {
    let status = |active: bool| if active { "ACTIVE" } else { "PAUSED" };
    let mut expected: Value = toml::from_str(text).ok()?;
    if id.is_empty()
        || expected["id"] != id
        || expected["status"] != status(edit.current())
        || !matches!(expected["kind"].as_str(), Some("cron" | "heartbeat"))
        || !local(&expected)
    {
        return None;
    }
    let doc = toml_edit::Document::parse(text).ok()?;
    let (field, replacement) = match edit {
        Edit::Shift(minutes) => ("rrule", retime_rule(expected["rrule"].as_str()?, minutes)?),
        Edit::SetActive(active) => ("status", status(active).to_owned()),
    };
    let span = doc.as_table().get(field)?.span()?;
    let literal = expected[field].as_str()?;
    let raw = text.get(span.clone())?;
    if literal.len() > 400 || (raw != format!("'{literal}'") && raw != format!("\"{literal}\"")) {
        return None;
    }
    let mut out = text.to_owned();
    out.replace_range(span.start + 1..span.end - 1, &replacement);
    expected[field] = Value::String(replacement);
    (toml::from_str::<Value>(&out).ok()? == expected).then_some(out)
}

// A map deserializer can silently retain the last duplicate. Check every
// decoded property name before relying on either parser's chosen value.
fn unique(node: &Node<'_>) -> bool {
    match node {
        Node::Array(a) => a.elements.iter().all(unique),
        Node::Object(o) => {
            let mut names = HashSet::new();
            o.properties
                .iter()
                .all(|p| names.insert(p.name.as_str()) && unique(&p.value))
        }
        _ => true,
    }
}

fn weekdays(field: &str) -> bool {
    fn day(s: &str) -> Option<usize> {
        ["0", "1", "2", "3", "4", "5", "6", "7"]
            .iter()
            .position(|d| *d == s)
            .or_else(|| {
                ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"]
                    .iter()
                    .position(|d| *d == s)
            })
    }
    field == "*"
        || field.split(',').all(|item| match item.split_once('-') {
            Some((a, b)) => day(a).zip(day(b)).is_some_and(|(x, y)| x < y),
            None => day(item).is_some(),
        })
}

#[cfg(test)]
fn shift_cron(rule: &str, minutes: u16) -> Option<String> {
    retime_cron(rule, Timing::Later(minutes))
}
fn retime_cron(rule: &str, minutes: Timing<'_>) -> Option<String> {
    if rule.len() > 160
        || !rule
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b" *,-".contains(&b))
    {
        return None;
    }
    let mut fields = rule.split_ascii_whitespace();
    let minute = fields.next()?;
    let hour = fields.next()?;
    if fields.next()? != "*"
        || fields.next()? != "*"
        || !weekdays(fields.next()?)
        || fields.next().is_some()
    {
        return None;
    }
    let (h, m) = clock(hour, minute, minutes)?;
    let start = rule.find(minute)?;
    let rest = start + minute.len();
    let second = rest + rule.get(rest..)?.find(hour)?;
    let mut result = rule.to_owned();
    result.replace_range(second..second + hour.len(), &h);
    result.replace_range(start..rest, &m);
    Some(result)
}

pub(crate) fn claude(text: &str, id: &str, minutes: u16) -> Option<String> {
    edit_claude(text, id, Edit::Shift(Timing::Later(minutes)))
}

fn edit_claude(text: &str, id: &str, edit: Edit<'_>) -> Option<String> {
    // Strict JSON first, including the serde depth limit.
    let mut expected: Value = serde_json::from_str(text).ok()?;
    let tree = parse_to_ast(text, &Default::default(), &Default::default())
        .ok()?
        .value?;
    if id.is_empty() || !unique(&tree) {
        return None;
    }
    let mut ids = HashSet::new();
    let mut index = None;
    for (i, row) in expected["scheduledTasks"].as_array()?.iter().enumerate() {
        let key = row["id"].as_str()?;
        if key.is_empty() || !ids.insert(key) {
            return None;
        }
        if key == id {
            index = Some(i);
        }
    }
    let i = index?;
    let row = &mut expected["scheduledTasks"][i];
    if row["enabled"] != edit.current() || !local(row) {
        return None;
    }
    let rule = row["cronExpression"].as_str()?;
    let entry = tree
        .as_object()?
        .get_array("scheduledTasks")?
        .elements
        .get(i)?
        .as_object()?;
    if entry.get_string("id")?.value != id {
        return None;
    }
    let mut out = text.to_owned();
    match edit {
        Edit::Shift(minutes) => {
            let span = entry.get_string("cronExpression")?.range;
            if text.get(span.start..span.end)? != format!("\"{rule}\"") {
                return None;
            }
            let replacement = retime_cron(rule, minutes)?;
            out.replace_range(span.start + 1..span.end - 1, &replacement);
            row["cronExpression"] = Value::String(replacement);
        }
        Edit::SetActive(active) => {
            let span = entry.get_boolean("enabled")?.range;
            if text.get(span.start..span.end)? != (!active).to_string() {
                return None;
            }
            out.replace_range(span.start..span.end, &active.to_string());
            row["enabled"] = Value::Bool(active);
        }
    }
    (serde_json::from_str::<Value>(&out).ok()? == expected).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn automation(rule: &str) -> String {
        format!("id='job'\r\nkind='heartbeat'\r\nstatus='ACTIVE'\r\nprompt='Reminder {rule}'\r\nrrule = \"{rule}\" # keep\r\nupdated_at=12\r\n")
    }

    #[test]
    fn codex_edits_only_one_literal() {
        let text = automation("RRULE:FREQ=DAILY;BYHOUR=21;BYMINUTE=0;BYSECOND=0");
        assert_eq!(
            codex(&text, "job", 15).unwrap(),
            text.replace("BYMINUTE=0;BYSECOND=0\"", "BYMINUTE=15;BYSECOND=0\"")
        );
        let weekly = "id='job'\nstatus='ACTIVE'\nkind='cron'\nrrule='FREQ=WEEKLY;BYDAY=MO,WE;BYMINUTE=58;BYHOUR=9;INTERVAL=1'\n";
        assert_eq!(
            codex(weekly, "job", 15).unwrap(),
            weekly.replace("58;BYHOUR=9", "13;BYHOUR=10")
        );
        assert!(codex(&text, "other", 15).is_none());
        assert!(codex(&text.replace("ACTIVE", "PAUSED"), "job", 15).is_none());
        assert!(codex(&text.replace("heartbeat", "unknown"), "job", 15).is_none());
        for extra in ["timezone='UTC'", "timeZone='UTC'", "rrule='x'", "id='job'"] {
            assert!(codex(&format!("{text}{extra}"), "job", 15).is_none());
        }
    }

    #[test]
    fn ambiguous_recurrence_is_unsupported() {
        for rule in [
            "FREQ=WEEKLY;BYHOUR=12;BYMINUTE=1",
            "FREQ=DAILY;BYHOUR=12,16;BYMINUTE=1",
            "FREQ=DAILY;BYHOUR=12;BYMINUTE=1;BYHOUR=12",
            "FREQ=DAILY;BYHOUR=12;BYMINUTE=1;BYSECOND=30",
            "FREQ=DAILY;BYHOUR=12;BYMINUTE=1;COUNT=2",
            "FREQ=DAILY;BYHOUR=23;BYMINUTE=45",
            "FREQ=DAILY;BYHOUR=24;BYMINUTE=0",
            "FREQ=DAILY;BYHOUR=10;BYMINUTE=60",
            "FREQ=DAILY;BYHOUR=10;BYMINUTE=0;BYDAY=XX",
            "FREQ=DAILY;BYHOUR=10",
        ] {
            assert!(codex(&automation(rule), "job", 15).is_none(), "{rule}");
        }
        for shift in [0, 1, 14, 121, u16::MAX] {
            assert!(shift_rule("FREQ=DAILY;BYHOUR=9;BYMINUTE=15", shift).is_none());
            assert!(shift_cron("15 9 * * *", shift).is_none());
        }
    }

    const INDEX: &str = r#"{"scheduledTasks":[
        {"id":"peer","enabled":true,"cronExpression":"0 21 * * *"},
        {"id":"job","enabled":true,"displayName":"🌅 0 21 * * *","cronExpression": "0 21 * * *"}
    ]}"#;

    #[test]
    fn pauses_explicit_disambiguated_flags_and_preserves_unrelated_fields() {
        let raw = automation("FREQ=DAILY;BYHOUR=9;BYMINUTE=0");
        let paused = set_active("codex", &raw, "job", false).unwrap();
        assert_eq!(paused, raw.replace("'ACTIVE'", "'PAUSED'"));
        assert_eq!(set_active("codex", &paused, "job", true).unwrap(), raw);
        assert!(set_active("codex", &raw.replace("status=", "other="), "job", false).is_none());
        assert!(set_active("codex", &paused, "job", false).is_none());
        for provider in ["claude", "cowork"] {
            let next = set_active(provider, INDEX, "job", false).unwrap();
            assert_eq!(
                next,
                INDEX.replace("true,\"displayName", "false,\"displayName")
            );
            assert_eq!(set_active(provider, &next, "job", true).unwrap(), INDEX);
            for unsafe_text in [
                INDEX.replace("peer", "job"),
                INDEX.replace("true", r#"true,"en\u0061bled":true"#),
                INDEX.replace("true", r#"true,"fireAt":515"#),
                INDEX.replace("true", r#"true,"timezone":"UTC""#),
            ] {
                assert!(set_active(provider, &unsafe_text, "job", false).is_none());
            }
        }
        assert!(set_active("launchd", INDEX, "job", false).is_none());
    }

    #[test]
    fn claude_edits_one_entry_without_reformatting() {
        assert_eq!(
            claude(INDEX, "job", 15).unwrap(),
            INDEX.replace(": \"0 21", ": \"15 21")
        );
        assert_eq!(
            shift_cron("58  9 * * MON,WED", 15).unwrap(),
            "13  10 * * MON,WED"
        );
        assert_eq!(shift_cron("0 20 * * 1-5", 120).unwrap(), "0 22 * * 1-5");
        assert!(claude(INDEX, "wrong", 15).is_none());
    }

    #[test]
    fn claude_rejects_duplicate_ids_decoded_keys_and_unsupported_fields() {
        for malformed in [
            INDEX.replace("peer", "job"),
            INDEX.replace(r#""job""#, r#""job","i\u0064":"job""#),
            INDEX.replace(r#""job""#, r#""job","cronExpression":"30 22 * * *""#),
            INDEX.replace("true", "false"),
            INDEX.replace("true", r#"true,"fireAt":1"#),
            INDEX.replace("true", r#"true,"timeZone":"UTC""#),
        ] {
            assert!(claude(&malformed, "job", 15).is_none());
        }
        for rule in [
            "45 23 * * *",
            "0 9,10 * * *",
            "*/5 21 * * *",
            "0 21 * * 1-8",
            "0 21 * * 6-0",
            "0 21 * * * *",
            "0 21 * * * secret",
        ] {
            assert!(
                claude(&INDEX.replace("0 21 * * *", rule), "job", 15).is_none(),
                "{rule}"
            );
        }
    }
}
