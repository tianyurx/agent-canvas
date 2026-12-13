use super::*;
use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering};

pub(super) struct Home(pub(super) Engine);
impl Home {
    pub(super) fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let mut engine = Engine::default();
        loop {
            let index = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(format!("canvas-schedules-{}-{index}", std::process::id()));
            match fs::create_dir(&path) {
                Ok(()) => {
                    engine.home = path;
                    return Self(engine);
                }
                Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
                Err(e) => panic!("{e}"),
            }
        }
    }
    pub(super) fn write(&self, relative: &str, text: &str) -> PathBuf {
        let file = self.0.home.join(relative);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, text).unwrap();
        file
    }
    fn desktop(&self, folder: &str, org: &str, tasks: Value) {
        let root = if cfg!(windows) {
            "AppData/Roaming"
        } else {
            "Library/Application Support"
        };
        self.write(
            &format!("{root}/Claude/{folder}/private-account/{org}/scheduled-tasks.json"),
            &json!({"scheduledTasks":tasks, "grants":["private-grant"]}).to_string(),
        );
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0.home).unwrap();
    }
}

#[test]
fn cross_source_matches_do_not_expose_private_fields() {
    let mut home = Home::new();
    home.0.codex_home = Some(home.0.home.join("alternate"));
    home.write(
        ".codex/automations/default/automation.toml",
        "status='ACTIVE'",
    );
    let raw = r#"
        id = "private-identifier"
        name = "Daily work"
        kind = "heartbeat"
        status = "ACTIVE"
        rrule = "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9;BYMINUTE=0"
        prompt = """private-body
          with spacing"""
        cwds = ["/private-b/", "/private-a"]
        created_at = 1700000000000
        updated_at = 1700000000900
    "#;
    let file = home.write("alternate/automations/job/automation.toml", raw);
    home.write(".claude/scheduled-tasks/morning-digest/SKILL.md",
        "---\r\nname: 'Morning read'\r\ndescription: private-heading\r\n---\r\nprivate-body with  spacing\n");
    home.write(".claude/scheduled-tasks/orphan/SKILL.md", "private-orphan");
    let rows = json!([{"id":"morning-digest","cronExpression":"0 9 * * MON,WED","enabled":true,
        "createdAt":1700000000000_i64,"lastRunAt":"2024-01-01T00:00:00Z","cwd":"/private-a/",
        "userSelectedFolders":["/private-b", "/private-a"], "approvedPermissions":["private-permission"]}]);
    home.desktop("claude-code-sessions", "private-org", rows.clone());
    home.desktop("claude-code-sessions", "private-other", rows);
    home.desktop("local-agent-mode-sessions","private-org",json!([
        {"id":"morning-digest","displayName":"One time","fireAt":1800000000000_i64,"enabled":false}]));
    let data = inventory(&home.0);
    assert_eq!(data.tasks.len(), 4);
    let ids: HashSet<_> = data.tasks.iter().map(|task| task.id.as_str()).collect();
    assert_eq!(ids.len(), 4);
    let a = &data.tasks[0];
    let b = &data.tasks[1];
    assert_eq!(
        (a.source, a.kind, a.state, a.rule_type),
        ("codex", "Heartbeat", "active", "rrule")
    );
    assert!(a.rule.starts_with("FREQ=WEEKLY"));
    assert_eq!(a.anchor, Some(1700000000000));
    assert_eq!(a.last_run, None);
    assert_eq!(b.last_run, Some(1704067200000));
    assert_eq!(
        (b.source, b.name.as_str(), b.rule_type),
        ("claude", "Morning read", "cron")
    );
    assert!(a.scope.is_some() && a.scope == b.scope);
    assert!(a.content_key.is_some() && a.content_key == b.content_key);
    assert!(b.profile.is_some() && b.profile != data.tasks[2].profile);
    let c = &data.tasks[3];
    assert_eq!(
        (c.source, c.state, c.rule_type, c.rule.as_str()),
        ("cowork", "paused", "once", "1800000000000")
    );
    assert_eq!(c.name, "One time");
    let json = serde_json::to_value(&data).unwrap();
    assert!(json["tasks"][0]["contentKey"].is_string());
    assert!(json["tasks"][0]["timeZone"].is_null());
    assert_eq!(json["tasks"][1]["lastRun"], 1704067200000_i64);
    assert!(!json.to_string().contains("private-"));
    assert_eq!(serde_json::to_value(inventory(&home.0)).unwrap(), json);
    assert_eq!(fs::read_to_string(file).unwrap(), raw);
}

#[test]
fn jobs_only_project_explicit_schedule_data() {
    let home = Home::new();
    home.write(".openclaw/cron/jobs.json", &json!({"jobs":[
        {"id":"private-a","name":"Digest","enabled":true,"schedule":{"kind":"every","everyMs":3600000,"anchorMs":12345},
            "state":{"lastRunAtMs":67890},"payload":{"kind":"agentTurn","message":"private-body"},"delivery":{"accountId":"private-abc"}},
        {"id":"private-b","name":"Weekly","enabled":false,"schedule":{"kind":"cron","expr":"1 2 * * 3","tz":"America/New_York"}},
        {"id":"private-c","schedule":{"kind":"at","at":"2024-01-01T00:00:00Z"}},
        {"id":"private-d","schedule":{"kind":"stream","argv":["private-command"]}}
    ]}).to_string());
    home.write(".hermes/cron/jobs.json", &json!({"jobs":[
        {"id":"private-a","name":"private-body","prompt":"private-body and longer instructions",
            "enabled":true,"schedule":{"kind":"interval","minutes":30},"workdir":"/private-home",
            "created_at":"2024-01-01T00:00:00Z","next_run_at":"2024-01-01T00:30:00Z"},
        {"id":"private-b","name":"Daily","timezone":"Asia/Tokyo","schedule":{"kind":"cron","expr":"0 8 * * *"}},
        {"id":"private-c","schedule":{"kind":"once","run_at":"2024-01-01T00:00:00+00:00"}}
    ]}).to_string());
    let data = inventory(&home.0);
    let tasks = &data.tasks;
    assert_eq!(tasks.len(), 7);
    assert_eq!(
        (
            tasks[0].rule_type,
            tasks[0].rule.as_str(),
            tasks[0].anchor,
            tasks[0].last_run
        ),
        ("interval", "3600000", Some(12345), Some(67890))
    );
    assert_eq!(tasks[1].time_zone.as_deref(), Some("America/New_York"));
    assert_eq!(tasks[1].state, "paused");
    assert_eq!(tasks[2].rule, "1704067200000");
    assert_eq!(tasks[3].rule_type, "unknown");
    assert_eq!(tasks[4].rule, "1800000");
    assert_eq!(tasks[4].anchor, Some(1704069000000));
    assert_ne!(tasks[0].id, tasks[4].id);
    assert_eq!(tasks[5].time_zone.as_deref(), Some("Asia/Tokyo"));
    assert_eq!(tasks[6].rule, tasks[2].rule);
    assert!(!serde_json::to_string(&data).unwrap().contains("private-"));
}

#[test]
fn sidecars_require_explicit_config_flags() {
    let home = Home::new();
    for id in ["alpha", "beta", "gamma"] {
        home.write(&format!(".gemini/config/sidecars/{id}/sidecar.json"),
            r#"{"builtin":"schedule","display_name":"News","enabled":true,"args":["0 8 * * *","private-text","more"]}"#);
    }
    home.write(
        ".gemini/config/sidecars/ignored/sidecar.json",
        r#"{"builtin":"not-a-schedule","args":["* * * * *"]}"#,
    );
    home.write(".gemini/config/config.json", r#"{"secret":"private-key","sidecars":{"alpha":{"enabled":true},"beta":{"enabled":false}}}"#);
    let data = inventory(&home.0);
    assert_eq!(
        data.tasks.iter().map(|t| t.state).collect::<Vec<_>>(),
        ["active", "paused", "unknown"]
    );
    assert_eq!(
        data.tasks[0].content_key,
        Some(digest(b"private-text more"))
    );
    assert!(!serde_json::to_string(&data).unwrap().contains("private-"));
}

#[test]
fn ignore_orphan_skills_paths_and_unsafe_fields() {
    let home = Home::new();
    home.write(
        ".claude/scheduled-tasks/unregistered/SKILL.md",
        "private-orphan",
    );
    assert!(inventory(&home.0)
        .sources
        .iter()
        .all(|s| s.status == "missing"));
    let outside = home.write(
        "elsewhere/SKILL.md",
        "---\nname: private-heading\n---\nprivate-body",
    );
    home.desktop("claude-code-sessions", "private-org", json!([
        {"id":"morning-digest","filePath":outside,"enabled":true,"cronExpression":"0 * * * * /private-command"},
        {"id":"../../elsewhere","enabled":true},
        {"id":"ee7aaf9e-bebe-4a66-ad23-ec021c16cced","displayName":"/private-home/file","enabled":"true"},
        {"id":"all-day","displayName":"Bearer private-token","enabled":false},
        {"id":"all-day","displayName":"duplicate","enabled":true}
    ]));
    home.write(
        ".codex/automations/invalid/automation.toml",
        "name = 'sk-private-code'\nrrule = 'FREQ=DAILY;EXTRA=private-data'\nstatus = 'SOMETHING'",
    );
    home.write(".openclaw/cron/jobs.json", r#"{"jobs":[{"id":"id","name":"private-user@example.org","schedule":{"kind":"cron","expr":"* * * * *","tz":"/private-root"}}]}"#);
    let data = inventory(&home.0);
    assert_eq!(data.sources[1].status, "partial");
    assert_eq!(data.sources[1].count, 3);
    assert_eq!(data.tasks[1].name, "morning digest");
    assert_eq!(data.tasks[2].state, "unknown");
    assert!(data
        .tasks
        .iter()
        .all(|t| t.content_key.is_none() && t.rule_type == "unknown"));
    let json = serde_json::to_string(&data).unwrap();
    for secret in ["private-", "ee7aaf9e", "duplicate", "example.org"] {
        assert!(!json.contains(secret));
    }
}

#[test]
fn malformed_and_oversized_sources_are_bounded_and_independent() {
    let home = Home::new();
    home.write(".codex/automations/bad/automation.toml", "invalid =\n");
    home.write(
        ".codex/automations/large/automation.toml",
        &" ".repeat(TASK_BYTES as usize + 1),
    );
    home.write(
        ".codex/automations/good/automation.toml",
        "status='PAUSED'\nrrule='FREQ=YEARLY;BYMONTHDAY=-1'",
    );
    home.write(".hermes/cron/jobs.json", "{");
    let rows: Vec<_> = (0..MAX_TASKS + 2)
        .map(|i| json!({"id":i.to_string(),"enabled":true}))
        .collect();
    home.write(
        ".openclaw/cron/jobs.json",
        &json!({"jobs":rows}).to_string(),
    );
    let data = inventory(&home.0);
    let source = |name: &str| data.sources.iter().find(|s| s.id == name).unwrap();
    assert_eq!(
        (source("codex").status, source("codex").count),
        ("partial", 1)
    );
    assert_eq!(data.tasks[0].rule, "FREQ=YEARLY;BYMONTHDAY=-1");
    assert_eq!(data.tasks[0].state, "paused");
    assert_eq!(source("hermes").status, "unavailable");
    assert_eq!(
        (source("openclaw").status, source("openclaw").count),
        ("partial", MAX_TASKS)
    );
    assert!(directory(Path::new("relative")).is_err());
    // Joining onto a Windows verbatim prefix can collapse ".." before
    // validation. Supply the original spelling on every platform.
    let mut raw = home.0.home.join(".codex").into_os_string();
    raw.push(std::path::MAIN_SEPARATOR_STR);
    raw.push("..");
    assert!(Path::new(&raw)
        .as_os_str()
        .to_string_lossy()
        .ends_with(".."));
    assert!(directory(Path::new(&raw)).is_err());
}

#[cfg(unix)]
#[test]
fn reject_linked_manifests_ancestors_and_skills() {
    use std::os::unix::fs::symlink;
    let home = Home::new();
    let jobs = home.write(
        "alternate/cron/jobs.json",
        r#"{"jobs":[{"id":"private-id","enabled":true}]}"#,
    );
    symlink(home.0.home.join("alternate"), home.0.home.join(".openclaw")).unwrap();
    fs::create_dir_all(home.0.home.join(".hermes/cron")).unwrap();
    fs::hard_link(&jobs, home.0.home.join(".hermes/cron/jobs.json")).unwrap();
    let raw = home.write(
        "outside/automation.toml",
        "status='ACTIVE'\nrrule='FREQ=DAILY'",
    );
    fs::create_dir_all(home.0.home.join(".codex/automations/one")).unwrap();
    symlink(
        raw,
        home.0.home.join(".codex/automations/one/automation.toml"),
    )
    .unwrap();
    symlink(
        home.0.home.join("outside"),
        home.0.home.join(".codex/automations/two"),
    )
    .unwrap();
    fs::create_dir_all(home.0.home.join(".claude/scheduled-tasks")).unwrap();
    home.write("outside/SKILL.md", "private-body");
    symlink(
        home.0.home.join("outside"),
        home.0.home.join(".claude/scheduled-tasks/morning"),
    )
    .unwrap();
    home.desktop(
        "claude-code-sessions",
        "org",
        json!([{"id":"morning","enabled":false}]),
    );
    let data = inventory(&home.0);
    assert_eq!(data.tasks.len(), 1);
    assert_eq!(data.tasks[0].source, "claude");
    assert!(data.tasks[0].content_key.is_none());
    assert_eq!(data.sources[1].status, "partial");
    assert_eq!(
        data.sources
            .iter()
            .filter(|s| s.status == "unavailable")
            .count(),
        3
    );
}
