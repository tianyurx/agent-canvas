//! The importer writes a complete set of historical Codex turns. Only a
//! separate native user turn *after* that sequence is handoff evidence.
use crate::discovery::{millis, uuid};
use serde_json::Value;
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

pub(super) const MAX_ROLLOUT: u64 = 16 * 1024 * 1024;
const MAX_ROW: usize = 2 * 1024 * 1024;
const IMPORT_MARK: &str = "<EXTERNAL SESSION IMPORTED>";

#[derive(Debug, Copy, Clone, Eq, PartialEq)]
pub(crate) enum State {
    Pristine,
    Started,
    Replied,
    Failed,
    Interrupted,
}

#[derive(Debug, Eq, PartialEq)]
pub(crate) struct Progress {
    pub(crate) state: State,
    pub(crate) cwd: PathBuf,
    pub(crate) turn_id: Option<String>,
    pub(crate) at: i64,
    pub(crate) started: i64,
    pub(crate) native_turns: usize,
    pub(super) previous_interruption: Option<crate::relations::InterruptedTurn>,
}

pub(crate) fn inspect(path: &Path, sid: &str) -> Option<Progress> {
    inspect_request(path, sid, None)
}

// Only compare the new native turn. The imported transcript can contain the
// same message and response. Borrow live text without adding it to Progress.
#[derive(Clone, Copy)]
pub(crate) struct ExpectedTurn<'a> {
    pub(crate) id: &'a str,
    pub(crate) message: &'a str,
    pub(crate) end: ExpectedEnd<'a>,
}

#[derive(Clone, Copy)]
pub(crate) enum ExpectedEnd<'a> {
    Interrupted,
    Reply { model: &'a str, answer: &'a str },
}

pub(crate) fn inspect_request(
    path: &Path,
    sid: &str,
    request: Option<ExpectedTurn<'_>>,
) -> Option<Progress> {
    if !uuid(sid) {
        return None;
    }
    let bytes = super::read_regular(path, MAX_ROLLOUT)?;
    parse(&bytes, sid, request)
}

fn frame(line: &[u8]) -> Option<(i64, Value)> {
    if line.len() > MAX_ROW {
        return None;
    }
    let row: Value = serde_json::from_slice(line).ok()?;
    let at = millis(row["timestamp"].as_str()?);
    (at > 0 && row["payload"].is_object()).then_some((at, row))
}

fn parse(bytes: &[u8], sid: &str, request: Option<ExpectedTurn<'_>>) -> Option<Progress> {
    // Never infer an untouched thread by skipping a torn last line or a bad row.
    let mut lines = bytes.strip_suffix(b"\n")?.split(|b| *b == b'\n');
    let (first, meta) = frame(lines.next()?)?;
    let m = &meta["payload"];
    let cwd = PathBuf::from(m["cwd"].as_str()?);
    if meta["type"] != "session_meta"
        || m["id"] != sid
        || m["session_id"] != sid
        || !m["parent_thread_id"].is_null()
        || m["thread_source"] == "subagent"
        || !m["source"]["subagent"].is_null()
        || !cwd.is_absolute()
    {
        return None;
    }
    let mut result = Progress {
        state: State::Pristine,
        cwd,
        turn_id: None,
        at: first,
        started: 0,
        native_turns: 0,
        previous_interruption: None,
    };
    let mut imported = 0u32;
    let mut inside_import = false;
    let mut marked = false;
    let mut started = false;
    let mut user = false;
    let mut reply = None;
    let mut model_seen = false;
    let mut turns = HashSet::new();
    let mut previous = first;

    for line in lines {
        let (at, row) = frame(line)?;
        let p = &row["payload"];
        let kind = row["type"].as_str()?;
        let event = if kind == "event_msg" {
            p["type"].as_str()?
        } else {
            ""
        };
        if at < previous
            || kind == "session_meta"
            || (!p["thread_id"].is_null() && p["thread_id"] != sid)
            || (!p["session_id"].is_null() && p["session_id"] != sid)
        {
            return None;
        }

        previous = at;
        if inside_import {
            // Ignore historical payloads, even a historical assistant reply.
            if marked && !matches!(event, "token_count" | "task_complete") {
                return None;
            }
            match event {
                "task_complete" if p["turn_id"] == format!("external-import-turn-{imported}") => {
                    inside_import = false;
                    result.at = at;
                }
                "task_started" | "task_complete" | "turn_aborted" | "thread_rolled_back" => {
                    return None
                }
                "agent_message" if p["message"] == IMPORT_MARK => marked = true,
                _ => {}
            }
            continue;
        }
        if event == "task_started" {
            if started {
                return None;
            }
            let id = p["turn_id"].as_str()?;
            if !marked
                && result.turn_id.is_none()
                && id == format!("external-import-turn-{}", imported + 1)
            {
                imported += 1;
                inside_import = true;
                continue;
            }
            if !marked || !uuid(id) || !turns.insert(id.to_owned()) {
                return None;
            }
            // Keep only the immediately preceding interruption. A later reply
            // cannot prove who initiated a new turn or why it was sent.
            result.previous_interruption = if result.state == State::Interrupted {
                Some(crate::relations::InterruptedTurn {
                    id: result.turn_id.take()?,
                    started: result.started,
                    at: result.at,
                })
            } else {
                None
            };
            started = true;
            user = false;
            reply = None;
            result.started = at;
            result.state = State::Started;
            result.turn_id = Some(id.into());
            result.native_turns = turns.len();
            result.at = at;
            continue;
        }
        // Merely resuming in app-server can append this event before a prompt.
        if event == "thread_settings_applied" {
            if !marked
                || p["thread_id"] != sid
                || p["thread_settings"]["cwd"].as_str() != result.cwd.to_str()
            {
                return None;
            }
            continue;
        }
        let id = result.turn_id.as_deref()?;
        if !started
            || (!p["turn_id"].is_null() && p["turn_id"] != id)
            || event == "thread_rolled_back"
            || (kind == "turn_context"
                && (p["turn_id"] != id || p["cwd"].as_str() != result.cwd.to_str()))
        {
            return None;
        }
        let expected = request.filter(|req| req.id == id);
        if kind == "turn_context" {
            if let Some(ExpectedEnd::Reply { model, .. }) = expected.map(|req| req.end) {
                if p["model"] != model {
                    return None;
                }
                model_seen = true;
            }
        }
        match event {
            "user_message" => {
                let text = p["message"].as_str()?;
                if expected.is_some_and(|req| user || text != req.message) {
                    return None;
                }
                user = !text.trim().is_empty();
                reply = None;
            }
            "agent_message" if user => {
                reply = (p["phase"].is_null() || p["phase"] == "final_answer")
                    .then(|| p["message"].as_str().map(str::to_owned))
                    .flatten();
            }
            "turn_aborted" | "task_complete" => {
                if !user || p["turn_id"] != id {
                    return None;
                }
                started = false;
                result.at = at;
                result.state = if event == "turn_aborted" {
                    if p["reason"] != "interrupted" {
                        return None;
                    }
                    State::Interrupted
                } else if p["error"].is_object() {
                    State::Failed
                } else {
                    let last = p["last_agent_message"].as_str()?;
                    if !p["error"].is_null()
                        || last.trim().is_empty()
                        || Some(last) != reply.as_deref()
                    {
                        return None;
                    }
                    State::Replied
                };
            }
            _ => {}
        }
    }
    if let Some(req) = request {
        if result.turn_id.as_deref() != Some(req.id) {
            return None;
        }
        match (req.end, result.state) {
            (ExpectedEnd::Interrupted, State::Interrupted) => {}
            (ExpectedEnd::Reply { answer, .. }, State::Replied)
                if model_seen && reply.as_deref() == Some(answer) => {}
            _ => return None,
        }
    }
    (marked && !inside_import && (!started || user)).then_some(result)
}
