use super::{Fixture, CHILD, CID, SID};
use crate::preflight::{check, Request};
use rusqlite::params;
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn put(root: &Path, path: &str, text: &str) {
    let path = root.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn fixture() -> (Fixture, PathBuf, PathBuf, Value) {
    let mut f = Fixture::new();
    let base = f.base.canonicalize().unwrap();
    f.e.home = base.clone();
    let a = base.join("private-source");
    let b = base.join("private-target");
    fs::create_dir(&a).unwrap();
    fs::create_dir(&b).unwrap();
    f.writer
        .execute(
            "UPDATE workspaces SET workspace_path=?1",
            [a.to_str().unwrap()],
        )
        .unwrap();
    f.writer
        .execute(
            "INSERT INTO workspaces VALUES(?1,'alpha','p','feat','ready',null,?2)",
            params![CHILD, b.to_str().unwrap()],
        )
        .unwrap();
    f.writer.execute("INSERT INTO sessions VALUES(?1,?2,'','codex','waiting','Test','example','2026-01-02T10:02:00Z',null,0,0,null,0)",params![SID,CHILD]).unwrap();
    f.writer.execute_batch("CREATE TABLE session_events(session_id TEXT,session_index INTEGER,received_at INTEGER,content TEXT,reverted_at TEXT);").unwrap();
    let event = json!({"type":"agent","rawPayload":{"type":"assistant","message":{"content":[
        {"type":"tool_use","name":"Skill","input":{"skill":"notes","args":"private-argument"}},
        {"type":"tool_use","name":"mcp__tracker__lookup","input":{"secret":"private-secret"}}
    ]}}});
    f.writer
        .execute(
            "INSERT INTO session_events VALUES(?1,1,0,?2,NULL)",
            params![CID, event.to_string()],
        )
        .unwrap();
    let snapshot = f.e.scan(false, false);
    let rev = |id: &str| {
        snapshot
            .agents
            .iter()
            .find(|row| row.id == format!("s:{id}"))
            .unwrap()
            .route_revision
            .clone()
            .unwrap()
    };
    let request = json!({"route":"another","source":format!("s:{CID}"),"sourceRevision":rev(CID),
        "target":format!("s:{SID}"),"targetRevision":rev(SID)});
    (f, a, b, request)
}

fn read(f: &Fixture, req: &Value) -> Value {
    let req: Request = serde_json::from_value(req.clone()).unwrap();
    let report = serde_json::to_value(check(&f.e, &req).unwrap()).unwrap();
    let text = report.to_string();
    assert!(
        !text.contains("private-")
            && !text.contains("sha256:")
            && !text.contains("invalid.example")
    );
    report
}
fn row<'a>(result: &'a Value, name: &str) -> &'a Value {
    result["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == name)
        .unwrap()
}

#[test]
fn destination_scope_matches_and_configuration_changes_are_seen_on_refresh() {
    let (f, a, b, req) = fixture();
    put(&a, ".claude/skills/notes/SKILL.md", "private-content");
    put(
        &a,
        ".mcp.json",
        r#"{"mcpServers":{"optional":{"url":"https://invalid.example"}}}"#,
    );
    put(&b, ".agents/skills/notes/SKILL.md", "private-content");
    put(
        &b,
        ".codex/config.toml",
        "[mcp_servers.tracker]\nenabled = false\nurl = 'https://invalid.example'\n",
    );
    let first = read(&f, &req);
    assert_eq!(first["from"], "claude");
    assert_eq!(first["to"], "codex");
    assert_eq!(first["history"], "read");
    assert_eq!(row(&first, "notes")["status"], "match");
    assert_eq!(row(&first, "tracker")["status"], "disabled");
    assert_eq!(row(&first, "tracker")["observed"], true);
    assert_eq!(row(&first, "optional")["observed"], false);
    put(&b, ".agents/skills/notes/SKILL.md", "private-second");
    put(
        &b,
        ".codex/config.toml",
        "[mcp_servers.tracker]\ncommand = 'private-command'\n",
    );
    let second = read(&f, &req);
    assert_eq!(row(&second, "notes")["status"], "different");
    assert_eq!(row(&second, "tracker")["status"], "found");
    assert_eq!(row(&second, "optional")["status"], "missing");
    put(&b, ".codex/config.toml", "not toml");
    assert_eq!(row(&read(&f, &req), "tracker")["status"], "unknown");
}

#[test]
fn same_chat_and_import_use_the_original_folder_and_separate_cache_from_declarations() {
    let (f, a, b, req) = fixture();
    put(
        &b,
        ".codex/config.toml",
        "[mcp_servers.tracker]\nenabled = true",
    );
    put(
        &f.base,
        ".codex/plugins/cache/demo/one/1.2.0/.codex-plugin/plugin.json",
        r#"{"name":"one","version":"1.2.0"}"#,
    );
    put(
        &f.base,
        ".codex/plugins/cache/demo/one/1.2.0/.mcp.json",
        r#"{"mcpServers":{"tracker":{"command":"private-command"}}}"#,
    );
    put(&a, ".agents/skills/notes/SKILL.md", "private-data");
    for route in ["same", "import"] {
        let req =
            json!({"source":req["source"],"sourceRevision":req["sourceRevision"],"route":route});
        let result = read(&f, &req);
        assert_eq!(row(&result, "tracker")["status"], "cached");
        assert_eq!(
            row(&result, "notes")["sources"],
            json!(["./.agents/skills"])
        );
    }
}

#[test]
fn rejects_retargeting_and_paths_even_for_two_identically_named_chats() {
    let (f, a, _, req) = fixture();
    let invalid = |patch: Value| {
        let mut request = req.clone();
        for (k, v) in patch.as_object().unwrap() {
            request[k] = v.clone()
        }
        serde_json::from_value(request)
            .ok()
            .is_none_or(|r| check(&f.e, &r).is_err())
    };
    for patch in [
        json!({"sourceRevision":"stale"}),
        json!({"targetRevision":"stale"}),
        json!({"route":"import"}),
        json!({"target":req["source"],"targetRevision":req["sourceRevision"]}),
        json!({"root":a}),
        json!({"route":"unrecognized"}),
        json!({"target":"s:unknown"}),
    ] {
        assert!(invalid(patch))
    }
    f.writer
        .execute("UPDATE workspaces SET branch='edited' WHERE id=?1", [CHILD])
        .unwrap();
    assert!(invalid(json!({})));
    f.writer
        .execute("UPDATE workspaces SET branch='feat' WHERE id=?1", [CHILD])
        .unwrap();
    f.writer
        .execute("UPDATE sessions SET closed_at='closed' WHERE id=?1", [CID])
        .unwrap();
    assert!(invalid(json!({})));
}

#[test]
fn project_lock_detects_missing_declarations_despite_a_user_setting() {
    let (f, _, b, req) = fixture();
    // Generated from scripts/extension-lab.mjs with a stable marketplace label.
    put(
        &b,
        "apm.lock.yaml",
        include_str!("fixtures/extensions-apm-v4.yaml"),
    );
    put(
        &f.base,
        ".codex/config.toml",
        "[mcp_servers.canvas-audit]\ncommand = 'private-command'",
    );
    let missing = read(&f, &req);
    assert_eq!(missing["lock"], "read");
    assert_eq!(row(&missing, "canvas-audit")["status"], "project");
    assert_eq!(row(&missing, "notes")["expected"], true);
    assert_eq!(row(&missing, "notes")["observed"], true);
    assert_eq!(row(&missing, "notes")["status"], "missing");
    put(
        &b,
        ".codex/config.toml",
        "[mcp_servers.canvas-audit]\ncommand = 'private-command'",
    );
    put(
        &b,
        ".agents/skills/notes/SKILL.md",
        "---\nname: notes\ndescription: Inspect a sample note.\n---\nSee references/example.txt.\n",
    );
    let complete = read(&f, &req);
    assert_eq!(row(&complete, "canvas-audit")["status"], "found");
    assert_eq!(row(&complete, "notes")["status"], "match");
    put(&b, ".agents/skills/notes/SKILL.md", "private-edit");
    assert_eq!(row(&read(&f, &req), "notes")["status"], "different");
    let reverse =
        json!({"source":req["target"],"sourceRevision":req["targetRevision"],"route":"same"});
    let result = read(&f, &reverse);
    assert_eq!(result["to"], "claude");
    assert_eq!(
        row(&result, "canvas-example@apm-p-fixture")["status"],
        "missing"
    );
    put(
        &b,
        ".claude/settings.json",
        r#"{"enabledPlugins":{"canvas-example@apm-p-fixture":true}}"#,
    );
    assert_eq!(
        row(&read(&f, &reverse), "canvas-example@apm-p-fixture")["status"],
        "found"
    );
}

#[test]
fn missing_history_and_unreadable_or_unsupported_locks_do_not_imply_success() {
    let (f, _, b, req) = fixture();
    f.writer
        .execute_batch("DROP TABLE session_events;")
        .unwrap();
    for bad in [
        "lockfile_version: '5'",
        "lockfile_version: '4'\nextra: &loop [*loop]",
        "lockfile_version: '4'\nlockfile_version: '4'",
        "lockfile_version: '4'\n---\nsecret: private-other",
    ] {
        put(&b, "apm.lock.yaml", bad);
        let result = read(&f, &req);
        assert_eq!(result["history"], "unavailable");
        assert_eq!(result["lock"], "unavailable");
        assert_eq!(result["rows"], json!([]));
    }
    put(&b,"apm.lock.yaml","lockfile_version: '4'\nmcp_target_servers:\n  codex: [../private-path, sk-proj-secret, tracker]\n  claude: [ignored]\n");
    let result = read(&f, &req);
    assert_eq!(result["lock"], "partial");
    assert_eq!(result["rows"].as_array().unwrap().len(), 1);
    assert_eq!(row(&result, "tracker")["expected"], true);
    assert_eq!(row(&result, "tracker")["observed"], false);
}

#[test]
fn changed_skill_evidence_uses_scoped_paths_and_only_normalized_rule_fields() {
    let (f, a, b, req) = fixture();
    let source = ".claude/skills/notes/SKILL.md";
    let target = ".agents/skills/notes/SKILL.md";
    put(
        &a,
        source,
        "# private-source\nLast order = highest SEQUENCE_NO private-secret",
    );
    put(&b, target, "Final order by max(order_id)\nprivate-target");
    let result = read(&f, &req);
    let notes = row(&result, "notes");
    assert_eq!(notes["status"], "different");
    assert_eq!(
        notes["skill"],
        json!({
            "source":{"path":format!("./{source}"),"order":{"line":2,"field":"sequence_no","direction":"max"}},
            "target":{"path":format!("./{target}"),"order":{"line":1,"field":"order_id","direction":"max"}}
        })
    );
    assert!(row(&result, "tracker").get("skill").is_none());
    put(
        &b,
        target,
        "Last order by highest sequence_no\nPublish private-notes",
    );
    let result = read(&f, &req);
    assert_eq!(
        row(&result, "notes")["skill"]["target"]["order"]["field"],
        "sequence_no"
    );
    put(&b, target, "Publish private-notes");
    let result = read(&f, &req);
    assert!(row(&result, "notes")["skill"]["target"]["order"].is_null());
    put(
        &b,
        target,
        "# private-source\nLast order = highest SEQUENCE_NO private-secret",
    );
    assert!(row(&read(&f, &req), "notes").get("skill").is_none());
}

#[test]
fn ambiguity_or_unreadable_scope_never_claims_a_resolved_skill_pair() {
    let (f, a, b, req) = fixture();
    let text = "Last order by highest sequence_no";
    put(&a, ".claude/skills/notes/SKILL.md", text);
    put(
        &b,
        ".agents/skills/notes/SKILL.md",
        "Last order by highest order_id",
    );
    put(&a, ".claude/skills/category/notes/SKILL.md", text);
    let result = read(&f, &req);
    assert_eq!(row(&result, "notes")["status"], "different");
    assert!(row(&result, "notes").get("skill").is_none());
    fs::remove_file(a.join(".claude/skills/notes/SKILL.md")).unwrap();
    assert!(row(&read(&f, &req), "notes").get("skill").is_none());
    fs::remove_dir_all(a.join(".claude/skills/category")).unwrap();
    put(&a, ".claude/skills/notes/SKILL.md", text);
    put(&a, ".claude/skills/other/SKILL.md", &"a".repeat(300_000));
    let partial = read(&f, &req);
    assert!(!partial["issues"].as_array().unwrap().is_empty());
    assert!(row(&partial, "notes").get("skill").is_none());
}
