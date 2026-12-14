//! Discover local definitions and query current-user OS schedules on demand. No session reads or
//! file lookups from a manifest's paths. Only the projection below reaches IPC.
use crate::{agent_files::digest, discovery::Engine, text_io};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    io::{self, ErrorKind, Read},
    path::{Component, Path, PathBuf},
};

#[cfg(target_os = "macos")]
#[path = "schedule_edit.rs"]
mod edit;
#[cfg(target_os = "macos")]
pub(crate) use edit::{apply, pause, recover, undo, undo_pause, versions};

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) struct PauseTarget {
    id: String,
    revision: String,
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn pause(_: &Engine, _: &[PauseTarget]) -> Result<Receipt, String> {
    Err("Pause schedules in the source app.".into())
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn undo_pause(_: &Engine, _: &str) -> Result<Inventory, String> {
    Err("Restore schedules in the source app.".into())
}

#[derive(Serialize)]
pub(crate) struct Receipt {
    inventory: Inventory,
    undo: String,
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn apply(_: &Engine, _: &str, _: &str, _: u16) -> Result<Receipt, String> {
    Err("Make this change in the source app.".into())
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn undo(_: &Engine, _: &str) -> Result<Inventory, String> {
    Err("Make this change in the source app.".into())
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
#[path = "schedule_cron.rs"]
mod cron;
#[cfg(target_os = "macos")]
#[path = "schedule_launchd.rs"]
mod launchd;
#[cfg(any(windows, target_os = "linux", test))]
#[path = "schedule_os.rs"]
mod os;
#[path = "schedule_system.rs"]
mod system;
use system::system_output;

pub(crate) fn reveal(engine: &Engine, id: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if system::host_profile(&engine.home) && launchd::reveal(&engine.home, id).is_ok() {
        return Ok(());
    }
    let _ = (engine, id);
    Err("Cannot reveal this schedule. Refresh and check the original source.".into())
}

const FILE_BYTES: u64 = 2 * 1024 * 1024;
const TASK_BYTES: u64 = 256 * 1024;
const SOURCE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_ENTRIES: usize = 1024;
const MAX_TASKS: usize = 512;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Inventory {
    tasks: Vec<Task>,
    sources: Vec<Source>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Source {
    id: &'static str,
    label: &'static str,
    status: &'static str,
    count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Task {
    id: String,
    source: &'static str,
    name: String,
    state: &'static str,
    rule_type: &'static str,
    rule: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    rules: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    starts: Vec<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    interval_ms: Option<i64>,
    time_zone: Option<String>,
    anchor: Option<i64>,
    last_run: Option<i64>,
    scope: Option<String>,
    content_key: Option<String>,
    kind: &'static str,
    profile: Option<String>,
    #[cfg(target_os = "macos")]
    #[serde(skip)]
    target: Option<edit::Target>,
    #[cfg(target_os = "macos")]
    #[serde(skip_serializing_if = "Option::is_none")]
    revision: Option<String>,
    #[cfg(target_os = "macos")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pause_revision: Option<String>,
}

pub(crate) fn inventory(engine: &Engine) -> Inventory {
    let home = &engine.home;
    let codex_home = engine
        .codex_home
        .clone()
        .unwrap_or_else(|| home.join(".codex"));
    let desktop = home.join(if cfg!(windows) {
        "AppData/Roaming/Claude"
    } else {
        "Library/Application Support/Claude"
    });
    let mut out = Inventory::default();
    let host = system::host_profile(home);
    for (source, label) in [
        ("codex", "Codex"),
        ("claude", "Claude Code"),
        ("cowork", "Cowork"),
        ("antigravity", "Antigravity"),
        ("openclaw", "OpenClaw"),
        ("hermes", "Hermes"),
        #[cfg(target_os = "macos")]
        ("launchd", "LaunchAgents"),
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        ("crontab", "User crontab"),
        #[cfg(target_os = "linux")]
        ("systemd", "systemd timers"),
        #[cfg(windows)]
        ("windows", "Task Scheduler"),
    ] {
        let mut scan = Scan::default();
        match source {
            "codex" => scan.codex(&codex_home.join("automations")),
            "claude" => scan.claude(source, &desktop.join("claude-code-sessions"), home),
            "cowork" => scan.claude(source, &desktop.join("local-agent-mode-sessions"), home),
            "antigravity" => scan.antigravity(&home.join(".gemini/config")),
            "openclaw" => scan.jobs(source, &home.join(".openclaw/cron/jobs.json")),
            "hermes" => scan.jobs(source, &home.join(".hermes/cron/jobs.json")),
            #[cfg(target_os = "macos")]
            "launchd" => launchd::scan(&mut scan, home, host),
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            "crontab" => {
                if host {
                    cron::scan(&mut scan)
                }
            }
            #[cfg(target_os = "linux")]
            "systemd" => {
                if host {
                    os::linux(&mut scan)
                }
            }
            #[cfg(windows)]
            "windows" => {
                if host {
                    os::windows(&mut scan)
                }
            }
            _ => unreachable!(),
        }
        let status = match (scan.found, scan.error) {
            (true, false) => "ok",
            (true, true) => "partial",
            (false, false) => "missing",
            (false, true) => "unavailable",
        };
        out.sources.push(Source {
            id: source,
            label,
            status,
            count: scan.tasks.len(),
        });
        out.tasks.extend(scan.tasks);
    }
    #[cfg(target_os = "macos")]
    edit::bind(&mut out);
    out
}

// Check ancestors from the root down before any enumeration or metadata read.
pub(crate) fn directory(path: &Path) -> io::Result<()> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err(ErrorKind::InvalidInput.into());
    }
    #[cfg(windows)]
    if !crate::platform::local_path(path) {
        return Err(ErrorKind::InvalidInput.into());
    }
    for parent in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        if !parent.symlink_metadata()?.is_dir() {
            return Err(ErrorKind::InvalidInput.into());
        }
        #[cfg(windows)]
        if !crate::platform::trusted_directory(parent) {
            return Err(ErrorKind::InvalidInput.into());
        }
    }
    Ok(())
}

pub(crate) fn read(path: &Path, limit: u64, budget: &mut u64) -> io::Result<String> {
    directory(path.parent().ok_or(ErrorKind::InvalidInput)?)?;
    let meta = path.symlink_metadata()?;
    if !meta.is_file() || meta.len() > limit.min(*budget) {
        return Err(ErrorKind::InvalidData.into());
    }
    // Use the same no-follow open as Agent files, including Windows reparse checks.
    let file = text_io::open_read(path).map_err(|_| ErrorKind::InvalidInput)?;
    let meta = file.metadata()?;
    #[cfg(unix)]
    if std::os::unix::fs::MetadataExt::nlink(&meta) != 1 {
        return Err(ErrorKind::InvalidInput.into());
    }
    if !meta.is_file() || meta.len() > limit.min(*budget) {
        return Err(ErrorKind::InvalidData.into());
    }
    let mut bytes = Vec::new();
    let result = file.take(limit.min(*budget) + 1).read_to_end(&mut bytes);
    let size = bytes.len() as u64;
    let too_large = size > limit.min(*budget);
    *budget = budget.saturating_sub(size);
    result?;
    if too_large || bytes.contains(&0) {
        return Err(ErrorKind::InvalidData.into());
    }
    String::from_utf8(bytes).map_err(|_| ErrorKind::InvalidData.into())
}

#[derive(Default)]
struct Scan {
    found: bool,
    error: bool,
    entries: usize,
    rows: usize,
    bytes: u64,
    seen: HashSet<String>,
    tasks: Vec<Task>,
}

impl Scan {
    fn optional<T>(&mut self, result: io::Result<T>) -> Option<T> {
        match result {
            Ok(value) => Some(value),
            Err(e) => {
                self.error |= e.kind() != ErrorKind::NotFound;
                None
            }
        }
    }

    fn children(&mut self, root: &Path) -> Vec<PathBuf> {
        let mut paths = Vec::new();
        let result = directory(root).and_then(|_| fs::read_dir(root));
        let Some(children) = self.optional(result) else {
            return paths;
        };
        for child in children {
            if self.entries >= MAX_ENTRIES {
                self.error = true;
                break;
            }
            self.entries += 1;
            let Some(child) = self.optional(child) else {
                continue;
            };
            let Some(kind) = self.optional(child.file_type()) else {
                continue;
            };
            if kind.is_dir() {
                paths.push(child.path());
            } else if kind.is_symlink() {
                self.error = true;
            }
        }
        paths.sort();
        paths
    }

    fn text(&mut self, path: &Path, limit: u64) -> Option<String> {
        let mut remaining = SOURCE_BYTES - self.bytes;
        let result = read(path, limit, &mut remaining);
        self.bytes = SOURCE_BYTES - remaining;
        self.optional(result)
    }

    fn json(&mut self, path: &Path) -> Option<Value> {
        let raw = self.text(path, FILE_BYTES)?;
        self.checked(serde_json::from_str(&raw).ok())
    }

    fn checked<T>(&mut self, value: Option<T>) -> Option<T> {
        self.error |= value.is_none();
        value
    }

    fn accept_row(&mut self) -> bool {
        if self.rows >= MAX_TASKS {
            self.error = true;
            return false;
        }
        self.rows += 1;
        true
    }

    fn add(&mut self, task: Task) {
        if self.seen.insert(task.id.clone()) {
            self.tasks.push(task);
        } else {
            self.error = true;
        }
    }

    fn codex(&mut self, root: &Path) {
        for dir in self.children(root) {
            let Some(raw) = self.text(&dir.join("automation.toml"), TASK_BYTES) else {
                continue;
            };
            if !self.accept_row() {
                break;
            }
            let Some(row) = self.checked(toml::from_str::<Value>(&raw).ok()) else {
                continue;
            };
            let Some(id) = self.checked(
                row["id"]
                    .as_str()
                    .filter(|v| !v.is_empty())
                    .or_else(|| dir.file_name()?.to_str()),
            ) else {
                continue;
            };
            if row["rrule"].is_null() && row["status"].is_null() {
                self.error = true;
                continue;
            }
            self.found = true;
            let mut task = Task::new(
                "codex",
                id,
                None,
                match row["kind"].as_str() {
                    Some("heartbeat") => "Heartbeat",
                    Some("cron") => "Cron",
                    _ => "Automation",
                },
            );
            task.describe(row["name"].as_str(), row["prompt"].as_str());
            task.state = match row["status"].as_str() {
                Some("ACTIVE") => "active",
                Some("PAUSED") => "paused",
                _ => "unknown",
            };
            task.anchor = timestamp(&row["created_at"]);
            task.scope = scope(&Value::Null, &row["cwds"]);
            task.set_rule("rrule", row["rrule"].as_str(), &row["timezone"]);
            #[cfg(target_os = "macos")]
            if dir.file_name().is_some_and(|n| n == id) && row["id"] == id {
                edit::attach(&mut task, &dir.join("automation.toml"), id, &raw);
            }
            self.add(task);
        }
    }

    fn claude(&mut self, source: &'static str, root: &Path, home: &Path) {
        for account in self.children(root) {
            for org in self.children(&account) {
                let path = org.join("scheduled-tasks.json");
                let Some(raw) = self.text(&path, FILE_BYTES) else {
                    continue;
                };
                let Some(json) = self.checked(serde_json::from_str::<Value>(&raw).ok()) else {
                    continue;
                };
                let Some(rows) = self.checked(json["scheduledTasks"].as_array()) else {
                    continue;
                };
                self.found = true;
                let relative = org.strip_prefix(root).unwrap();
                let profile = short_hash(relative.as_os_str().as_encoded_bytes());
                for row in rows {
                    if !self.accept_row() {
                        return;
                    }
                    let Some(id) = self.checked(row["id"].as_str().filter(|s| valid_slug(s)))
                    else {
                        continue;
                    };
                    // Never open filePath, cwd, grants, or folders supplied by the manifest.
                    // Unregistered SKILL.md files are never enumerated.
                    let skill_path = home
                        .join(".claude/scheduled-tasks")
                        .join(id)
                        .join("SKILL.md");
                    let skill = self.text(&skill_path, TASK_BYTES).unwrap_or_default();
                    let (title, body) = skill_parts(&skill);
                    let mut task = Task::new(source, id, Some(profile.clone()), "Desktop");
                    task.describe(
                        row["displayName"]
                            .as_str()
                            .filter(|s| !s.trim().is_empty())
                            .or(title),
                        Some(body),
                    );
                    task.state = enabled(row);
                    task.scope = scope(&row["cwd"], &row["userSelectedFolders"]);
                    task.anchor = timestamp(&row["createdAt"]);
                    task.last_run = timestamp(&row["lastRunAt"]);
                    if let Some(expr) = row["cronExpression"]
                        .as_str()
                        .filter(|s| !s.trim().is_empty())
                    {
                        task.set_rule("cron", Some(expr), &Value::Null);
                    } else {
                        task.numeric("once", timestamp(&row["fireAt"]));
                    }
                    #[cfg(target_os = "macos")]
                    if rows.len().saturating_mul(raw.len()) <= SOURCE_BYTES as usize {
                        edit::attach(&mut task, &path, id, &raw);
                    }
                    self.add(task);
                }
            }
        }
    }

    fn antigravity(&mut self, config: &Path) {
        let mut flags = None;
        for dir in self.children(&config.join("sidecars")) {
            let Some(row) = self.json(&dir.join("sidecar.json")) else {
                continue;
            };
            self.found = true;
            if row["builtin"] != "schedule" {
                continue;
            }
            if !self.accept_row() {
                break;
            }
            let Some(args) = self.checked(row["args"].as_array()) else {
                continue;
            };
            let Some(id) = self.checked(dir.file_name().and_then(|v| v.to_str())) else {
                continue;
            };
            let config = flags
                .get_or_insert_with(|| self.json(&config.join("config.json")).unwrap_or_default());
            let mut task = Task::new("antigravity", id, None, "Sidecar");
            task.state = enabled(&config["sidecars"][id]);
            let prompt = args
                .iter()
                .skip(1)
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(" ");
            task.describe(row["display_name"].as_str(), Some(&prompt));
            task.set_rule("cron", args.first().and_then(Value::as_str), &Value::Null);
            self.add(task);
        }
    }

    fn jobs(&mut self, source: &'static str, path: &Path) {
        let Some(json) = self.json(path) else { return };
        let Some(rows) = self.checked(json["jobs"].as_array()) else {
            return;
        };
        self.found = true;
        for row in rows {
            if !self.accept_row() {
                break;
            }
            let Some(id) = self.checked(row["id"].as_str().filter(|s| !s.is_empty())) else {
                continue;
            };
            let mut task = Task::new(source, id, None, "Cron");
            task.state = enabled(row);
            let schedule = &row["schedule"];
            if source == "openclaw" {
                let payload = &row["payload"];
                let prompt = payload["message"]
                    .as_str()
                    .or_else(|| payload["text"].as_str());
                task.describe(row["name"].as_str(), prompt);
                task.anchor = timestamp(&row["createdAtMs"]);
                task.last_run = timestamp(&row["state"]["lastRunAtMs"])
                    .or_else(|| timestamp(&row["lastRunAtMs"]));
                match schedule["kind"].as_str() {
                    Some("at") => task.numeric("once", timestamp(&schedule["at"])),
                    Some("every") => {
                        task.numeric("interval", schedule["everyMs"].as_i64());
                        task.anchor = timestamp(&schedule["anchorMs"]).or(task.anchor);
                    }
                    Some("cron") => {
                        task.set_rule("cron", schedule["expr"].as_str(), &schedule["tz"])
                    }
                    _ => (),
                }
            } else {
                task.describe(row["name"].as_str(), row["prompt"].as_str());
                task.anchor = timestamp(&row["created_at"]);
                task.last_run = timestamp(&row["last_run_at"]);
                task.scope = scope(&row["workdir"], &Value::Null);
                match schedule["kind"].as_str() {
                    Some("once") => task.numeric("once", timestamp(&schedule["run_at"])),
                    Some("interval") => {
                        task.numeric(
                            "interval",
                            schedule["minutes"]
                                .as_i64()
                                .and_then(|v| v.checked_mul(60_000)),
                        );
                        task.anchor = timestamp(&row["next_run_at"])
                            .or(task.last_run)
                            .or(task.anchor);
                    }
                    Some("cron") => {
                        task.set_rule("cron", schedule["expr"].as_str(), &row["timezone"])
                    }
                    _ => (),
                }
            }
            self.add(task);
        }
    }
}

impl Task {
    fn new(source: &'static str, key: &str, profile: Option<String>, kind: &'static str) -> Self {
        let id =
            digest(format!("{source}\0{}\0{key}", profile.as_deref().unwrap_or("")).as_bytes());
        let name = if matches!(source, "claude" | "cowork" | "antigravity") && friendly_slug(key) {
            key.replace(['-', '_'], " ")
        } else {
            format!("{kind} task {}", &id[..6])
        };
        Self {
            id,
            source,
            name,
            profile,
            #[cfg(target_os = "macos")]
            target: None,
            #[cfg(target_os = "macos")]
            revision: None,
            #[cfg(target_os = "macos")]
            pause_revision: None,
            kind,
            state: "unknown",
            rule_type: "unknown",
            rule: String::new(),
            rules: Vec::new(),
            starts: Vec::new(),
            interval_ms: None,
            time_zone: None,
            anchor: None,
            last_run: None,
            scope: None,
            content_key: None,
        }
    }

    fn describe(&mut self, title: Option<&str>, prompt: Option<&str>) {
        let body = prompt
            .unwrap_or_default()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if !body.is_empty() {
            self.content_key = Some(digest(body.as_bytes()));
        }
        // Some schedulers manufacture a default title from a prefix of the prompt.
        if let Some(title) = title.map(str::trim).filter(|s| safe_title(s)) {
            let name = title.split_whitespace().collect::<Vec<_>>().join(" ");
            if !body.starts_with(&name) {
                self.name = name;
            }
        }
    }

    fn numeric(&mut self, kind: &'static str, value: Option<i64>) {
        if let Some(ms) = value.filter(|n| (1..=8_640_000_000_000_000).contains(n)) {
            self.rule_type = kind;
            self.rule = ms.to_string();
        }
    }

    fn set_rule(&mut self, kind: &'static str, value: Option<&str>, zone: &Value) {
        let Some(value) = value
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 512)
        else {
            return;
        };
        let value = value.to_ascii_uppercase();
        let rule = if kind == "rrule" {
            value.strip_prefix("RRULE:").unwrap_or(&value)
        } else {
            &value
        };
        // A malformed schedule can contain shell code, a URL, or an entire prompt.
        // Pass through standard rule tokens even when the preview cannot calculate them.
        if !safe_rule(rule, kind) {
            return;
        }
        self.rule = rule.to_owned();
        if !zone.is_null() && zone != "" {
            let Some(name) = zone.as_str().filter(|s| safe_zone(s)) else {
                return;
            };
            self.time_zone = Some(name.to_owned());
        }
        self.rule_type = kind;
    }
}

fn timestamp(v: &Value) -> Option<i64> {
    v.as_i64()
        .or_else(|| {
            chrono::DateTime::parse_from_rfc3339(v.as_str()?)
                .ok()
                .map(|d| d.timestamp_millis())
        })
        .filter(|ms| (0..=8_640_000_000_000_000).contains(ms))
}

fn enabled(row: &Value) -> &'static str {
    match row["enabled"].as_bool() {
        Some(true) => "active",
        Some(false) => "paused",
        None => "unknown",
    }
}

fn valid_slug(value: &str) -> bool {
    (1..=128).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn friendly_slug(value: &str) -> bool {
    valid_slug(value)
        && value.len() <= 64
        && safe_title(value)
        && value.split(['-', '_']).all(|part| {
            (1..=18).contains(&part.len()) && part.bytes().all(|b| b.is_ascii_lowercase())
        })
}

fn safe_title(s: &str) -> bool {
    if s.is_empty()
        || s.chars().count() > 120
        || s.contains(['/', '\\', '@', '=', '<', '>', '`'])
        || s.chars().any(|c| {
            c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
    {
        return false;
    }
    let lower = s.to_ascii_lowercase();
    !lower
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
        .any(|s| s.starts_with("sk-"))
        && ![
            "ghp_",
            "github_pat_",
            "xoxb-",
            "akia",
            "bearer ",
            "api_key",
            "api-key",
            "password:",
            "token:",
            "-----begin",
        ]
        .iter()
        .any(|p| lower.contains(p))
        && !s.split_whitespace().any(|word| {
            uuid::Uuid::parse_str(word).is_ok()
                || (word.len() > 24 && word.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'))
        })
}

fn skill_parts(text: &str) -> (Option<&str>, &str) {
    let text = text.trim_start_matches('\u{feff}');
    let Some((start, mut body)) = text.split_once('\n') else {
        return (None, text);
    };
    if start.trim_end() != "---" {
        return (None, text);
    }
    let mut title = None;
    for line in body.split_inclusive('\n') {
        body = &body[line.len()..];
        if line.trim_end() == "---" {
            return (title, body);
        }
        if let Some(value) = line.strip_prefix("name:") {
            title = Some(value.trim().trim_matches(['\'', '"']))
                .filter(|v| !v.contains('#') && !matches!(*v, "|" | ">"));
        }
    }
    (None, "")
}

fn short_hash(bytes: &[u8]) -> String {
    digest(bytes)[..16].to_owned()
}

fn scope(cwd: &Value, folders: &Value) -> Option<String> {
    let mut values = Vec::new();
    for value in std::iter::once(cwd).chain(folders.as_array().into_iter().flatten()) {
        let Some(path) = value.as_str().filter(|s| !s.is_empty()) else {
            continue;
        };
        if values.len() >= 64 || path.len() > 4096 || path.contains('\0') {
            return None;
        }
        let mut path = path.replace('\\', "/");
        if matches!(path.as_bytes(), [drive, b':', b'/', ..] if drive.is_ascii_alphabetic()) {
            path.make_ascii_lowercase();
        }
        let mut parts = Vec::new();
        for part in path.split('/') {
            match part {
                "" | "." => continue,
                ".." => return None,
                _ => parts.push(part),
            }
        }
        let prefix = if path.starts_with("//") {
            "//"
        } else if path.starts_with('/') {
            "/"
        } else {
            ""
        };
        values.push(format!("{prefix}{}", parts.join("/")));
    }
    values.sort();
    values.dedup();
    (!values.is_empty()).then(|| short_hash(values.join("\0").as_bytes()))
}

fn safe_zone(zone: &str) -> bool {
    if matches!(zone, "UTC" | "GMT") {
        return true;
    }
    zone.len() <= 64
        && zone.split_once('/').is_some_and(|(area, name)| {
            matches!(
                area,
                "Africa"
                    | "America"
                    | "Antarctica"
                    | "Arctic"
                    | "Asia"
                    | "Atlantic"
                    | "Australia"
                    | "Europe"
                    | "Indian"
                    | "Pacific"
                    | "Etc"
                    | "US"
                    | "Canada"
                    | "Brazil"
                    | "Mexico"
                    | "Chile"
            ) && name.split('/').all(|s| {
                !s.is_empty()
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_+-".contains(&b))
            })
        })
}

fn safe_rule(rule: &str, kind: &str) -> bool {
    if kind == "cron" {
        let count = rule.split_ascii_whitespace().count();
        return (5..=7).contains(&count)
            && rule
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b" *,-/?#".contains(&c))
            && rule.split(|c: char| !c.is_ascii_alphabetic()).all(|word| {
                matches!(
                    word,
                    "" | "SUN"
                        | "MON"
                        | "TUE"
                        | "WED"
                        | "THU"
                        | "FRI"
                        | "SAT"
                        | "JAN"
                        | "FEB"
                        | "MAR"
                        | "APR"
                        | "MAY"
                        | "JUN"
                        | "JUL"
                        | "AUG"
                        | "SEP"
                        | "OCT"
                        | "NOV"
                        | "DEC"
                        | "L"
                        | "W"
                        | "LW"
                )
            });
    }
    !rule.is_empty()
        && rule.split(';').all(|part| {
            let Some((key, value)) = part.split_once('=') else {
                return false;
            };
            !value.is_empty()
                && match key {
                    "FREQ" => matches!(
                        value,
                        "SECONDLY"
                            | "MINUTELY"
                            | "HOURLY"
                            | "DAILY"
                            | "WEEKLY"
                            | "MONTHLY"
                            | "YEARLY"
                    ),
                    "BYDAY" | "WKST" => value.split(',').all(|day| {
                        matches!(
                            day.trim_start_matches(|c: char| c.is_ascii_digit()
                                || c == '+'
                                || c == '-'),
                            "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU"
                        )
                    }),
                    "UNTIL" => value
                        .bytes()
                        .all(|b| b.is_ascii_digit() || b"TZ".contains(&b)),
                    "COUNT" | "INTERVAL" | "BYSECOND" | "BYMINUTE" | "BYHOUR" | "BYMONTHDAY"
                    | "BYYEARDAY" | "BYWEEKNO" | "BYMONTH" | "BYSETPOS" => value
                        .bytes()
                        .all(|b| b.is_ascii_digit() || b",+-".contains(&b)),
                    _ => false,
                }
        })
}

#[cfg(test)]
#[path = "tests/schedules.rs"]
mod tests;
