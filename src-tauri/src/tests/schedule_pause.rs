use super::*;
use crate::schedules::tests::Home;
use std::{fs, os::unix::fs::PermissionsExt, time::Duration};

const TOML: &str = r#"id = "nightly"
kind = "heartbeat"
status = 'ACTIVE' # keep
prompt = "private-task ACTIVE"
rrule = "FREQ=DAILY;BYHOUR=8;BYMINUTE=15"
"#;
const DESKTOP: &str = r#"{
 "scheduledTasks": [
  {"id":"build","displayName":"Build 🚀","enabled":true,"cronExpression":"5 7 * * *"},
  {"id":"other","enabled":false,"cronExpression":"30 8 * * *"},
  {"id":"report","enabled": true,"cronExpression":"30 9 * * *"}
 ], "grants":["private-grant"], "enabled":true
}"#;
fn sample() -> (Home, PathBuf, PathBuf) {
    let home = Home::new();
    let a = home.write(".codex/automations/nightly/automation.toml", TOML);
    let b = home.write(
        "Library/Application Support/Claude/claude-code-sessions/account/org/scheduled-tasks.json",
        DESKTOP,
    );
    (home, a, b)
}
fn requests(home: &Home) -> Vec<PauseTarget> {
    inventory(&home.0)
        .tasks
        .into_iter()
        .filter_map(|t| {
            Some(PauseTarget {
                id: t.id,
                revision: t.pause_revision?,
            })
        })
        .collect()
}

#[test]
fn one_batch_two_desktop_rows_and_codex_can_be_undone_exactly_once() {
    let (home, a, b) = sample();
    let mut latest = None;
    let picks = requests(&home);
    assert_eq!(picks.len(), 3);
    let receipt = apply_batch(&home.0, &picks, &mut latest).unwrap();
    let public = serde_json::to_string(&receipt).unwrap();
    assert!(
        !public.contains("private-")
            && !public.contains("account/org")
            && !public.contains("scheduled-tasks.json")
    );
    assert!(receipt
        .inventory
        .tasks
        .iter()
        .all(|t| t.state == "paused" && t.revision.is_none() && t.pause_revision.is_none()));
    assert_eq!(latest.as_ref().unwrap().files.len(), 2);
    assert_eq!(
        fs::read_to_string(&a).unwrap(),
        TOML.replace("'ACTIVE'", "'PAUSED'")
    );
    assert_eq!(
        fs::read_to_string(&b).unwrap(),
        DESKTOP.replace("true,\"cronExpression", "false,\"cronExpression")
    );
    assert!(apply_batch(&home.0, &picks, &mut latest).is_err());
    assert!(restore_batch(&home.0, "wrong", &mut latest).is_err());
    let data = restore_batch(&home.0, &receipt.undo, &mut latest).unwrap();
    assert_eq!(data.tasks.iter().filter(|t| t.state == "active").count(), 3);
    assert_eq!(fs::read_to_string(&a).unwrap(), TOML);
    assert_eq!(fs::read_to_string(&b).unwrap(), DESKTOP);
    assert!(restore_batch(&home.0, &receipt.undo, &mut latest).is_err());
}

#[test]
fn rejects_changed_review_even_when_the_edited_task_was_not_selected() {
    let (home, a, b) = sample();
    let mut latest = None;
    let mut picks = requests(&home);
    let data = inventory(&home.0);
    let row = &data.tasks[0];
    assert_eq!(row.source, "codex");
    assert_ne!(row.revision, row.pause_revision);
    let keep = picks[0].revision.clone();
    picks[0].revision = row.revision.clone().unwrap();
    assert!(apply_batch(&home.0, &picks, &mut latest).is_err());
    picks[0].revision = keep;
    picks[2].revision = picks[1].revision.clone();
    assert!(apply_batch(&home.0, &picks, &mut latest).is_err());
    fs::write(&b, DESKTOP.replace("5 7 *", "5 8 *")).unwrap();
    assert!(apply_batch(&home.0, &picks[..1], &mut latest).is_err());
    assert_eq!(fs::read_to_string(a).unwrap(), TOML);
    assert!(latest.is_none());
}

#[test]
fn refuses_empty_duplicate_and_oversized_batches() {
    let (home, a, _) = sample();
    let mut latest = None;
    let mut picks = requests(&home);
    assert!(apply_batch(&home.0, &[], &mut latest).is_err());
    picks.push(requests(&home).remove(0));
    assert!(apply_batch(&home.0, &picks, &mut latest).is_err());
    let large: Vec<_> = (0..31)
        .map(|i| PauseTarget {
            id: format!("{i:064x}"),
            revision: "1".repeat(64),
        })
        .collect();
    assert!(apply_batch(&home.0, &large, &mut latest).is_err());
    assert_eq!(fs::read_to_string(a).unwrap(), TOML);
    assert!(latest.is_none());
}

#[test]
fn no_out_of_scope_writes_and_no_undo_after_external_change_or_expiry() {
    let (home, a, b) = sample();
    let mut latest = None;
    let picks = requests(&home);
    let receipt = apply_batch(&home.0, &picks[..2], &mut latest).unwrap();
    let changed = DESKTOP.replacen("true,\"cronExpression", "false,\"cronExpression", 1);
    assert_eq!(fs::read_to_string(&b).unwrap(), changed);
    let external = format!("{changed}\n");
    fs::write(&b, &external).unwrap();
    assert!(restore_batch(&home.0, &receipt.undo, &mut latest).is_err());
    assert_eq!(
        fs::read_to_string(&a).unwrap(),
        TOML.replace("'ACTIVE'", "'PAUSED'")
    );
    assert_eq!(fs::read_to_string(&b).unwrap(), external);
    fs::write(&b, &changed).unwrap();
    latest.as_mut().unwrap().issued -= Duration::from_secs(600);
    assert!(restore_batch(&home.0, &receipt.undo, &mut latest).is_err());
    assert_eq!(fs::read_to_string(&b).unwrap(), changed);
}

#[test]
fn failed_last_file_or_readback_unwinds_earlier_files() {
    let (home, a, b) = sample();
    let data = inventory(&home.0);
    let mut changes = Changes::new();
    for task in data.tasks.iter().filter(|t| t.state == "active") {
        prepare(&data, task, false, &mut changes).unwrap();
    }
    let files: Vec<_> = changes.iter().collect();
    let mut checked = false;
    let result = publish_all(&files, &mut || {
        checked = true;
        assert!(fs::read_to_string(&a).unwrap().contains("'PAUSED'"));
        assert!(fs::read_to_string(&b)
            .unwrap()
            .contains("false,\"cronExpression"));
        Err("synthetic failure".into())
    });
    assert!(result.is_err() && checked);
    assert_eq!(fs::read_to_string(&a).unwrap(), TOML);
    assert_eq!(fs::read_to_string(&b).unwrap(), DESKTOP);
    let competing = format!("{DESKTOP}\n");
    fs::write(&b, &competing).unwrap();
    assert!(publish_all(&files, &mut || panic!("stale file")).is_err());
    assert_eq!(fs::read_to_string(&a).unwrap(), TOML);
    assert_eq!(fs::read_to_string(&b).unwrap(), competing);
}

#[test]
fn incomplete_sources_unsafe_permissions_and_duplicated_keys_never_get_authority() {
    let (home, a, b) = sample();
    fs::set_permissions(&a, fs::Permissions::from_mode(0o666)).unwrap();
    assert_eq!(requests(&home).len(), 2);
    fs::write(
        &b,
        DESKTOP.replace("\"enabled\":true", r#""enabled":false,"en\u0061bled":true"#),
    )
    .unwrap();
    assert!(requests(&home).is_empty());
    fs::set_permissions(&a, fs::Permissions::from_mode(0o600)).unwrap();
    fs::write(&b, "{").unwrap();
    assert!(requests(&home).is_empty());
}

#[test]
fn batch_limit_can_publish_and_restore_thirty_distinct_manifests() {
    let home = Home::new();
    for n in 0..30 {
        let id = format!("task-{n}");
        home.write(
            &format!(".codex/automations/{id}/automation.toml"),
            &TOML.replace("nightly", &id),
        );
    }
    let mut latest = None;
    let picks = requests(&home);
    assert_eq!(picks.len(), 30);
    let receipt = apply_batch(&home.0, &picks, &mut latest).unwrap();
    assert_eq!(
        restore_batch(&home.0, &receipt.undo, &mut latest)
            .unwrap()
            .tasks
            .len(),
        30
    );
}

#[test]
fn wire_request_distinguishes_same_named_profiles_and_cowork() {
    let (home, a, b) = sample();
    let other = home.write(
        "Library/Application Support/Claude/claude-code-sessions/other/org/scheduled-tasks.json",
        DESKTOP,
    );
    let cowork=home.write("Library/Application Support/Claude/local-agent-mode-sessions/account/org/scheduled-tasks.json",DESKTOP);
    let public = serde_json::to_value(inventory(&home.0)).unwrap();
    let rows = public["tasks"].as_array().unwrap();
    let picked = rows
        .iter()
        .find(|row| row["source"] == "cowork" && row["name"] == "Build 🚀")
        .unwrap();
    let request = serde_json::json!({"id":picked["id"],"revision":picked["pauseRevision"]});
    let mut extra = request.clone();
    extra["path"] = serde_json::json!("injected");
    assert!(serde_json::from_value::<PauseTarget>(extra).is_err());
    let input: Vec<PauseTarget> = serde_json::from_value(serde_json::json!([request])).unwrap();
    let mut latest = None;
    let receipt = apply_batch(&home.0, &input, &mut latest).unwrap();
    assert_eq!(
        fs::read_to_string(&cowork).unwrap(),
        DESKTOP.replacen("true,\"cronExpression", "false,\"cronExpression", 1)
    );
    assert_eq!(fs::read_to_string(&other).unwrap(), DESKTOP);
    assert_eq!(fs::read_to_string(&a).unwrap(), TOML);
    assert_eq!(fs::read_to_string(&b).unwrap(), DESKTOP);
    restore_batch(&home.0, &receipt.undo, &mut latest).unwrap();
    assert_eq!(fs::read_to_string(cowork).unwrap(), DESKTOP);
}

#[test]
fn git_can_recover_one_row_of_a_previous_batch_without_copying_the_manifest() {
    let (home, a, b) = sample();
    let requests = requests(&home);
    apply_batch(&home.0, &requests, &mut None).unwrap();
    let task = inventory(&home.0)
        .tasks
        .into_iter()
        .find(|t| t.source == "claude" && t.name.contains("Build"))
        .unwrap();
    let id = task.id;
    let log = super::super::versions(&home.0, &id).unwrap();
    assert!(log.time.is_empty());
    assert_eq!(log.state.len(), 2);
    assert_eq!(log.state[1].value, "active");
    assert_eq!(log.state[0].value, "paused");
    let text = serde_json::to_string(&log).unwrap();
    assert!(!text.contains("private-grant") && !text.contains("account/org"));
    super::super::recover(
        &home.0,
        &id,
        &log.revision,
        &log.state[1].revision.id,
        false,
        600,
    )
    .unwrap();
    assert_eq!(
        fs::read_to_string(&b).unwrap(),
        DESKTOP.replace(
            "\"report\",\"enabled\": true",
            "\"report\",\"enabled\": false"
        )
    );
    assert_eq!(
        fs::read_to_string(a).unwrap(),
        TOML.replace("'ACTIVE'", "'PAUSED'")
    );
}
