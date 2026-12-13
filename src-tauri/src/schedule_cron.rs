//! Current user's crontab only. No shell, command arguments, comments or user
//! environment values are included in task names or identifiers.
use super::{Scan, Task};
use serde_json::Value;
use std::path::Path;

pub(super) fn scan(scan: &mut Scan) {
    if let Some(bytes) = scan.optional(super::system_output(Path::new("/usr/bin/crontab"), &["-l"]))
    {
        parse(scan, &bytes);
    }
}

// Only ordinary Vixie cron syntax. Richer Croner syntax (e.g. L and #) is
// intentionally unavailable for command lines read from a user's crontab.
fn field(raw: &str, index: usize) -> bool {
    let (lo, hi) = [(0, 59), (0, 23), (1, 31), (1, 12), (0, 7)][index];
    let number = |v: &str| {
        if (1..=2).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_digit()) {
            v.parse::<usize>().ok().filter(|n| (lo..=hi).contains(n))
        } else if index == 3 {
            "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC"
                .split(' ')
                .position(|m| m == v)
                .map(|n| n + 1)
        } else if index == 4 {
            "SUN MON TUE WED THU FRI SAT"
                .split(' ')
                .position(|d| d == v)
        } else {
            None
        }
    };
    raw.split(',').all(|item| {
        let range = if let Some((r, step)) = item.split_once('/') {
            if (r != "*" && !r.contains('-'))
                || step.len() > 2
                || !step.bytes().all(|b| b.is_ascii_digit())
                || !step
                    .parse::<usize>()
                    .is_ok_and(|n| (1..=hi + 1 - lo).contains(&n))
            {
                return false;
            }
            r
        } else {
            item
        };
        if range == "*" {
            return !raw.contains(',');
        }
        match range.split_once('-') {
            Some((a, b)) => number(a).zip(number(b)).is_some_and(|(x, y)| x <= y),
            None => number(range).is_some(),
        }
    })
}

fn rule(line: &str) -> Option<String> {
    let mut fields = line.split_ascii_whitespace();
    let first = fields.next()?;
    if first.starts_with('@') {
        fields.next()?;
        let expanded = match first {
            "@yearly" | "@annually" => "0 0 1 1 *",
            "@monthly" => "0 0 1 * *",
            "@weekly" => "0 0 * * 0",
            "@daily" | "@midnight" => "0 0 * * *",
            "@hourly" => "0 * * * *",
            _ => return None,
        };
        return Some(expanded.to_owned());
    }
    let parts = [
        first,
        fields.next()?,
        fields.next()?,
        fields.next()?,
        fields.next()?,
    ];
    fields.next()?; // A command must follow. Never parse or retain its contents.
    if parts.iter().map(|s| s.len()).sum::<usize>() > 156 {
        return None;
    }
    // Day fields with a stepped wildcard and another restriction can use
    // different AND/OR semantics across cron implementations.
    if parts[2] != "*"
        && parts[4] != "*"
        && (parts[2].starts_with('*') || parts[4].starts_with('*'))
    {
        return None;
    }
    let parts = parts.map(str::to_ascii_uppercase);
    parts
        .iter()
        .enumerate()
        .all(|(i, v)| field(v, i))
        .then(|| parts.join(" "))
}

fn assignment(s: &str) -> Option<(&str, &str)> {
    let (key, value) = s.split_once('=')?;
    let key = key.trim();
    if !key.starts_with(|c: char| c == '_' || c.is_ascii_alphabetic())
        || !key.bytes().all(|b| b == b'_' || b.is_ascii_alphanumeric())
    {
        return None;
    }
    let value = value.trim();
    let value = ['\'', '"']
        .iter()
        .find_map(|&q| value.strip_prefix(q)?.strip_suffix(q))
        .unwrap_or(value);
    Some((key, value))
}

fn zone(value: &str) -> Option<Value> {
    if value.is_empty() {
        return Some(Value::Null);
    }
    // CRON_TZ is a Cronie extension. Never assume macOS honors it or send
    // an arbitrary assignment through IPC as a timezone.
    if !cfg!(target_os = "linux") || !super::safe_zone(value) {
        return None;
    }
    if matches!(value, "UTC" | "GMT") {
        return Some(Value::String(value.into()));
    }
    // Read one bounded, fixed catalog. No path comes from the assignment.
    static CATALOG: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    let list = CATALOG
        .get_or_init(|| {
            let mut budget = super::TASK_BYTES;
            super::read(
                Path::new("/usr/share/zoneinfo/zone.tab"),
                super::TASK_BYTES,
                &mut budget,
            )
            .ok()
        })
        .as_ref()?;
    list.lines()
        .find(|line| !line.starts_with('#') && line.split('\t').nth(2) == Some(value))
        .map(|_| Value::String(value.into()))
}

fn parse(scan: &mut Scan, bytes: &[u8]) {
    if bytes.len() as u64 > super::FILE_BYTES || bytes.contains(&0) {
        scan.error = true;
        return;
    }
    let Ok(text) = std::str::from_utf8(bytes) else {
        scan.error = true;
        return;
    };
    scan.found = true;
    let mut tz = Some(Value::Null);
    let mut delayed = false;
    for (i, line) in text.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if scan.entries >= super::MAX_ENTRIES {
            scan.error = true;
            break;
        }
        scan.entries += 1;
        if let Some((key, value)) = assignment(line) {
            match key {
                "CRON_TZ" => tz = zone(value),
                "RANDOM_DELAY" => delayed = !matches!(value, "" | "0"),
                _ => (),
            }
            continue;
        }
        if !scan.accept_row() {
            break;
        }
        let name = format!("Crontab line {}", i + 1);
        let mut task = Task::new("crontab", &name, None, "User cron");
        task.name = name;
        task.state = "active";
        if line
            .strip_prefix("@reboot")
            .is_some_and(|rest| rest.starts_with([' ', '\t']) && !rest.trim().is_empty())
        {
            task.kind = "At startup";
        } else if let (Some(expr), Some(zone), false) = (rule(line), tz.as_ref(), delayed) {
            task.set_rule("cron", Some(&expr), zone);
        } else {
            scan.error = true;
        }
        scan.add(task);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(s: &str) -> Scan {
        let mut scan = Scan::default();
        parse(&mut scan, s.as_bytes());
        scan
    }

    #[test]
    fn projects_only_rules_and_line_numbers() {
        let scan=fixture("# private-note\n  PATH = '/private/path'\n\n*/15 8-19 * jan-mar Mon,Wed,Fri /private/bin key=private-token\n@daily echo private\n@reboot /private\n@monthly /private");
        assert!(!scan.error && scan.found);
        assert_eq!(scan.tasks.len(), 4);
        assert_eq!(scan.tasks[0].name, "Crontab line 4");
        assert_eq!(scan.tasks[0].rule, "*/15 8-19 * JAN-MAR MON,WED,FRI");
        assert_eq!(scan.tasks[1].rule, "0 0 * * *");
        assert_eq!(scan.tasks[2].rule_type, "unknown");
        assert_eq!(scan.tasks[2].kind, "At startup");
        assert_eq!(scan.tasks[3].rule, "0 0 1 * *");
        assert!(!serde_json::to_string(&scan.tasks)
            .unwrap()
            .contains("private"));
    }

    #[test]
    fn unsupported_entries_cannot_invent_start_times() {
        let scan=fixture("@private /bin/run\n*/0 * * * * x\n1 32 * * * x\n0 9 * * *\n3 4 ~/private * * x\n0 21 * * 1-5 /private\n0 21 * * 1-5 /private\n0 9 */2 * MON x");
        assert!(scan.error);
        assert_eq!(
            scan.tasks.iter().filter(|t| t.rule_type == "cron").count(),
            2
        );
        assert_ne!(scan.tasks[5].id, scan.tasks[6].id);
        assert!(!serde_json::to_string(&scan.tasks)
            .unwrap()
            .contains("private"));
    }

    #[test]
    fn assignment_scope_and_row_limits() {
        let scan=fixture("CRON_TZ=America/private\n0 9 * * * private\nCRON_TZ=\"\"\n@weekly x\nRANDOM_DELAY=10\n@hourly x\nRANDOM_DELAY=0\n@yearly x");
        assert!(scan.error);
        assert_eq!(scan.tasks[0].rule_type, "unknown");
        assert_eq!(scan.tasks[1].rule, "0 0 * * 0");
        assert_eq!(scan.tasks[2].rule_type, "unknown");
        assert_eq!(scan.tasks[3].rule, "0 0 1 1 *");
        assert!(!serde_json::to_string(&scan.tasks)
            .unwrap()
            .contains("private"));
        let scan = fixture(&"0 9 * * * x\n".repeat(600));
        assert_eq!(scan.tasks.len(), super::super::MAX_TASKS);
        assert!(scan.error);
    }
}
