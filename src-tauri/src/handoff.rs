use crate::discovery::{uuid, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
#[cfg(target_os = "macos")]
use std::{
    io::Write,
    process::{Command, Stdio},
};

const MAX_TRACKED: usize = 50;
const STATUS_WINDOW: usize = 500;
const TOKEN_LENGTH: usize = 32;
const MARKER_LENGTH: usize = "[UAC:]".len() + TOKEN_LENGTH;

#[derive(Deserialize)]
pub struct HandoffItem {
    pub target: String,
    pub token: String,
}

#[derive(Debug, Serialize)]
pub struct HandoffStatus {
    pub token: String,
    pub posted: Option<i64>,
    pub replied: Option<i64>,
}

fn valid_token(token: &str) -> bool {
    token.len() == TOKEN_LENGTH
        && token
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn marker(token: &str) -> String {
    format!("[UAC:{token}]")
}

// Use the same projection for discovery and the final read-only preflight.
// The JSON tuple preserves field boundaries and NULLs. Only its digest leaves Rust.
pub(crate) fn route_sql(db: &Connection) -> (&'static str, String) {
    let detached = if db
        .prepare("SELECT branch_detached FROM workspaces LIMIT 0")
        .is_ok()
    {
        "w.branch_detached"
    } else {
        "0"
    };
    (detached, route_projection(detached))
}

// Callers that already read the schema in their own transaction pass the
// detached expression directly, so the revision matches route_sql exactly.
pub(crate) fn route_projection(detached: &str) -> String {
    format!(
        "json_array('uac-route-v1',s.id,s.agent_type,s.claude_session_id,s.model,
         s.created_by_session_id,w.id,w.project_id,w.workspace_path,w.branch,
         CASE WHEN {detached} THEN 1 ELSE 0 END)"
    )
}

pub(crate) fn route_revision(row: &rusqlite::Row<'_>, column: usize) -> rusqlite::Result<String> {
    let route: String = row.get(column)?;
    Ok(crate::agent_files::digest(route.as_bytes()))
}

pub(crate) const OPEN_CHAT: &str = "FROM sessions s JOIN workspaces w ON w.id=s.workspace_id
         WHERE s.id=?1 AND s.closed_at IS NULL AND coalesce(s.is_hidden,0)=0
         AND w.state='ready' AND w.hosting_server_url IS NULL AND w.workspace_path IS NOT NULL";

fn open_workspace(db: &Connection, cid: &str) -> rusqlite::Result<Option<String>> {
    db.prepare_cached(&format!("SELECT w.id {OPEN_CHAT}"))?
        .query_row([cid], |row| row.get::<_, String>(0))
        .optional()
}

fn chat_url(workspace: &str, cid: &str) -> Result<String, String> {
    if !uuid(workspace) {
        return Err("Invalid workspace ID.".into());
    }
    Ok(format!(
        "conductor://workspace?id={workspace}&session={cid}"
    ))
}

impl Engine {
    pub(crate) fn chat_id(&self, key: &str) -> Option<&str> {
        self.sessions
            .get(key)
            .filter(|cid| uuid(cid))
            .map(String::as_str)
    }

    /// Resolve from the Conductor primary key, never a log id, window title, or active tab.
    pub fn destination(&self, key: &str) -> Result<String, String> {
        let cid = self.chat_id(key).ok_or("Select a local Conductor chat.")?;
        let db = self.db().map_err(|_| "Unable to verify this chat.")?;
        let wid = open_workspace(&db, cid)
            .ok()
            .flatten()
            .ok_or("This chat is closed or the workspace is unavailable. Refresh the list.")?;
        chat_url(&wid, cid)
    }

    pub fn prepare_handoff_destination(
        &self,
        source: &str,
        target: &str,
        text: &str,
        token: &str,
        source_revision: &str,
        target_revision: &str,
    ) -> Result<String, String> {
        if !valid_token(token) {
            return Err("Invalid handoff tracking marker.".into());
        }
        let suffix = marker(token);
        let body = text
            .trim_end_matches(['\r', '\n', ' ', '\t'])
            .strip_suffix(&suffix)
            .ok_or("The draft is missing its tracking marker.")?;
        if body.trim().is_empty() || body.contains('\0') {
            return Err("Add a plain text task before continuing.".into());
        }
        // A pasted draft from an earlier handoff cannot carry two receipts.
        if body.as_bytes().windows(MARKER_LENGTH).any(|part| {
            part[..5].eq_ignore_ascii_case(b"[UAC:")
                && part[MARKER_LENGTH - 1] == b']'
                && part[5..MARKER_LENGTH - 1].iter().all(u8::is_ascii_hexdigit)
        }) {
            return Err("Remove the tracking line from the previous handoff first.".into());
        }
        let (Some(source), Some(target)) = (self.chat_id(source), self.chat_id(target)) else {
            return Err("Both handoff chats must be open in Conductor.".into());
        };
        if source == target {
            return Err("Choose two different Conductor chats.".into());
        }
        // Compare the preview's revisions, never a newer scan's values. Both
        // identities and any existing receipt must come from one WAL snapshot.
        let error = "Unable to verify the handoff chats. Refresh and review the draft.";
        let mut connection = self.db().map_err(|_| error)?;
        let db = connection.transaction().map_err(|_| error)?;
        let (_, route) = route_sql(&db);
        let mut query = db
            .prepare(&format!("SELECT w.id,{route} {OPEN_CHAT}"))
            .map_err(|_| error)?;
        let mut verify = |cid: &str, expected: &str, side: &str| {
            let (workspace, revision) = query
                .query_row([cid], |row| {
                    Ok((row.get::<_, String>(0)?, route_revision(row, 1)?))
                })
                .map_err(|_| format!("The {side} chat closed or its workspace is unavailable. Refresh and review the draft."))?;
            if !uuid(&workspace) || revision != expected {
                return Err(format!(
                    "The {side} chat or workspace changed. Refresh and review the draft."
                ));
            }
            Ok(workspace)
        };
        verify(source, source_revision, "source")?;
        let workspace = verify(target, target_revision, "target")?;

        // Older databases may lack an event log. If present, a failed lookup
        // must not silently allow a possible duplicate.
        let has_events: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='session_events')",
                [],
                |row| row.get(0),
            )
            .map_err(|_| error)?;
        if has_events {
            let evidence = read_target_status(&db, target, &[suffix])
                .map_err(|_| "Unable to check for an earlier handoff. Review the target chat.")?;
            if !evidence.is_empty() {
                return Err("This handoff was already posted in the target chat. Check its receipt before continuing.".into());
            }
        }
        chat_url(&workspace, target)
    }

    pub fn handoff_status(&self, items: Vec<HandoffItem>) -> Result<Vec<HandoffStatus>, String> {
        if items.len() > MAX_TRACKED {
            return Err("Track at most 50 handoffs per request.".into());
        }
        let mut results = Vec::with_capacity(items.len());
        let mut targets: HashMap<&str, Vec<usize>> = HashMap::new();
        for item in items.into_iter().filter(|item| valid_token(&item.token)) {
            if let Some(cid) = self.chat_id(&item.target) {
                targets.entry(cid).or_default().push(results.len());
            }
            results.push(HandoffStatus {
                token: item.token,
                posted: None,
                replied: None,
            });
        }
        if targets.is_empty() {
            return Ok(results);
        }
        let db = self.db().map_err(|_| "Unable to check handoff evidence.")?;
        for (cid, indices) in targets {
            let workspace =
                open_workspace(&db, cid).map_err(|_| "Unable to check handoff evidence.")?;
            if !workspace.is_some_and(|workspace| uuid(&workspace)) {
                continue;
            }
            let markers: Vec<_> = indices
                .iter()
                .map(|&index| marker(&results[index].token))
                .collect();
            let evidence = read_target_status(&db, cid, &markers)
                .map_err(|_| "Unable to check handoff evidence.")?;
            for (index, marker) in indices.into_iter().zip(markers) {
                if let Some(&(posted, replied)) = evidence.get(&marker) {
                    results[index].posted = posted;
                    results[index].replied = replied;
                }
            }
        }
        Ok(results)
    }
}

type Evidence = (Option<i64>, Option<i64>);

// Search an indexed window for all requested markers for one target. The query returns marker keys and timestamps.
const STATUS_SQL: &str = "
    WITH recent AS (
        SELECT session_index, received_at, CASE WHEN json_valid(content) THEN content END AS v
        FROM session_events
        WHERE session_id=?1 AND event_type='userMessage' AND reverted_at IS NULL
        ORDER BY session_index DESC LIMIT ?4
    ), marked AS (
        SELECT session_index, received_at, json_extract(v, '$.turnId') AS turn_id,
               substr(rtrim(json_extract(v, '$.message'), char(13, 10, 32, 9)), -?3) AS marker
        FROM recent
        WHERE json_extract(v, '$.type')='userMessage'
          AND json_type(v, '$.message')='text'
          AND coalesce(json_type(v, '$.senderSessionId'), 'null')='null'
          AND coalesce(json_type(v, '$.senderApiKeyName'), 'null')='null'
          AND coalesce(json_type(v, '$.senderSource'), 'null')='null'
          AND coalesce(json_type(v, '$.inboxHandoff'), 'null')='null'
          AND coalesce(json_type(v, '$.continuation'), 'null')='null'
          AND json_extract(v, '$.isMeta') IS NOT 1
          AND json_extract(v, '$.isCompactSummary') IS NOT 1
    ), posted AS (
        SELECT *, row_number() OVER (PARTITION BY marker ORDER BY session_index) AS n
        FROM marked WHERE marker IN (SELECT value FROM json_each(?2))
    )
    SELECT p.marker, CAST(ROUND(unixepoch(p.received_at, 'subsec') * 1000) AS INTEGER),
           (
             SELECT CAST(ROUND(unixepoch(a.received_at, 'subsec') * 1000) AS INTEGER)
             FROM (
                 SELECT session_index, received_at,
                        CASE WHEN json_valid(content) THEN content END AS v
                 FROM session_events
                 WHERE session_id=?1 AND event_type='agent' AND reverted_at IS NULL
                   AND session_index > p.session_index
                   AND session_index <= coalesce((
                       SELECT u.session_index - 1 FROM session_events u
                       WHERE u.session_id=?1 AND u.event_type='userMessage'
                         AND u.reverted_at IS NULL AND u.session_index > p.session_index
                       ORDER BY u.session_index LIMIT 1
                   ), 9223372036854775807)
                 ORDER BY session_index LIMIT ?4
             ) AS a
             WHERE typeof(p.turn_id)='text' AND length(p.turn_id)>0
               AND json_extract(a.v, '$.turnId')=p.turn_id
               AND unixepoch(a.received_at, 'subsec') >= unixepoch(p.received_at, 'subsec')
               AND json_extract(a.v, '$.type')='agent'
               AND coalesce(json_type(a.v, '$.rawPayload.parent_tool_use_id'), 'null')='null'
               AND json_extract(a.v, '$.rawPayload.isMeta') IS NOT 1
               AND json_extract(a.v, '$.rawPayload.isCompactSummary') IS NOT 1
               AND ((
                   json_extract(a.v, '$.rawPayload.type')='assistant'
                   AND json_extract(a.v, '$.rawPayload.message.role')='assistant'
                   AND EXISTS (
                       SELECT 1 FROM json_each(a.v, '$.rawPayload.message.content') b
                       WHERE CASE WHEN b.type='object' THEN
                           json_extract(b.value, '$.type')='text'
                           AND length(trim(json_extract(b.value, '$.text'))) > 0 END
                   )
               ) OR (
                   json_extract(a.v, '$.rawPayload.event.type')='item.completed'
                   AND json_extract(a.v, '$.rawPayload.event.item.type')='agent_message'
                   AND length(trim(json_extract(a.v, '$.rawPayload.event.item.text'))) > 0
               ))
             ORDER BY a.session_index LIMIT 1
           )
    FROM posted p WHERE p.n=1";

fn read_target_status(
    db: &Connection,
    cid: &str,
    markers: &[String],
) -> rusqlite::Result<HashMap<String, Evidence>> {
    let markers = serde_json::to_string(markers)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    let mut statement = db.prepare_cached(STATUS_SQL)?;
    let rows = statement.query_map(params![cid, markers, MARKER_LENGTH, STATUS_WINDOW], |row| {
        Ok((row.get(0)?, (row.get(1)?, row.get(2)?)))
    })?;
    rows.collect()
}

#[derive(Debug, Serialize)]
pub struct Prepared {
    pub opened: bool,
}

#[cfg(any(target_os = "macos", test))]
fn copy_then_open(
    text: &str,
    copy: impl FnOnce(&str) -> Result<(), String>,
    open: impl FnOnce() -> bool,
) -> Result<Prepared, String> {
    if text.len() > 128 * 1024 {
        return Err("The draft exceeds 128 KB. Shorten it and try again.".into());
    }
    if !text.trim().is_empty() {
        copy(text)?;
    }
    // A launch failure cannot undo a successful copy. Tracked handoffs
    // need the copy receipt even when the target must be opened manually.
    Ok(Prepared { opened: open() })
}

#[cfg(target_os = "macos")]
fn copy_draft(text: &str) -> Result<(), String> {
    let mut copy = Command::new("/usr/bin/pbcopy")
        .env("LC_CTYPE", "UTF-8")
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|_| "The clipboard is unavailable.")?;
    let written = copy
        .stdin
        .take()
        .ok_or("The clipboard is unavailable.")?
        .write_all(text.as_bytes());
    let result = copy
        .wait()
        .map_err(|_| "Could not copy to the clipboard.")?;
    if !result.success() || written.is_err() {
        return Err("Could not copy to the clipboard.".into());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn copy_and_open(destination: &str, text: &str) -> Result<Prepared, String> {
    copy_then_open(text, copy_draft, || {
        // Do not auto-type or issue Return. An accepted URL does not prove which UI tab is focused.
        Command::new("/usr/bin/open")
            .args(["-b", "com.conductor.app", destination])
            .status()
            .is_ok_and(|s| s.success())
    })
}

pub fn open_chat(destination: &str, text: &str) -> Result<String, String> {
    let draft = !text.trim().is_empty();
    if !copy_and_open(destination, text)?.opened {
        return Err(if draft {
            "Draft copied. Could not open Conductor."
        } else {
            "Could not open Conductor. Check that it is installed."
        }
        .into());
    }
    Ok(if draft {
        "Draft copied. Verify the chat in Conductor and paste with ⌘V before sending."
    } else {
        "Requested the original chat. Verify the selected tab in Conductor."
    }
    .into())
}

#[cfg(not(target_os = "macos"))]
pub fn copy_and_open(_destination: &str, _text: &str) -> Result<Prepared, String> {
    Err("Opening a Conductor chat or copying its draft is available on macOS only.".into())
}

#[test]
fn handoff_copy_and_launch_are_distinct_outcomes() {
    let mut copied = String::new();
    let receipt = copy_then_open(
        "Synthetic draft",
        |text| {
            copied.push_str(text);
            Ok(())
        },
        || false,
    )
    .unwrap();
    assert_eq!(copied, "Synthetic draft");
    assert_eq!(
        serde_json::to_value(receipt).unwrap(),
        serde_json::json!({"opened": false})
    );
    let failure = copy_then_open(
        "Synthetic draft",
        |_| Err("Copy failed".into()),
        || panic!("Opened after a failed copy"),
    );
    assert_eq!(failure.unwrap_err(), "Copy failed");
    let no_draft = copy_then_open(
        "",
        |_| panic!("Overwrote clipboard without a draft"),
        || true,
    )
    .unwrap();
    assert!(no_draft.opened);
    assert!(copy_then_open(
        &"x".repeat(128 * 1024 + 1),
        |_| panic!("Copied oversized draft"),
        || panic!("Opened oversized draft")
    )
    .is_err());
}
