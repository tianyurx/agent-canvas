//! The default Copilot CLI journal is separate from VS Code Chat and ACP sessions.
//! Reference: github/copilot-sdk, go/rpc/zsession_events.go at 7c74ceae.
use crate::{
    detail::{activity, Activity},
    discovery::{millis, uuid, Agent},
    text_io,
};
use serde_json::Value;
use std::{
    cmp::Reverse,
    collections::HashSet,
    fs::{self, File},
    io::{BufRead, BufReader, Read, Seek},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

const ROOT: &str = ".copilot/session-state";
const LOG: &str = "events.jsonl";
const PREFIX: &str = "l:copilot:";
const MAX_ENTRIES: usize = 4096;
const MAX_HEADERS: usize = 128;
const MAX_HEADER_SIZE: u64 = 64 * 1024;

fn regular(meta: &fs::Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        meta.is_file() && meta.nlink() == 1
    }
    #[cfg(windows)]
    {
        crate::platform::regular_file(meta)
    }
    #[cfg(not(any(unix, windows)))]
    {
        false
    }
}

// The session ID usually appears only in the first record. Recheck that binding
// on the descriptor used for each detail page, even when paging near EOF.
pub(crate) fn validate_file(file: &mut File, sid: &str) -> bool {
    if !uuid(sid) || !file.metadata().is_ok_and(|meta| regular(&meta)) || file.rewind().is_err() {
        return false;
    }
    let mut line = Vec::new();
    let mut reader = BufReader::new(file.take(MAX_HEADER_SIZE + 1));
    if reader.read_until(b'\n', &mut line).is_err() || line.len() as u64 > MAX_HEADER_SIZE {
        return false;
    }
    let Ok(header) = serde_json::from_slice::<Value>(&line) else {
        return false;
    };
    let data = &header["data"];
    header["type"] == "session.start"
        && header["parentId"].is_null()
        && header["agentId"].is_null()
        && data["producer"] == "copilot-agent"
        && data["version"] == 1
        && data["sessionId"] == sid
        && root_record(&header, sid)
}

pub(crate) fn validate(home: &Path, id: &str, path: &Path) -> bool {
    let Some(sid) = id.strip_prefix(PREFIX).filter(|sid| uuid(sid)) else {
        return false;
    };
    path == home.join(ROOT).join(sid).join(LOG)
        && text_io::allowed_parent(path)
        && path.symlink_metadata().is_ok_and(|meta| regular(&meta))
        && text_io::open_read(path).is_ok_and(|mut file| validate_file(&mut file, sid))
}

pub(crate) fn discover(home: &Path, since: i64, now: i64) -> Vec<(Agent, PathBuf)> {
    let root = home.join(ROOT);
    if !text_io::allowed_parent(&root.join(LOG)) {
        return Vec::new();
    }
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut candidates = Vec::new();
    for entry in entries.take(MAX_ENTRIES).flatten() {
        let name = entry.file_name();
        let Some(sid) = name.to_str().filter(|sid| uuid(sid)) else {
            continue;
        };
        if !entry.file_type().is_ok_and(|ty| ty.is_dir()) {
            continue;
        }
        let path = entry.path().join(LOG);
        #[cfg(windows)]
        if !text_io::allowed_parent(&path) {
            continue;
        }
        let Some(updated) = path
            .symlink_metadata()
            .ok()
            .filter(regular)
            .and_then(|meta| meta.modified().ok())
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .and_then(|duration| i64::try_from(duration.as_millis()).ok())
            .filter(|time| *time >= since)
        else {
            continue;
        };
        candidates.push((Reverse(updated), sid.to_owned(), path));
    }
    candidates.sort_unstable();
    let mut seen = HashSet::new();
    let mut found = Vec::new();
    for (Reverse(updated), sid, path) in candidates.into_iter().take(MAX_HEADERS) {
        let id = format!("{PREFIX}{sid}");
        if !validate(home, &id, &path) || !seen.insert(sid.to_ascii_lowercase()) {
            continue;
        }
        found.push((
            Agent {
                id,
                title: format!("Copilot CLI · {}", &sid[..8]),
                sid,
                space: "local:copilot".into(),
                provider: "copilot".into(),
                kind: "local".into(),
                status: if now.saturating_sub(updated) < 90_000 {
                    "recent"
                } else {
                    "quiet"
                }
                .into(),
                updated,
                linked: true,
                ..Agent::default()
            },
            path,
        ));
    }
    found
}

fn root_record(row: &Value, sid: &str) -> bool {
    let data = &row["data"];
    data.is_object()
        && row["id"].as_str().is_some_and(uuid)
        && [row, data].iter().all(|part| {
            (part["sessionId"].is_null() || part["sessionId"] == sid)
                && part["agentId"].is_null()
                && part["parentToolCallId"].is_null()
                && (part["hidden"].is_null() || part["hidden"] == false)
        })
        && (row["checkpoint"].is_null() || row["checkpoint"] == false)
        && (row["ephemeral"].is_null() || row["ephemeral"] == false)
}

// Only durable user text, assistant content and names of tools that actually
// started. Tool requests can duplicate starts and contain unredacted arguments.
pub(crate) fn events(row: &Value, sid: &str) -> Vec<Activity> {
    if !root_record(row, sid) {
        return Vec::new();
    }
    let data = &row["data"];
    let at = row["timestamp"].as_str().map_or(0, millis);
    let kind = match row["type"].as_str() {
        Some("user.message")
            if data["source"] == "user"
                && data["isAutopilotContinuation"] != true
                && data["parentAgentTaskId"].is_null() =>
        {
            "user"
        }
        Some("assistant.message")
            if data["phase"].is_null()
                || matches!(
                    data["phase"].as_str(),
                    Some("final" | "final_answer" | "response")
                ) =>
        {
            "assistant"
        }
        Some("tool.execution_start") => {
            return data["toolName"]
                .as_str()
                .filter(|name| {
                    !name.is_empty()
                        && name.len() <= 160
                        && name
                            .bytes()
                            .all(|byte| byte.is_ascii_alphanumeric() || b"_.:-".contains(&byte))
                })
                .map(|name| activity("tool", at, "", name, false))
                .into_iter()
                .collect()
        }
        _ => return Vec::new(),
    };
    data["content"]
        .as_str()
        .filter(|text| !text.trim().is_empty())
        .map(|text| activity(kind, at, text, "", false))
        .into_iter()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const SID: &str = "aaaaaaaa-1111-4111-8111-111111111111";
    const OTHER: &str = "bbbbbbbb-2222-4222-8222-222222222222";

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let home = std::env::temp_dir().canonicalize().unwrap().join(format!(
                "canvas-copilot-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&home).unwrap();
            Self(home)
        }

        fn log(&self, sid: &str, contents: &str) -> PathBuf {
            let session = self.0.join(ROOT).join(sid);
            fs::create_dir_all(&session).unwrap();
            let log = session.join(LOG);
            fs::write(&log, contents).unwrap();
            log
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn row(kind: &str, data: Value) -> Value {
        json!({"type":kind,"data":data,"id":"cccccccc-3333-4333-8333-333333333333",
             "timestamp":"2026-01-01T00:00:00Z"})
    }

    fn header() -> String {
        row(
            "session.start",
            json!({"sessionId":SID,"producer":"copilot-agent","version":1}),
        )
        .to_string()
    }

    #[test]
    fn limits_scan_to_matching_recent_local_journals_and_rechecks_the_open_handle() {
        let fixture = Fixture::new();
        let log = fixture.log(SID, &format!("{}\n{{\"incomplete\":", header()));
        let wrong = fixture.log(OTHER, &header());
        fixture.log("not-an-id", &header());
        let entries = discover(&fixture.0, 0, 0);
        assert_eq!(entries.len(), 1);
        let (agent, path) = &entries[0];
        assert_eq!(log, *path);
        assert_eq!(agent.id, format!("l:copilot:{SID}"));
        assert_eq!(agent.space, "local:copilot");
        assert_eq!(agent.status, "recent");
        assert!(agent.linked);
        assert!(validate(&fixture.0, &agent.id, path));
        assert!(!validate(&fixture.0, &agent.id, &wrong));
        assert!(discover(&fixture.0, i64::MAX, 0).is_empty());
        assert_eq!(discover(&fixture.0, 0, i64::MAX)[0].0.status, "quiet");

        fs::write(&log, header().replace(SID, OTHER)).unwrap();
        assert!(!validate_file(&mut File::open(&log).unwrap(), SID));
        assert!(!validate(&fixture.0, &agent.id, &log));
        fs::write(&log, header().replace("copilot-agent", "other")).unwrap();
        assert!(discover(&fixture.0, 0, 0).is_empty());
        fs::write(
            &log,
            format!("{}{}", " ".repeat(MAX_HEADER_SIZE as usize), header()),
        )
        .unwrap();
        assert!(discover(&fixture.0, 0, 0).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_linked_journals_and_storage_directories_after_discovery() {
        use std::os::unix::fs::symlink;
        for depth in 0..4 {
            let fixture = Fixture::new();
            let log = fixture.log(SID, &header());
            let id = format!("{PREFIX}{SID}");
            assert!(validate(&fixture.0, &id, &log));
            let item = log.ancestors().nth(depth).unwrap();
            let other = fixture.0.join("elsewhere");
            fs::rename(item, &other).unwrap();
            symlink(&other, item).unwrap();
            assert!(!validate(&fixture.0, &id, &log));
            assert!(discover(&fixture.0, 0, 0).is_empty());
        }
        let fixture = Fixture::new();
        let log = fixture.log(SID, &header());
        fs::hard_link(log, fixture.0.join("copy")).unwrap();
        assert!(discover(&fixture.0, 0, 0).is_empty());
    }

    #[test]
    fn projects_only_direct_user_messages_assistant_text_and_executed_tool_names() {
        let user = row(
            "user.message",
            json!({
                "source":"user", "content":"visible", "transformedContent":"private",
                "attachments":[{"text":"private"}]
            }),
        );
        let reply = row(
            "assistant.message",
            json!({
                "content":"answer","reasoningText":"private","toolRequests":[{"name":"private"}]
            }),
        );
        let tool = row(
            "tool.execution_start",
            json!({"toolName":"mcp.read-code","arguments":{"body":"private"}}),
        );
        let items = [user.clone(), reply.clone(), tool]
            .iter()
            .flat_map(|r| events(r, SID))
            .collect::<Vec<_>>();
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].text, "visible");
        assert_eq!(items[0].at, 1_767_225_600_000);
        assert_eq!(items[1].text, "answer");
        assert_eq!(items[2].name, "mcp.read-code");
        assert!(!serde_json::to_string(&items).unwrap().contains("private"));

        for key in ["checkpoint", "ephemeral", "hidden"] {
            let mut hidden = user.clone();
            hidden[key] = json!(true);
            assert!(events(&hidden, SID).is_empty());
        }
        for hidden in [
            row(
                "assistant.message",
                json!({"content":"private","phase":"thinking"}),
            ),
            row(
                "user.message",
                json!({"source":"skill-pdf","content":"private"}),
            ),
            row(
                "user.message",
                json!({"source":"user","content":"private","isAutopilotContinuation":true}),
            ),
            row("tool.execution_start", json!({"toolName":"shell --secret"})),
            row("tool.execution_complete", json!({"content":"private"})),
            row("assistant.message_delta", json!({"content":"private"})),
            row(
                "assistant.message",
                json!({"content":"private","sessionId":OTHER}),
            ),
        ] {
            assert!(events(&hidden, SID).is_empty());
        }
        let mut child = reply;
        child["agentId"] = json!("child");
        assert!(events(&child, SID).is_empty());
        let mut foreign = user;
        foreign["sessionId"] = json!(OTHER);
        assert!(events(&foreign, SID).is_empty());
    }
}
