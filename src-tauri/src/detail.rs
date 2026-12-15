pub(crate) mod handoff;
mod summaries;
pub(crate) mod tokens;
use crate::{discovery::Engine, extensions::identifier};
use rusqlite::params;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
};

const FILE_WINDOW: u64 = 2 * 1024 * 1024;
const DB_ROWS: usize = 160;
const DB_MAX_ROW: usize = 128 * 1024;
const PAGE_EVENTS: usize = 60;
const RECORD_EVENTS: usize = 24;
const MAX_TEXT: usize = 6_000;
// Keep SQLite cursors distinct from file offsets and exactly representable in JavaScript.
const DATABASE_CURSOR: u64 = 1 << 52;

#[derive(Debug, Serialize)]
pub struct Activity {
    pub kind: &'static str,
    pub at: i64,
    pub text: String,
    // Local display only. Existing brief, quote and routing consumers continue to
    // use the bounded excerpt. Never expand a tool payload or a user message.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<String>,
    #[serde(rename = "codexPhase", skip_serializing_if = "Option::is_none")]
    pub codex_phase: Option<&'static str>,
    pub name: String,
    pub error: bool,
    // Evidence for local projection only. A tool named "File Change" is
    // insufficient evidence that a write actually succeeded.
    #[serde(skip)]
    pub(crate) written: Vec<String>,
    #[serde(skip)]
    pub(crate) cwd: Option<String>,
    // Only assign this while decoding a structured call. A transcript line,
    // copied command or tool result cannot establish an extension reference.
    #[serde(skip)]
    extension: Option<Usage>,
}

#[derive(Clone, Debug, Eq, Hash, PartialEq, Serialize)]
pub(crate) struct Usage {
    pub(crate) kind: &'static str,
    pub(crate) name: String,
}

fn named(kind: &'static str, name: &str) -> Option<Usage> {
    identifier(name).then(|| Usage {
        kind,
        name: name.into(),
    })
}

fn mcp_call(name: &str) -> Option<Usage> {
    let (server, tool) = name.strip_prefix("mcp__")?.split_once("__")?;
    // More delimiters would make the boundary between server and tool ambiguous.
    if tool.contains("__") || !identifier(tool) {
        return None;
    }
    named("mcp", server)
}

pub(crate) fn usage(events: &[Activity]) -> Vec<Usage> {
    let mut seen = HashSet::new();
    events
        .iter()
        .filter_map(|event| event.extension.as_ref())
        .filter(|entry| seen.insert(*entry))
        .cloned()
        .collect()
}

/// Read a consistent snapshot of the indexed Conductor chat across provider
/// changes. A linked provider log can contain reverted history, so do not use
/// it as a fallback. A call is evidence of an attempt, including a failed one.
pub(crate) fn recent_usage(engine: &Engine, id: &str) -> Result<(Vec<Usage>, bool), String> {
    let session = engine
        .sessions
        .get(id)
        .filter(|cid| !cid.is_empty() && id.strip_prefix("s:") == Some(cid.as_str()))
        .ok_or("This source chat is no longer indexed.")?;
    let read = || -> rusqlite::Result<_> {
        let mut db = engine.db()?;
        let tx = db.transaction()?;
        let mut before = None;
        let mut calls = Vec::new();
        for _ in 0..3 {
            let page = Engine::query_database_detail(&tx, session, before, false)?;
            calls.extend(
                page.events
                    .into_iter()
                    .rev()
                    .filter(|e| e.extension.is_some()),
            );
            before = page.before.map(|cursor| (cursor - DATABASE_CURSOR) as i64);
            if before.is_none() {
                break;
            }
        }
        Ok((usage(&calls), before.is_some()))
    };
    read().map_err(|_| "Could not check the source chat's tool calls.".into())
}

#[derive(Debug, Serialize)]
pub struct Detail {
    pub events: Vec<Activity>,
    pub before: Option<u64>,
    pub source: &'static str,
    pub output: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meter: Option<tokens::Meter>,
    pub warning: Option<&'static str>,
}

#[derive(Default)]
struct Page {
    tokens: tokens::Counter,
    batches: Vec<Vec<Activity>>,
    event_count: usize,
    thinking_count: usize,
    total_output: Option<u64>,
    claude_usage: HashMap<String, u64>,
    separate_output: Option<u64>,
}

impl Page {
    fn full(&self) -> bool {
        self.event_count >= PAGE_EVENTS || self.thinking_count >= PAGE_EVENTS * 2
    }

    fn push(&mut self, mut batch: Vec<Activity>, summary: Option<Activity>) -> bool {
        batch.truncate(RECORD_EVENTS);
        self.event_count += batch.len();
        // Preserve the normal message window even for turns with many summaries.
        if let Some(summary) = summary {
            self.thinking_count += 1;
            batch.insert(0, summary);
        }
        if !batch.is_empty() {
            self.batches.push(batch);
        }
        self.full()
    }

    fn claude_usage(&mut self, value: &Value) {
        self.tokens.claude(value);
        let message = &value["message"];
        let Some(output) = message["usage"]["output_tokens"].as_u64() else {
            return;
        };
        if let Some(id) = value["requestId"].as_str().or(message["id"].as_str()) {
            let entry = self.claude_usage.entry(id.to_owned()).or_default();
            *entry = (*entry).max(output);
        } else {
            self.add_output(output);
        }
    }

    fn add_output(&mut self, output: u64) {
        self.separate_output = Some(self.separate_output.unwrap_or(0).saturating_add(output));
    }

    fn finish(self, before: Option<u64>, source: &'static str) -> Detail {
        let output = self.total_output.or_else(|| {
            if self.claude_usage.is_empty() {
                self.separate_output
            } else {
                Some(
                    self.claude_usage
                        .into_values()
                        .fold(self.separate_output.unwrap_or(0), u64::saturating_add),
                )
            }
        });
        let warning = if self.batches.is_empty() && before.is_some() {
            Some("This page has no displayable activity. Earlier records may be available.")
        } else {
            None
        };
        Detail {
            meter: self.tokens.finish(output),
            events: self.batches.into_iter().rev().flatten().collect(),
            before,
            source,
            output,
            warning,
        }
    }
}

#[derive(Default)]
pub(crate) struct ArtifactActivity {
    pub recent: Vec<Activity>,
    pub pages: Vec<Activity>,
    pub workspace: Option<String>,
}

impl Engine {
    pub fn detail(&self, id: &str, before: Option<u64>) -> Result<Detail, String> {
        self.detail_view(id, before, false)
    }

    fn detail_view(
        &self,
        id: &str,
        before: Option<u64>,
        inspector: bool,
    ) -> Result<Detail, String> {
        let file = self.files.get(id);
        let session = self.sessions.get(id);
        if file.is_none() && session.is_none() {
            return Err("This node is no longer in the current index.".into());
        }
        if let Some(cursor) = before.filter(|cursor| *cursor >= DATABASE_CURSOR) {
            let session = session.ok_or("This node has no Conductor records.")?;
            let index = cursor - DATABASE_CURSOR;
            if index >= DATABASE_CURSOR {
                return Err("The record position is invalid.".into());
            }
            return self.database_detail(session, Some(index as i64), inspector);
        }
        if let Some(path) = file {
            if id.starts_with("l:vscode:") {
                return crate::vscode::detail(&self.home, id, path, before);
            }
            let format = if let Some(sid) = id.strip_prefix("l:copilot:") {
                if !crate::copilot::validate(&self.home, id, path) {
                    return Err("Copilot CLI source changed. Refresh sessions.".into());
                }
                LogFormat::Copilot(sid)
            } else if id.starts_with("l:antigravity:") {
                if !crate::antigravity::validate(&self.home, id, path) {
                    return Err("Antigravity source changed. Refresh sessions.".into());
                }
                LogFormat::Antigravity
            } else if let Some(sid) = id.strip_prefix("l:muse:") {
                if !crate::muse::validate(&self.home, id, path) {
                    return Err("Muse source changed. Refresh sessions.".into());
                }
                LogFormat::Muse(sid)
            } else {
                LogFormat::Standard(self.rollout_id(path))
            };
            if let Ok(detail) = read_log(path, before, format, inspector) {
                return Ok(detail);
            }
        }
        if before.is_none() {
            if let Some(session) = session {
                return self.database_detail(session, None, inspector);
            }
        }
        Err("Could not read local records for this node.".into())
    }

    // A Conductor transcript can alternate between providers. Reading the
    // host's bounded activity window preserves reverted-event handling and
    // the workspace identity even when the current provider log is shorter.
    pub(crate) fn artifact_activity(&self, id: &str, focus: bool) -> Option<ArtifactActivity> {
        let fallback = || {
            self.detail(id, None).ok().map(|detail| ArtifactActivity {
                recent: detail.events,
                ..Default::default()
            })
        };
        let Some(session) = self.sessions.get(id) else {
            return fallback();
        };
        let read = || -> rusqlite::Result<ArtifactActivity> {
            let mut db = self.db()?;
            let tx = db.transaction()?;
            let cwd: String = tx.query_row(
                "SELECT w.workspace_path FROM sessions s JOIN workspaces w ON s.workspace_id=w.id
                 WHERE s.id=?1 AND w.hosting_server_url IS NULL AND w.workspace_path IS NOT NULL",
                [session],
                |row| row.get(0),
            )?;
            let mut stmt = tx.prepare(
                "SELECT received_at, CASE WHEN length(CAST(content AS BLOB)) <= ?2 THEN CAST(content AS TEXT) END
                 FROM session_events WHERE session_id = ?1 AND event_type='agent' AND reverted_at IS NULL
                 ORDER BY session_index DESC LIMIT ?3"
            )?;
            // Only the selected Conductor session gets a deeper HTML pass.
            // Keep the ordinary window and the exact same evidence decoder.
            let limit = if focus { 4096 } else { DB_ROWS };
            let mut rows = stmt.query(params![session, DB_MAX_ROW, limit])?;
            let mut page = Page::default();
            let mut result = ArtifactActivity {
                workspace: (cwd.len() <= 4096).then_some(cwd),
                ..Default::default()
            };
            let mut bytes = 0;
            for index in 0..limit {
                let recent = index < DB_ROWS && result.recent.len() < PAGE_EVENTS;
                if !recent && (!focus || result.pages.len() >= 120) {
                    break;
                }
                let Some(row) = rows.next()? else { break };
                let Some(raw) = row.get::<_, Option<String>>(1)? else {
                    continue;
                };
                bytes += raw.len();
                if !recent && bytes > 24 * 1024 * 1024 {
                    break;
                }
                if !recent && !raw.to_ascii_lowercase().contains(".htm") {
                    continue;
                }
                let Ok(value) = serde_json::from_str::<Value>(&raw) else {
                    continue;
                };
                let at = received_time(row, 0)?;
                for event in conductor_events(&value, at, &mut page).into_iter().rev() {
                    if event.kind == "assistant" || !event.written.is_empty() {
                        if recent {
                            result.recent.push(event);
                        } else if result.pages.len() < 120 {
                            result.pages.push(event);
                        }
                    }
                }
            }
            result.recent.reverse();
            Ok(result)
        };
        read().ok().or_else(fallback)
    }

    fn database_detail(
        &self,
        session: &str,
        before: Option<i64>,
        inspector: bool,
    ) -> Result<Detail, String> {
        self.db()
            .and_then(|db| Self::query_database_detail(&db, session, before, inspector))
            .map_err(|_| "Could not read this Conductor session.".into())
    }

    fn query_database_detail(
        connection: &rusqlite::Connection,
        session: &str,
        before: Option<i64>,
        inspector: bool,
    ) -> rusqlite::Result<Detail> {
        let mut statement = connection.prepare(
            "SELECT session_index, received_at,
                CASE WHEN length(CAST(content AS BLOB)) <= ?3 THEN CAST(content AS TEXT) END
             FROM session_events
             WHERE session_id = ?1 AND reverted_at IS NULL AND session_index < ?2
             ORDER BY session_index DESC LIMIT ?4",
        )?;
        let mut rows = statement.query(params![
            session,
            before.unwrap_or(DATABASE_CURSOR as i64),
            FILE_WINDOW,
            DB_ROWS + 1
        ])?;
        let mut page = Page::default();
        let mut last_index = None;
        let mut next = None;
        let mut seen = 0;
        let mut bytes = 0;
        let mut skipped = false;
        while let Some(row) = rows.next()? {
            let index = row.get::<_, u64>(0)?;
            if seen >= DB_ROWS || page.full() {
                next = last_index.map(|index| DATABASE_CURSOR + index);
                break;
            }
            let content = row.get::<_, Option<String>>(2)?;
            // Bound the page as well as each row, so many long answers cannot
            // multiply the IPC payload. The deferred row starts the next page.
            if let Some(raw) = &content {
                bytes += raw.len();
                if bytes > FILE_WINDOW as usize {
                    next = last_index.map(|index| DATABASE_CURSOR + index);
                    break;
                }
            } else {
                skipped = true;
            }
            if let Some(value) = content.and_then(|text| serde_json::from_str::<Value>(&text).ok())
            {
                let at = received_time(row, 1)?;
                let events = conductor_events(&value, at, &mut page);
                let summary = if inspector {
                    summaries::conductor(&value, at)
                } else {
                    None
                };
                page.push(events, summary);
            }
            last_index = Some(index);
            seen += 1;
        }
        let mut detail = page.finish(next, "conductor");
        if skipped {
            detail.warning = Some("A record was unavailable or over 2 MiB. Check the original chat for missing content.");
        }
        Ok(detail)
    }
}

enum LogFormat<'a> {
    Standard(Option<&'a str>),
    Antigravity,
    Muse(&'a str),
    Copilot(&'a str),
}

#[cfg(test)]
fn file_detail(path: &Path, before: Option<u64>) -> io::Result<Detail> {
    read_log(path, before, LogFormat::Standard(None), false)
}

// Logs are paged newest first. A relative patch stays unresolved until the
// preceding context is found on this same page. A missing or unreadable
// boundary must never let another turn supply its directory.
#[derive(Default)]
struct PatchContext {
    batches: Vec<usize>,
    turn: Option<String>,
}

impl PatchContext {
    fn observe(&mut self, row: &Value, offset: u64, sid: Option<&str>, page: &mut Page) {
        let kind = row["type"].as_str();
        let payload = &row["payload"];
        let turn = payload["turn_id"]
            .as_str()
            .filter(|id| !id.is_empty() && id.len() <= 256);
        if kind == Some("session_meta") {
            let id = payload["id"].as_str().filter(|id| !id.is_empty());
            if offset != 0 || id.is_none() || (sid.is_some() && id != sid) {
                // Unexpected session boundaries invalidate even newer contexts.
                for event in page
                    .batches
                    .iter_mut()
                    .flatten()
                    .filter(|e| !e.written.is_empty())
                {
                    event.cwd = None;
                }
                *self = Self::default();
                return;
            }
        }
        if !payload["turn_id"].is_null()
            && (turn.is_none() || self.turn.as_deref().is_some_and(|id| Some(id) != turn))
        {
            *self = Self::default();
            if turn.is_none() {
                return;
            }
        }
        match kind {
            Some("turn_context" | "session_meta") => {
                if self.turn.is_none()
                    || (kind == Some("turn_context") && self.turn.as_deref() == turn)
                {
                    if let Some(cwd) = payload["cwd"].as_str().filter(|s| {
                        s.len() <= 4096
                            && Path::new(s).is_absolute()
                            && !s.chars().any(char::is_control)
                    }) {
                        for &index in &self.batches {
                            page.batches[index][0].cwd = Some(cwd.to_owned());
                        }
                    }
                }
            }
            Some("response_item" | "event_msg")
                if payload["type"].is_string()
                    && !matches!(
                        payload["type"].as_str(),
                        Some(
                            "task_started"
                                | "task_complete"
                                | "turn_started"
                                | "turn_complete"
                                | "turn_aborted"
                                | "thread_rolled_back"
                        )
                    ) =>
            {
                if !self.batches.is_empty() && self.turn.is_none() {
                    self.turn = turn.map(str::to_owned);
                }
                return;
            }
            _ => {}
        }
        *self = Self::default();
    }
}

pub(crate) fn open_log(path: &Path) -> io::Result<fs::File> {
    if !fs::symlink_metadata(path)?.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "not a regular file",
        ));
    }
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
        options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    options.open(path)
}

fn read_log(
    path: &Path,
    before: Option<u64>,
    format: LogFormat<'_>,
    inspector: bool,
) -> io::Result<Detail> {
    let mut file = if let LogFormat::Copilot(sid) = format {
        let mut file = crate::text_io::open_read(path).map_err(io::Error::other)?;
        if !crate::copilot::validate_file(&mut file, sid) {
            return Err(io::Error::other("Copilot CLI session changed."));
        }
        file
    } else {
        open_log(path)?
    };
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.len() >= DATABASE_CURSOR {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid log file",
        ));
    }
    let side_of = if let LogFormat::Standard(Some(sid)) = format {
        crate::discovery::checked_rollout(&file, sid)?
    } else {
        None
    };
    let end = before.unwrap_or(metadata.len()).min(metadata.len());
    let start = end.saturating_sub(FILE_WINDOW);
    let read_start = start.saturating_sub(1);
    file.seek(SeekFrom::Start(read_start))?;
    let mut buffer = Vec::new();
    file.take(end - read_start).read_to_end(&mut buffer)?;
    let mut source = match format {
        LogFormat::Antigravity => "antigravity",
        LogFormat::Muse(_) => "muse",
        LogFormat::Copilot(_) => "copilot",
        LogFormat::Standard(_)
            if path
                .file_name()
                .is_some_and(|name| name.to_string_lossy().starts_with("rollout-")) =>
        {
            "codex"
        }
        LogFormat::Standard(_) => "claude",
    };
    let (body, first) = if start == 0 {
        (buffer.as_slice(), 0)
    } else if buffer.first() == Some(&b'\n') {
        (&buffer[1..], start)
    } else if let Some(split) = buffer.iter().position(|byte| *byte == b'\n') {
        (&buffer[split + 1..], read_start + split as u64 + 1)
    } else {
        (&[][..], end)
    };

    let mut page = Page::default();
    let mut patches = PatchContext::default();
    let mut offset = first + body.len() as u64;
    // With no complete line in this window, step into the preceding window.
    let mut next = (start > 0).then_some(if first == end { start } else { first });
    for line in body.rsplit(|byte| *byte == b'\n') {
        offset -= line.len() as u64;
        if let Ok(value) = serde_json::from_slice::<Value>(line) {
            let at = value["timestamp"]
                .as_str()
                .map(parse_timestamp)
                .unwrap_or(0);
            let events = match format {
                LogFormat::Antigravity => {
                    if let Some(output) = crate::antigravity::output_tokens(&value) {
                        page.add_output(output);
                    }
                    crate::antigravity::events(&value)
                }
                LogFormat::Muse(sid) => crate::muse::events(&value, sid),
                LogFormat::Copilot(sid) => crate::copilot::events(&value, sid),
                LogFormat::Standard(_) => match value["type"].as_str() {
                    Some("response_item" | "event_msg" | "session_meta" | "turn_context") => {
                        source = "codex";
                        if side_of
                            .as_deref()
                            .is_some_and(|id| side_boundary(&value, id))
                        {
                            Vec::new()
                        } else {
                            codex_events(&value, at, &mut page)
                        }
                    }
                    _ => {
                        if value["type"] == "assistant" {
                            page.claude_usage(&value);
                        }
                        claude_events(&value, at, true)
                    }
                },
            };
            if let LogFormat::Standard(sid) = format {
                if value["type"] == "event_msg"
                    && events.first().is_some_and(|e| !e.written.is_empty())
                {
                    patches.batches.push(page.batches.len());
                }
                patches.observe(&value, offset, sid, &mut page);
            }
            let summary = if inspector && matches!(format, LogFormat::Standard(_)) {
                summaries::local(&value, at)
            } else {
                None
            };
            if page.push(events, summary) {
                next = (offset > 0).then_some(offset);
                break;
            }
        } else {
            patches = PatchContext::default();
        }
        if offset > first {
            offset -= 1;
        }
    }
    let mut detail = page.finish(next, source);
    if first == end && start > 0 && body.is_empty() {
        detail.warning = Some(
            "A record crosses the 2 MiB read window. Check the original chat for missing content.",
        );
    }
    Ok(detail)
}

fn received_time(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<i64> {
    Ok(match row.get_ref(index)? {
        rusqlite::types::ValueRef::Integer(value) => value,
        rusqlite::types::ValueRef::Text(value) => {
            std::str::from_utf8(value).map(parse_timestamp).unwrap_or(0)
        }
        _ => 0,
    })
}

fn parse_timestamp(timestamp: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(timestamp)
        .map(|value| value.timestamp_millis())
        .or_else(|_| {
            chrono::NaiveDateTime::parse_from_str(timestamp, "%Y-%m-%d %H:%M:%S%.f")
                .map(|value| value.and_utc().timestamp_millis())
        })
        .unwrap_or(0)
}

pub(crate) fn activity(
    kind: &'static str,
    at: i64,
    text: &str,
    name: &str,
    error: bool,
) -> Activity {
    let truncate = |value: &str, max| {
        let mut chars = value.chars();
        let mut text = chars.by_ref().take(max).collect::<String>();
        if chars.next().is_some() {
            text.push('…');
        }
        text
    };
    Activity {
        kind,
        at,
        report: (kind == "assistant" && text.chars().nth(MAX_TEXT).is_some())
            .then(|| text.to_owned()),
        text: truncate(text, MAX_TEXT),
        codex_phase: None,
        name: truncate(name, 160),
        error,
        written: Vec::new(),
        cwd: None,
        extension: None,
    }
}

fn displayed_text(value: &Value) -> String {
    if let Some(text) = value.as_str() {
        return text.chars().take(MAX_TEXT + 1).collect();
    }
    if value.is_null() {
        return String::new();
    }
    value.to_string()
}

fn tool_result(value: &Value) -> String {
    if let Some(blocks) = value.as_array() {
        return blocks
            .iter()
            .filter_map(|block| block["text"].as_str().or(block.as_str()))
            .flat_map(|text| text.chars().chain(std::iter::once('\n')))
            .take(MAX_TEXT + 1)
            .collect::<String>()
            .trim_end()
            .to_owned();
    }
    displayed_text(value)
}

fn claude_events(value: &Value, at: i64, include_user_text: bool) -> Vec<Activity> {
    let mut events = claude_content(value, at, include_user_text);
    // Conductor stores the Claude SDK envelope in snake_case. The local
    // transcript uses camelCase. Both keep filePath and structuredPatch.
    let result = value
        .get("toolUseResult")
        .unwrap_or(&value["tool_use_result"]);
    let changed = matches!(result["type"].as_str(), Some("create" | "update"))
        || result["structuredPatch"]
            .as_array()
            .is_some_and(|parts| !parts.is_empty());
    if value["type"] == "user"
        && changed
        && result["error"].is_null()
        && result["is_error"] != true
        && result["success"] != false
    {
        if let (Some(path), [event]) = (result["filePath"].as_str(), events.as_mut_slice()) {
            if event.kind == "result" && !event.error && path.len() <= 4096 {
                event.written.push(path.into());
            }
        }
    }
    if let Some(cwd) = value["cwd"].as_str().filter(|s| s.len() <= 4096) {
        for event in &mut events {
            if event.kind == "assistant" || !event.written.is_empty() {
                event.cwd = Some(cwd.to_owned());
            }
        }
    }
    events
}

fn claude_content(value: &Value, at: i64, include_user_text: bool) -> Vec<Activity> {
    if value["isMeta"] == true || value["isCompactSummary"] == true {
        return Vec::new();
    }
    let (kind, include_text) = match value["type"].as_str() {
        Some("assistant") => ("assistant", true),
        Some("user") => ("user", include_user_text),
        _ => return Vec::new(),
    };
    let message = &value["message"]["content"];
    if let Some(text) = message.as_str() {
        return include_text
            .then(|| activity(kind, at, text, "", false))
            .into_iter()
            .collect();
    }
    message
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|block| match block["type"].as_str() {
            Some("text") if include_text => block["text"]
                .as_str()
                .filter(|text| !text.trim().is_empty())
                .map(|text| activity(kind, at, text, "", false)),
            Some("tool_use") => {
                let name = block["name"].as_str().unwrap_or("Tool");
                let mut call = activity("tool", at, &displayed_text(&block["input"]), name, false);
                if kind == "assistant"
                    && value["message"]["role"]
                        .as_str()
                        .is_none_or(|role| role == "assistant")
                {
                    call.extension = match name {
                        "Skill" => block["input"]["skill"]
                            .as_str()
                            .and_then(|s| named("skill", s)),
                        _ => mcp_call(name),
                    };
                }
                Some(call)
            }
            Some("tool_result") => Some(activity(
                "result",
                at,
                &tool_result(&block["content"]),
                block["name"].as_str().unwrap_or(""),
                block["is_error"] == true,
            )),
            _ => None,
        })
        .take(RECORD_EVENTS)
        .collect()
}

// Only filter the injected envelope in an attached rollout. A user quoting
// the same words, or an ordinary fork, must keep their original message.
fn side_boundary(row: &Value, parent: &str) -> bool {
    let p = &row["payload"];
    if row["type"] != "response_item"
        || p["type"] != "message"
        || p["role"] != "user"
        || !p["content"]
            .as_array()
            .is_some_and(|parts| parts.len() == 1)
        || p["internal_chat_message_metadata_passthrough"]["content_item_kinds"][0] != "unknown"
    {
        return false;
    }
    let Some(text) = p["content"][0]["text"].as_str() else {
        return false;
    };
    text.starts_with("Side conversation boundary.\n\nEverything before this boundary")
        && text
            .lines()
            .find_map(|line| line.strip_prefix("Parent chat: "))
            .and_then(|s| serde_json::from_str::<Value>(s).ok())
            .is_some_and(|v| v["threadId"] == parent)
}

fn codex_events(value: &Value, at: i64, page: &mut Page) -> Vec<Activity> {
    let payload = &value["payload"];
    match value["type"].as_str() {
        Some("response_item") => codex_response(payload, at),
        Some("event_msg") if payload["type"] == "patch_apply_end" && payload["success"] == true => {
            let mut event = activity("result", at, "Patch applied", "File Change", false);
            if let Some(changes) = payload["changes"].as_object() {
                for (path, change) in changes.iter().take(RECORD_EVENTS) {
                    if matches!(change["type"].as_str(), Some("add" | "update")) {
                        let path = change["move_path"].as_str().unwrap_or(path);
                        if path.len() <= 4096 {
                            event.written.push(path.to_owned())
                        }
                    }
                }
            }
            if event.written.is_empty() {
                Vec::new()
            } else {
                vec![event]
            }
        }
        // Codex mirrors user/agent text in event_msg. Use the response_item copy.
        Some("event_msg") if payload["type"] == "token_count" => {
            page.tokens.codex(&payload["info"]["total_token_usage"]);
            if page.total_output.is_none() {
                page.total_output = payload["info"]["total_token_usage"]["output_tokens"].as_u64();
            }
            Vec::new()
        }
        _ => Vec::new(),
    }
}

fn codex_response(payload: &Value, at: i64) -> Vec<Activity> {
    let name = payload["name"].as_str().unwrap_or("");
    let event = match payload["type"].as_str() {
        Some("message") => {
            let kind = match payload["role"].as_str() {
                Some("user") => "user",
                Some("assistant") => "assistant",
                _ => return Vec::new(),
            };
            return payload["content"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|part| {
                    matches!(
                        part["type"].as_str(),
                        Some("input_text" | "output_text" | "text")
                    )
                })
                .filter_map(|part| part["text"].as_str())
                .filter(|text| {
                    let text = text.trim_start();
                    !text.is_empty()
                        && !(kind == "user"
                            && (text.starts_with("<environment_context>")
                                || text.starts_with("<user_instructions>")
                                || text.starts_with("# AGENTS.md instructions for ")))
                })
                .take(RECORD_EVENTS)
                .map(|text| {
                    let mut row = activity(kind, at, text, "", false);
                    // Only the enclosing assistant record can identify progress.
                    // Preserve the original text and role for Activity and audit.
                    row.codex_phase = match (kind, payload["phase"].as_str()) {
                        ("assistant", Some("commentary")) => Some("commentary"),
                        ("assistant", Some("final_answer")) => Some("final_answer"),
                        _ => None,
                    };
                    row
                })
                .collect();
        }
        Some("function_call" | "custom_tool_call") => {
            let mut call = activity(
                "tool",
                at,
                &displayed_text(payload.get("arguments").unwrap_or(&payload["input"])),
                name,
                false,
            );
            call.extension = match payload["namespace"].as_str() {
                None | Some("" | "functions") => mcp_call(name),
                Some(namespace) if identifier(name) => namespace
                    .strip_prefix("mcp__")
                    .filter(|server| !server.contains("__"))
                    .and_then(|server| named("mcp", server)),
                _ => None,
            };
            Some(call)
        }
        Some("function_call_output" | "custom_tool_call_output") => {
            let output = &payload["output"];
            Some(activity(
                "result",
                at,
                &tool_result(output),
                name,
                payload["is_error"] == true
                    || output["is_error"] == true
                    || output["success"] == false,
            ))
        }
        _ => None,
    };
    event.into_iter().collect()
}

fn conductor_events(content: &Value, at: i64, page: &mut Page) -> Vec<Activity> {
    match content["type"].as_str() {
        Some("userMessage") => content["message"]
            .as_str()
            .filter(|text| !text.trim().is_empty())
            .map(|text| activity("user", at, text, "", false))
            .into_iter()
            .collect(),
        Some("agent") => {
            let raw = &content["rawPayload"];
            if let Some(event) = raw.get("event") {
                return match event["type"].as_str() {
                    Some("item.completed") => codex_sdk_item(&event["item"], at),
                    Some("turn.completed") => {
                        page.tokens.turn(&event["usage"]);
                        if let Some(output) = event["usage"]["output_tokens"].as_u64() {
                            page.add_output(output);
                        }
                        Vec::new()
                    }
                    _ => Vec::new(),
                };
            }
            if raw["type"] == "assistant" {
                page.claude_usage(raw);
            }
            // Conductor persists the user message separately.
            claude_events(raw, at, false)
        }
        _ => Vec::new(),
    }
}

fn codex_sdk_item(item: &Value, at: i64) -> Vec<Activity> {
    let failed = item["status"] == "failed"
        || item["exit_code"].as_i64().is_some_and(|code| code != 0)
        || !item["error"].is_null();
    match item["type"].as_str() {
        Some("agent_message") => item["text"]
            .as_str()
            .filter(|text| !text.trim().is_empty())
            .map(|text| {
                let mut row = activity("assistant", at, text, "", failed);
                row.codex_phase = match item["phase"].as_str() {
                    Some("commentary") => Some("commentary"),
                    Some("final_answer") => Some("final_answer"),
                    _ => None,
                };
                row
            })
            .into_iter()
            .collect(),
        Some("command_execution") => vec![
            activity(
                "tool",
                at,
                item["command"].as_str().unwrap_or(""),
                "Shell",
                false,
            ),
            activity(
                "result",
                at,
                item["aggregated_output"].as_str().unwrap_or(""),
                "Shell",
                failed,
            ),
        ],
        Some("mcp_tool_call" | "collab_tool_call") => {
            let name = item["tool"].as_str().unwrap_or("Tool");
            let mut call = activity("tool", at, &displayed_text(&item["arguments"]), name, false);
            if item["type"] == "mcp_tool_call" && item["tool"].as_str().is_some_and(identifier) {
                call.extension = item["server"].as_str().and_then(|s| named("mcp", s));
            }
            vec![
                call,
                activity(
                    "result",
                    at,
                    &displayed_text(item.get("result").unwrap_or(&item["error"])),
                    name,
                    failed,
                ),
            ]
        }
        Some("web_search") => vec![activity(
            "tool",
            at,
            item["query"].as_str().unwrap_or(""),
            "Web Search",
            false,
        )],
        Some("file_change") => {
            let mut event = activity(
                "result",
                at,
                &displayed_text(&item["changes"]),
                "File Change",
                failed,
            );
            if !failed && item["status"] == "completed" {
                for change in item["changes"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .take(RECORD_EVENTS)
                {
                    if matches!(change["kind"].as_str(), Some("add" | "update")) {
                        if let Some(path) = change["path"].as_str().filter(|s| s.len() <= 4096) {
                            event.written.push(path.to_owned());
                        }
                    }
                }
            }
            vec![event]
        }
        Some("error") => vec![activity(
            "system",
            at,
            item["message"].as_str().unwrap_or(""),
            "",
            true,
        )],
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{
        io::Write,
        path::PathBuf,
        sync::atomic::{AtomicUsize, Ordering},
    };

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "agent-canvas-detail-{}-{}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn log(&self, name: &str, rows: impl IntoIterator<Item = Value>) -> fs::File {
            let mut file = fs::File::create(self.0.join(name)).unwrap();
            for row in rows {
                writeln!(file, "{row}").unwrap();
            }
            file
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn parses_claude_blocks_and_deduplicates_request_usage() {
        let fixture = Fixture::new();
        let mut log = fixture.log(
            "claude.jsonl",
            [
                json!({"type":"user","timestamp":"2026-01-01T00:00:00Z","message":{"content":"Hello"}}),
                json!({"type":"assistant","requestId":"a","message":{"usage":{"output_tokens":3},"content":[{"type":"thinking","thinking":"private"},{"type":"text","text":"Checking"}]}}),
                json!({"type":"assistant","requestId":"a","message":{"usage":{"output_tokens":6},"content":[{"type":"tool_use","name":"Read","input":{"path":"sample.txt"}}]}}),
                json!({"type":"user","message":{"content":[{"type":"tool_result","is_error":true,"content":[{"type":"text","text":"Missing"}]}]}}),
            ],
        );
        log.write_all(b"{\"type\":\"assi").unwrap();
        let detail = file_detail(&fixture.0.join("claude.jsonl"), None).unwrap();
        assert_eq!(detail.source, "claude");
        assert_eq!(detail.output, Some(6));
        assert_eq!(detail.before, None);
        assert_eq!(
            detail
                .events
                .iter()
                .map(|event| event.kind)
                .collect::<Vec<_>>(),
            ["user", "assistant", "tool", "result"]
        );
        assert_eq!(detail.events[0].at, 1_767_225_600_000);
        assert_eq!(detail.events[2].name, "Read");
        assert_eq!(detail.events[3].text, "Missing");
        assert!(detail.events[3].error);
    }

    #[test]
    fn codex_progress_requires_the_assistant_phase_and_preserves_the_text() {
        for (role, phase, expected) in [
            ("assistant", "commentary", Some("commentary")),
            ("assistant", "final_answer", Some("final_answer")),
            ("assistant", "unknown", None),
            ("user", "commentary", None),
        ] {
            let text = r#"::browser-complete{title="Checked the sample"}"#;
            let value = json!({"type":"response_item","payload":{"type":"message",
                "role":role,"phase":phase,"content":[{"type":"text","text":text}]}});
            let event = codex_response(&value["payload"], 1).pop().unwrap();
            assert_eq!(event.kind, role);
            assert_eq!(event.text, text);
            let wire = serde_json::to_value(&event).unwrap();
            assert_eq!(wire.get("codexPhase").and_then(Value::as_str), expected);
        }
    }

    #[test]
    fn completed_sdk_progress_stays_distinct_from_the_final_reply() {
        for phase in ["commentary", "final_answer"] {
            let item = json!({"type":"agent_message","phase":phase,"text":"Display text"});
            let rows = codex_sdk_item(&item, 1);
            assert_eq!(rows[0].codex_phase, Some(phase));
        }
    }

    #[test]
    fn only_inspector_reads_summaries_without_displacing_messages_or_tools() {
        let fixture = Fixture::new();
        let path = fixture.0.join("rollout-steps.jsonl");
        let mut rows = vec![
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Review"}]}}),
        ];
        for _ in 0..65 {
            rows.push(json!({"type":"response_item","payload":{"type":"reasoning","summary":[{"type":"summary_text","text":"Review progress"}]}}));
        }
        rows.push(json!({"type":"response_item","payload":{"type":"function_call","name":"inspect","arguments":"{}"}}));
        rows.push(json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done"}]}}));
        std::fs::write(
            &path,
            rows.iter()
                .map(Value::to_string)
                .collect::<Vec<_>>()
                .join("\n"),
        )
        .unwrap();
        let ordinary = file_detail(&path, None).unwrap();
        let inspector = read_log(&path, None, LogFormat::Standard(None), true).unwrap();
        assert_eq!(inspector.before, None);
        assert_eq!(inspector.events.len(), 68);
        assert_eq!(inspector.events[0].kind, "user");
        assert_eq!(inspector.events[1].text, "Review progress");
        assert_eq!(inspector.events[66].kind, "tool");
        assert_eq!(inspector.events[67].text, "Done");
        assert_eq!(ordinary.events.len(), 3);
        assert!(!serde_json::to_string(&ordinary)
            .unwrap()
            .contains("Review progress"));
    }

    #[test]
    fn parses_codex_messages_tools_and_latest_cumulative_output() {
        let fixture = Fixture::new();
        fixture.log(
            "rollout-test.jsonl",
            [
                json!({"type":"event_msg","payload":{"type":"user_message","message":"Hello"}}),
                json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Hello"}]}}),
                json!({"type":"response_item","payload":{"type":"reasoning","summary":[{"text":"private"}]}}),
                json!({"type":"response_item","payload":{"type":"function_call","name":"check","arguments":"{}"}}),
                json!({"type":"response_item","payload":{"type":"function_call_output","output":"Done"}}),
                json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Ready"}]}}),
                json!({"type":"event_msg","payload":{"type":"agent_message","message":"Ready"}}),
                json!({"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"output_tokens":42}}}}),
                json!({"type":"event_msg","payload":{"type":"token_count","info":null}}),
            ],
        );
        let detail = file_detail(&fixture.0.join("rollout-test.jsonl"), None).unwrap();
        assert_eq!(detail.output, Some(42));
        assert_eq!(detail.source, "codex");
        assert_eq!(
            detail
                .events
                .iter()
                .map(|event| event.text.as_str())
                .collect::<Vec<_>>(),
            ["Hello", "{}", "Done", "Ready"]
        );
    }

    #[test]
    fn codex_relative_patches_use_their_own_turn_and_stay_private() {
        let fixture = Fixture::new();
        let root = if cfg!(windows) {
            "C:/fixture"
        } else {
            "/fixture"
        };
        let context = |turn: &str| {
            json!({"type":"turn_context","payload":{
            "turn_id":turn,"cwd":format!("{root}/{turn}")}})
        };
        let patch = |turn: &str| {
            json!({"type":"event_msg","payload":{
            "type":"patch_apply_end","turn_id":turn,"success":true,
            "changes":{"src/main.rs":{"type":"update"}}}})
        };
        fixture.log("rollout-test.jsonl", [
            json!({"type":"session_meta","payload":{"id":"fixture","cwd":root}}),
            json!({"type":"event_msg","payload":{"type":"patch_apply_end","success":true,
                "changes":{"src/init.ts":{"type":"add"}}}}),
            context("first"),
            json!({"type":"response_item","payload":{"type":"function_call_output","output":"cwd=/wrong"}}),
            patch("first"),
            patch("first"),
            json!({"type":"event_msg","payload":{"type":"task_complete","turn_id":"first"}}),
            json!({"type":"event_msg","payload":{"type":"task_started","turn_id":"second"}}),
            context("second"),
            patch("second"),
        ]);
        let mut engine = Engine::default();
        engine
            .files
            .insert("l:fixture".into(), fixture.0.join("rollout-test.jsonl"));
        let detail = engine.detail("l:fixture", None).unwrap();
        assert!(!serde_json::to_string(&detail).unwrap().contains(root));
        assert_eq!(
            detail
                .events
                .iter()
                .filter_map(|e| e.cwd.clone())
                .collect::<Vec<_>>(),
            [
                root.to_owned(),
                format!("{root}/first"),
                format!("{root}/first"),
                format!("{root}/second")
            ]
        );
        let owners = crate::artifact_sources::sources(&engine, vec!["l:fixture".into()]).unwrap();
        let paths = owners[0]
            .items
            .iter()
            .map(|i| i.address.clone())
            .collect::<Vec<_>>();
        assert_eq!(
            paths,
            [
                format!("{root}/second/src/main.rs"),
                format!("{root}/first/src/main.rs"),
                format!("{root}/src/init.ts")
            ]
        );
    }

    #[test]
    fn codex_patch_context_never_crosses_missing_turns_or_page_boundaries() {
        let fixture = Fixture::new();
        let path = fixture.0.join("rollout-test.jsonl");
        let root = if cfg!(windows) {
            "C:/fixture"
        } else {
            "/fixture"
        };
        let context = json!({"type":"turn_context","payload":{"turn_id":"one","cwd":root}});
        let patch = json!({"type":"event_msg","payload":{"type":"patch_apply_end",
            "success":true,"changes":{"src/main.rs":{"type":"add"}}}});
        let unresolved = || {
            let detail = file_detail(&path, None).unwrap();
            let event = detail.events.last().unwrap();
            assert_eq!(event.written, ["src/main.rs"]);
            assert!(event.cwd.is_none());
        };
        for boundary in [
            json!({"type":"event_msg","payload":{"type":"task_started"}}),
            json!({"type":"event_msg","payload":{"type":"turn_aborted"}}),
            json!({"type":"turn_context","payload":{"cwd":"relative"}}),
            json!({"type":"turn_context","payload":{}}),
            json!({"type":"session_meta","payload":{"id":"other","cwd":root}}),
        ] {
            fixture.log(
                "rollout-test.jsonl",
                [context.clone(), boundary, patch.clone()],
            );
            unresolved();
        }
        let mut foreign = patch.clone();
        foreign["payload"]["turn_id"] = json!("other");
        fixture.log("rollout-test.jsonl", [context.clone(), foreign]);
        unresolved();
        let mut file = fixture.log("rollout-test.jsonl", [context.clone()]);
        writeln!(file, "{{bad json\n{patch}").unwrap();
        unresolved();
        let mut file = fixture.log("rollout-test.jsonl", [context]);
        file.write_all(&vec![b'x'; FILE_WINDOW as usize]).unwrap();
        writeln!(file, "\n{patch}").unwrap();
        unresolved();
    }

    #[test]
    fn pages_by_bytes_without_overlap_and_handles_an_oversized_line() {
        let fixture = Fixture::new();
        let path = fixture.0.join("claude.jsonl");
        let row = |n| json!({"type":"user","message":{"content": format!("Message {n}")}});
        fixture.log("claude.jsonl", (0..130).map(row));
        let newest = file_detail(&path, None).unwrap();
        let older = file_detail(&path, newest.before).unwrap();
        let oldest = file_detail(&path, older.before).unwrap();
        assert_eq!(newest.events[0].text, "Message 70");
        assert_eq!(older.events[0].text, "Message 10");
        assert_eq!(oldest.events[0].text, "Message 0");
        assert_eq!(oldest.events.last().unwrap().text, "Message 9");
        assert_eq!(oldest.before, None);

        let mut log = fixture.log("claude.jsonl", [row(0)]);
        log.write_all(&vec![b'x'; FILE_WINDOW as usize + 512])
            .unwrap();
        writeln!(log).unwrap();
        let newest = file_detail(&path, None).unwrap();
        assert!(newest.events.is_empty());
        let older = file_detail(&path, newest.before).unwrap();
        assert_eq!(older.events[0].text, "Message 0");
        assert_eq!(older.before, None);
    }

    #[test]
    fn empty_logs_are_valid() {
        let fixture = Fixture::new();
        fixture.log("claude.jsonl", []);
        let detail = file_detail(&fixture.0.join("claude.jsonl"), None).unwrap();
        assert!(detail.events.is_empty());
        assert_eq!(detail.before, None);
    }

    #[test]
    fn projects_exact_tool_references_without_modifying_display_events() {
        let fixture = Fixture::new();
        fixture.log("claude.jsonl", [
            json!({"type":"assistant","message":{"content":[
                {"type":"tool_use","name":"Skill","input":{"skill":"notes","args":"private arguments"}},
                {"type":"tool_use","name":"mcp__notes__list","input":{"token":"private"}},
                {"type":"tool_use","name":"mcp__notes__read","input":{"path":"/private"}}
            ]}}),
            json!({"type":"user","message":{"content":[
                {"type":"tool_use","name":"Skill","input":{"skill":"forged"}},
                {"type":"tool_result","name":"mcp__result__write","content":"mcp__echo__tool"}
            ]}}),
            json!({"type":"assistant","message":{"role":"user","content":[
                {"type":"tool_use","name":"Skill","input":{"skill":"wrong-role"}}
            ]}}),
            json!({"type":"assistant","message":{"content":[
                {"type":"text","text":"mcp__text__write"},
                {"type":"tool_use","name":"Shell","input":{"command":"mcp__shell__read"}},
                {"type":"tool_use","name":"Skill","input":{"skill":"plugin:other"}},
                {"type":"tool_use","name":"Skill","input":{"skill":"../private"}},
                {"type":"tool_use","name":"Skill","input":{"skill":"ghp_fixture"}},
                {"type":"tool_use","name":"mcp__bad__extra__tool","input":{}},
                {"type":"tool_use","name":"mcp__sk-private__tool","input":{}},
                {"type":"tool_use","name":"mcp__empty__","input":{}}
            ]}})
        ]);
        let events = file_detail(&fixture.0.join("claude.jsonl"), None)
            .unwrap()
            .events;
        assert_eq!(
            serde_json::to_value(usage(&events)).unwrap(),
            json!([
                {"kind":"skill","name":"notes"}, {"kind":"mcp","name":"notes"}
            ])
        );
        let display = serde_json::to_value(&events[0]).unwrap();
        assert!(display.get("extension").is_none());
        assert!(display["text"]
            .as_str()
            .unwrap()
            .contains("private arguments"));
        fixture.log("rollout-codex.jsonl", [
            json!({"type":"response_item","payload":{"type":"function_call","name":"mcp__docs__search","arguments":"{}"}}),
            json!({"type":"response_item","payload":{"type":"function_call","namespace":"mcp__repo","name":"list","arguments":"{}"}}),
            json!({"type":"response_item","payload":{"type":"function_call","namespace":"other","name":"mcp__forged__tool","arguments":"{}"}}),
            json!({"type":"response_item","payload":{"type":"function_call_output","name":"mcp__ignored__result","output":"secret"}}),
            json!({"type":"response_item","payload":{"type":"custom_tool_call","name":"shell","input":"mcp__ignored__tool"}}),
        ]);
        let events = file_detail(&fixture.0.join("rollout-codex.jsonl"), None)
            .unwrap()
            .events;
        assert_eq!(
            serde_json::to_value(usage(&events)).unwrap(),
            json!([
                {"kind":"mcp","name":"docs"}, {"kind":"mcp","name":"repo"}
            ])
        );
    }

    #[test]
    fn usage_reaches_three_conductor_pages_without_reviving_reverted_or_unindexed_calls() {
        let fixture = Fixture::new();
        let mut engine = Engine::default();
        engine.home = fixture.0.clone();
        engine.sessions.insert("s:fixture".into(), "fixture".into());
        let skill = |name: &str| {
            json!({"type":"assistant","message":{"content":[
                {"type":"tool_use","name":"Skill","input":{"skill":name,"args":"private"}}
            ]}})
        };
        fixture.log("provider.jsonl", [skill("from-provider-log")]);
        engine
            .files
            .insert("s:fixture".into(), fixture.0.join("provider.jsonl"));
        assert!(recent_usage(&engine, "s:fixture").is_err());
        let dir = fixture
            .0
            .join("Library/Application Support/com.conductor.app");
        fs::create_dir_all(&dir).unwrap();
        let mut db = rusqlite::Connection::open(dir.join("conductor.db")).unwrap();
        db.execute_batch("CREATE TABLE session_events (
            session_id TEXT, session_index INTEGER, received_at INTEGER, content TEXT, reverted_at TEXT
        );").unwrap();
        assert_eq!(recent_usage(&engine, "s:fixture").unwrap(), (vec![], false));
        let tx = db.transaction().unwrap();
        let sdk = |kind: &str| {
            json!({"event":{"type":"item.completed","item":{
                "type":kind,"server":"planner","tool":"list","arguments":{"token":"private"},
                "status":"failed","error":"private"
            }}})
        };
        // Each SDK item expands to two display events, all other rows to one.
        for index in 0..=180 {
            let raw = match index {
                0 => skill("too-old"),
                10 => skill("deep"),
                90 => skill("middle"),
                175 => skill("reverted"),
                176 => skill("other-chat"),
                177 => sdk("collab_tool_call"),
                178 => sdk("mcp_tool_call"),
                179 => skill("middle"),
                _ => json!({"type":"assistant","message":{"content":"ordinary text"}}),
            };
            let content = json!({"type":"agent","rawPayload":raw});
            tx.execute(
                "INSERT INTO session_events VALUES (?1,?2,0,?3,?4)",
                params![
                    if index == 176 { "other" } else { "fixture" },
                    index,
                    content.to_string(),
                    (index == 175).then_some("undone")
                ],
            )
            .unwrap();
        }
        tx.commit().unwrap();
        assert!(recent_usage(&engine, "s:other").is_err());
        let (references, earlier) = recent_usage(&engine, "s:fixture").unwrap();
        assert!(earlier);
        assert_eq!(
            serde_json::to_value(references).unwrap(),
            json!([
                {"kind":"skill","name":"middle"}, {"kind":"mcp","name":"planner"},
                {"kind":"skill","name":"deep"}
            ])
        );
        db.execute("DELETE FROM session_events WHERE session_index < 10", [])
            .unwrap();
        assert!(!recent_usage(&engine, "s:fixture").unwrap().1);
    }

    #[test]
    fn reports_keep_the_last_line_without_enlarging_excerpts_or_tool_results() {
        let body = format!("{}\nEnd of report ✅", "反馈".repeat(4200));
        let fixture = Fixture::new();
        fixture.log("child.jsonl", [
            json!({"type":"assistant","message":{"content":[{"type":"text","text":body}]}}),
            json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":body}]}}),
        ]);
        let page = file_detail(&fixture.0.join("child.jsonl"), None).unwrap();
        assert_eq!(page.events.len(), 2);
        for item in page.events {
            assert_eq!(item.report.as_deref(), Some(body.as_str()));
            assert_eq!(item.text.chars().count(), MAX_TEXT + 1);
            assert!(item.text.ends_with('…'));
        }
        for kind in ["tool", "result", "user", "system"] {
            assert!(activity(kind, 0, &body, "", false).report.is_none());
        }
    }

    #[test]
    fn long_conductor_reports_page_without_silently_dropping_the_tail() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE session_events (session_id TEXT, session_index INTEGER,
            received_at INTEGER, content TEXT, reverted_at TEXT);",
        )
        .unwrap();
        let body = format!("{}END", "a".repeat(1_100_000));
        for index in 1..=2 {
            let raw = json!({"type":"assistant","message":{"content":body}});
            let message = json!({"type":"agent","rawPayload":raw});
            db.execute(
                "INSERT INTO session_events VALUES ('s', ?1, ?1, ?2, NULL)",
                params![index, message.to_string()],
            )
            .unwrap();
        }
        let page = Engine::query_database_detail(&db, "s", None, false).unwrap();
        assert_eq!(page.events.len(), 1);
        assert_eq!(page.events[0].report.as_deref(), Some(body.as_str()));
        let older = Engine::query_database_detail(
            &db,
            "s",
            Some((page.before.unwrap() - DATABASE_CURSOR) as i64),
            false,
        )
        .unwrap();
        assert_eq!(older.events[0].report.as_deref(), Some(body.as_str()));
        assert!(older.before.is_none());
    }

    #[test]
    fn reads_only_indexed_non_reverted_database_events() {
        let fixture = Fixture::new();
        let mut engine = Engine::default();
        engine.home = fixture.0.clone();
        engine.sessions.insert("s:fixture".into(), "fixture".into());
        engine
            .files
            .insert("s:fixture".into(), fixture.0.join("missing"));
        let dir = engine
            .home
            .join("Library/Application Support/com.conductor.app");
        fs::create_dir_all(&dir).unwrap();
        let connection = rusqlite::Connection::open(dir.join("conductor.db")).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE session_events (
                session_id TEXT, session_index INTEGER, received_at TEXT,
                content TEXT, reverted_at TEXT
            );",
            )
            .unwrap();
        for index in 0..64 {
            let row = json!({"type":"userMessage","message":index.to_string()}).to_string();
            connection.execute(
                "INSERT INTO session_events VALUES ('fixture',?1,'2026-01-01T00:00:00Z',?2,NULL)",
                params![index, row],
            ).unwrap();
        }
        let raw = json!({"type":"agent","rawPayload":{"event":{"type":"item.completed",
            "item":{"type":"command_execution","command":"test","aggregated_output":"failed","exit_code":1}}}});
        connection
            .execute(
                "INSERT INTO session_events VALUES
             ('fixture',64,'2026-01-01T00:00:00Z',?1,NULL),
             ('fixture',65,'2026-01-01T00:00:00Z',?1,'reverted'),
             ('other',66,'2026-01-01T00:00:00Z',?1,NULL)",
                [raw.to_string()],
            )
            .unwrap();
        let summary = json!({"type":"agent","rawPayload":{"event":{"type":"item.completed",
            "item":{"type":"reasoning","text":"Local summary only"}}}});
        connection
            .execute(
                "INSERT INTO session_events VALUES
            ('fixture',67,'2026-01-01T00:00:00Z',?1,NULL),
            ('fixture',68,'2026-01-01T00:00:00Z',?1,'reverted'),
            ('other',69,'2026-01-01T00:00:00Z',?1,NULL)",
                [summary.to_string()],
            )
            .unwrap();
        let view = handoff::page(&engine, "s:fixture", None, false, true).unwrap();
        assert_eq!(
            serde_json::to_string(&view)
                .unwrap()
                .matches("Local summary only")
                .count(),
            1
        );
        let review = handoff::page(&engine, "s:fixture", None, true, true).unwrap();
        assert!(!serde_json::to_string(&review)
            .unwrap()
            .contains("Local summary only"));
        let newest = engine.detail("s:fixture", None).unwrap();
        assert_eq!(newest.source, "conductor");
        assert_eq!(newest.events.len(), PAGE_EVENTS);
        assert_eq!(newest.events[0].text, "6");
        assert!(newest.events.last().unwrap().error);
        let older = engine.detail("s:fixture", newest.before).unwrap();
        assert_eq!(older.events.len(), 6);
        assert_eq!(older.events.last().unwrap().text, "5");
        assert_eq!(older.before, None);
        assert!(engine.detail("other", None).is_err());
    }
}
