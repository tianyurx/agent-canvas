//! Read-only VS Code stable chat history. See microsoft/vscode's chatSessionStore.ts,
//! chatSessionOperationLog.ts and objectMutationLog.ts under contrib/chat/common/model.
use crate::{
    detail::{activity, Activity, Detail},
    discovery::{uuid, Agent},
    text_io,
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

#[cfg(target_os = "macos")]
const USER: &str = "Library/Application Support/Code/User";
#[cfg(windows)]
const USER: &str = "AppData/Roaming/Code/User";
#[cfg(not(any(target_os = "macos", windows)))]
const USER: &str = ".config/Code/User";
const MAX_FILE: u64 = 8 * 1024 * 1024;
const CHANGED: &str = "VS Code chat changed or is unavailable. Refresh sessions.";

fn workspace(key: &str) -> bool {
    key.len() == 32 && key.bytes().all(|c| c.is_ascii_hexdigit())
}

fn folder(home: &Path, key: &str) -> Option<PathBuf> {
    let user = home.join(USER);
    if key == "empty" {
        Some(user.join("globalStorage/emptyWindowChatSessions"))
    } else if workspace(key) || key == "no-workspace" {
        Some(user.join("workspaceStorage").join(key).join("chatSessions"))
    } else {
        None
    }
}

fn entries(path: &Path, limit: usize) -> impl Iterator<Item = PathBuf> {
    // Validate the directory itself before listing it, including all ancestors.
    text_io::allowed_parent(&path.join("entry"))
        .then(|| fs::read_dir(path).ok())
        .flatten()
        .into_iter()
        .flatten()
        .take(limit)
        .flatten()
        .map(|entry| entry.path())
}

// Replay the persisted array edits, never concatenating old snapshots or exposing
// a deleted response. Ignore edits to drafts, titles and other top-level metadata.
fn replay(state: &mut Value, mut row: Value) -> Option<()> {
    let op = row["kind"].as_u64().filter(|n| (1..=3).contains(n))?;
    let value = row.as_object_mut()?.remove("v");
    let keys = row["k"].as_array()?;
    let root = keys.first()?.as_str()?;
    if root != "requests" {
        return (!matches!(root, "sessionId" | "version")).then_some(());
    }
    if keys.len() > 5 || keys.last()? == "kind" {
        return None;
    }
    let mut slot = state;
    for (i, k) in keys.iter().enumerate() {
        slot = if let Some(field) = k.as_str() {
            let map = slot.as_object_mut()?;
            if i + 1 == keys.len() {
                map.entry(field).or_insert(Value::Null)
            } else {
                map.get_mut(field)?
            }
        } else {
            slot.as_array_mut()?
                .get_mut(usize::try_from(k.as_u64()?).ok()?)?
        };
    }
    match op {
        1 => *slot = value?,
        2 => {
            if slot.is_null() {
                *slot = Value::Array(Vec::new());
            }
            let items = slot.as_array_mut()?;
            if let Some(index) = row.get("i") {
                let at = usize::try_from(index.as_u64()?).ok()?;
                if at > items.len() {
                    return None;
                }
                items.truncate(at);
            }
            if let Some(Value::Array(more)) = value {
                items.extend(more);
            } else if value.is_some() {
                return None;
            }
        }
        3 => *slot = Value::Null,
        _ => return None,
    }
    Some(())
}

fn decode(bytes: &[u8], log: bool, sid: &str) -> Option<Value> {
    let mut lines = bytes
        .split(|&b| b == b'\n')
        .filter(|s| !s.iter().all(u8::is_ascii_whitespace));
    let mut state = if log {
        let mut start: Value = serde_json::from_slice(lines.next()?).ok()?;
        if start["kind"] != 0 {
            return None;
        }
        start["v"].take()
    } else {
        serde_json::from_slice(bytes).ok()?
    };
    if state["version"] != 3 || state["sessionId"] != sid || !state["requests"].is_array() {
        return None;
    }
    if log {
        for (i, line) in lines.enumerate() {
            if i == 32768 {
                return None;
            }
            replay(&mut state, serde_json::from_slice(line).ok()?)?;
        }
    }
    Some(state)
}

fn project(request: &Value, result: &mut Vec<Activity>) {
    if ["hiddenFromTranscript", "isHidden", "isSystemInitiated"]
        .iter()
        .any(|k| request[*k] == true)
        || !request["shouldBeRemovedOnSend"].is_null()
    {
        return;
    }
    let at = request["timestamp"]
        .as_i64()
        .filter(|t| (0..=253402300799999).contains(t))
        .unwrap_or(0);
    let msg = &request["message"];
    if request["requestHiddenFromTranscript"] != true {
        if let Some(text) = msg
            .as_str()
            .or_else(|| msg["text"].as_str())
            .filter(|s| !s.trim().is_empty())
        {
            result.push(activity("user", at, text, "", false));
        }
    }
    if request["result"]["errorDetails"]["responseIsFiltered"] == true
        || request["responseErrorDetails"]["responseIsFiltered"] == true
    {
        return;
    }
    let response = &request["response"];
    let parts = response
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_else(|| std::slice::from_ref(response));
    for part in parts {
        if part["hidden"] == true
            || part["isHidden"] == true
            || part["hiddenFromTranscript"] == true
            || matches!(
                part["presentation"].as_str(),
                Some("hidden" | "hiddenAfterComplete")
            )
        {
            continue;
        }
        // Persisted Markdown is a plain string or a MarkdownString without a kind.
        // In particular, thinking and progress updates may also carry a value.
        if part.get("kind").is_none() {
            if let Some(text) = part
                .as_str()
                .or_else(|| part["value"].as_str())
                .filter(|s| !s.trim().is_empty())
            {
                result.push(activity("assistant", at, text, "", false));
            }
        } else if part["kind"] == "toolInvocationSerialized" {
            if let Some(tool) = part["toolId"].as_str().filter(|s| {
                !s.is_empty()
                    && s.len() <= 160
                    && s.bytes().all(|b| {
                        b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':')
                    })
            }) {
                result.push(activity("tool", at, "", tool, false));
            }
        }
    }
}

fn read(path: &Path, sid: &str, budget: &mut u64) -> Option<(Vec<Activity>, u64)> {
    let log = path.extension()? == "jsonl";
    // Prefer the operation log exactly as VS Code does. Never reveal an old
    // snapshot when the log exists but has become unreadable or malformed.
    if !log
        && path
            .with_extension("jsonl")
            .symlink_metadata()
            .err()?
            .kind()
            != std::io::ErrorKind::NotFound
    {
        return None;
    }
    if !path.symlink_metadata().ok()?.is_file() {
        return None;
    }
    let file = text_io::open_read(path).ok()?;
    let metadata = file.metadata().ok()?;
    #[cfg(unix)]
    if std::os::unix::fs::MetadataExt::nlink(&metadata) != 1 {
        return None;
    }
    let len = metadata.len();
    if !metadata.is_file() || len == 0 || len > MAX_FILE || len > *budget {
        return None;
    }
    *budget -= len;
    let mut bytes = Vec::new();
    file.take(len + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 != len {
        return None;
    }
    // Bound the number of possible JSON allocations in addition to file bytes.
    if bytes
        .iter()
        .filter(|b| matches!(b, b'[' | b'{' | b','))
        .count()
        > 250_000
    {
        return None;
    }
    let state = decode(&bytes, log, sid)?;
    let mut events = Vec::new();
    for request in state["requests"].as_array()? {
        project(request, &mut events);
        if events.len() > 65535 {
            return None;
        }
    }
    if events.is_empty() {
        return None;
    }
    let digest = Sha256::digest(&bytes);
    let version = u32::from_le_bytes(digest[..4].try_into().ok()?);
    Some((events, u64::from(version) << 16))
}

pub(crate) fn discover(home: &Path, since: i64, now: i64) -> Vec<(Agent, PathBuf)> {
    let workspaces = home.join(USER).join("workspaceStorage");
    let mut keys = vec!["empty".to_owned(), "no-workspace".to_owned()];
    keys.extend(
        entries(&workspaces, 2048)
            .filter_map(|p| Some(p.file_name()?.to_str()?.to_string()))
            .filter(|k| workspace(k)),
    );
    let mut files = Vec::new();
    let mut remaining = 8192;
    for key in keys {
        if remaining == 0 {
            break;
        }
        let Some(dir) = folder(home, &key) else {
            continue;
        };
        for path in entries(&dir, remaining) {
            remaining -= 1;
            if !path
                .extension()
                .is_some_and(|e| e == "jsonl" || e == "json")
            {
                continue;
            }
            let Some(sid) = path
                .file_stem()
                .and_then(|s| s.to_str())
                .filter(|s| uuid(s))
            else {
                continue;
            };
            let Some(at) = path
                .symlink_metadata()
                .ok()
                .filter(|m| m.is_file())
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .and_then(|d| i64::try_from(d.as_millis()).ok())
            else {
                continue;
            };
            if at >= since {
                files.push((at, key.clone(), sid.to_string(), path));
            }
        }
    }
    files.sort_unstable_by(|a, b| b.cmp(a));
    let mut budget = 2 * MAX_FILE;
    files
        .into_iter()
        .take(256)
        .filter_map(|(updated, key, sid, path)| {
            read(&path, &sid, &mut budget)?;
            let status = if now.saturating_sub(updated) < 90_000 {
                "recent"
            } else {
                "quiet"
            };
            Some((
                Agent {
                    id: format!("l:vscode:{key}:{sid}"),
                    provider: "vscode".into(),
                    space: "local:vscode".into(),
                    kind: "local".into(),
                    linked: true,
                    title: format!("VS Code · {:.8} · {:.8}", key, sid),
                    updated,
                    status: status.into(),
                    sid,
                    ..Default::default()
                },
                path,
            ))
        })
        .take(60)
        .collect()
}

pub(crate) fn detail(
    home: &Path,
    id: &str,
    path: &Path,
    before: Option<u64>,
) -> Result<Detail, String> {
    let (key, sid) = id
        .strip_prefix("l:vscode:")
        .and_then(|s| s.split_once(':'))
        .ok_or(CHANGED)?;
    let dir = folder(home, key).ok_or(CHANGED)?;
    if !uuid(sid)
        || (path != dir.join(format!("{sid}.jsonl")) && path != dir.join(format!("{sid}.json")))
    {
        return Err(CHANGED.into());
    }
    let (mut events, version) = read(path, sid, &mut { MAX_FILE }).ok_or(CHANGED)?;
    // A log can rewrite any previous request. Bind cursors to the file revision.
    if let Some(cursor) = before {
        let end = (cursor & 0xffff) as usize;
        if (cursor & !0xffff) != version || end == 0 || end >= events.len() {
            return Err(CHANGED.into());
        }
        events.truncate(end);
    }
    let start = events.len().saturating_sub(60);
    Ok(Detail {
        events: events.split_off(start),
        before: (start != 0).then_some(version | start as u64),
        source: "vscode",
        output: None,
        meter: None,
        warning: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const SID: &str = "55555555-5555-4555-8555-555555555555";
    const WORKSPACE: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    struct Home(PathBuf);
    impl Home {
        fn new() -> Self {
            let root = std::env::temp_dir().canonicalize().unwrap().join(format!(
                "canvas-vscode-{}-{}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&root).unwrap();
            Self(root)
        }
        fn write(&self, key: &str, ext: &str, data: &str) -> PathBuf {
            let dir = folder(&self.0, key).unwrap();
            fs::create_dir_all(&dir).unwrap();
            let path = dir.join(format!("{SID}.{ext}"));
            fs::write(&path, data).unwrap();
            path
        }
    }
    impl Drop for Home {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn snapshot(requests: Value) -> Value {
        json!({"version":3,"sessionId":SID,"requests":requests,"inputState":{"text":"hidden draft"}})
    }

    #[test]
    fn edits_only_show_the_current_visible_conversation() {
        let h = Home::new();
        let initial = snapshot(json!([{"message":"hidden original","response":["hidden old"]}]));
        let data=[
          json!({"kind":0,"v":initial}),
          json!({"kind":1,"k":["requests",0,"message"],"v":{"text":"question","parts":[{"text":"hidden attachment"}]}}),
          json!({"kind":2,"k":["requests",0,"response"],"i":0,"v":[
            {"kind":"thinking","value":"hidden reasoning"},
            {"kind":"toolInvocationSerialized","toolId":"read_file","invocationMessage":"hidden details"},
            {"kind":"toolInvocationSerialized","toolId":"hidden invalid tool"},
            {"kind":"toolInvocationSerialized","toolId":"hidden_tool","presentation":"hiddenAfterComplete"},
            {"value":"answer","isTrusted":false}
          ]}),
          json!({"kind":2,"k":["requests"],"v":[
            {"message":"hidden prompt","hiddenFromTranscript":true,"response":["hidden reply"]},
            {"message":"hidden omitted","requestHiddenFromTranscript":true,"response":["visible"]},
            {"message":"hidden system","isSystemInitiated":true},
            {"message":"hidden deleted"}
          ]}),
          json!({"kind":3,"k":["requests",4,"message"]}),
        ].map(|r|r.to_string()).join("\n");
        let path = h.write(WORKSPACE, "jsonl", &data);
        h.write(WORKSPACE, "json", &initial.to_string());
        let found = discover(&h.0, 0, 0);
        assert_eq!(found.len(), 1);
        let id = &found[0].0.id;
        assert_eq!(id, &format!("l:vscode:{WORKSPACE}:{SID}"));
        let page = detail(&h.0, id, &path, None).unwrap();
        assert_eq!(
            page.events
                .iter()
                .map(|e| e.text.as_str())
                .collect::<Vec<_>>(),
            ["question", "", "answer", "visible"]
        );
        assert_eq!(page.events[1].name, "read_file");
        assert!(!serde_json::to_string(&page).unwrap().contains("hidden"));
        assert_eq!(fs::read_to_string(&path).unwrap(), data);
        fs::write(&path, format!("{data}\n{{")).unwrap();
        assert!(discover(&h.0, 0, 0).is_empty());
        assert!(detail(&h.0, id, &path, None).is_err());
    }

    #[test]
    fn same_id_in_different_workspaces_and_edited_cursors_are_isolated() {
        let h = Home::new();
        let requests: Vec<_> = (0..61)
            .map(|i| json!({"message":format!("request {i}")}))
            .collect();
        let data = snapshot(Value::Array(requests)).to_string();
        let path = h.write(WORKSPACE, "json", &data);
        let other = h.write("empty", "json", &data);
        h.write("no-workspace", "json", &snapshot(json!([])).to_string());
        assert_eq!(discover(&h.0, 0, 0).len(), 2);
        assert!(discover(&h.0, i64::MAX, 0).is_empty());
        let id = format!("l:vscode:{WORKSPACE}:{SID}");
        assert!(detail(&h.0, &id, &other, None).is_err());
        let page = detail(&h.0, &id, &path, None).unwrap();
        assert_eq!(page.events.len(), 60);
        assert_eq!(page.events[0].text, "request 1");
        let old = detail(&h.0, &id, &path, page.before).unwrap();
        assert_eq!(old.events.len(), 1);
        assert_eq!(old.events[0].text, "request 0");
        fs::write(&path, data.replace("request 0", "updated")).unwrap();
        assert!(detail(&h.0, &id, &path, page.before).is_err());
        fs::write(
            &path,
            data.replace(SID, "99999999-9999-4999-8999-999999999999"),
        )
        .unwrap();
        assert!(detail(&h.0, &id, &path, None).is_err());
        assert_eq!(discover(&h.0, 0, 0).len(), 1);
    }

    #[test]
    fn invalid_edits_cannot_change_identity_or_grow_sparse_arrays() {
        let start = json!({"kind":0,"v":snapshot(json!([]))});
        for change in [
            json!({"kind":2,"k":["requests"],"i":1000000000}),
            json!({"kind":1,"k":["sessionId"],"v":SID}),
            json!({"kind":1,"k":["requests",99,"response"],"v":[]}),
            json!({"kind":8,"k":["requests"]}),
        ] {
            assert!(decode(format!("{start}\n{change}").as_bytes(), true, SID).is_none());
        }
    }

    #[cfg(unix)]
    #[test]
    fn read_rejects_file_links_and_directory_replacement() {
        use std::os::unix::fs::symlink;
        let h = Home::new();
        let path = h.write(
            WORKSPACE,
            "json",
            &snapshot(json!([{"message":"q"}])).to_string(),
        );
        let id = format!("l:vscode:{WORKSPACE}:{SID}");
        let original = h.0.join("copy.json");
        fs::rename(&path, &original).unwrap();
        symlink(&original, &path).unwrap();
        assert!(discover(&h.0, 0, 0).is_empty());
        assert!(detail(&h.0, &id, &path, None).is_err());
        fs::remove_file(&path).unwrap();
        fs::hard_link(&original, &path).unwrap();
        assert!(detail(&h.0, &id, &path, None).is_err());
        fs::remove_file(&original).unwrap();
        let dir = path.parent().unwrap();
        let moved = h.0.join("moved");
        fs::rename(dir, &moved).unwrap();
        symlink(&moved, dir).unwrap();
        assert!(discover(&h.0, 0, 0).is_empty());
        assert!(detail(&h.0, &id, &path, None).is_err());
    }
}
