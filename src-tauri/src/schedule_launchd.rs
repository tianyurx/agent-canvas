//! Only timed jobs in the current profile's LaunchAgents directory. No program
//! arguments, environment dictionary, or manifest-provided paths leave this module.
use super::{directory, system_output, Scan, Task, MAX_ENTRIES, SOURCE_BYTES, TASK_BYTES};
use crate::text_io;
use plist::{Dictionary, Value};
use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    fs,
    io::{self, Cursor, ErrorKind, Read},
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const MAX_SLOTS: usize = 512;

fn loaded(bytes: &[u8]) -> Option<HashSet<String>> {
    let mut lines = std::str::from_utf8(bytes).ok()?.lines();
    let header = lines.next()?;
    if header.split_whitespace().collect::<Vec<_>>() != ["PID", "Status", "Label"] {
        return None;
    }
    let mut labels = HashSet::new();
    for line in lines {
        let mut fields = line.splitn(3, '\t');
        let _pid = fields.next()?;
        let _exit = fields.next()?;
        let name = fields.next()?.trim();
        if name.is_empty() {
            return None;
        }
        labels.insert(name.to_owned());
    }
    Some(labels)
}

fn component(d: &Dictionary, key: &str, min: u64, max: u64) -> Option<String> {
    let Some(value) = d.get(key) else {
        return Some("*".to_owned());
    };
    let n = value.as_unsigned_integer()?;
    (min..=max).contains(&n).then(|| {
        if key == "Weekday" && n == 7 {
            "0".to_owned()
        } else {
            n.to_string()
        }
    })
}

// A launchd array is one job with a union of clock rules. Merge only identical
// minute/hour/day/month tuples. Combining different hours and minutes creates
// spurious starts. Day and Weekday together mean either match, not both.
fn calendar(value: &Value) -> Option<Vec<String>> {
    let entries = value
        .as_array()
        .map_or_else(|| std::slice::from_ref(value), |v| v.as_slice());
    if entries.is_empty() || entries.len() > MAX_SLOTS {
        return None;
    }
    let mut groups: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for entry in entries {
        let d = entry.as_dictionary()?;
        if d.keys()
            .any(|k| !matches!(k.as_str(), "Minute" | "Hour" | "Day" | "Month" | "Weekday"))
        {
            return None;
        }
        let minute = component(d, "Minute", 0, 59)?;
        let hour = component(d, "Hour", 0, 23)?;
        let day = component(d, "Day", 1, 31)?;
        let month = component(d, "Month", 1, 12)?;
        let weekday = component(d, "Weekday", 0, 7)?;
        if day != "*" || weekday == "*" {
            groups
                .entry(format!("{minute} {hour} {day} {month}"))
                .or_default()
                .insert("*".into());
        }
        if weekday != "*" {
            groups
                .entry(format!("{minute} {hour} * {month}"))
                .or_default()
                .insert(weekday);
        }
    }
    Some(
        groups
            .into_iter()
            .map(|(prefix, days)| {
                let suffix = if days.contains("*") || days.len() == 7 {
                    "*".to_owned()
                } else {
                    days.into_iter().collect::<Vec<_>>().join(",")
                };
                format!("{prefix} {suffix}")
            })
            .collect(),
    )
}

fn parse(raw: &[u8], labels: Option<&HashSet<String>>) -> io::Result<Option<Task>> {
    let value = Value::from_reader(Cursor::new(raw)).map_err(|_| ErrorKind::InvalidData)?;
    let d = value.as_dictionary().ok_or(ErrorKind::InvalidData)?;
    let cal = d.get("StartCalendarInterval");
    let interval = d.get("StartInterval");
    if cal.is_none() && interval.is_none() {
        return Ok(None);
    }
    let key = d
        .get("Label")
        .and_then(Value::as_string)
        .filter(|k| !k.is_empty() && k.len() <= 512 && !k.chars().any(char::is_control))
        .ok_or(ErrorKind::InvalidData)?;
    let mut task = Task::new("launchd", key, None, "LaunchAgent");
    if key
        .chars()
        .all(|c| c.is_alphanumeric() || " ._-".contains(c))
    {
        task.describe(Some(key), None);
    }
    task.state = match labels {
        Some(loaded) if loaded.contains(key) => "active",
        Some(_) => "paused",
        None => "unknown",
    };
    if let Some(interval) = interval {
        let ms = interval
            .as_signed_integer()
            .and_then(|s| s.checked_mul(1000))
            .filter(|m| (1..=8_640_000_000_000_000).contains(m))
            .ok_or(ErrorKind::InvalidData)?;
        task.numeric("interval", Some(ms));
        task.kind = "Interval";
        // launchd provides no reliable phase for these intervals.
        if cal.is_some() {
            task.interval_ms = Some(ms)
        }
    }
    if let Some(cal) = cal {
        let mut rules = calendar(cal).ok_or(ErrorKind::InvalidData)?;
        task.rule_type = "cron";
        task.kind = if interval.is_some() {
            "Calendar + interval"
        } else {
            "Calendar"
        };
        task.rule = rules.first().ok_or(ErrorKind::InvalidData)?.clone();
        if rules.len() > 1 {
            task.rules = std::mem::take(&mut rules)
        }
    }
    Ok(Some(task))
}

fn read_plist(path: &Path, remaining: &mut u64) -> io::Result<Vec<u8>> {
    // Binary plists can contain zero bytes, unlike the text-only schedule reader.
    directory(path.parent().ok_or(ErrorKind::InvalidInput)?)?;
    let file = text_io::open_read(path).map_err(|_| ErrorKind::PermissionDenied)?;
    let meta = file.metadata()?;
    let bound = TASK_BYTES.min(*remaining);
    if !meta.is_file() || meta.nlink() != 1 || meta.len() > bound {
        return Err(ErrorKind::InvalidData.into());
    }
    let mut bytes = Vec::new();
    file.take(bound + 1).read_to_end(&mut bytes)?;
    *remaining = remaining.saturating_sub(bytes.len() as u64);
    if bytes.len() as u64 > bound {
        return Err(ErrorKind::InvalidData.into());
    }
    Ok(bytes)
}

fn files(home: &Path, scan: &mut Scan) -> Vec<PathBuf> {
    let root = home.join("Library/LaunchAgents");
    let Some(items) = scan.optional(directory(&root).and_then(|_| fs::read_dir(&root))) else {
        return vec![];
    };
    let mut paths = Vec::new();
    for (index, item) in items.enumerate() {
        if index >= MAX_ENTRIES {
            scan.error = true;
            break;
        }
        let Some(item) = scan.optional(item) else {
            continue;
        };
        let path = item.path();
        if path.extension().is_none_or(|v| v != "plist")
            || item.file_name().as_encoded_bytes().starts_with(b".")
        {
            continue;
        }
        if !item.file_type().is_ok_and(|t| t.is_file()) {
            scan.error = true;
            continue;
        }
        paths.push(path);
    }
    paths.sort();
    paths
}

fn collect(
    scan: &mut Scan,
    paths: Vec<PathBuf>,
    labels: Option<&HashSet<String>>,
    reveal_id: Option<&str>,
) -> Option<PathBuf> {
    let mut remaining = SOURCE_BYTES;
    let mut result = None;
    let mut duplicate = false;
    let mut rule_budget = 4096;
    for path in paths {
        let Some(raw) = scan.optional(read_plist(&path, &mut remaining)) else {
            continue;
        };
        let Some(Some(job)) = scan.optional(parse(&raw, labels)) else {
            continue;
        };
        let count = job.rules.len().max(1);
        if count > rule_budget || !scan.accept_row() {
            scan.error = true;
            break;
        }
        rule_budget -= count;
        if Some(job.id.as_str()) == reveal_id {
            if result.is_some() {
                duplicate = true
            }
            result = Some(path)
        }
        scan.add(job);
    }
    if duplicate {
        None
    } else {
        result
    }
}

pub(super) fn scan(scan: &mut Scan, home: &Path, host: bool) {
    let paths = files(home, scan);
    if paths.is_empty() {
        return;
    }
    scan.found = true;
    let labels = if host {
        let result = system_output(Path::new("/bin/launchctl"), &["list"])
            .ok()
            .and_then(|bytes| loaded(&bytes));
        if result.is_none() {
            scan.error = true
        }
        result
    } else {
        None
    };
    collect(scan, paths, labels.as_ref(), None);
}

pub(super) fn reveal(home: &Path, id: &str) -> io::Result<()> {
    if id.len() != 64 {
        return Err(ErrorKind::InvalidInput.into());
    }
    let mut scan = Scan::default();
    let paths = files(home, &mut scan);
    let path = collect(&mut scan, paths, None, Some(id)).ok_or(ErrorKind::NotFound)?;
    // Recheck just the selected regular file. Finder selects it without opening it.
    let mut budget = TASK_BYTES;
    if !parse(&read_plist(&path, &mut budget)?, None)?.is_some_and(|job| job.id == id) {
        return Err(ErrorKind::InvalidData.into());
    }
    let status = Command::new("/usr/bin/open")
        .arg("-R")
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(ErrorKind::Other.into())
    }
}

#[cfg(test)]
#[path = "tests/schedule_launchd.rs"]
mod tests;
