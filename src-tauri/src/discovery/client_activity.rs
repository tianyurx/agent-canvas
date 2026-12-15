//! Positive, short-lived evidence for local clients. A timestamp alone does
//! not make a session active. Never change a Conductor-owned status here.
use super::{entries, millis, unique, uuid, Agent, RECENT_MS};
use serde_json::Value;
use std::{
    collections::HashMap,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

fn fresh(now: i64, at: i64) -> bool {
    at > 0 && (0..RECENT_MS).contains(&now.saturating_sub(at))
}

fn claude_probe(path: &Path, now: i64) -> Option<(String, bool)> {
    let pid = path.file_stem()?.to_str()?.parse::<u32>().ok()?;
    if pid == 0 || path.extension()? != "json" || !crate::text_io::allowed_parent(path) {
        return None;
    }
    let file = crate::text_io::open_read(path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() > 32 * 1024 {
        return None;
    }
    let row: Value = serde_json::from_reader(file.take(32 * 1024)).ok()?;
    let sid = row["sessionId"].as_str().filter(|s| uuid(s))?;
    if row["pid"] != pid || !fresh(now, row["updatedAt"].as_i64()?) {
        return None;
    }
    // A parked task can leave an old busy status on the interactive process.
    let busy = row["status"] == "busy"
        && row["parkedJobId"].is_null()
        && row["updatedAt"] == row["statusUpdatedAt"];
    Some((sid.to_owned(), busy))
}

fn last_record(home: &Path, path: &Path, a: &Agent) -> Option<Value> {
    let mut file = crate::text_io::open_read(path).ok()?;
    let valid = match a.provider.as_str() {
        "copilot" => crate::copilot::validate_file(&mut file, &a.sid),
        "antigravity" => crate::antigravity::validate(home, &a.id, path),
        _ => false,
    };
    if !valid {
        return None;
    }
    let len = file.metadata().ok()?.len();
    let n = len.min(64 * 1024);
    file.seek(SeekFrom::Start(len - n)).ok()?;
    let mut bytes = vec![0; n as usize];
    file.read_exact(&mut bytes).ok()?;
    let mut rows = bytes
        .rsplit(|b| *b == b'\n')
        .filter(|line| !line.is_empty());
    let last = rows.next()?;
    if n < len && rows.next().is_none() {
        return None;
    }
    serde_json::from_slice(last).ok()
}

fn active_record(row: &Value, a: &Agent, now: i64) -> bool {
    match a.provider.as_str() {
        "antigravity" => {
            row["source"] == "MODEL"
                && row["type"] == "PLANNER_RESPONSE"
                && matches!(row["status"].as_str(), Some("RUNNING" | "IN_PROGRESS"))
                && fresh(now, row["created_at"].as_str().map_or(0, millis))
        }
        "copilot" => {
            row["type"] == "tool.execution_start"
                && fresh(now, row["timestamp"].as_str().map_or(0, millis))
                && !crate::copilot::events(row, &a.sid).is_empty()
        }
        _ => false,
    }
}

pub(super) fn apply(home: &Path, files: &HashMap<String, PathBuf>, agents: &mut [Agent], now: i64) {
    let mut probes = HashMap::new();
    if agents
        .iter()
        .any(|a| a.kind == "local" && a.provider == "claude")
    {
        for path in entries(&home.join(".claude/sessions")) {
            if let Some((sid, busy)) = claude_probe(&path, now) {
                unique(&mut probes, sid, busy)
            }
        }
    }
    for a in agents {
        if a.kind != "local" || !a.linked || a.history || a.parent.is_some() {
            continue;
        }
        let Some(path) = files.get(&a.id) else {
            continue;
        };
        let working = match a.provider.as_str() {
            "claude" => probes.get(&a.sid) == Some(&Some(true)),
            "antigravity" | "copilot" if fresh(now, a.updated) => {
                last_record(home, path, a).is_some_and(|r| active_record(&r, a, now))
            }
            _ => false,
        };
        if working {
            a.status = "working".into()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn planner_requires_a_recent_running_model_record() {
        let now = chrono::Utc::now();
        let a = Agent {
            provider: "antigravity".into(),
            ..Default::default()
        };
        let mut row = json!({"source":"MODEL","type":"PLANNER_RESPONSE","status":"RUNNING","created_at":now.to_rfc3339()});
        let at = now.timestamp_millis();
        assert!(active_record(&row, &a, at));
        assert!(!active_record(&row, &a, at + RECENT_MS));
        assert!(!active_record(&row, &a, at - 1));
        row["status"] = json!("DONE");
        assert!(!active_record(&row, &a, at));
        row["status"] = json!("IN_PROGRESS");
        row["source"] = json!("USER");
        assert!(!active_record(&row, &a, at));
    }

    #[test]
    fn copilot_requires_a_recent_root_tool_start_for_the_same_session() {
        let now = chrono::Utc::now();
        let a = Agent {
            provider: "copilot".into(),
            sid: "11111111-1111-4111-8111-111111111111".into(),
            ..Default::default()
        };
        let mut row = json!({"id":"22222222-2222-4222-8222-222222222222","type":"tool.execution_start","timestamp":now.to_rfc3339(),"data":{"sessionId":a.sid,"toolName":"list"}});
        let at = now.timestamp_millis();
        assert!(active_record(&row, &a, at));
        assert!(!active_record(&row, &a, at + RECENT_MS));
        row["data"]["agentId"] = json!("child");
        assert!(!active_record(&row, &a, at));
        row["data"]["agentId"] = json!(null);
        row["type"] = json!("tool.execution_complete");
        assert!(!active_record(&row, &a, at));
        row["type"] = json!("tool.execution_start");
        row["data"]["sessionId"] = json!("other");
        assert!(!active_record(&row, &a, at));
    }
}
