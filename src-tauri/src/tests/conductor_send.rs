use super::*;
use crate::conductor_send::{local::*, Outcome};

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
