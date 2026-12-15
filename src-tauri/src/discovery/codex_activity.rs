//! Recent Codex execution evidence. Ignore message bodies, arguments and outputs.
use super::{millis, Stamp};
use serde::Deserialize;
use std::{
    io::{Read, Seek, SeekFrom},
    path::Path,
};

const WINDOW: u64 = 256 * 1024;
pub(super) const MAX_AGE: i64 = 300_000;

// The history projection can lag the log or retain abandoned turns. It may
// extend a recent open signal only for the exact turn at the same file end.
pub(super) fn still_open(db: &rusqlite::Connection, sid: &str, turn: &str, len: u64) -> bool {
    db.query_row(
        "SELECT t.turn_id=?2 AND t.status='inProgress' AND t.completed_at IS NULL
            AND t.rollout_end_byte_offset IS NULL AND p.next_rollout_byte_offset=?3
            FROM thread_turns t JOIN thread_history_projection_state p USING(thread_id)
            WHERE t.thread_id=?1 ORDER BY t.rollout_ordinal DESC LIMIT 1",
        rusqlite::params![sid, turn, len],
        |row| row.get::<_, bool>(0),
    )
    .unwrap_or(false)
}

#[derive(Deserialize)]
struct Row<'a> {
    timestamp: &'a str,
    #[serde(rename = "type")]
    kind: &'a str,
    #[serde(borrow)]
    payload: Payload<'a>,
}

#[derive(Deserialize)]
struct Payload<'a> {
    #[serde(rename = "type")]
    kind: Option<&'a str>,
    thread_id: Option<&'a str>,
    turn_id: Option<&'a str>,
    phase: Option<&'a str>,
    item: Option<Item<'a>>,
}

#[derive(Deserialize)]
struct Item<'a> {
    #[serde(rename = "type")]
    kind: Option<&'a str>,
    phase: Option<&'a str>,
}

pub(super) fn latest(path: &Path, stamp: &Stamp, sid: &str) -> Option<(String, i64)> {
    let mut file = crate::detail::open_log(path).ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file()
        || crate::tool_links::identity(&metadata) != stamp.identity
        || metadata.len() != stamp.length
        || metadata.modified().ok()? != stamp.modified
    {
        return None;
    }
    // Keep normal polls small. An image or a long tool response may fill the
    // first window. Look further back only when no boundary was visible.
    for limit in [WINDOW, 4 * WINDOW] {
        let start = stamp.length.saturating_sub(limit + 1);
        file.seek(SeekFrom::Start(start)).ok()?;
        let mut bytes = vec![0; (stamp.length - start) as usize];
        file.read_exact(&mut bytes).ok()?;
        match last_work(&bytes, sid, start > 0) {
            Turn::Running(id, at) => return Some((id.to_owned(), at)),
            Turn::Stopped => return None,
            Turn::Unknown => continue,
        }
    }
    None
}

enum Turn<'a> {
    Unknown, // The start may predate the window.
    Stopped,
    Running(&'a str, i64),
}

fn last_work<'a>(bytes: &'a [u8], sid: &str, truncated: bool) -> Turn<'a> {
    let mut state = if truncated {
        Turn::Unknown
    } else {
        Turn::Stopped
    };
    let lines = bytes.split(|&b| b == b'\n').skip(usize::from(truncated));
    for line in lines.filter(|line| !line.is_empty()) {
        let Ok(row) = serde_json::from_slice::<Row>(line) else {
            state = Turn::Stopped;
            continue;
        };
        let p = row.payload;
        let at = millis(row.timestamp);
        if p.thread_id.is_some_and(|id| id != sid)
            || at <= 0
            || p.phase == Some("final_answer")
            || p.item
                .as_ref()
                .is_some_and(|i| i.phase == Some("final_answer"))
        {
            state = Turn::Stopped;
            continue;
        }
        let turn = p
            .turn_id
            .filter(|id| !id.is_empty() && !id.starts_with("external-import-turn-"));
        match (row.kind, p.kind.unwrap_or("")) {
            (
                "event_msg",
                "task_complete" | "turn_complete" | "turn_aborted" | "task_failed" | "turn_failed"
                | "thread_rolled_back" | "error" | "shutdown_complete",
            ) => state = Turn::Stopped,
            ("event_msg", "task_started" | "turn_started") => {
                state = turn.map_or(Turn::Stopped, |id| Turn::Running(id, at));
            }
            ("event_msg", "item_started" | "item_completed") => {
                let Some(id) = turn else { continue };
                let Some(item) = p.item else { continue };
                // Reconstruct a clipped start only with a thread-bound work item.
                let matches_turn = match state {
                    Turn::Unknown => p.thread_id == Some(sid),
                    Turn::Running(current, _) => id == current,
                    Turn::Stopped => false,
                };
                if matches_turn && item.is_work() {
                    state = Turn::Running(id, at);
                }
            }
            (
                "response_item",
                "function_call"
                | "custom_tool_call"
                | "function_call_output"
                | "custom_tool_call_output"
                | "reasoning",
            ) => {
                if let Turn::Running(id, last) = &mut state {
                    if p.turn_id.is_none() || turn == Some(*id) {
                        *last = at;
                    }
                }
            }
            _ => {}
        }
    }
    state
}

impl Item<'_> {
    fn is_work(&self) -> bool {
        matches!(
            self.kind,
            Some(
                "Reasoning"
                    | "CommandExecution"
                    | "McpToolCall"
                    | "DynamicToolCall"
                    | "WebSearch"
                    | "ImageView"
                    | "ContextCompaction"
            )
        ) || (self.kind == Some("AgentMessage") && self.phase == Some("commentary"))
    }
}
