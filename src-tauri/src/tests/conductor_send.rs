use super::*;
use crate::conductor_send::{local::*, Outcome};

#[test]
fn only_model_changes_can_rebind_a_draft() {
    let (mut f, _, db, _) = setup();
    f.writer
        .execute("UPDATE sessions SET model='fable-5-2'", [])
        .unwrap();
    let rev = preview_revisions(&mut f).0;
    let old = target(&db, CID, &rev).unwrap();
    assert!(require_model(&old, None).is_ok());
    assert!(require_model(&old, Some("opus-5-5")).is_err());
    for invalid in ["", "fable-5-2", "gpt-6.3", "opus-1\n", "--arg"] {
        assert!(model_revision(&db, &old, &rev, invalid).is_err());
    }
    let next = model_revision(&db, &old, &rev, "opus-5-5").unwrap();
    assert!(target(&db, CID, &next).is_err());
    f.writer
        .execute("UPDATE sessions SET model='opus-5-5'", [])
        .unwrap();
    let changed = target(&db, CID, &next).unwrap();
    assert_eq!(preview_revisions(&mut f).0, next);
    assert!(require_model(&changed, Some("opus-5-5")).is_ok());
    assert!(target(&db, CID, &rev).is_err());
    assert!(model_revision(&db, &old, &rev, "sonnet-5").is_err());
    f.writer
        .execute("UPDATE workspaces SET branch='elsewhere'", [])
        .unwrap();
    assert!(target(&db, CID, &next).is_err());
}

#[cfg(target_os = "macos")]
#[test]
fn picker_returns_only_recognized_keys_and_rejects_links_or_oversize() {
    let (f, _, _, _) = setup();
    let home = f.base.canonicalize().unwrap();
    let path = home.join("Library/Application Support/com.conductor.app/local-storage.subsystem.model-picker-configs-v1.json");
    let sample = r#"{"opus-5-5":{"token":"mock"},"gpt-fixture":{},"unknown":"hidden","fable-5-2":0,"opus-/":false}"#;
    fs::write(&path, sample).unwrap();
    assert_eq!(picker_models(&home, "claude"), ["fable-5-2", "opus-5-5"]);
    assert_eq!(picker_models(&home, "codex"), ["gpt-fixture"]);
    assert!(picker_models(&home, "other").is_empty());
    fs::write(&path, format!("{sample}{}", " ".repeat(65536))).unwrap();
    assert!(picker_models(&home, "claude").is_empty());
    fs::remove_file(&path).unwrap();
    fs::write(home.join("other"), sample).unwrap();
    std::os::unix::fs::symlink(home.join("other"), &path).unwrap();
    assert!(picker_models(&home, "claude").is_empty());
}

fn setup() -> (Fixture, String, Connection, Target) {
    let mut f = handoff_fixture();
    f.writer
        .execute("UPDATE workspaces SET project_id=?1", [CHILD])
        .unwrap();
    f.writer
        .execute("UPDATE sessions SET title='Untitled', status='idle'", [])
        .unwrap();
    add(&f, CID, 1, "old");
    let rev = preview_revisions(&mut f).0;
    let (db, t) = resolve(&f.e, &format!("s:{CID}"), &rev).unwrap();
    (f, rev, db, t)
}

fn add(f: &Fixture, cid: &str, idx: i64, text: &str) {
    let doc = serde_json::json!({"type":"userMessage","message":text});
    f.writer
        .execute(
            "INSERT INTO session_events VALUES(?1,?2,'userMessage',?3,'now',NULL)",
            params![cid, idx, doc.to_string()],
        )
        .unwrap();
}

#[test]
fn verified_receipt_uses_the_right_chat_and_new_event() {
    let (f, rev, db, t) = setup();
    assert_eq!(t.session, CID);
    assert_eq!(t.workspace, SPACE);
    assert_eq!(t.project, CHILD);
    assert!(!posted(&db, &t, "old"));
    assert!(db.execute("UPDATE sessions SET title='no'", []).is_err());
    let text = "复查\n✅";
    assert_eq!(
        finish(
            &db,
            &t,
            &rev,
            text,
            || {
                add(&f, OTHER_CID, 2, text);
                assert!(!posted(&db, &t, text));
                add(&f, CID, 2, text);
                Ok(())
            },
            1
        ),
        Ok(Outcome::Posted)
    );
    assert!(!posted(&db, &t, "复查"));
    f.writer
        .execute(
            "UPDATE session_events SET reverted_at='now' WHERE session_index=2",
            [],
        )
        .unwrap();
    assert!(!posted(&db, &t, text));
}

#[test]
fn stale_route_or_busy_state_cannot_press() {
    for change in [
        "UPDATE sessions SET status='working'",
        "UPDATE sessions SET status='waiting'",
        "UPDATE sessions SET closed_at='yesterday'",
        "UPDATE sessions SET is_hidden=1",
        "UPDATE sessions SET model='other'",
        "UPDATE workspaces SET branch='other'",
        "UPDATE workspaces SET hosting_server_url='remote'",
        "UPDATE workspaces SET state='archived'",
    ] {
        let (f, rev, db, t) = setup();
        f.writer.execute(change, []).unwrap();
        assert!(finish(&db, &t, &rev, "yes", || panic!("stale target"), 1).is_err());
    }
    let (f, rev, db, t) = setup();
    assert!(resolve(&f.e, &format!("s:{OTHER_CID}"), &rev).is_err());
    assert!(resolve(&f.e, &format!("child:{CID}"), &rev).is_err());
    add(&f, CID, 2, "new draft");
    assert!(finish(&db, &t, &rev, "yes", || panic!("new event"), 1).is_err());
}

#[test]
fn missing_receipt_never_retries_or_reports_success() {
    let (f, rev, db, t) = setup();
    let mut presses = 0;
    assert_eq!(
        finish(
            &db,
            &t,
            &rev,
            "hello",
            || {
                presses += 1;
                Ok(())
            },
            2
        ),
        Ok(Outcome::Unconfirmed)
    );
    assert_eq!(presses, 1);
    assert!(finish(&db, &t, &rev, "hello", || Err("focus changed".into()), 1).is_err());
    f.writer
        .execute(
            "INSERT INTO session_events VALUES(?1,2,'userMessage',?2,'now',NULL)",
            params![
                CID,
                r#"{"type":"userMessage","message":"hello","senderSessionId":"other"}"#
            ],
        )
        .unwrap();
    add(&f, CID, 3, "hello");
    assert!(!posted(&db, &t, "hello"));
}

#[test]
fn reject_commands_and_partial_payloads() {
    for bad in ["", " /reset", "/clear", "\0", "x\ry", &"a".repeat(8001)] {
        assert!(validate(bad).is_err());
    }
    assert!(validate("请复查\nuse a/b 👌").is_ok());
}
