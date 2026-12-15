use super::*;
use serde_json::json;

fn claude(f: &Fixture, dir: &str, id: &str) -> PathBuf {
    let dir = f.base.join(".claude/projects").join(dir);
    fs::create_dir_all(&dir).unwrap();
    let file = dir.join(format!("{id}.jsonl"));
    let row =
        json!({"type":"user","sessionId":id,"message":{"role":"user","content":"Claude only"}});
    fs::write(&file, format!("{row}\n")).unwrap();
    file
}

fn codex(f: &Fixture, name: &str, id: &str, parent: Option<&str>) -> PathBuf {
    let dir = f.base.join(".codex/sessions/2026/12/14");
    fs::create_dir_all(&dir).unwrap();
    let file = dir.join(format!("rollout-{name}.jsonl"));
    let mut meta = json!({"type":"session_meta","payload":{"id":id,"cwd":"/demo"}});
    if let Some(parent) = parent {
        meta["payload"]["thread_source"] = json!("subagent");
        meta["payload"]["parent_thread_id"] = json!(parent);
    }
    let row = json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Codex only"}]}});
    fs::write(&file, format!("{meta}\n{row}\n")).unwrap();
    file
}

fn only(f: &Fixture, node: &str, text: &str) {
    let detail = f.e.detail(node, None).unwrap();
    let messages: Vec<_> = detail.events.iter().map(|e| e.text.as_str()).collect();
    assert_eq!(messages, vec![text]);
}

#[test]
fn standalone_ids_are_stable_across_provider_arrival_and_removal() {
    let mut f = Fixture::new();
    claude(&f, "-demo", CHILD);
    let before = f.e.scan(false, true);
    let first = &before.agents.iter().find(|a| a.sid == CHILD).unwrap().id;
    let other = codex(&f, "main", CHILD, None);
    let both = f.e.scan(false, true);
    only(&f, first, "Claude only");
    assert_eq!(first, &format!("l:claude:{CHILD}"));
    let second = format!("l:codex:{CHILD}");
    only(&f, &second, "Codex only");
    assert_eq!(both.agents.iter().filter(|a| a.sid == CHILD).count(), 2);
    assert!(!serde_json::to_string(&both).unwrap().contains(" only"));
    assert!(f.e.detail(&format!("l:{CHILD}"), None).is_err());
    fs::remove_file(other).unwrap();
    f.e.scan(false, true);
    only(&f, first, "Claude only");
    assert!(f.e.detail(&second, None).is_err());
}

#[test]
fn host_and_hidden_sessions_only_claim_their_own_provider() {
    let mut f = Fixture::new();
    claude(&f, "-demo", SID);
    codex(&f, "main", SID, None);
    codex(&f, "child", CHILD, Some(SID));
    let host = format!("s:{CID}");
    let local = format!("l:codex:{SID}");
    let snap = f.e.scan(false, false);
    only(&f, &host, "Claude only");
    assert_eq!(snap.agents.len(), 1);
    for hidden in [false, true] {
        f.writer
            .execute("UPDATE sessions SET is_hidden=?1", [hidden])
            .unwrap();
        let snap = f.e.scan(false, true);
        only(&f, &local, "Codex only");
        assert_eq!(
            snap.agents
                .iter()
                .filter(|a| a.sid == SID && a.provider == "claude")
                .count(),
            usize::from(!hidden)
        );
        assert!(snap
            .agents
            .iter()
            .any(|a| a.sid == CHILD && a.parent.as_ref() == Some(&local)));
    }
    f.writer
        .execute_batch("UPDATE sessions SET agent_type='codex', is_hidden=0")
        .unwrap();
    let snap = f.e.scan(false, true);
    only(&f, &host, "Codex only");
    only(&f, &format!("l:claude:{SID}"), "Claude only");
    assert!(snap
        .agents
        .iter()
        .any(|a| a.sid == CHILD && a.parent.as_ref() == Some(&host)));
}

#[test]
fn duplicate_files_block_only_the_ambiguous_source_until_removed() {
    let mut f = Fixture::new();
    claude(&f, "-demo", SID);
    let duplicate = claude(&f, "-backup", SID);
    fs::OpenOptions::new()
        .write(true)
        .open(&duplicate)
        .unwrap()
        .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(86400))
        .unwrap();
    codex(&f, "main", SID, None);
    codex(&f, "original", CHILD, None);
    let second = codex(&f, "duplicate", CHILD, Some(SID));
    let host = format!("s:{CID}");
    let snap = f.e.scan(false, true);
    assert_eq!(snap.ambiguous_logs, Some(2));
    assert!(!f.e.files.contains_key(&host));
    assert!(f.e.sessions.contains_key(&host));
    assert!(!snap.agents.iter().any(|a| a.sid == CHILD));
    only(&f, &format!("l:codex:{SID}"), "Codex only");
    fs::remove_file(duplicate).unwrap();
    fs::remove_file(second).unwrap();
    f.e.scan(false, true);
    only(&f, &host, "Claude only");
    only(&f, &format!("l:codex:{CHILD}"), "Codex only");
}

#[test]
fn replaced_rollout_must_be_rediscovered_before_reading() {
    let mut f = Fixture::new();
    codex(&f, "main", CHILD, None);
    let before = f.e.scan(false, true);
    let old = &before.agents.iter().find(|a| a.sid == CHILD).unwrap().id;
    only(&f, old, "Codex only");
    let file = codex(&f, "main", SID, None);
    fs::OpenOptions::new()
        .write(true)
        .open(&file)
        .unwrap()
        .set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(2))
        .unwrap();
    assert!(f.e.detail(old, None).is_err());
    let after = f.e.scan(false, true);
    assert!(!after.agents.iter().any(|a| a.id == *old));
    only(&f, &format!("l:codex:{SID}"), "Codex only");
}

#[test]
fn repeated_claude_child_name_does_not_choose_a_workflow() {
    let mut f = Fixture::new();
    let root = claude(&f, "-demo", SID)
        .with_extension("")
        .join("subagents");
    let workflow = root.join("workflows/demo");
    fs::create_dir_all(&workflow).unwrap();
    for d in [&root, &workflow] {
        fs::write(d.join("agent-a.jsonl"), "{}\n").unwrap();
    }
    let snap = f.e.scan(false, true);
    assert_eq!(snap.ambiguous_logs, Some(1));
    assert!(!snap.agents.iter().any(|a| a.kind == "child"));
    assert!(!f.e.files.contains_key(&format!("s:{CID}:a")));
    fs::remove_file(workflow.join("agent-a.jsonl")).unwrap();
    assert_eq!(
        f.e.scan(false, true)
            .agents
            .iter()
            .filter(|a| a.kind == "child")
            .count(),
        1
    );
}

// Measure only a warm native re-read and serialization of the visible page.
// Run with --release --nocapture and CANVAS_MEASURE_QUOTE=1 for timings.
#[test]
fn latest_page_recheck_keeps_the_newest_request_across_log_sizes() {
    use std::io::{BufWriter, Write};
    use std::time::Instant;

    let measure = std::env::var("CANVAS_MEASURE_QUOTE").as_deref() == Ok("1");
    for turns in [1, 40, 2048] {
        let mut f = Fixture::new();
        let files = [
            ("claude", claude(&f, "-demo", CHILD)),
            ("codex", codex(&f, "main", CHILD, None)),
        ];
        let padding = "x".repeat(1024);
        for (provider, path) in &files {
            let mut file = BufWriter::new(fs::OpenOptions::new().append(true).open(path).unwrap());
            for turn in 0..turns {
                for role in ["assistant", "user"] {
                    let text = format!("{provider} {role} {turn} {padding}");
                    let row = if *provider == "codex" {
                        let kind = if role == "user" {
                            "input_text"
                        } else {
                            "output_text"
                        };
                        json!({"type":"response_item","payload":{"type":"message","role":role,"content":[{"type":kind,"text":text}]}})
                    } else {
                        json!({"type":role,"sessionId":CHILD,"message":{"role":role,"content":text}})
                    };
                    writeln!(file, "{row}").unwrap();
                }
            }
            file.flush().unwrap();
        }
        f.e.scan(false, true);
        for (provider, path) in files {
            let key = format!("l:{provider}:{CHILD}");
            let expected = format!("{provider} user {} {padding}", turns - 1);
            let mut samples = Vec::new();
            for iteration in 0..(if measure { 106 } else { 1 }) {
                let start = Instant::now();
                let page = f.e.detail(&key, None).unwrap();
                let bytes = serde_json::to_vec(&page).unwrap();
                let elapsed = start.elapsed().as_nanos();
                assert!(!bytes.is_empty());
                assert_eq!(page.events.len(), (2 * turns + 1).min(60));
                let last = page.events.last().unwrap();
                assert_eq!(last.kind, "user");
                assert_eq!(last.text, expected);
                if iteration >= 5 {
                    samples.push(elapsed);
                }
            }
            if measure {
                samples.sort_unstable();
                println!(
                    "QUOTE_CHECK {}",
                    json!({"provider":provider,"turns":turns,"bytes":fs::metadata(path).unwrap().len(),
                    "samples":samples.len(),"p50Ns":samples[50],"p95Ns":samples[95]})
                );
            }
        }
    }
}

#[test]
fn native_names_follow_workspace_renames_without_changing_routes() {
    let mut f = Fixture::new();
    let first = f.e.scan(false, false);
    assert_eq!(first.spaces[0].name, "alpha");
    f.writer
        .execute_batch(
            "
        ALTER TABLE workspaces ADD COLUMN workspace_name TEXT;
        ALTER TABLE projects ADD COLUMN alias_name TEXT;
        UPDATE workspaces SET workspace_name='网站交付';
        UPDATE projects SET display_name=NULL,storage_name=NULL;
        CREATE TABLE repos(id TEXT,display_name TEXT,name TEXT);
        CREATE TABLE project_repositories(project_id TEXT,repository_id TEXT);
        INSERT INTO repos VALUES('repo','工作','work');
        INSERT INTO project_repositories VALUES('p','repo');",
        )
        .unwrap();
    let named = f.e.scan(false, false);
    let s = &named.spaces[0];
    assert_eq!(s.name, "网站交付");
    assert_eq!(s.project, "工作");
    assert_eq!(s.directory_name.as_deref(), Some("alpha"));
    assert_eq!(
        named.agents[0].route_revision,
        first.agents[0].route_revision
    );
    assert_eq!(s.repository, first.spaces[0].repository);
    f.writer
        .execute_batch(
            "UPDATE workspaces SET workspace_name='  '; UPDATE projects SET alias_name='My alias';",
        )
        .unwrap();
    let fallback = f.e.scan(false, false);
    assert_eq!(fallback.spaces[0].project, "My alias");
    assert_eq!(fallback.spaces[0].name, "alpha");
    assert!(fallback.spaces[0].directory_name.is_none());
    f.writer.execute_batch("UPDATE projects SET alias_name=NULL; INSERT INTO project_repositories VALUES('p','other');").unwrap();
    assert!(f.e.scan(false, false).spaces[0].project.is_empty());
}

#[test]
fn native_names_use_scoped_metadata_and_leave_the_original_files_untouched() {
    let mut f = Fixture::new();
    let file = claude(&f, "public", CHILD);
    let ai = json!({"sessionId":CHILD,"type":"ai-title","aiTitle":"自动标题"});
    let user = json!({"sessionId":CHILD,"type":"custom-title","customTitle":"手动标题"});
    let foreign = json!({"sessionId":SID,"type":"custom-title","customTitle":"wrong session"});
    let data = format!("{user}\n{ai}\n{foreign}\n");
    fs::write(&file, &data).unwrap();
    codex(&f, "main", CHILD, None);
    let index = f.base.join(".codex/session_index.jsonl");
    let row = |name: &str| json!({"id":CHILD,"thread_name":name});
    let index_data = format!("{}\nbad\n{}\n", row("Old"), row("最新会话"));
    fs::write(&index, &index_data).unwrap();
    let find = |f: &mut Fixture, provider: &str| {
        f.e.scan(false, true)
            .agents
            .into_iter()
            .find(|a| a.sid == CHILD && a.provider == provider)
            .unwrap()
    };
    let named = find(&mut f, "codex");
    assert_eq!(named.title, "最新会话");
    assert!(named.previous_title.unwrap().starts_with("demo · "));
    assert_eq!(find(&mut f, "claude").title, "手动标题");
    assert_eq!(fs::read_to_string(&file).unwrap(), data);
    assert_eq!(fs::read_to_string(&index).unwrap(), index_data);
    fs::write(&file, format!("{}\n{ai}\n", "x".repeat(150_000))).unwrap();
    assert_eq!(find(&mut f, "claude").title, "自动标题");
    fs::write(&index, format!("{index_data}{}\n", row("Renamed"))).unwrap();
    assert_eq!(find(&mut f, "codex").title, "Renamed");
    fs::remove_file(index).unwrap();
    assert!(find(&mut f, "codex").title.starts_with("demo · "));
    fs::write(&file, format!("{foreign}\n")).unwrap();
    assert!(find(&mut f, "claude").title.starts_with("public · "));
}

#[test]
fn native_names_respect_conductor_titles_and_log_conflicts() {
    let mut f = Fixture::new();
    let path = claude(&f, "first", SID);
    fs::write(
        path,
        json!({"sessionId":SID,"type":"ai-title","aiTitle":"Activity"}).to_string(),
    )
    .unwrap();
    assert_eq!(f.e.scan(false, false).agents[0].title, "Test");
    f.writer
        .execute_batch("UPDATE sessions SET title='Untitled'")
        .unwrap();
    assert_eq!(f.e.scan(false, false).agents[0].title, "Activity");
    f.writer
        .execute_batch("UPDATE sessions SET title=NULL")
        .unwrap();
    assert_eq!(f.e.scan(false, false).agents[0].title, "Activity");
    claude(&f, "other", SID);
    assert_eq!(f.e.scan(false, false).agents[0].title, "Chat bbbbbbbb");
    f.writer
        .execute_batch("UPDATE sessions SET title='Untitled'")
        .unwrap();
    assert_eq!(f.e.scan(false, false).agents[0].title, "Untitled");
}

#[test]
fn creation_sort_uses_reported_times_and_tolerates_old_schemas() {
    let mut f = Fixture::new();
    let original = f.e.scan(false, false);
    assert_eq!(original.agents[0].created, None);
    f.writer
        .execute_batch(
            "ALTER TABLE sessions ADD COLUMN created_at TEXT;
        ALTER TABLE workspaces ADD COLUMN created_at TEXT;
        UPDATE sessions SET created_at='2025-04-17T00:00:00Z';
        UPDATE workspaces SET created_at='2025-04-16T00:00:00Z';",
        )
        .unwrap();
    let file = codex(&f, "dated", CHILD, None);
    let meta = json!({"type":"session_meta","payload":{"id":CHILD,"cwd":"/demo","timestamp":"2025-04-18T00:00:00Z"}});
    fs::write(file, format!("{meta}\n")).unwrap();
    let snapshot = f.e.scan(false, true);
    let a = &snapshot.agents[0];
    let c = snapshot.agents.iter().find(|a| a.sid == CHILD).unwrap();
    assert_eq!(
        a.created,
        Some(crate::discovery::millis("2025-04-17T00:00:00Z"))
    );
    assert_eq!(
        c.created,
        Some(crate::discovery::millis("2025-04-18T00:00:00Z"))
    );
    assert!(snapshot.spaces[0].created.unwrap() < a.created.unwrap());
    assert_eq!(a.route_revision, original.agents[0].route_revision);
    assert_ne!(a.created, Some(a.updated));
}

fn activity(file: &std::path::Path, kind: &str, payload: serde_json::Value, seconds_ago: i64) {
    use std::io::Write;
    let ts = chrono::Utc::now() - chrono::Duration::seconds(seconds_ago);
    let event = json!({"timestamp":ts.to_rfc3339(),"type":kind,"payload":payload});
    writeln!(
        fs::OpenOptions::new().append(true).open(file).unwrap(),
        "{event}"
    )
    .unwrap();
}

fn activity_status(f: &mut Fixture, id: &str) -> String {
    f.e.scan(false, true)
        .agents
        .into_iter()
        .find(|a| a.provider == "codex" && a.sid == id)
        .unwrap()
        .status
}

#[test]
fn standalone_codex_work_follows_real_turn_boundaries_and_not_file_touches() {
    let mut f = Fixture::new();
    let path = codex(&f, "active", SID, None);
    assert_eq!(activity_status(&mut f, SID), "recent");
    for (start, stop) in [
        ("task_started", "task_complete"),
        ("turn_started", "turn_complete"),
        ("task_started", "turn_aborted"),
        ("task_started", "error"),
        ("turn_started", "thread_rolled_back"),
    ] {
        activity(&path, "event_msg", json!({"type":start,"turn_id":"run"}), 2);
        assert_eq!(activity_status(&mut f, SID), "working");
        assert_eq!(activity_status(&mut f, SID), "working");
        activity(&path, "event_msg", json!({"type":stop,"turn_id":"run"}), 1);
        activity(&path, "event_msg", json!({"type":"token_count"}), 0);
        assert_eq!(activity_status(&mut f, SID), "recent");
    }
    activity(
        &path,
        "event_msg",
        json!({"type":"task_started","turn_id":"stale"}),
        95,
    );
    activity(&path, "event_msg", json!({"type":"token_count"}), 0);
    assert_eq!(activity_status(&mut f, SID), "recent");
    activity(&path, "response_item", json!({"type":"function_call"}), 1);
    assert_eq!(activity_status(&mut f, SID), "working");
    activity(
        &path,
        "response_item",
        json!({"type":"message","phase":"final_answer"}),
        0,
    );
    assert_eq!(activity_status(&mut f, SID), "recent");
}

#[test]
fn standalone_codex_detects_long_turns_beyond_the_tail_without_reviving_a_closed_turn() {
    let mut f = Fixture::new();
    let path = codex(&f, "long", SID, None);
    activity(
        &path,
        "event_msg",
        json!({"type":"task_started","turn_id":"long"}),
        800,
    );
    activity(
        &path,
        "response_item",
        json!({"type":"function_call_output","output":"x".repeat(300_000)}),
        12,
    );
    let item = json!({"type":"item_completed","turn_id":"long","thread_id":SID,"item":{"type":"CommandExecution"}});
    activity(&path, "event_msg", item.clone(), 10);
    activity(&path, "response_item", json!({"type":"reasoning"}), 8);
    let bytes = fs::read(&path).unwrap();
    assert!(!f
        .e
        .scan(false, false)
        .agents
        .iter()
        .any(|a| a.provider == "codex"));
    assert_eq!(activity_status(&mut f, SID), "working");
    assert_eq!(fs::read(&path).unwrap(), bytes);
    activity(
        &path,
        "event_msg",
        json!({"type":"task_complete","turn_id":"long"}),
        2,
    );
    activity(&path, "event_msg", item, 1);
    assert_eq!(activity_status(&mut f, SID), "recent");
}

#[test]
fn codex_work_rejects_ambiguous_imported_foreign_and_truncated_records() {
    use std::io::Write;
    let mut f = Fixture::new();
    let path = codex(&f, "main", SID, None);
    for event in [
        json!({"type":"task_started","turn_id":"external-import-turn-1"}),
        json!({"type":"turn_started","thread_id":CHILD,"turn_id":"foreign"}),
        json!({"type":"task_started"}),
        json!({"type":"task_started","turn_id":""}),
    ] {
        activity(&path, "event_msg", event, 1);
        assert_eq!(activity_status(&mut f, SID), "recent");
    }
    activity(
        &path,
        "event_msg",
        json!({"type":"task_started","turn_id":"run"}),
        1,
    );
    let other = codex(&f, "copy", SID, None);
    assert!(!f
        .e
        .scan(false, true)
        .agents
        .iter()
        .any(|a| a.provider == "codex"));
    fs::remove_file(other).unwrap();
    assert_eq!(activity_status(&mut f, SID), "working");
    fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(b"{\"type\":\"event_msg\"")
        .unwrap();
    assert_eq!(activity_status(&mut f, SID), "recent");
}

#[test]
fn codex_child_progress_does_not_override_conductor_or_make_the_parent_working() {
    let mut f = Fixture::new();
    f.writer
        .execute_batch("UPDATE sessions SET agent_type='codex',status='idle'")
        .unwrap();
    let parent = codex(&f, "parent", SID, None);
    let child = codex(&f, "child", CHILD, Some(SID));
    for path in [&parent, &child] {
        activity(
            path,
            "event_msg",
            json!({"type":"task_started","turn_id":"run"}),
            1,
        );
    }
    assert_eq!(activity_status(&mut f, SID), "idle");
    assert_eq!(activity_status(&mut f, CHILD), "working");
    let snapshot = f.e.scan(false, true);
    assert_eq!(
        snapshot
            .agents
            .iter()
            .filter(|a| a.status == "working")
            .count(),
        1
    );
    activity(
        &child,
        "event_msg",
        json!({"type":"turn_aborted","turn_id":"run"}),
        0,
    );
    assert_eq!(activity_status(&mut f, CHILD), "recent");
}

#[test]
fn codex_status_looks_past_large_outputs_and_requires_thread_bound_progress() {
    let mut f = Fixture::new();
    let path = codex(&f, "large", SID, None);
    let padding = json!({"type":"custom_tool_call_output","output":"x".repeat(1_050_000)});
    activity(&path, "response_item", padding.clone(), 15);
    let mark = |sid: &str, kind: &str| json!({"type":"item_completed","thread_id":sid,"turn_id":"live","item":{"type":kind}});
    activity(&path, "event_msg", mark(CHILD, "ImageView"), 13);
    assert_eq!(activity_status(&mut f, SID), "recent");
    activity(&path, "response_item", padding.clone(), 12);
    activity(&path, "event_msg", mark(SID, "ImageView"), 10);
    activity(
        &path,
        "response_item",
        json!({"type":"custom_tool_call_output","output":"y".repeat(530_000)}),
        9,
    );
    activity(&path, "event_msg", json!({"type":"token_count"}), 8);
    assert_eq!(activity_status(&mut f, SID), "working");
    activity(&path, "response_item", padding, 7);
    activity(&path, "event_msg", mark(SID, "ContextCompaction"), 5);
    assert_eq!(activity_status(&mut f, SID), "working");
    activity(
        &path,
        "event_msg",
        json!({"type":"task_complete","turn_id":"live"}),
        2,
    );
    assert_eq!(activity_status(&mut f, SID), "recent");
}
