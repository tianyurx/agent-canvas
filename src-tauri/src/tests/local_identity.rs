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
