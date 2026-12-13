use crate::{
    detail::{activity, Activity},
    discovery::{uuid, Agent},
};
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
    time::UNIX_EPOCH,
};

const SESSION_ROOT: &str = ".local/share/muse/sessions";
const MAX_ENTRIES: usize = 8192;
const MAX_DIRECTORY_ENTRIES: usize = 1024;
const MAX_FILES: usize = 256;
const MAX_PREFIX: usize = 128 * 1024;
const MAX_FRAME_CHILDREN: usize = 128;

fn plain_metadata(path: &Path, directory: bool) -> Option<fs::Metadata> {
    let metadata = fs::symlink_metadata(path).ok()?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return None;
        }
    }
    if (directory && metadata.is_dir()) || (!directory && metadata.is_file()) {
        Some(metadata)
    } else {
        None
    }
}

fn plain_ancestors(path: &Path) -> bool {
    path.is_absolute()
        && !path.components().any(|part| part == Component::ParentDir)
        && path
            .ancestors()
            .collect::<Vec<_>>()
            .iter()
            .rev()
            .all(|ancestor| plain_metadata(ancestor, true).is_some())
}

fn digits(text: &str, count: usize) -> bool {
    text.len() == count && text.bytes().all(|byte| byte.is_ascii_digit())
}

fn day_valid(year: &str, month: &str, day: &str) -> bool {
    if !digits(year, 4) || !digits(month, 2) || !digits(day, 2) {
        return false;
    }
    chrono::NaiveDate::from_ymd_opt(
        year.parse().unwrap_or_default(),
        month.parse().unwrap_or_default(),
        day.parse().unwrap_or_default(),
    )
    .is_some()
}

fn envelope(row: &Value, sid: &str) -> bool {
    row["schema_version"] == 1
        && row["stream"]["kind"] == "session"
        && row["stream"]["id"] == sid
        && row["sequence"].as_u64().is_some_and(|number| number > 0)
        && row["recorded_at"].as_i64().is_some_and(|at| at > 0)
        && row["payload_type"].as_str().is_some()
}

fn frame_children(row: &Value) -> Option<Vec<Value>> {
    let children = row["children"].as_array()?;
    if !row["stream"].is_null()
        || row["frame_schema_version"] != 1
        || children.is_empty()
        || children.len() > MAX_FRAME_CHILDREN
    {
        return None;
    }
    children
        .iter()
        .map(|child| serde_json::from_str(child["record_json"].as_str()?).ok())
        .collect()
}

fn known_session_record(row: &Value) -> bool {
    matches!(
        (
            row["payload_type"].as_str(),
            row["payload"]["kind"].as_str()
        ),
        (Some("runtime.session.metadata"), Some("metadata"))
            | (Some("session.started"), Some("session_started"))
    )
}

fn valid_prefix(path: &Path, sid: &str) -> bool {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let Ok(file) = options.open(path) else {
        return false;
    };
    if !file.metadata().is_ok_and(|metadata| metadata.is_file()) {
        return false;
    }
    let mut prefix = Vec::new();
    if file
        .take((MAX_PREFIX + 1) as u64)
        .read_to_end(&mut prefix)
        .is_err()
    {
        return false;
    }
    let truncated = prefix.len() > MAX_PREFIX;
    if truncated {
        let Some(last_boundary) = prefix[..MAX_PREFIX].iter().rposition(|byte| *byte == b'\n')
        else {
            return false;
        };
        prefix.truncate(last_boundary + 1);
    }
    let mut recognized = false;
    for line in prefix
        .split(|byte| *byte == b'\n')
        .filter(|line| !line.is_empty())
    {
        let Ok(row) = serde_json::from_slice::<Value>(line) else {
            return false;
        };
        if envelope(&row, sid) {
            recognized |= known_session_record(&row);
        } else if row["retained_frame"].is_string() {
            let Some(children) = frame_children(&row) else {
                return false;
            };
            if !children.iter().all(|child| envelope(child, sid)) {
                return false;
            }
            recognized |= children.iter().any(known_session_record);
        } else if !row["retained_marker"].is_string() || !row["stream"].is_null() {
            return false;
        }
    }
    recognized
}

pub(crate) fn validate(home: &Path, id: &str, path: &Path) -> bool {
    let Some(sid) = id.strip_prefix("l:muse:").filter(|value| uuid(value)) else {
        return false;
    };
    let Ok(relative) = path.strip_prefix(home.join(SESSION_ROOT)) else {
        return false;
    };
    let parts: Vec<_> = relative
        .components()
        .map(|part| match part {
            Component::Normal(value) => value.to_str().unwrap_or_default(),
            _ => "",
        })
        .collect();
    let [year, month, day, session, "session.jsonl"] = parts.as_slice() else {
        return false;
    };
    day_valid(year, month, day)
        && *session == sid
        && path.parent().is_some_and(plain_ancestors)
        && plain_metadata(path, false).is_some()
        && valid_prefix(path, sid)
}

fn child_dirs(path: &Path, remaining: &mut usize) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(path) else {
        return Vec::new();
    };
    let mut paths = Vec::new();
    for (index, entry) in entries.enumerate() {
        if *remaining == 0 || index == MAX_DIRECTORY_ENTRIES {
            return Vec::new();
        }
        *remaining -= 1;
        if let Ok(entry) = entry {
            let child = entry.path();
            if plain_metadata(&child, true).is_some() {
                paths.push(child);
            }
        }
    }
    paths.sort_unstable_by(|a, b| b.cmp(a));
    paths
}

pub(crate) fn discover(home: &Path, since: i64, now: i64) -> Vec<(Agent, PathBuf)> {
    let root = home.join(SESSION_ROOT);
    if !plain_ancestors(&root) {
        return Vec::new();
    }
    let mut entries = MAX_ENTRIES;
    let mut files = 0;
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    let mut stack = vec![(root, 0)];
    while let Some((path, depth)) = stack.pop() {
        if depth < 4 {
            let expected = [4, 2, 2, 36][depth];
            stack.extend(
                child_dirs(&path, &mut entries)
                    .into_iter()
                    .filter(|child| {
                        child
                            .file_name()
                            .and_then(|name| name.to_str())
                            .is_some_and(|name| {
                                if depth == 3 {
                                    uuid(name)
                                } else {
                                    digits(name, expected)
                                }
                            })
                    })
                    .rev()
                    .map(|child| (child, depth + 1)),
            );
            continue;
        }
        if files == MAX_FILES {
            break;
        }
        let Some(sid) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        let file = path.join("session.jsonl");
        let Some(updated) = plain_metadata(&file, false)
            .and_then(|metadata| metadata.modified().ok())
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .and_then(|age| i64::try_from(age.as_millis()).ok())
        else {
            continue;
        };
        if updated < since || seen.contains(&sid.to_ascii_lowercase()) {
            continue;
        }
        files += 1;
        let id = format!("l:muse:{sid}");
        if !validate(home, &id, &file) {
            continue;
        }
        seen.insert(sid.to_ascii_lowercase());
        let status = if now.saturating_sub(updated) < 90_000 {
            "recent"
        } else {
            "quiet"
        };
        result.push((
            Agent {
                id,
                space: "local:muse".into(),
                provider: "muse".into(),
                title: format!("Muse Code · {}", &sid[..8]),
                status: status.into(),
                updated,
                sid: sid.into(),
                kind: "local".into(),
                linked: true,
                ..Agent::default()
            },
            file,
        ));
    }
    result
}

fn visible_events(row: &Value, sid: &str) -> Vec<Activity> {
    let payload = &row["payload"];
    let event = &payload["event"];
    let at = row["recorded_at"].as_i64().unwrap_or_default() / 1_000;
    if row["record_type"] != "event" || row["durability"] != "durable" {
        return Vec::new();
    }
    if row["payload_type"] == "runtime.user_intent.accepted"
        && payload["source_session_id"] == sid
        && payload["surface"] == "main"
        && payload["semantic_kind"]["kind"] == "chat"
    {
        // The accepted intent owns the user-visible text. The run-start prompt
        // and provider request can repeat it or include additional context.
        return payload["refill_blocks"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|block| block["kind"] == "text")
            .filter_map(|block| block["text"].as_str())
            .filter(|text| !text.trim().is_empty())
            .take(32)
            .map(|text| activity("user", at, text, "", false))
            .collect();
    }
    if row["payload_type"] != "runtime.session" || payload["kind"] != "run" {
        return Vec::new();
    }
    match event["kind"].as_str() {
        Some("assistant_message_committed")
            if event["phase"].is_null() || event["phase"] == "final" =>
        {
            event["text"]
                .as_str()
                .filter(|text| !text.trim().is_empty())
                .map(|text| activity("assistant", at, text, "", false))
                .into_iter()
                .collect()
        }
        Some("assistant_tool_calls_committed") => event["tool_calls"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|call| call["name"].as_str())
            .filter(|name| {
                !name.is_empty()
                    && name.len() <= 160
                    && name.bytes().all(|byte| {
                        byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.' | b':')
                    })
            })
            .take(32)
            .map(|name| activity("tool", at, "", name, false))
            .collect(),
        _ => Vec::new(),
    }
}

pub(crate) fn events(row: &Value, sid: &str) -> Vec<Activity> {
    if envelope(row, sid) {
        return visible_events(row, sid);
    }
    if !row["retained_frame"].is_string() {
        return Vec::new();
    }
    let Some(children) = frame_children(row) else {
        return Vec::new();
    };
    if !children.iter().all(|child| envelope(child, sid)) {
        return Vec::new();
    }
    children
        .iter()
        .flat_map(|child| visible_events(child, sid))
        .take(64)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const SID: &str = "01a26eea-65ef-7720-8763-c8444a9bd021";
    static FIXTURE_NUMBER: AtomicUsize = AtomicUsize::new(0);

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().canonicalize().unwrap().join(format!(
                "canvas-muse-{}-{}-{}",
                std::process::id(),
                FIXTURE_NUMBER.fetch_add(1, Ordering::Relaxed),
                std::time::SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn session(&self, date: &str, payload: &str) -> PathBuf {
            let path = self.0.join(SESSION_ROOT).join(date).join(SID);
            fs::create_dir_all(&path).unwrap();
            let file = path.join("session.jsonl");
            fs::write(&file, payload).unwrap();
            file
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn record(kind: &str, payload: Value) -> Value {
        json!({
            "schema_version": 1, "sequence": 1, "recorded_at": 1797157185010180_i64,
            "stream": { "kind": "session", "id": SID },
            "payload_type": kind, "payload": payload, "record_type": "event", "durability": "durable"
        })
    }

    fn header() -> Value {
        record("runtime.session.metadata", json!({ "kind": "metadata" }))
    }

    #[test]
    fn validates_identity_and_deduplicates_by_newest_date() {
        let fixture = Fixture::new();
        fixture.session("2026/12/12", &header().to_string());
        let permission = record(
            "runtime.session.permission_format_declared",
            json!({ "format": "profile_v1", "schema_version": 1 }),
        );
        let first_frame = json!({
            "retained_frame": "session_permission_transaction", "frame_schema_version": 1,
            "children": [{"record_json": permission.to_string()}]
        });
        let newest = fixture.session("2026/12/13", &format!("{first_frame}\n{}", header()));
        fixture.session("2026/12/32", &header().to_string());
        let id = format!("l:muse:{SID}");
        let agents = discover(&fixture.0, 0, i64::MAX);
        assert_eq!(agents.len(), 1);
        assert_eq!(agents[0].0.id, id);
        assert_eq!(agents[0].1, newest);
        assert!(!validate(&fixture.0, SID, &newest));
        let mut mismatch = header();
        mismatch["stream"]["id"] = json!("wrong");
        fs::write(&newest, format!("{}\n{}", header(), mismatch)).unwrap();
        assert!(!validate(&fixture.0, &id, &newest));
        fs::write(&newest, "bad json").unwrap();
        assert!(!validate(&fixture.0, &id, &newest));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_linked_files_and_directories() {
        let fixture = Fixture::new();
        let file = fixture.session("2026/12/13", &header().to_string());
        let id = format!("l:muse:{SID}");
        let target = fixture.0.join("other.jsonl");
        fs::rename(&file, &target).unwrap();
        std::os::unix::fs::symlink(&target, &file).unwrap();
        assert!(!validate(&fixture.0, &id, &file));
        let directory = file.parent().unwrap();
        let external = fixture.0.join("sessions-elsewhere");
        fs::rename(directory, &external).unwrap();
        fs::remove_file(external.join("session.jsonl")).unwrap();
        fs::copy(target, external.join("session.jsonl")).unwrap();
        std::os::unix::fs::symlink(&external, directory).unwrap();
        assert!(discover(&fixture.0, 0, i64::MAX).is_empty());
    }

    #[test]
    fn projects_only_committed_visible_events() {
        let user = record(
            "runtime.user_intent.accepted",
            json!({
                "source_session_id": SID, "surface": "main", "semantic_kind": {"kind": "chat"},
                "refill_blocks": [{"kind": "text", "text": "visible"}, {"kind": "image", "text": "hidden"}],
                "model_messages": ["hidden"]
            }),
        );
        assert_eq!(events(&user, SID)[0].text, "visible");
        let run = |event| record("runtime.session", json!({ "kind": "run", "event": event }));
        let assistant = run(json!({ "kind": "assistant_message_committed", "text": "answer" }));
        let message = &events(&assistant, SID)[0];
        assert_eq!(message.text, "answer");
        assert_eq!(message.at, 1797157185010);
        assert!(events(&assistant, "wrong").is_empty());
        for event in [
            json!({"kind":"started", "prompt":"repeated"}),
            json!({"kind":"assistant_message_committed", "phase":"commentary", "text":"hidden"}),
            json!({"kind":"tool_result_batch_committed", "results":["hidden"]}),
        ] {
            assert!(events(&run(event), SID).is_empty());
        }
        let tool = run(
            json!({ "kind": "assistant_tool_calls_committed", "tool_calls": [
            { "name": "read_file", "args": "hidden" }, { "name": "a command with contents" }
        ] }),
        );
        let frame = json!({
            "retained_frame": "batch", "frame_schema_version": 1,
            "children": [{"record_json": tool.to_string()}]
        });
        let events = events(&frame, SID);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].name, "read_file");
        assert!(events[0].text.is_empty());
    }
}
