//! Check the entire Claude source before handing its path to Codex.
use super::{import_fixture, install_loopback_launcher, CID};
use crate::tests::CHILD;
use serde_json::{json, Value};
use std::{env, fs, path::PathBuf};

fn change_row(source: &str, index: usize, edit: impl FnOnce(&mut Value)) -> String {
    let mut rows: Vec<_> = source.lines().map(str::to_owned).collect();
    let mut row = serde_json::from_str(&rows[index]).unwrap();
    edit(&mut row);
    rows[index] = row.to_string();
    rows.join("\n") + "\n"
}

#[test]
fn review_rejects_unrelated_messages_at_any_position() {
    let (f, transcript, _) = import_fixture();
    let plan = f.e.import_plan(&format!("s:{CID}")).unwrap();
    let source = fs::read_to_string(&transcript).unwrap();
    let original = plan.preview().unwrap().revision;
    let other = f.base.join("unselected");
    fs::create_dir(&other).unwrap();
    for index in 0..4 {
        for (key, value) in [
            ("sessionId", json!(CHILD)),
            ("cwd", json!(other)),
            ("isSidechain", json!(true)),
            ("isSidechain", json!("false")),
            ("sessionId", Value::Null),
            ("cwd", Value::Null),
        ] {
            let mixed = change_row(&source, index, |row| row[key] = value);
            fs::write(&transcript, mixed).unwrap();
            let Err(reason) = plan.import_preview() else {
                panic!("unexpected approval at row {index} for {key}")
            };
            for private in [CHILD, "Prior request", "unselected"] {
                assert!(!reason.contains(private));
            }
            assert!(plan.run(&original).is_err());
        }
    }
    assert!(f.e.home.join(".codex").read_dir().unwrap().next().is_none());
}

#[test]
fn review_checks_beyond_the_old_header_and_preserves_compatible_input() {
    let (f, transcript, _) = import_fixture();
    let plan = f.e.import_plan(&format!("s:{CID}")).unwrap();
    let source = fs::read_to_string(&transcript).unwrap();
    let metadata = json!({"type":"file-history-snapshot","snapshot":{"sessionId":CHILD}});
    let padded = change_row(&source, 1, |row| {
        row["message"]["content"][0]["text"] = json!("a".repeat(2 * 1024 * 1024 + 31));
    });
    let large = format!("{metadata}\n\n{padded}");
    fs::write(&transcript, &large).unwrap();
    let preview = plan.preview().unwrap();
    let encoded = serde_json::to_value(&preview).unwrap();
    assert_eq!(encoded["bytes"], large.len());
    assert_eq!(encoded["records"], 4);
    assert!(!encoded.to_string().contains(CHILD));
    let mixed = change_row(&padded, 3, |row| row["sessionId"] = json!(CHILD));
    fs::write(&transcript, format!("{metadata}\n\n{mixed}")).unwrap();
    assert!(plan.preview().is_err());
    assert!(plan.run(&preview.revision).is_err());
}

#[test]
fn review_accepts_canonical_paths_and_crlf_but_does_not_normalize_the_digest() {
    let (f, transcript, _) = import_fixture();
    let plan = f.e.import_plan(&format!("s:{CID}")).unwrap();
    let source = fs::read_to_string(&transcript).unwrap();
    let original = plan.preview().unwrap();
    let alias = f.base.join("same checkout");
    std::os::unix::fs::symlink(f.base.join("project"), &alias).unwrap();
    let edited = change_row(&source, 3, |row| row["cwd"] = json!(alias));
    let edited = edited.trim_end().replace('\n', "\r\n");
    fs::write(&transcript, &edited).unwrap();
    let reviewed = plan.preview().unwrap();
    assert_ne!(reviewed.revision, original.revision);
    assert!(plan.run(&original.revision).is_err());
    let unix = edited.replace("\r\n", "\n");
    fs::write(&transcript, unix).unwrap();
    assert_ne!(plan.preview().unwrap().revision, reviewed.revision);
    assert!(plan.run(&reviewed.revision).is_err());
    let pos = edited.find("Prior request").unwrap();
    let mut invalid = edited.into_bytes();
    invalid[pos] = 0xff;
    fs::write(&transcript, invalid).unwrap();
    assert!(plan.preview().is_err());
}

#[test]
fn review_rejects_partial_or_ambiguous_records_without_echoing_them() {
    let (f, transcript, _) = import_fixture();
    let plan = f.e.import_plan(&format!("s:{CID}")).unwrap();
    let source = fs::read_to_string(&transcript).unwrap();
    let last = source.lines().last().unwrap();
    let duplicate = format!(r#"{{"sessionId":"{CHILD}",{}"#, &last[1..]);
    for tail in [
        r#"{"type":"user","message":"private"#,
        r#"{"type":"assistant","message":{}}"#,
        r#"{"type":"user","isSidechain":null}"#,
        &duplicate,
    ] {
        fs::write(&transcript, format!("{source}{tail}")).unwrap();
        let Err(reason) = plan.preview() else {
            panic!("unverified record was accepted")
        };
        assert!(!reason.contains("private") && !reason.contains(CHILD));
    }
}

#[test]
#[ignore = "Requires UAC_TEST_CODEX pointing to the Conductor Codex CLI on macOS"]
fn real_import_isolates_the_selected_chat() {
    let cli = PathBuf::from(env::var_os("UAC_TEST_CODEX").unwrap());
    assert!(cli.is_absolute() && cli.is_file());
    let mut unexpected = 0;
    for case in ["selected", "other-session", "other-workspace", "subagent"] {
        let (mut f, transcript, launcher) = import_fixture();
        let home = &f.e.home;
        let project = home.join("project");
        let other = home.join("other");
        fs::create_dir(&other).unwrap();
        fs::create_dir(home.join(".tmp")).unwrap();
        install_loopback_launcher(&launcher, &cli, home, &project);
        let codex = home.join(".codex");
        super::config(&codex);
        let source = fs::read_to_string(&transcript).unwrap();
        let edited = change_row(&source, 3, |row| match case {
            "selected" => row["isSidechain"] = json!(false),
            "other-session" => row["sessionId"] = json!(CHILD),
            "other-workspace" => row["cwd"] = json!(other),
            "subagent" => row["isSidechain"] = json!(true),
            _ => unreachable!(),
        });
        fs::write(&transcript, &edited).unwrap();
        let plan = f.e.import_plan(&format!("s:{CID}")).unwrap();
        match plan.import_preview() {
            Err(_) => {
                assert_ne!(case, "selected");
                assert_eq!(fs::read_dir(&codex).unwrap().count(), 1);
                assert!(codex.join("config.toml").is_file());
                eprintln!("transcript {case} blocked before import");
            }
            Ok(preview) => {
                let session = plan.run(&preview.revision).unwrap();
                let snapshot = f.e.scan(false, true);
                let agent = snapshot.agents.iter().find(|a| a.sid == session).unwrap();
                let history = f.e.detail(&agent.id, None).unwrap();
                let has = |text: &str| history.events.iter().any(|e| e.text == text);
                assert!(has("Prior request"));
                eprintln!(
                    "transcript {case} imported last_record={}",
                    has("Another reply")
                );
                if case == "selected" {
                    assert!(has("Another reply"));
                    assert!(plan.run(&preview.revision).is_err());
                } else {
                    unexpected += 1;
                }
            }
        }
        assert_eq!(fs::read_to_string(&transcript).unwrap(), edited);
    }
    assert_eq!(unexpected, 0);
}
