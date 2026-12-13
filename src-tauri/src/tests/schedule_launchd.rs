use super::*;
use crate::schedules::tests::Home;
use std::os::unix::fs::symlink;

fn job(body: &str) -> Vec<u8> {
    format!(r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>local.fixture</string>
<key>ProgramArguments</key><array><string>/private/never-run</string><string>private-argument</string></array>
<key>EnvironmentVariables</key><dict><key>TEST</key><string>private-value</string></dict>
{body}</dict></plist>"#).into_bytes()
}
fn calendar_job() -> Vec<u8> {
    job(r#"<key>StartCalendarInterval</key><array>
        <dict><key>Hour</key><integer>21</integer><key>Minute</key><integer>15</integer><key>Weekday</key><integer>1</integer></dict>
        <dict><key>Hour</key><integer>21</integer><key>Minute</key><integer>15</integer><key>Weekday</key><integer>7</integer></dict>
        <dict><key>Hour</key><integer>8</integer><key>Minute</key><integer>30</integer></dict>
    </array>"#)
}

#[test]
fn xml_and_binary_share_one_clock_union_and_no_arguments() {
    let loaded = loaded(b"PID\tStatus\tLabel\n-\t0\tlocal.fixture\n").unwrap();
    let raw = calendar_job();
    let mut binary = Vec::new();
    Value::from_reader(Cursor::new(&raw))
        .unwrap()
        .to_writer_binary(&mut binary)
        .unwrap();
    let mut ids = HashSet::new();
    for buf in [raw, binary] {
        let task = parse(&buf, Some(&loaded)).unwrap().unwrap();
        assert_eq!(task.state, "active");
        assert_eq!(task.rules, ["15 21 * * 0,1", "30 8 * * *"]);
        assert_eq!(task.name, "local.fixture");
        assert!(task.revision.is_none());
        let ipc = serde_json::to_string(&task).unwrap();
        assert!(!ipc.contains("private") && !ipc.contains("ProgramArguments"));
        ids.insert(task.id);
    }
    assert_eq!(ids.len(), 1);
}

#[test]
fn load_state_is_distinct_from_timing_and_no_interval_phase_is_invented() {
    let interval = job("<key>StartInterval</key><integer>120</integer><key>RunAtLoad</key><true/>");
    assert!(loaded(b"not a launchctl header").is_none());
    let inactive = parse(&interval, Some(&HashSet::new())).unwrap().unwrap();
    assert_eq!(inactive.state, "paused");
    assert_eq!(inactive.rule, "120000");
    assert_eq!(inactive.rule_type, "interval");
    assert!(inactive.anchor.is_none());
    let unknown = parse(&interval, None).unwrap().unwrap();
    assert_eq!(unknown.state, "unknown");
    assert!(parse(&job("<key>KeepAlive</key><true/>"), None)
        .unwrap()
        .is_none());
    assert!(parse(&job("<key>StartInterval</key><integer>0</integer>"), None).is_err());
    let mixed=job("<key>StartInterval</key><integer>45</integer><key>StartCalendarInterval</key><dict><key>Day</key><integer>15</integer><key>Weekday</key><integer>3</integer><key>Minute</key><integer>7</integer></dict>");
    let both = parse(&mixed, None).unwrap().unwrap();
    assert_eq!(both.interval_ms, Some(45000));
    assert_eq!(both.rules, ["7 * * * 3", "7 * 15 * *"]);
}

#[test]
fn unsafe_and_malformed_files_do_not_hide_valid_neighbors() {
    let home = Home::new();
    let file = home.write(
        "Library/LaunchAgents/fixture.plist",
        std::str::from_utf8(&calendar_job()).unwrap(),
    );
    let root = file.parent().unwrap();
    fs::write(
        root.join("broken.plist"),
        job("<key>StartCalendarInterval</key><dict><key>Hour</key><integer>24</integer></dict>"),
    )
    .unwrap();
    fs::write(root.join("bad.plist"), b"invalid").unwrap();
    symlink(&file, root.join("link.plist")).unwrap();
    let other = home.write(
        "outside.plist",
        std::str::from_utf8(&calendar_job()).unwrap(),
    );
    fs::hard_link(&other, root.join("hard.plist")).unwrap();
    let mut scan = Scan::default();
    let paths = files(&home.0.home, &mut scan);
    let id = Task::new("launchd", "local.fixture", None, "LaunchAgent").id;
    assert_eq!(
        collect(&mut scan, paths, None, Some(&id)),
        Some(file.clone())
    );
    assert_eq!(scan.tasks.len(), 1);
    assert!(scan.error);
    assert_eq!(fs::read(&file).unwrap(), calendar_job());
    assert!(!crate::text_io::allowed(&file));
    fs::copy(file.clone(), root.join("copy.plist")).unwrap();
    let mut dup = Scan::default();
    let paths = files(&home.0.home, &mut dup);
    assert!(collect(&mut dup, paths, None, Some(&id)).is_none());
}

#[test]
fn changes_in_a_local_calendar_invalidate_the_agent_review() {
    let home = Home::new();
    home.write(
        ".codex/automations/report/automation.toml",
        "id='report'\nkind='cron'\nstatus='ACTIVE'\nrrule='FREQ=DAILY;BYHOUR=21;BYMINUTE=0'\n",
    );
    let local = home.write(
        "Library/LaunchAgents/demo.plist",
        std::str::from_utf8(&calendar_job()).unwrap(),
    );
    let revision = || {
        super::super::inventory(&home.0)
            .tasks
            .into_iter()
            .find(|t| t.source == "codex")
            .unwrap()
            .revision
            .unwrap()
    };
    let v1 = revision();
    assert_eq!(v1, revision());
    fs::write(
        &local,
        job("<key>StartInterval</key><integer>600</integer>"),
    )
    .unwrap();
    assert_ne!(v1, revision());
}
