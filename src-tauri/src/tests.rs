mod conductor_refresh;
mod conductor_send;
mod local_identity;
mod preflight;
use crate::discovery::Engine;
use rusqlite::{params, Connection};
use std::{fs, path::PathBuf};

const SPACE: &str = "aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa";
const CID: &str = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const SID: &str = "cccccccc-cccc-4ccc-accc-cccccccccccc";
const CHILD: &str = "dddddddd-dddd-4ddd-addd-dddddddddddd";

pub(crate) struct Fixture {
    base: PathBuf,
    e: Engine,
    writer: Connection,
    // Fields drop in declaration order. Close SQLite before deleting its WAL on Windows.
    _cleanup: FixtureDirectory,
}
struct FixtureDirectory(PathBuf);
impl Drop for FixtureDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
impl Fixture {
    fn new() -> Self {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let base = loop {
            let n = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!("canvas-test-{}-{n}", std::process::id()));
            match fs::create_dir(&path) {
                Ok(()) => break path,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => panic!("Cannot create fixture directory: {e}"),
            }
        };
        let cleanup = FixtureDirectory(base.clone());
        let db = base.join("Library/Application Support/com.conductor.app");
        fs::create_dir_all(&db).unwrap();
        let writer = Connection::open(db.join("conductor.db")).unwrap();
        writer.execute_batch("PRAGMA journal_mode=WAL;
            CREATE TABLE projects(id TEXT,display_name TEXT,storage_name TEXT);
            CREATE TABLE workspaces(id TEXT,directory_name TEXT,project_id TEXT,branch TEXT,state TEXT,hosting_server_url TEXT,workspace_path TEXT);
            CREATE TABLE sessions(id TEXT,workspace_id TEXT,claude_session_id TEXT,agent_type TEXT,status TEXT,title TEXT,model TEXT,updated_at TEXT,created_by_session_id TEXT,total_tokens INTEGER,context_used_percent REAL,closed_at TEXT,is_hidden INTEGER);
            INSERT INTO projects VALUES('p','Example','demo');").unwrap();
        writer
            .execute(
                "INSERT INTO workspaces VALUES(?1,'alpha','p','main','ready',null,'/tmp/example')",
                [SPACE],
            )
            .unwrap();
        writer.execute("INSERT INTO sessions VALUES(?1,?2,?3,'claude','working','Test','example','2026-01-02T10:02:00Z',null,123,2.5,null,0)",params![CID,SPACE,SID]).unwrap();
        let mut e = Engine::default();
        e.home = base.clone();
        Self {
            base,
            e,
            writer,
            _cleanup: cleanup,
        }
    }
}

#[test]
fn repeated_fixtures_have_independent_databases_and_release_their_directories() {
    let first = Fixture::new();
    let second = Fixture::new();
    let paths = [first.base.clone(), second.base.clone()];
    assert_ne!(paths[0], paths[1]);
    drop(first);
    assert!(!paths[0].exists());
    assert!(paths[1].exists());
    drop(second);
    assert!(!paths[1].exists());
}

#[test]
fn live_wal_empty_and_closed_chats() {
    let mut f = Fixture::new();
    let first = f.e.scan(false, false);
    assert!(first.warning.is_none());
    assert_eq!(first.agents.len(), 1);
    assert!(!first.agents[0].linked);
    assert_eq!(first.agents[0].total, Some(123));
    assert_eq!(first.agents[0].estimate_usd, None);
    f.writer
        .execute_batch(
            "ALTER TABLE sessions ADD COLUMN estimated_cost_usd REAL;
             UPDATE sessions SET estimated_cost_usd=1.86;",
        )
        .unwrap();
    assert_eq!(f.e.scan(false, false).agents[0].estimate_usd, Some(1.86));
    assert!(f
        .e
        .db()
        .unwrap()
        .execute("DELETE FROM sessions", [])
        .is_err());
    f.writer.execute_batch("INSERT INTO workspaces VALUES('other','same','p','main','ready',null,'/tmp/other');
        INSERT INTO workspaces VALUES('remote','remote','p','main','ready','https://example.org',null);
        UPDATE sessions SET status='waiting';").unwrap();
    let second = f.e.scan(false, false);
    assert_eq!(second.spaces.len(), 2);
    assert_eq!(second.agents[0].status, "waiting");
    let id = &second.agents[0].id;
    assert_eq!(
        f.e.destination(id).unwrap(),
        format!("conductor://workspace?id={SPACE}&session={CID}")
    );
    assert!(f.e.destination(&format!("s:{SID}")).is_err());
    assert!(f.e.destination("../any").is_err());
    f.writer
        .execute_batch("UPDATE sessions SET closed_at='now';")
        .unwrap();
    assert!(f.e.destination(id).is_err());
    assert!(f.e.scan(false, true).agents.is_empty());
    let history = f.e.scan(true, true);
    assert!(history.agents[0].history);
    assert!(f.e.destination(id).is_err());
}
#[test]
fn workbench_legacy_projects_ignore_names_and_unavailable_checkouts() {
    let mut f = Fixture::new();
    f.writer
        .execute_batch(
            "INSERT INTO projects VALUES('other-project','Example','demo');
         INSERT INTO workspaces VALUES('b','beta','p','feature/ui','ready',NULL,'/missing');
         INSERT INTO workspaces VALUES('c','alpha','other-project','main','ready',NULL,'/missing');
         INSERT INTO workspaces VALUES('d','alpha',NULL,'main','ready',NULL,'/missing');",
        )
        .unwrap();
    let first = f.e.scan(false, false);
    let space = |id: &str| first.spaces.iter().find(|s| s.id == id).unwrap();
    let key = space(SPACE).repository.as_deref().unwrap();
    assert!(key.starts_with("project:"));
    assert_eq!(space("b").repository.as_deref(), Some(key));
    assert_eq!(space("b").branch, "feature/ui");
    assert_ne!(space("c").repository.as_deref(), Some(key));
    assert!(space("d").repository.is_none());
    f.writer
        .execute_batch(
            "UPDATE projects SET display_name='Renamed';
         UPDATE workspaces SET branch='next', workspace_path='/changed';",
        )
        .unwrap();
    let next = f.e.scan(false, false);
    assert_eq!(
        next.spaces
            .iter()
            .find(|s| s.id == SPACE)
            .unwrap()
            .repository
            .as_deref(),
        Some(key)
    );
}

#[test]
fn workbench_github_origin_merges_clones_and_isolates_forks_or_ambiguous_projects() {
    let mut f = Fixture::new();
    f.writer.execute_batch(
        "CREATE TABLE repos(id TEXT,remote_url TEXT);
         CREATE TABLE project_repositories(project_id TEXT, repository_id TEXT);
         INSERT INTO repos VALUES
            ('a','git@github.com:Studio/Example.git'),
            ('b','https://github.com/studio/example/'),
            ('c','ssh://git@github.com/fork/example.git'),
            ('d','https://private-token@github.com/studio/example.git'),
            ('e','https://github.com/studio/example?token=private-token');
         INSERT INTO project_repositories VALUES
            ('p','a'),('b','b'),('c','c'),('d','d'),('e','e'),('multi','a'),('multi','missing');
         INSERT INTO workspaces SELECT DISTINCT project_id,'same',project_id,'feat/new','ready',NULL,'/missing'
            FROM project_repositories WHERE project_id != 'p';
         ALTER TABLE workspaces ADD COLUMN branch_detached INTEGER DEFAULT 0;
         UPDATE workspaces SET branch_detached=1 WHERE id='b';",
    ).unwrap();
    let first = f.e.scan(false, false);
    let space = |id: &str| first.spaces.iter().find(|s| s.id == id).unwrap();
    let key = space(SPACE).repository.as_deref().unwrap();
    assert!(key.starts_with("github:"));
    assert_eq!(space("b").repository.as_deref(), Some(key));
    assert_eq!(space("b").repo_label.as_deref(), Some("studio/example"));
    assert_eq!(space("b").branch, "");
    assert_eq!(space("c").repo_label.as_deref(), Some("fork/example"));
    assert_ne!(space("c").repository.as_deref(), Some(key));
    for id in ["d", "e", "multi"] {
        assert!(space(id)
            .repository
            .as_deref()
            .unwrap()
            .starts_with("project:"));
        assert!(space(id).repo_label.is_none());
    }
    let json = serde_json::to_string(&first).unwrap();
    assert!(json.contains(r#""repoLabel":"studio/example""#));
    for private in ["github.com", "private-token", "/missing"] {
        assert!(!json.contains(private));
    }
}

#[test]
fn local_activity_can_change_without_changing_the_session_or_transcript() {
    use std::time::{Duration, SystemTime};
    let mut f = Fixture::new();
    let dir = f.base.join(".claude/projects/-test");
    fs::create_dir_all(&dir).unwrap();
    let log = dir.join(format!("{CHILD}.jsonl"));
    fs::write(&log, "{}\n").unwrap();
    let now = SystemTime::now();
    for (age, expected) in [(0, "recent"), (91, "quiet"), (300, "quiet"), (391, "quiet")] {
        fs::OpenOptions::new()
            .write(true)
            .open(&log)
            .unwrap()
            .set_modified(now - Duration::from_secs(age))
            .unwrap();
        let snapshot = f.e.scan(false, true);
        let thread = snapshot.agents.iter().find(|a| a.sid == CHILD).unwrap();
        assert_eq!(thread.id, format!("l:claude:{CHILD}"));
        assert_eq!(thread.status, expected);
    }
    assert_eq!(fs::read_to_string(log).unwrap(), "{}\n");
}

#[test]
fn nested_claude_and_duplicate_suppression() {
    let mut f = Fixture::new();
    let project = f.base.join(".claude/projects/-Users-demo-test");
    let subs = project.join(SID).join("subagents");
    fs::create_dir_all(&subs).unwrap();
    fs::write(project.join(format!("{SID}.jsonl")), "{}\n").unwrap();
    for id in ["a", "b"] {
        fs::write(subs.join(format!("agent-{id}.jsonl")), "{}\n").unwrap();
    }
    fs::write(
        subs.join("agent-b.meta.json"),
        r#"{"parentAgentId":"a","finished":true}"#,
    )
    .unwrap();
    let s = f.e.scan(false, true);
    assert_eq!(s.agents.len(), 3);
    let b = s.agents.iter().find(|a| a.sid == "b").unwrap();
    assert_eq!(b.status, "done");
    assert_eq!(b.parent.as_deref(), Some(format!("s:{CID}:a").as_str()));
    assert!(f.e.destination(&b.id).is_err());
    f.writer
        .execute_batch("UPDATE sessions SET is_hidden=1")
        .unwrap();
    assert_eq!(f.e.scan(false, true).agents.len(), 0);
    assert!(f.e.detail(&b.id, None).is_err());
}
#[test]
fn codex_thread_parent_is_not_conductor_chat_id() {
    let mut f = Fixture::new();
    f.writer
        .execute_batch("UPDATE sessions SET agent_type='codex'")
        .unwrap();
    let rollouts = f.base.join(".codex/sessions/2026/02/03");
    fs::create_dir_all(&rollouts).unwrap();
    for (id, src) in [(SID, "user"), (CHILD, "subagent")] {
        let meta = serde_json::json!({"type":"session_meta","payload":{"id":id,"session_id":SID,"thread_source":src,"parent_thread_id":SID}});
        fs::write(
            rollouts.join(format!("rollout-{id}.jsonl")),
            format!("{meta}\n"),
        )
        .unwrap();
    }
    let s = f.e.scan(false, true);
    assert_eq!(s.agents.len(), 2);
    assert!(s.agents.iter().all(|a| a.linked));
    assert_eq!(s.agents[1].parent, Some(format!("s:{CID}")));
    assert_eq!(s.agents[1].sid, CHILD);
    assert!(serde_json::to_value(&s.agents[1])
        .unwrap()
        .get("routeRevision")
        .is_none());
    assert!(f.e.destination(&s.agents[1].id).is_err());
}
#[test]
fn missing_database_is_never_created() {
    let mut e = Engine::default();
    e.home = std::env::temp_dir().join("canvas-no-such-home");
    assert!(e.scan(false, true).warning.is_some());
    assert!(!e.home.exists());
}

const OTHER_CID: &str = "eeeeeeee-eeee-4eee-beee-eeeeeeeeeeee";
const HANDOFF_TOKEN: &str = "1234567890abcdef1234567890abcdef";
const SECOND_TOKEN: &str = "234567890abcdef1234567890abcdef1";
const THIRD_TOKEN: &str = "34567890abcdef1234567890abcdef12";

fn handoff_fixture() -> Fixture {
    let mut f = Fixture::new();
    f.writer
        .execute(
            "INSERT INTO sessions VALUES(?1,?2,null,'claude','working','Target','example',
                '2026-01-02T10:02:00Z',null,123,2.5,null,0)",
            params![OTHER_CID, SPACE],
        )
        .unwrap();
    f.writer
        .execute_batch(
            "CREATE TABLE session_events (session_id TEXT, session_index INTEGER, event_type TEXT,
                content TEXT, received_at TEXT, reverted_at TEXT);
             CREATE INDEX event_index ON session_events(session_id,event_type,session_index);",
        )
        .unwrap();
    assert_eq!(f.e.scan(false, false).agents.len(), 2);
    f
}

fn preview_revisions(f: &mut Fixture) -> (String, String) {
    let snapshot = f.e.scan(false, false);
    let revision = |cid: &str| {
        let agent = snapshot
            .agents
            .iter()
            .find(|a| a.id == format!("s:{cid}"))
            .unwrap();
        let json = serde_json::to_value(agent).unwrap();
        let revision = json["routeRevision"].as_str().unwrap();
        assert_eq!(revision.len(), 64);
        assert!(revision
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')));
        assert!(!json.to_string().contains("/tmp/example"));
        revision.to_owned()
    };
    (revision(CID), revision(OTHER_CID))
}

fn prepare_preview(f: &Fixture, revisions: &(String, String)) -> Result<String, String> {
    f.e.prepare_handoff_destination(
        &format!("s:{CID}"),
        &format!("s:{OTHER_CID}"),
        &format!("A synthetic handoff\n[UAC:{HANDOFF_TOKEN}]"),
        HANDOFF_TOKEN,
        &revisions.0,
        &revisions.1,
    )
}

#[test]
fn handoff_routes_are_stable_for_display_changes_but_bound_to_each_chat() {
    let mut f = handoff_fixture();
    let preview = preview_revisions(&mut f);
    assert_ne!(preview.0, preview.1);
    f.writer.execute_batch(
        "UPDATE sessions SET title='Same title',status='idle',updated_at='2026-05-01',total_tokens=456;
         UPDATE projects SET display_name='Renamed project';
         ALTER TABLE workspaces ADD COLUMN branch_detached INTEGER DEFAULT 0;"
    ).unwrap();
    assert_eq!(preview, preview_revisions(&mut f));
    assert!(prepare_preview(&f, &preview).is_ok());
    assert!(prepare_preview(&f, &(preview.1.clone(), preview.0.clone())).is_err());
    assert!(prepare_preview(&f, &(preview.0, String::new())).is_err());
}

#[test]
fn handoff_rechecks_both_chats_even_after_new_scan() {
    for (cid, role) in [(CID, "source"), (OTHER_CID, "target")] {
        for change in [
            "agent_type='codex'".to_owned(),
            format!("claude_session_id='{CHILD}'"),
            "model='another-model'".to_owned(),
            format!("created_by_session_id='{CHILD}'"),
            format!("workspace_id='{CHILD}'"),
        ] {
            let mut f = handoff_fixture();
            f.writer.execute("INSERT INTO workspaces SELECT ?1,directory_name,project_id,branch,state,hosting_server_url,workspace_path FROM workspaces", [CHILD]).unwrap();
            let preview = preview_revisions(&mut f);
            f.writer
                .execute(&format!("UPDATE sessions SET {change} WHERE id=?1"), [cid])
                .unwrap();
            let err = prepare_preview(&f, &preview).unwrap_err();
            assert!(err.contains(role), "{change}: {err}");
            let fresh = preview_revisions(&mut f);
            assert_ne!(preview, fresh);
            assert!(prepare_preview(&f, &preview).unwrap_err().contains(role));
            assert!(prepare_preview(&f, &fresh).is_ok());
        }
    }
}

#[test]
fn handoff_rejects_moved_or_unavailable_workspaces_and_closed_chats() {
    let mut f = handoff_fixture();
    f.writer.execute(
        "INSERT INTO workspaces SELECT ?1,directory_name,project_id,branch,state,hosting_server_url,workspace_path FROM workspaces",
        [CHILD]
    ).unwrap();
    f.writer
        .execute(
            "UPDATE sessions SET workspace_id=?1 WHERE id=?2",
            params![CHILD, OTHER_CID],
        )
        .unwrap();
    f.writer
        .execute_batch("ALTER TABLE workspaces ADD COLUMN branch_detached INTEGER DEFAULT 0;")
        .unwrap();
    for (wid, cid, role) in [(SPACE, CID, "source"), (CHILD, OTHER_CID, "target")] {
        for change in [
            "branch='new-branch'",
            "branch_detached=1",
            "workspace_path='/tmp/new-path'",
            "project_id='new-project'",
            "state='archived'",
            "hosting_server_url='https://example.org'",
            "workspace_path=null",
        ] {
            let preview = preview_revisions(&mut f);
            f.writer
                .execute(
                    &format!("UPDATE workspaces SET {change} WHERE id=?1"),
                    [wid],
                )
                .unwrap();
            let err = prepare_preview(&f, &preview).unwrap_err();
            assert!(err.contains(role), "{change}: {err}");
            f.writer.execute("UPDATE workspaces SET branch='main', branch_detached=0,workspace_path='/tmp/example',project_id='p',state='ready',hosting_server_url=null WHERE id=?1", [wid]).unwrap();
        }
        for change in ["closed_at='2026-05-09'", "is_hidden=1"] {
            let preview = preview_revisions(&mut f);
            f.writer
                .execute(&format!("UPDATE sessions SET {change} WHERE id=?1"), [cid])
                .unwrap();
            assert!(prepare_preview(&f, &preview).unwrap_err().contains(role));
            f.writer
                .execute(
                    "UPDATE sessions SET closed_at=null,is_hidden=0 WHERE id=?1",
                    [cid],
                )
                .unwrap();
        }
    }
}

#[test]
fn handoff_rejects_an_already_posted_exact_target_marker() {
    let mut f = handoff_fixture();
    let preview = preview_revisions(&mut f);
    let insert = |cid: &str, index: i64, suffix: &str| {
        let event = serde_json::json!({"type":"userMessage","message":format!("Synthetic [UAC:{HANDOFF_TOKEN}]{suffix}")});
        f.writer.execute("INSERT INTO session_events VALUES(?1,?2,'userMessage',?3,'2026-01-02T10:00:00Z',NULL)",params![cid,index,event.to_string()]).unwrap();
    };
    insert(CID, 1, "");
    insert(OTHER_CID, 1, " quoted");
    assert!(prepare_preview(&f, &preview).is_ok());
    insert(OTHER_CID, 2, "\r\n ");
    assert!(prepare_preview(&f, &preview)
        .unwrap_err()
        .contains("already posted"));
    f.writer
        .execute(
            "UPDATE session_events SET reverted_at='now' WHERE session_index=2",
            [],
        )
        .unwrap();
    assert!(prepare_preview(&f, &preview).is_ok());
    f.writer
        .execute(
            "ALTER TABLE session_events RENAME COLUMN content TO body",
            [],
        )
        .unwrap();
    assert!(prepare_preview(&f, &preview).is_err());
    f.writer.execute("DROP TABLE session_events", []).unwrap();
    assert!(prepare_preview(&f, &preview).is_ok());
}

#[test]
fn verifiable_handoff_requires_two_open_primary_ids_and_exact_suffix() {
    let mut f = handoff_fixture();
    let preview = preview_revisions(&mut f);
    let source = format!("s:{CID}");
    let target = format!("s:{OTHER_CID}");
    let draft = format!("A synthetic handoff\n\n[UAC:{HANDOFF_TOKEN}]");
    let prepare = |source: &str, target: &str, text: &str, token: &str| {
        f.e.prepare_handoff_destination(source, target, text, token, &preview.0, &preview.1)
    };
    assert_eq!(
        prepare(&source, &target, &draft, HANDOFF_TOKEN).unwrap(),
        format!("conductor://workspace?id={SPACE}&session={OTHER_CID}")
    );
    assert!(prepare(&source, &source, &draft, HANDOFF_TOKEN).is_err());
    assert!(prepare(&format!("s:{SID}"), &target, &draft, HANDOFF_TOKEN).is_err());
    assert!(prepare(&source, &target, "Unmarked", HANDOFF_TOKEN).is_err());
    for bad_draft in [
        format!("[UAC:{HANDOFF_TOKEN}]"),
        format!("Earlier [uac:{SECOND_TOKEN}] {draft}"),
        format!("{draft}\n[UAC:{HANDOFF_TOKEN}]"),
        format!("nul\0{draft}"),
    ] {
        assert!(prepare(&source, &target, &bad_draft, HANDOFF_TOKEN).is_err());
    }
    assert!(prepare(&source, &target, &format!("{draft}\r\n \t"), HANDOFF_TOKEN).is_ok());
    assert!(prepare(&source, &target, &format!("{draft}\nExtra"), HANDOFF_TOKEN).is_err());
    assert!(prepare(&source, &target, &draft, &HANDOFF_TOKEN.to_uppercase()).is_err());
    f.writer
        .execute("UPDATE sessions SET is_hidden=1 WHERE id=?1", [OTHER_CID])
        .unwrap();
    assert!(prepare(&source, &target, &draft, HANDOFF_TOKEN).is_err());
}

#[test]
fn tracked_handoffs_require_direct_inputs_and_answers_from_the_same_turn() {
    use crate::handoff::HandoffItem;
    use serde_json::{json, Value};
    let f = handoff_fixture();
    let add = |session: &str, index: i64, kind: &str, body: Value, reverted: bool| {
        let at = format!("2026-01-02T10:00:{index:02}Z");
        f.writer
            .execute(
                "INSERT INTO session_events VALUES(?1,?2,?3,?4,?5,?6)",
                params![
                    session,
                    index,
                    kind,
                    body.to_string(),
                    at,
                    reverted.then_some("now")
                ],
            )
            .unwrap();
    };
    let message = |turn: &str, token: &str| {
        json!({
            "type":"userMessage", "turnId":turn, "message":format!("A synthetic handoff\n[UAC:{token}]\r\n \t")
        })
    };
    let assistant = |turn: &str, parent: Option<&str>| {
        json!({
            "type":"agent", "turnId":turn, "rawPayload":{
                "type":"assistant", "parent_tool_use_id":parent,
                "message":{"role":"assistant", "content":[{"type":"text","text":"Synthetic response"}]}
            }
        })
    };
    let read = |target: &str, tokens: &[&str]| {
        f.e.handoff_status(
            tokens
                .iter()
                .map(|token| HandoffItem {
                    target: target.to_owned(),
                    token: (*token).to_owned(),
                })
                .collect(),
        )
        .unwrap()
    };

    add(
        CID,
        1,
        "userMessage",
        message("other-chat", HANDOFF_TOKEN),
        false,
    );
    add(
        OTHER_CID,
        2,
        "userMessage",
        message("reverted", HANDOFF_TOKEN),
        true,
    );
    let mut forwarded = message("forwarded", HANDOFF_TOKEN);
    forwarded["senderSessionId"] = json!(CID);
    add(OTHER_CID, 3, "userMessage", forwarded, false);
    add(OTHER_CID, 4, "agent", message("tool", HANDOFF_TOKEN), false);
    let target = format!("s:{OTHER_CID}");
    let first = read(&target, &[HANDOFF_TOKEN, THIRD_TOKEN]);
    assert_eq!((first[0].posted, first[0].replied), (None, None));
    assert_eq!((first[1].posted, first[1].replied), (None, None));

    add(
        OTHER_CID,
        5,
        "userMessage",
        message("first", HANDOFF_TOKEN),
        false,
    );
    add(
        OTHER_CID,
        6,
        "agent",
        assistant("first", Some("child tool use")),
        false,
    );
    add(
        OTHER_CID,
        7,
        "agent",
        assistant("unrelated turn", None),
        false,
    );
    add(OTHER_CID, 8, "agent", assistant("first", None), true);
    add(OTHER_CID, 9, "agent", assistant("first", None), false);
    add(
        OTHER_CID,
        10,
        "userMessage",
        message("second", SECOND_TOKEN),
        false,
    );
    add(
        OTHER_CID,
        11,
        "userMessage",
        json!({"type":"userMessage","turnId":"third","message":"Other prompt"}),
        false,
    );
    add(OTHER_CID, 12, "agent", assistant("second", None), false);
    let evidence = read(&target, &[HANDOFF_TOKEN, SECOND_TOKEN]);
    assert_eq!(evidence[0].posted, Some(1_767_348_005_000));
    assert_eq!(evidence[0].replied, Some(1_767_348_009_000));
    assert_eq!(evidence[1].posted, Some(1_767_348_010_000));
    assert_eq!(evidence[1].replied, None);

    add(
        OTHER_CID,
        13,
        "userMessage",
        message("codex", THIRD_TOKEN),
        false,
    );
    let codex_event = |kind: &str| {
        json!({"type":"agent","turnId":"codex","rawPayload":{
            "event":{"type":"item.completed","item":{"type":kind,"text":"Synthetic output"}}
        }})
    };
    add(
        OTHER_CID,
        14,
        "agent",
        codex_event("command_execution"),
        false,
    );
    assert_eq!(read(&target, &[THIRD_TOKEN])[0].replied, None);
    add(OTHER_CID, 15, "agent", codex_event("agent_message"), false);
    assert_eq!(
        read(&target, &[THIRD_TOKEN])[0].replied,
        Some(1_767_348_015_000)
    );

    assert_eq!(read(&format!("s:{SID}"), &[HANDOFF_TOKEN])[0].posted, None);
    assert!(read(&target, &["not-a-token"]).is_empty());
    f.writer
        .execute(
            "UPDATE sessions SET closed_at='now' WHERE id=?1",
            [OTHER_CID],
        )
        .unwrap();
    assert_eq!(read(&target, &[HANDOFF_TOKEN])[0].posted, None);
}

#[cfg(target_os = "macos")]
pub(crate) fn checkpoint_fixture() -> (Fixture, crate::Shared, crate::codex_import::Plan) {
    let (mut fixture, _, _) = import_fixture();
    let plan = fixture.e.import_plan(&format!("s:{CID}")).unwrap();
    let engine = std::sync::Arc::new(std::sync::Mutex::new(std::mem::take(&mut fixture.e)));
    (fixture, engine, plan)
}

#[cfg(target_os = "macos")]
fn import_fixture() -> (Fixture, PathBuf, PathBuf) {
    let mut f = Fixture::new();
    f.e.home = f.base.canonicalize().unwrap();
    let home = &f.e.home;
    let project = home.join("project");
    let transcript = home
        .join(".claude/projects/-synthetic")
        .join(format!("{SID}.jsonl"));
    let cli = home.join("Library/Application Support/com.conductor.app/bin/codex");
    for path in [
        transcript.parent().unwrap(),
        cli.parent().unwrap(),
        &project,
        &home.join(".codex"),
    ] {
        fs::create_dir_all(path).unwrap();
    }
    fs::write(&cli, "").unwrap();
    let rows = [
        ("user", "Prior request"),
        ("assistant", "Prior reply"),
        ("user", "Another request"),
        ("assistant", "Another reply"),
    ];
    let mut log = String::new();
    let mut parent = None;
    for (i, (role, text)) in rows.into_iter().enumerate() {
        let id = format!("11111111-1234-4000-8000-{i:012}");
        let row = serde_json::json!({"uuid":id,"parentUuid":parent,"type":role,"sessionId":SID,"cwd":project,
            "timestamp":format!("2026-12-01T00:00:0{i}.000Z"), "version":"2.1.341",
            "message":{"role":role,"content":[{"type":"text","text":text}]}});
        log.push_str(&format!("{row}\n"));
        parent = Some(id);
    }
    fs::write(&transcript, log).unwrap();
    f.writer
        .execute(
            "UPDATE workspaces SET workspace_path=?1",
            [project.to_str().unwrap()],
        )
        .unwrap();
    f.writer
        .execute_batch("UPDATE sessions SET status='idle'")
        .unwrap();
    f.e.scan(false, false);
    (f, transcript, cli)
}

#[test]
#[cfg(target_os = "macos")]
fn import_binds_the_selected_source_home_and_contents() {
    let (mut f, transcript, _) = import_fixture();
    let key = format!("s:{CID}");
    assert!(f.e.import_plan(&format!("s:{SID}")).is_err());
    let plan = f.e.import_plan(&key).unwrap();
    let preview = plan.preview().unwrap();
    let json = serde_json::to_string(&preview).unwrap();
    assert!(!json.contains("Prior request") && !json.contains(SID));
    let other = f.base.join("other");
    fs::create_dir(&other).unwrap();
    f.e.codex_home = Some(other);
    assert_ne!(
        f.e.import_plan(&key).unwrap().preview().unwrap().revision,
        preview.revision
    );
    let changed = fs::read_to_string(&transcript)
        .unwrap()
        .replace("Prior", "Later");
    fs::write(&transcript, changed).unwrap();
    assert!(plan.run(&preview.revision).unwrap_err().contains("changed"));
    assert!(f.base.join(".codex").read_dir().unwrap().next().is_none());
}

#[test]
#[cfg(target_os = "macos")]
fn import_rechecks_agent_status_path_and_identity() {
    let (f, transcript, _) = import_fixture();
    let key = format!("s:{CID}");
    let original = fs::read_to_string(&transcript).unwrap();
    fs::write(&transcript, original.replace(SID, CHILD)).unwrap();
    assert!(f.e.import_plan(&key).unwrap().preview().is_err());
    fs::write(&transcript, original.replace("/project\"", "/other\"")).unwrap();
    assert!(f.e.import_plan(&key).unwrap().preview().is_err());
    fs::remove_file(&transcript).unwrap();
    std::os::unix::fs::symlink(f.base.join("project"), &transcript).unwrap();
    assert!(f.e.import_plan(&key).is_err());
    fs::remove_file(&transcript).unwrap();
    fs::write(&transcript, original).unwrap();
    for change in [
        "status='working'",
        "agent_type='codex'",
        "closed_at='today'",
        "is_hidden=1",
    ] {
        f.writer
            .execute_batch(&format!("UPDATE sessions SET {change}"))
            .unwrap();
        assert!(f.e.import_plan(&key).is_err());
        f.writer.execute_batch("UPDATE sessions SET status='idle', agent_type='claude', closed_at=null, is_hidden=0").unwrap();
    }
}

#[test]
#[ignore = "Requires UAC_TEST_CODEX pointing to an installed Codex executable"]
#[cfg(target_os = "macos")]
fn official_import_round_trip() {
    let (mut f, transcript, cli) = import_fixture();
    let original = fs::read(&transcript).unwrap();
    let real = std::env::var_os("UAC_TEST_CODEX").expect("Set UAC_TEST_CODEX");
    fs::copy(real, &cli).unwrap();
    let home = f.e.home.join(".codex");
    fs::write(
        home.join("config.toml"),
        r#"model_provider="fixture"
[model_providers.fixture]
name="Local fixture"
base_url="http://127.0.0.1:1/v1"
wire_api="responses"
requires_openai_auth=false
"#,
    )
    .unwrap();
    let key = format!("s:{CID}");
    let plan = f.e.import_plan(&key).unwrap();
    let revision = plan.preview().unwrap().revision;
    let target = plan.run(&revision).unwrap();
    assert_ne!(target, SID);
    let snap = f.e.scan(false, true);
    let thread = snap
        .agents
        .iter()
        .find(|a| a.sid == target && a.provider == "codex" && a.kind == "local")
        .unwrap();
    let detail = f.e.detail(&thread.id, None).unwrap();
    let messages: Vec<_> = detail.events.iter().map(|e| e.text.as_str()).collect();
    assert!(messages.contains(&"Prior request") && messages.contains(&"Another reply"));
    assert!(snap.relations.iter().any(|r| r.kind == "import"
        && r.source == format!("agent:{key}")
        && r.target == format!("agent:{}", thread.id)));
    let prior = serde_json::to_value(plan.import_preview().unwrap()).unwrap();
    assert_eq!(prior["previous"]["session"], target);
    assert_eq!(prior["previous"]["status"], "pristine");
    assert!(prior["previous"].get("checkpoint").is_none());
    assert!(plan.run(&revision).unwrap_err().contains("Previous import"));
    assert_eq!(fs::read(transcript).unwrap(), original);
    assert_eq!(
        f.e.scan(false, true)
            .agents
            .iter()
            .filter(|a| a.provider == "codex")
            .count(),
        1
    );
    assert!(f
        .e
        .scan(false, false)
        .relations
        .iter()
        .all(|r| r.kind != "import"));
}

#[cfg(target_os = "macos")]
mod agent_files;

#[test]
#[ignore = "Requires UAC_TEST_CODEX pointing to an installed Codex executable"]
#[cfg(target_os = "macos")]
fn official_model_catalog_without_an_account() {
    let (f, _, _) = import_fixture();
    let home = f.e.home.join(".codex");
    fs::write(
        home.join("config.toml"),
        r#"cli_auth_credentials_store="file"
model_provider="fixture"
[model_providers.fixture]
name="Local fixture"
base_url="http://127.0.0.1:1/v1"
wire_api="responses"
requires_openai_auth=false
"#,
    )
    .unwrap();
    let mut cmd = std::process::Command::new(std::env::var_os("UAC_TEST_CODEX").unwrap());
    cmd.env_clear()
        .env("HOME", &f.e.home)
        .env("CODEX_HOME", &home)
        .env("PATH", "/usr/bin:/bin")
        .current_dir(&f.e.home)
        .arg("app-server");
    let report = serde_json::to_value(
        crate::codex_rpc::routing_info_for_home(&mut cmd, Some(home.clone())).unwrap(),
    )
    .unwrap();
    let models = report["models"].as_array().unwrap();
    assert!(models.iter().any(|model| model["default"] == true));
    assert!(models
        .iter()
        .any(|model| model["efforts"].as_array().is_some_and(|v| !v.is_empty())));
    assert_eq!(report["windows"], serde_json::json!([]));
    assert!(!home.join("auth.json").exists());
}

fn synthetic_local_provider_logs(fixture: &mut Fixture) -> (PathBuf, PathBuf) {
    use serde_json::{json, Value};

    fixture.e.home = fixture.base.canonicalize().unwrap();
    let antigravity = fixture.e.home.join(format!(
        ".gemini/antigravity/brain/{CHILD}/.system_generated/logs/transcript.jsonl"
    ));
    let muse = fixture.e.home.join(format!(
        ".local/share/muse/sessions/2026/12/13/{CHILD}/session.jsonl"
    ));

    let write = |path: &PathBuf, records: &[Value]| {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut jsonl = records
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        jsonl.push('\n');
        fs::write(path, jsonl).unwrap();
    };
    write(
        &antigravity,
        &[
            json!({
                "type":"USER_INPUT", "source":"USER_EXPLICIT",
                "content":"hidden-anti-preamble <USER_REQUEST>Antigravity question</USER_REQUEST><ADDITIONAL_METADATA>hidden-anti-metadata"
            }),
            json!({
                "type":"PLANNER_RESPONSE", "source":"MODEL",
                "content":"Antigravity answer<THINKING>hidden-anti-thought",
                "tool_calls":[{"name":"list_files", "arguments":"hidden-anti-arguments"}]
            }),
            json!({"type":"TOOL_RESULT", "source":"TOOL", "content":"hidden-anti-result"}),
        ],
    );
    let muse_record = |sequence: i64, kind: &str, payload: Value| {
        json!({
            "schema_version":1, "record_type":"event", "durability":"durable",
            "stream":{"kind":"session", "id":CHILD}, "sequence":sequence,
            "recorded_at":1797157185010180_i64 + sequence,
            "payload_type":kind, "payload":payload
        })
    };
    write(
        &muse,
        &[
            muse_record(
                1,
                "runtime.session.metadata",
                json!({"kind":"metadata", "record":{"workspace_root":"hidden-muse-path"}}),
            ),
            muse_record(
                2,
                "runtime.user_intent.accepted",
                json!({
                    "source_session_id":CHILD, "surface":"main", "semantic_kind":{"kind":"chat"},
                    "model_messages":["hidden-muse-provider-input"],
                    "refill_blocks":[{"kind":"text", "text":"Muse question"}]
                }),
            ),
            muse_record(
                3,
                "runtime.session",
                json!({"kind":"run", "event":{"kind":"started", "prompt":"hidden-muse-run-prompt"}}),
            ),
            muse_record(
                4,
                "runtime.session",
                json!({"kind":"run", "event":{"kind":"assistant_message_committed", "text":"Muse answer"}}),
            ),
            muse_record(
                5,
                "runtime.session",
                json!({
                    "kind":"run", "event":{"kind":"assistant_tool_calls_committed",
                    "tool_calls":[{"name":"read_file", "args":"hidden-muse-arguments"}]}
                }),
            ),
            muse_record(
                6,
                "runtime.session",
                json!({"kind":"run", "event":{"kind":"tool_result_batch_committed", "results":["hidden-muse-result"]}}),
            ),
        ],
    );
    (antigravity, muse)
}

#[test]
fn local_provider_scan_and_detail_use_distinct_ids_for_the_same_session_id() {
    let mut fixture = Fixture::new();
    synthetic_local_provider_logs(&mut fixture);
    let antigravity_id = format!("l:antigravity:app:{CHILD}");
    let muse_id = format!("l:muse:{CHILD}");

    assert_eq!(fixture.e.scan(false, false).agents.len(), 1);
    for id in [&antigravity_id, &muse_id] {
        assert!(fixture.e.detail(id, None).is_err());
    }

    let snapshot = fixture.e.scan(false, true);
    assert_eq!(snapshot.agents.len(), 3);
    assert_eq!(
        snapshot
            .agents
            .iter()
            .filter(|agent| agent.sid == CHILD)
            .count(),
        2
    );
    for (id, source, question, answer, tool) in [
        (
            &antigravity_id,
            "antigravity",
            "Antigravity question",
            "Antigravity answer",
            "list_files",
        ),
        (
            &muse_id,
            "muse",
            "Muse question",
            "Muse answer",
            "read_file",
        ),
    ] {
        let agent = snapshot
            .agents
            .iter()
            .find(|agent| &agent.id == id)
            .unwrap();
        assert_eq!(agent.provider, source);
        assert_eq!(agent.space, format!("local:{source}"));
        assert_eq!(agent.kind, "local");
        assert!(agent.linked);
        let detail = fixture.e.detail(id, None).unwrap();
        assert_eq!(detail.source, source);
        assert_eq!(detail.events.len(), 3);
        for (kind, text, name) in [
            ("user", question, ""),
            ("assistant", answer, ""),
            ("tool", "", tool),
        ] {
            assert_eq!(
                detail
                    .events
                    .iter()
                    .filter(|event| {
                        event.kind == kind && event.text == text && event.name == name
                    })
                    .count(),
                1
            );
        }
        let rendered = serde_json::to_string(&detail).unwrap();
        assert!(!rendered.contains("hidden-"));
    }

    assert_eq!(fixture.e.scan(false, false).agents.len(), 1);
    for id in [&antigravity_id, &muse_id] {
        assert!(fixture.e.detail(id, None).is_err());
    }
}

#[cfg(unix)]
#[test]
fn indexed_local_provider_sources_are_revalidated_when_paths_become_symlinks() {
    use std::os::unix::fs::symlink;

    let mut fixture = Fixture::new();
    let (antigravity, muse) = synthetic_local_provider_logs(&mut fixture);
    let antigravity_id = format!("l:antigravity:app:{CHILD}");
    let muse_id = format!("l:muse:{CHILD}");
    assert_eq!(fixture.e.scan(false, true).agents.len(), 3);
    assert!(fixture.e.detail(&antigravity_id, None).is_ok());
    assert!(fixture.e.detail(&muse_id, None).is_ok());

    let moved_file = fixture.e.home.join("alternate-transcript.jsonl");
    fs::rename(&antigravity, &moved_file).unwrap();
    symlink(&moved_file, &antigravity).unwrap();
    let directory = muse.parent().unwrap();
    let moved_directory = fixture.e.home.join("alternate-session");
    fs::rename(directory, &moved_directory).unwrap();
    symlink(&moved_directory, directory).unwrap();

    assert!(fixture.e.detail(&antigravity_id, None).is_err());
    assert!(fixture.e.detail(&muse_id, None).is_err());
    assert_eq!(fixture.e.scan(false, true).agents.len(), 1);
}

#[cfg(target_os = "macos")]
mod continuity;

mod editor;

mod artifact_sources;
