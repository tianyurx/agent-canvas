use super::{Fixture, CID, SPACE};
use crate::discovery::read_conductor;
use std::time::Duration;

const RENAME: &str = "ALTER TABLE workspaces RENAME COLUMN workspace_name TO renamed_name";

fn named(f: &Fixture) {
    f.writer
        .execute_batch(
            "ALTER TABLE workspaces ADD COLUMN workspace_name TEXT;
             UPDATE workspaces SET workspace_name='Named';",
        )
        .unwrap();
}

#[test]
fn wal_read_keeps_its_schema_when_another_connection_renames_a_column() {
    let f = Fixture::new();
    named(&f);
    let mut reader = f.e.db().unwrap();
    let mut renamed = None;
    let (snap, _) = read_conductor(&mut reader, false, || {
        renamed = Some(f.writer.execute_batch(RENAME));
    })
    .unwrap();
    // The writer commits under WAL, but the open read keeps its snapshot and schema.
    assert!(matches!(renamed, Some(Ok(()))));
    assert_eq!(snap.spaces[0].name, "Named");
    // The next read sees the committed schema: the column is genuinely gone.
    let (next, _) = read_conductor(&mut reader, false, || {}).unwrap();
    assert_eq!(next.spaces[0].name, "alpha");
}

#[test]
fn rollback_journal_read_blocks_a_concurrent_rename_until_commit() {
    let f = Fixture::new();
    f.writer
        .execute_batch("PRAGMA journal_mode=DELETE;")
        .unwrap();
    named(&f);
    f.writer.busy_timeout(Duration::ZERO).unwrap();
    let mut reader = f.e.db().unwrap();
    let mut renamed = None;
    let (snap, _) = read_conductor(&mut reader, false, || {
        renamed = Some(f.writer.execute_batch(RENAME));
    })
    .unwrap();
    assert!(matches!(renamed, Some(Err(_))));
    assert_eq!(snap.spaces[0].name, "Named");
    f.writer.busy_timeout(Duration::from_secs(2)).unwrap();
    f.writer.execute_batch(RENAME).unwrap();
    let (next, _) = read_conductor(&mut reader, false, || {}).unwrap();
    assert_eq!(next.spaces[0].name, "alpha");
}

#[test]
fn busy_schema_read_is_an_error_not_a_missing_optional_column() {
    let f = Fixture::new();
    f.writer
        .execute_batch(
            "PRAGMA journal_mode=DELETE;
             ALTER TABLE sessions ADD COLUMN estimated_cost_usd REAL;
             UPDATE sessions SET estimated_cost_usd=2.5;
             BEGIN EXCLUSIVE;",
        )
        .unwrap();
    let mut reader = f.e.db().unwrap();
    assert!(read_conductor(&mut reader, false, || {}).is_err());
    f.writer.execute_batch("COMMIT;").unwrap();
    let (snap, _) = read_conductor(&mut reader, false, || {}).unwrap();
    assert_eq!(snap.agents[0].estimate_usd, Some(2.5));
}

#[cfg(unix)]
mod retained {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, path::PathBuf};

    fn db_path(f: &Fixture) -> PathBuf {
        f.base
            .join("Library/Application Support/com.conductor.app/conductor.db")
    }

    fn rollback_fixture() -> (Fixture, String) {
        let mut f = Fixture::new();
        f.writer
            .execute_batch("PRAGMA journal_mode=DELETE;")
            .unwrap();
        let live = f.e.scan(false, false);
        assert!(live.warning.is_none());
        assert_eq!(live.agents.len(), 1);
        assert!(!live.agents[0].stale && live.agents[0].route_revision.is_some());
        assert!(f.e.file_owners.contains_key(&format!("space:{SPACE}")));
        let id = live.agents[0].id.clone();
        (f, id)
    }

    fn assert_unavailable(snap: &crate::discovery::Snapshot) {
        assert!(snap.agents.is_empty() && snap.spaces.is_empty());
        assert!(snap
            .warning
            .as_deref()
            .is_some_and(|w| !w.contains("stale")));
    }

    #[test]
    fn transient_failure_shows_stale_rows_that_cannot_send_and_empty_success_clears() {
        let (mut f, id) = rollback_fixture();
        f.writer.execute_batch("BEGIN EXCLUSIVE;").unwrap();
        let stale = f.e.scan(false, false);
        assert!(stale
            .warning
            .as_deref()
            .is_some_and(|w| w.contains("stale")));
        assert_eq!(stale.agents.len(), 1);
        assert_eq!(stale.agents[0].id, format!("s:{CID}"));
        assert!(stale.agents[0].stale && stale.agents[0].route_revision.is_none());
        assert!(stale.spaces.iter().all(|s| s.stale));
        assert!(stale.relations.is_empty());
        assert!(f.e.chat_id(&id).is_none());
        assert!(f.e.destination(&id).is_err());
        assert!(f.e.file_owners.is_empty());

        f.writer
            .execute_batch("COMMIT; DELETE FROM sessions; DELETE FROM workspaces;")
            .unwrap();
        let empty = f.e.scan(false, false);
        assert!(empty.warning.is_none());
        assert!(empty.agents.is_empty() && empty.spaces.is_empty());

        f.writer.execute_batch("BEGIN EXCLUSIVE;").unwrap();
        let after = f.e.scan(false, false);
        assert!(after.agents.is_empty() && after.spaces.is_empty());
        f.writer.execute_batch("COMMIT;").unwrap();
    }

    #[test]
    fn mid_iteration_error_never_publishes_a_partial_view() {
        let (mut f, _) = rollback_fixture();
        // An older row is read after the valid one, then fails to convert.
        f.writer
            .execute_batch(
                "INSERT INTO workspaces VALUES('w2','beta','p','main','ready',null,'/tmp/b');
                 INSERT INTO sessions VALUES('s2','w2','x','claude','idle','Bad','m',
                   '2020-01-01T00:00:00Z',null,'not a number',1.0,null,0);",
            )
            .unwrap();
        let snap = f.e.scan(false, false);
        assert!(snap.warning.as_deref().is_some_and(|w| w.contains("stale")));
        assert_eq!(snap.agents.len(), 1);
        assert!(snap.agents[0].stale);
        assert!(snap.spaces.iter().all(|s| s.id == SPACE && s.stale));
    }

    #[test]
    fn corrupt_text_cannot_silently_erase_an_existing_conductor_view() {
        let (mut f, _) = rollback_fixture();
        f.writer
            .execute_batch("UPDATE workspaces SET state=X'ff';")
            .unwrap();
        let snap = f.e.scan(false, false);
        assert_eq!(snap.agents.len(), 1);
        assert!(snap.agents[0].stale && snap.spaces[0].stale);
        f.writer
            .execute_batch("UPDATE workspaces SET state='ready';")
            .unwrap();
        let fresh = f.e.scan(false, false);
        assert!(fresh.warning.is_none() && !fresh.agents[0].stale);
    }

    #[test]
    fn history_scope_change_does_not_reuse_the_other_view() {
        let (mut f, _) = rollback_fixture();
        f.writer.execute_batch("BEGIN EXCLUSIVE;").unwrap();
        assert_unavailable(&f.e.scan(true, false));
        f.writer.execute_batch("COMMIT;").unwrap();
    }

    #[test]
    fn permission_change_does_not_reuse_the_view() {
        let (mut f, _) = rollback_fixture();
        let path = db_path(&f);
        let original = fs::metadata(&path).unwrap().permissions();
        f.writer.execute_batch("BEGIN EXCLUSIVE;").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
        assert_unavailable(&f.e.scan(false, false));
        fs::set_permissions(&path, original).unwrap();
        // The view was dropped, so restoring the mode does not revive it.
        assert_unavailable(&f.e.scan(false, false));
        f.writer.execute_batch("COMMIT;").unwrap();
    }

    #[test]
    fn replaced_database_does_not_reuse_the_view() {
        let (mut f, _) = rollback_fixture();
        let path = db_path(&f);
        let next = path.with_file_name("replacement.db");
        fs::write(&next, vec![7u8; 4096]).unwrap();
        fs::rename(&next, &path).unwrap();
        assert_unavailable(&f.e.scan(false, false));
    }
}
