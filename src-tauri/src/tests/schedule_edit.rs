use super::*;
use crate::schedules::tests::Home;
use std::os::unix::fs::{symlink, PermissionsExt};

const TOML: &str = r#"version = 1
id = "nightly"
name = "Evening report"
kind = "heartbeat"
status = "ACTIVE"
prompt = "private-work 0 21 * * * BYMINUTE=0"
rrule = 'FREQ=DAILY;BYHOUR=21;BYMINUTE=0;BYSECOND=0' # keep
updated_at = 100
"#;
const DESKTOP: &str = r#"{"scheduledTasks":[{"id":"build","displayName":"Evening report","enabled":true,"cronExpression":"0 21 * * *","filePath":"/private-source/ignored","lastRunAt":"yesterday"},{"id":"other","enabled":false,"cronExpression":"0 21 * * *"}]}"#;
fn sample() -> (Home, PathBuf, PathBuf) {
    let home = Home::new();
    let a = home.write(".codex/automations/nightly/automation.toml", TOML);
    let b = home.write(
        "Library/Application Support/Claude/claude-code-sessions/account/org/scheduled-tasks.json",
        DESKTOP,
    );
    home.write(".claude/scheduled-tasks/build/SKILL.md", "private-skill");
    (home, a, b)
}
fn keys(home: &Home, source: &str) -> (String, String) {
    let data = inventory(&home.0);
    let t = data
        .tasks
        .iter()
        .find(|t| t.source == source && t.state == "active")
        .unwrap();
    (t.id.clone(), t.revision.clone().unwrap())
}
#[test]
fn either_local_rule_can_move_once_and_revert_exactly() {
    for source in ["claude", "codex"] {
        let (home, a, b) = sample();
        let (id, rev) = keys(&home, source);
        let mut last = None;
        let receipt = change(&home.0, &id, &rev, 15, 600, &mut last).unwrap();
        let public = serde_json::to_string(&receipt).unwrap();
        assert!(
            !public.contains("private-")
                && !public.contains("scheduled-tasks.json")
                && !public.contains("account/org")
        );
        let expected_a = if source == "codex" {
            TOML.replace("BYMINUTE=0;", "BYMINUTE=15;")
        } else {
            TOML.to_owned()
        };
        let expected_b = if source == "claude" {
            DESKTOP.replacen("0 21 *", "15 21 *", 1)
        } else {
            DESKTOP.to_owned()
        };
        assert_eq!(fs::read_to_string(&a).unwrap(), expected_a);
        assert_eq!(fs::read_to_string(&b).unwrap(), expected_b);
        assert!(change(&home.0, &id, &rev, 15, 600, &mut last).is_err());
        assert!(restore(&home.0, "different", &mut last).is_err());
        restore(&home.0, &receipt.undo, &mut last).unwrap();
        assert_eq!(fs::read_to_string(&a).unwrap(), TOML);
        assert_eq!(fs::read_to_string(&b).unwrap(), DESKTOP);
        assert!(restore(&home.0, &receipt.undo, &mut last).is_err());
    }
}
#[test]
fn changed_preview_source_wrong_target_and_imminent_run_are_refused() {
    let (home, a, b) = sample();
    let (id, rev) = keys(&home, "codex");
    let (peer, _) = keys(&home, "claude");
    let mut last = None;
    assert!(change(&home.0, &peer, &rev, 15, 600, &mut last).is_err());
    for clock in [1259, 1260, 1269, 1275] {
        assert!(change(&home.0, &id, &rev, 15, clock, &mut last).is_err());
    }
    assert!(change(&home.0, &id, &rev, 45, 600, &mut last).is_err());
    fs::write(&b, DESKTOP.replace("0 21 *", "15 21 *")).unwrap();
    assert!(change(&home.0, &id, &rev, 15, 600, &mut last).is_err());
    assert_eq!(fs::read_to_string(&a).unwrap(), TOML);
    let (_, fresh) = keys(&home, "codex");
    fs::write(&a, format!("{TOML}# changed\n")).unwrap();
    assert!(change(&home.0, &id, &fresh, 15, 600, &mut last).is_err());
    assert!(!fs::read_to_string(&a).unwrap().contains("BYMINUTE=15"));
}
#[test]
fn undo_never_overwrites_provider_updates() {
    let (home, _, file) = sample();
    let (id, revision) = keys(&home, "claude");
    let mut last = None;
    let receipt = change(&home.0, &id, &revision, 15, 600, &mut last).unwrap();
    let updated = fs::read_to_string(&file)
        .unwrap()
        .replace("yesterday", "today");
    fs::write(&file, &updated).unwrap();
    assert!(restore(&home.0, &receipt.undo, &mut last).is_err());
    assert_eq!(fs::read_to_string(file).unwrap(), updated);
}
#[test]
fn manifest_links_private_permissions_and_duplicate_ids_fail_closed() {
    let (home, a, b) = sample();
    let (id, rev) = keys(&home, "codex");
    let mut last = None;
    fs::set_permissions(&a, fs::Permissions::from_mode(0o666)).unwrap();
    assert!(change(&home.0, &id, &rev, 15, 600, &mut last).is_err());
    fs::set_permissions(&a, fs::Permissions::from_mode(0o644)).unwrap();
    let other = home.write("elsewhere.toml", TOML);
    fs::remove_file(&a).unwrap();
    symlink(&other, &a).unwrap();
    assert!(change(&home.0, &id, &rev, 15, 600, &mut last).is_err());
    assert_eq!(fs::read_to_string(other).unwrap(), TOML);
    fs::remove_file(&a).unwrap();
    fs::write(&a, TOML).unwrap();
    fs::write(&b, DESKTOP.replace("other", "build")).unwrap();
    assert!(change(&home.0, &id, &rev, 15, 600, &mut last).is_err());
    assert!(inventory(&home.0)
        .tasks
        .iter()
        .all(|t| t.revision.is_none()));
}
#[test]
fn a_failed_readback_rolls_back_the_displaced_bytes() {
    let (_home, _, path) = sample();
    let before = Document {
        exists: true,
        text: DESKTOP.into(),
    };
    let after = Document {
        exists: true,
        text: DESKTOP.replace("0 21", "15 21"),
    };
    assert!(text_io::publish_schedule(&path, &before, &after, || Err(FAILED.to_owned())).is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), DESKTOP);
}

#[test]
fn git_restores_only_a_verified_clock_after_restart() {
    for source in ["codex", "claude"] {
        let (home, a, b) = sample();
        let (id, rev) = keys(&home, source);
        change(&home.0, &id, &rev, 15, 600, &mut None).unwrap();
        let versions = versions(&home.0, &id).unwrap();
        assert_eq!(versions.time.len(), 2);
        assert_eq!(versions.time[0].value, "21:15");
        assert_eq!(versions.time[1].value, "21:0");
        assert!(versions.state.is_empty());
        let serialized = serde_json::to_string(&versions).unwrap();
        assert!(!serialized.contains("private-work") && !serialized.contains("private-source"));
        let restore = |now| {
            recover(
                &home.0,
                &id,
                &versions.revision,
                &versions.time[1].revision.id,
                true,
                now,
            )
        };
        assert!(restore(1262).is_err());
        let other = if source == "codex" { "claude" } else { "codex" };
        let other_id = keys(&home, other).0;
        let alt = super::versions(&home.0, &other_id).unwrap();
        assert!(recover(
            &home.0,
            &other_id,
            &alt.revision,
            &versions.time[1].revision.id,
            true,
            600
        )
        .is_err());
        restore(600).unwrap();
        assert_eq!(fs::read_to_string(a).unwrap(), TOML);
        assert_eq!(fs::read_to_string(b).unwrap(), DESKTOP);
        assert!(restore(600).is_err());
        assert_eq!(super::versions(&home.0, &id).unwrap().time.len(), 3);
    }
}
#[test]
fn git_failure_prevents_scheduling_and_config_drift_blocks_restore() {
    let (home, path, _) = sample();
    let root = home
        .0
        .home
        .join("Library/Application Support/dev.tianyurx.agentcanvas/SettingsHistory.git");
    fs::create_dir_all(root.parent().unwrap()).unwrap();
    fs::write(&root, "not an archive").unwrap();
    let (id, rev) = keys(&home, "codex");
    assert!(change(&home.0, &id, &rev, 15, 600, &mut None).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), TOML);
    fs::remove_file(root).unwrap();
    change(&home.0, &id, &rev, 15, 600, &mut None).unwrap();
    let checkpoint = versions(&home.0, &id).unwrap();
    let latest = fs::read_to_string(&path)
        .unwrap()
        .replace("private-work", "new work");
    fs::write(&path, &latest).unwrap();
    assert!(recover(
        &home.0,
        &id,
        &checkpoint.revision,
        &checkpoint.time[1].revision.id,
        true,
        600
    )
    .is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), latest);
}
