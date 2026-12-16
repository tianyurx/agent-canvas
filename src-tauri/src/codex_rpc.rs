pub(crate) mod resume;
use crate::discovery::uuid;
use crate::runtime_auth::identity::Signals;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_LINE: usize = 256 * 1024;
const MAX_OUTPUT: usize = 2 * 1024 * 1024;
const MAX_FRAMES: usize = 512;
const MAX_EARLY_COMPLETIONS: usize = 8;
const COMPLETED: &str = "externalAgentConfig/import/completed";
const UNCONFIRMED: &str =
    "Codex did not confirm the import. Check Codex history before trying again.";
const INVALID_REPLY: &str = "Codex returned an unexpected import response. Check Codex history.";
const NO_NEW_SESSION: &str = "Codex imported no new session. It may already be imported or unsupported. Check Codex history.";
const ROUTING_UNAVAILABLE: &str = "Could not read the Codex model catalog.";
const RATE_LIMIT_REQUEST: i64 = 1_000;

struct AppServer(Child);

impl AppServer {
    fn start(cmd: &mut Command) -> Result<Self, String> {
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map(Self)
            .map_err(|_| "Could not start the Codex app server.".into())
    }

    fn take_pipes(&mut self) -> Option<(ChildStdin, ChildStdout)> {
        Some((self.0.stdin.take()?, self.0.stdout.take()?))
    }
}

impl Drop for AppServer {
    fn drop(&mut self) {
        // After closing stdin, let a healthy server finish its local writes and exit normally.
        for _ in 0..20 {
            if matches!(self.0.try_wait(), Ok(Some(_))) {
                return;
            }
            thread::sleep(Duration::from_millis(25));
        }
        // The server has its own group so a helper inheriting the pipes cannot hold them open.
        #[cfg(unix)]
        {
            extern "C" {
                fn kill(
                    pid: std::os::raw::c_int,
                    signal: std::os::raw::c_int,
                ) -> std::os::raw::c_int;
            }
            if let Ok(pid) = i32::try_from(self.0.id()) {
                // SAFETY: The group was created for this unreaped child at spawn.
                unsafe { kill(-pid, 9) };
            }
        }
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

pub(crate) fn import(
    cmd: &mut Command,
    source: &Path,
    workspace: &Path,
    home: &Path,
    verify: impl FnOnce() -> Result<(), String> + Send + 'static,
) -> Result<String, String> {
    let path = |path: &Path| {
        path.to_str()
            .map(str::to_owned)
            .ok_or("Codex import requires UTF-8 paths.")
    };
    let (source, workspace, home) = (path(source)?, path(workspace)?, path(home)?);
    let deadline = Instant::now() + TIMEOUT;
    let mut server = AppServer::start(cmd)?;
    let (input, output) = server.take_pipes().ok_or(UNCONFIRMED)?;
    let (send, receive) = mpsc::sync_channel(1);
    thread::Builder::new()
        .name("codex-import-rpc".into())
        .spawn(move || {
            let result = exchange(
                input,
                BufReader::new(output),
                &source,
                &workspace,
                &home,
                || {
                    verify()?;
                    (Instant::now() < deadline)
                        .then_some(())
                        .ok_or_else(|| UNCONFIRMED.to_owned())
                },
            );
            let _ = send.send(result);
        })
        .map_err(|_| "Could not start the Codex import.")?;
    receive
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|_| UNCONFIRMED.to_owned())?
}

#[derive(Debug, Serialize)]
pub(crate) struct RoutingInfo {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) identity: Option<String>,
    #[serde(skip)]
    pub(crate) signals: Option<Signals>,
    #[serde(skip)]
    pub(crate) chatgpt: bool,
    models: Vec<RoutingModel>,
    windows: Vec<RoutingWindow>,
}

#[derive(Debug, Serialize)]
struct RoutingModel {
    id: String,
    efforts: Vec<String>,
    default: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RoutingWindow {
    used_percent: u32,
    duration_mins: Option<u64>,
    resets_at: Option<u64>,
}

impl RoutingInfo {
    pub(crate) fn check_turn(
        &self,
        model: &str,
        effort: &str,
        now: u64,
    ) -> Result<(), &'static str> {
        if self
            .windows
            .iter()
            .any(|w| w.resets_at.is_some_and(|at| at <= now))
        {
            return Err("Codex usage data is stale. Refresh Accounts & usage before sending.");
        }
        if self.windows.iter().any(|w| w.used_percent >= 100) {
            return Err("A Codex usage window is at 100%. Check Accounts & usage before sending.");
        }
        let matches = |m: &RoutingModel| {
            if model.is_empty() {
                m.default
            } else {
                m.id == model
            }
        };
        if !self.models.iter().any(matches) {
            return Err("Codex could not verify the selected model. Choose an available model in Accounts & usage.");
        }
        if !effort.is_empty()
            && !self
                .models
                .iter()
                .any(|m| matches(m) && m.efforts.iter().any(|item| item == effort))
        {
            return Err("Codex did not list the selected reasoning effort for this model. Check Accounts & usage.");
        }
        Ok(())
    }
    #[cfg(test)]
    fn supports_turn(&self, model: &str, effort: &str, now: u64) -> bool {
        self.check_turn(model, effort, now).is_ok()
    }
}

pub(crate) fn routing_info(cmd: &mut Command) -> Result<RoutingInfo, String> {
    routing_info_for_home(cmd, None)
}

pub(crate) fn routing_info_for_home(
    cmd: &mut Command,
    home: Option<std::path::PathBuf>,
) -> Result<RoutingInfo, String> {
    let deadline = Instant::now() + TIMEOUT;
    let mut server = AppServer::start(cmd)?;
    let (mut input, output) = server.take_pipes().ok_or(ROUTING_UNAVAILABLE)?;
    let (tx, rx) = mpsc::sync_channel(1);
    thread::Builder::new()
        .name("codex-routing-rpc".into())
        .spawn(move || {
            let mut frames = Frames::new(BufReader::new(output));
            let _ = tx.send(read_snapshot(&mut input, &mut frames, home.as_deref()));
        })
        .map_err(|_| ROUTING_UNAVAILABLE)?;
    rx.recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|_| ROUTING_UNAVAILABLE)?
        .map_err(|_| ROUTING_UNAVAILABLE.to_owned())
}

// Read through the same app-server connection on both sides of the model
// catalog and limits. Never combine one user's model list with another's quota.
fn read_account(
    input: &mut impl Write,
    frames: &mut Frames<impl BufRead>,
    id: i64,
) -> Result<Option<Option<Signals>>, String> {
    write_frame(
        input,
        json!({"id":id,"method":"account/read","params":{"refreshToken":false}}),
    )?;
    crate::runtime_auth::identity::codex_signals(&frames.response(id)?)
        .map_err(|_| ROUTING_UNAVAILABLE.to_owned())
}

fn read_snapshot(
    input: &mut impl Write,
    frames: &mut Frames<impl BufRead>,
    home: Option<&Path>,
) -> Result<RoutingInfo, String> {
    initialize_routing(input, frames, home)?;
    let before = read_account(input, frames, RATE_LIMIT_REQUEST + 1)?;
    let models = read_models(input, frames)?;
    let windows = read_windows(input, frames)?;
    if read_account(input, frames, RATE_LIMIT_REQUEST + 2)? != before {
        return Err(ROUTING_UNAVAILABLE.into());
    }
    Ok(RoutingInfo {
        models,
        windows,
        chatgpt: before.is_some(),
        identity: before.flatten().map(Signals::marker),
        signals: before.flatten(),
    })
}

fn initialize_routing(
    input: &mut impl Write,
    frames: &mut Frames<impl BufRead>,
    home: Option<&Path>,
) -> Result<(), String> {
    initialize(input)?;
    let initialized = frames.response(1)?;
    if let Some(expected) = home {
        let found = Path::new(
            initialized["codexHome"]
                .as_str()
                .ok_or(ROUTING_UNAVAILABLE)?,
        );
        #[cfg(windows)]
        let same = crate::platform::same_path(expected, found);
        #[cfg(not(windows))]
        let same = expected == found;
        if !same {
            return Err(ROUTING_UNAVAILABLE.into());
        }
    }
    write_frame(input, json!({"method": "initialized", "params": {}}))?;

    Ok(())
}

fn read_models(
    input: &mut impl Write,
    frames: &mut Frames<impl BufRead>,
) -> Result<Vec<RoutingModel>, String> {
    let mut models = Vec::new();
    let mut cursor = Value::Null;
    for id in 2..RATE_LIMIT_REQUEST {
        write_frame(
            input,
            json!({"id": id, "method": "model/list", "params": {"cursor": cursor, "includeHidden": false}}),
        )?;
        let page = frames.response(id)?;
        let data = page["data"].as_array().ok_or(ROUTING_UNAVAILABLE)?;
        models.extend(data.iter().filter_map(routing_model));
        match &page["nextCursor"] {
            Value::Null => return Ok(models),
            Value::String(next) if !next.is_empty() && page["nextCursor"] != cursor => {
                cursor = page["nextCursor"].clone();
            }
            _ => return Err(ROUTING_UNAVAILABLE.into()),
        }
    }
    Err(ROUTING_UNAVAILABLE.into())
}

fn routing_model(value: &Value) -> Option<RoutingModel> {
    if value["hidden"] == true {
        return None;
    }
    let id = value["model"].as_str().or_else(|| value["id"].as_str())?;
    if id.len() > 128
        || !id.starts_with(|ch: char| ch.is_ascii_alphanumeric())
        || !id
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || b"_.:+-".contains(&ch))
    {
        return None;
    }
    let efforts = value["supportedReasoningEfforts"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|option| option["reasoningEffort"].as_str())
        .filter(|effort| {
            effort.len() <= 32
                && effort.starts_with(|ch: char| ch.is_ascii_lowercase())
                && effort
                    .bytes()
                    .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == b'-')
        })
        .map(str::to_owned)
        .collect();
    Some(RoutingModel {
        id: id.to_owned(),
        efforts,
        default: value["isDefault"] == true,
    })
}

fn read_windows(
    input: &mut impl Write,
    frames: &mut Frames<impl BufRead>,
) -> Result<Vec<RoutingWindow>, String> {
    write_frame(
        input,
        json!({"id": RATE_LIMIT_REQUEST, "method": "account/rateLimits/read"}),
    )?;
    // Quota is optional. Losing the owner of the catalog is not.
    let frame = frames.response_frame(RATE_LIMIT_REQUEST)?;
    let Ok(limits) = response_result(frame) else {
        return Ok(Vec::new());
    };
    let preferred = &limits["rateLimitsByLimitId"]["codex"];
    let legacy = &limits["rateLimits"];
    let bucket = if preferred.is_object() {
        preferred
    } else if legacy["limitId"].is_null() || legacy["limitId"] == "codex" {
        legacy
    } else {
        return Ok(Vec::new());
    };
    Ok(["primary", "secondary"]
        .into_iter()
        .filter_map(|name| {
            let window = &bucket[name];
            Some(RoutingWindow {
                used_percent: u32::try_from(window["usedPercent"].as_u64()?).ok()?,
                duration_mins: window["windowDurationMins"]
                    .as_u64()
                    .filter(|mins| *mins > 0),
                resets_at: window["resetsAt"].as_u64(),
            })
        })
        .collect())
}

fn initialize(input: &mut impl Write) -> Result<(), String> {
    write_frame(
        input,
        json!({
            "id": 1, "method": "initialize",
            "params": {"clientInfo": {"name": "universal-agent-canvas", "version": env!("CARGO_PKG_VERSION")}}
        }),
    )
}

fn write_frame(input: &mut impl Write, value: Value) -> Result<(), String> {
    serde_json::to_writer(&mut *input, &value).map_err(|_| UNCONFIRMED)?;
    input.write_all(b"\n").map_err(|_| UNCONFIRMED)?;
    input.flush().map_err(|_| UNCONFIRMED.to_owned())
}

// Two equal account/read responses cannot rule out a switch in between.
// Only initial routing discovery explicitly preserves the authenticated owner.
fn invalidates_account(row: &Value) -> bool {
    match row["method"].as_str() {
        Some("account/updated") => row["params"]["reason"] != "workspaceRoutingReady",
        Some("account/login/completed") => row["params"]["success"] != false,
        _ => false,
    }
}

struct Frames<R> {
    reader: R,
    bytes_read: usize,
    frames_read: usize,
}

impl<R: BufRead> Frames<R> {
    fn new(reader: R) -> Self {
        Self {
            reader,
            bytes_read: 0,
            frames_read: 0,
        }
    }

    fn next(&mut self) -> Result<Value, String> {
        let budget = MAX_OUTPUT.saturating_sub(self.bytes_read).min(MAX_LINE);
        if budget == 0 || self.frames_read >= MAX_FRAMES {
            return Err("Codex exceeded the import output limit. Check Codex history.".into());
        }
        let mut line = Vec::new();
        let size = (&mut self.reader)
            .take((budget + 1) as u64)
            .read_until(b'\n', &mut line)
            .map_err(|_| UNCONFIRMED)?;
        if size == 0 {
            return Err(UNCONFIRMED.into());
        }
        if size > budget {
            return Err("Codex exceeded the import output limit. Check Codex history.".into());
        }
        if line.last() != Some(&b'\n') {
            return Err(UNCONFIRMED.into());
        }
        self.bytes_read += size;
        self.frames_read += 1;
        serde_json::from_slice(&line).map_err(|_| INVALID_REPLY.to_owned())
    }

    fn response_frame(&mut self, id: i64) -> Result<Value, String> {
        loop {
            let row = self.next()?;
            if invalidates_account(&row) {
                return Err(ROUTING_UNAVAILABLE.into());
            }
            if row["id"].as_i64() == Some(id) {
                return Ok(row);
            }
        }
    }

    fn response(&mut self, id: i64) -> Result<Value, String> {
        response_result(self.response_frame(id)?)
    }
}

fn response_result(mut row: Value) -> Result<Value, String> {
    if !row["error"].is_null() {
        return Err("Codex rejected the import request. Check Codex history.".into());
    }
    row.get_mut("result")
        .filter(|result| result.is_object())
        .map(Value::take)
        .ok_or_else(|| INVALID_REPLY.into())
}

fn exchange(
    mut input: impl Write,
    output: impl BufRead,
    source: &str,
    workspace: &str,
    home: &str,
    verify: impl FnOnce() -> Result<(), String>,
) -> Result<String, String> {
    let mut frames = Frames::new(output);
    initialize(&mut input)?;
    if frames.response(1)?["codexHome"].as_str() != Some(home) {
        return Err("Codex reported a different history location. Import canceled.".into());
    }
    write_frame(&mut input, json!({"method": "initialized", "params": {}}))?;
    // Starting the installed CLI can take time. A changed checkout or transcript
    // must stop the exchange before even the source path reaches the importer.
    verify()?;
    write_frame(
        &mut input,
        json!({
            "id": 2, "method": "externalAgentConfig/import",
            "params": {"migrationItems": [{
                "itemType": "SESSIONS", "description": "Import a selected Claude chat",
                "cwd": null, "details": {"sessions": [{"path": source, "cwd": workspace, "title": null}]}
            }]}
        }),
    )?;

    let mut import_id = None;
    let mut early = Vec::<Value>::new();
    loop {
        let mut row = frames.next()?;
        if row["id"].as_i64() == Some(2) {
            if import_id.is_some() {
                return Err(INVALID_REPLY.into());
            }
            let result = response_result(row)?;
            let id = result["importId"]
                .as_str()
                .filter(|id| !id.is_empty() && id.len() <= 256)
                .ok_or(INVALID_REPLY)?;
            if let Some(outcome) = early.iter().find(|params| params["importId"] == id) {
                return imported_session(outcome, source, workspace);
            }
            early.clear();
            import_id = Some(id.to_owned());
        } else if row["method"] == COMPLETED {
            let params = row["params"].take();
            if let Some(id) = &import_id {
                if params["importId"].as_str() == Some(id.as_str()) {
                    return imported_session(&params, source, workspace);
                }
            } else {
                if early.len() >= MAX_EARLY_COMPLETIONS {
                    return Err(INVALID_REPLY.into());
                }
                early.push(params);
            }
        }
    }
}

fn imported_session(result: &Value, source: &str, workspace: &str) -> Result<String, String> {
    let groups = result["itemTypeResults"].as_array().ok_or(INVALID_REPLY)?;
    if groups.is_empty() {
        return Err(NO_NEW_SESSION.into());
    }
    let [group] = groups.as_slice() else {
        return Err(INVALID_REPLY.into());
    };
    if group["itemType"] != "SESSIONS" {
        return Err(INVALID_REPLY.into());
    }
    let failures = group["failures"].as_array().ok_or(INVALID_REPLY)?;
    if !failures.is_empty() {
        return Err("Codex reported a session import failure. Check Codex history.".into());
    }
    let successes = group["successes"].as_array().ok_or(INVALID_REPLY)?;
    if successes.is_empty() {
        return Err(NO_NEW_SESSION.into());
    }
    let [session] = successes.as_slice() else {
        return Err(INVALID_REPLY.into());
    };
    if session["itemType"] != "SESSIONS"
        || session["source"].as_str() != Some(source)
        || session["cwd"].as_str() != Some(workspace)
    {
        return Err(INVALID_REPLY.into());
    }
    session["target"]
        .as_str()
        .filter(|id| uuid(id))
        .map(str::to_owned)
        .ok_or_else(|| INVALID_REPLY.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    const SOURCE: &str = "/fixture/claude.jsonl";
    const WORKSPACE: &str = "/fixture/project";
    #[cfg(not(windows))]
    const HOME: &str = "/fixture/codex";
    #[cfg(windows)]
    const HOME: &str = r"C:\fixture\codex";
    #[cfg(not(windows))]
    const OTHER_HOME: &str = "/other-home";
    #[cfg(windows)]
    const OTHER_HOME: &str = r"C:\fixture\other-home";
    const TARGET: &str = "aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa";

    fn completion(import_id: &str, source: &str) -> Value {
        json!({"method": COMPLETED, "params": {
            "importId": import_id,
            "itemTypeResults": [{"itemType": "SESSIONS", "failures": [], "successes": [{
                "itemType": "SESSIONS", "source": source, "cwd": WORKSPACE, "target": TARGET
            }]}]
        }})
    }

    fn wire(rows: &[Value]) -> Cursor<Vec<u8>> {
        let mut output = Vec::new();
        for row in rows {
            writeln!(output, "{row}").unwrap();
        }
        Cursor::new(output)
    }

    #[test]
    fn named_profile_refuses_other_or_unidentified_model_catalogs() {
        for init in [json!({}), json!({"codexHome":OTHER_HOME})] {
            let mut frames = Frames::new(wire(&[
                json!({"id":1,"result":init}),
                json!({"id":2,"result":{"data":[{"id":"gpt-test"}],"nextCursor":null}}),
            ]));
            let mut requests = Vec::new();
            assert!(read_snapshot(&mut requests, &mut frames, Some(Path::new(HOME))).is_err());
            assert!(!String::from_utf8(requests).unwrap().contains("model/list"));
        }
    }

    #[test]
    fn profile_route_rechecks_model_effort_quota_and_expiry() {
        let mut info = RoutingInfo {
            identity: None,
            signals: None,
            chatgpt: true,
            models: vec![RoutingModel {
                id: "gpt-test".into(),
                default: true,
                efforts: vec!["low".into()],
            }],
            windows: vec![],
        };
        assert!(info.supports_turn("", "", 100));
        assert!(info
            .check_turn("other", "", 100)
            .unwrap_err()
            .contains("selected model"));
        assert!(info
            .check_turn("gpt-test", "high", 100)
            .unwrap_err()
            .contains("reasoning effort"));
        assert!(!info.supports_turn("gpt-test", "high", 100));
        info.windows.push(RoutingWindow {
            used_percent: 99,
            duration_mins: None,
            resets_at: Some(101),
        });
        assert!(info.supports_turn("gpt-test", "low", 100));
        assert!(info
            .check_turn("gpt-test", "low", 101)
            .unwrap_err()
            .contains("stale"));
        info.windows.push(RoutingWindow {
            used_percent: 100,
            duration_mins: None,
            resets_at: None,
        });
        assert!(info
            .check_turn("gpt-test", "low", 100)
            .unwrap_err()
            .contains("100%"));
    }

    #[test]
    fn account_notice_invalidates_the_entire_snapshot_even_during_optional_quota() {
        let account = json!({"requiresOpenaiAuth":true,"userId":"fixture",
            "account":{"type":"chatgpt","email":"test@example.invalid","workspaceName":"Same"}});
        for at in 2..=4 {
            for (notice, valid) in [
                (
                    json!({"method":"account/updated","params":{"reason":null}}),
                    false,
                ),
                (json!({"method":"account/updated","params":{}}), false),
                (
                    json!({"method":"account/updated","params":{"reason":"unknown"}}),
                    false,
                ),
                (
                    json!({"method":"account/login/completed","params":{"success":true}}),
                    false,
                ),
                (
                    json!({"method":"account/updated","params":{"reason":"workspaceRoutingReady"}}),
                    true,
                ),
                (
                    json!({"method":"account/rateLimits/updated","params":{}}),
                    true,
                ),
            ] {
                let mut rows = vec![
                    json!({"id":1,"result":{"codexHome":HOME}}),
                    json!({"id":1001,"result":account}),
                    json!({"id":2,"result":{"data":[{"model":"test","isDefault":true}]}}),
                    json!({"id":1000,"result":{"rateLimits":{"primary":{"usedPercent":55}}}}),
                    json!({"id":1002,"result":account}),
                ];
                rows.insert(at, notice.clone());
                let mut frames = Frames::new(wire(&rows));
                let result = read_snapshot(&mut Vec::new(), &mut frames, Some(Path::new(HOME)));
                assert_eq!(result.is_ok(), valid, "frame {at}: {notice}");
                if let Ok(info) = result {
                    assert_eq!(info.windows[0].used_percent, 55);
                }
            }
        }
    }

    #[test]
    fn account_must_be_stable_across_the_whole_catalog_and_limit_read() {
        let account = json!({"requiresOpenaiAuth":true,"userId":"test-user",
            "account":{"type":"chatgpt","email":"synthetic@example.invalid","workspaceName":"studio"}});
        let snapshot = |end: Value| {
            let mut frames = Frames::new(wire(&[
                json!({"id":1,"result":{"codexHome":HOME}}),
                json!({"id":1001,"result":account}),
                json!({"id":2,"result":{"data":[{"model":"test","isDefault":true}]}}),
                json!({"id":1000,"result":{"rateLimits":{"primary":{"usedPercent":55}}}}),
                json!({"id":1002,"result":end}),
            ]));
            let mut requests = Vec::new();
            let result = read_snapshot(&mut requests, &mut frames, Some(Path::new(HOME)));
            let out = String::from_utf8(requests).unwrap();
            assert_eq!(out.matches("account/read").count(), 2);
            assert_eq!(out.matches("\"refreshToken\":false").count(), 2);
            assert!(!out.contains("test-user") && !out.contains("studio"));
            result
        };
        let stable = snapshot(account.clone()).unwrap();
        assert!(stable.chatgpt && stable.supports_turn("test", "", 0));
        assert_eq!(stable.identity.as_deref().map(str::len), Some(64));
        let payload = serde_json::to_string(&stable).unwrap();
        for private in [
            "synthetic",
            "test-user",
            "studio",
            "workspaceName",
            "email",
            "chatgpt",
        ] {
            assert!(!payload.contains(private));
        }
        for (key, value) in [
            ("/userId", json!("another")),
            ("/account/email", Value::Null),
            ("/account/workspaceName", json!("other")),
            ("/account", Value::Null),
        ] {
            let mut end = account.clone();
            *end.pointer_mut(key).unwrap() = value;
            assert!(snapshot(end).is_err());
        }
        assert!(snapshot(json!({"requiresOpenaiAuth":true,"account":{"type":"apiKey"}})).is_err());
    }

    #[test]
    fn reads_paginated_models_and_the_default_quota_bucket() {
        let mut requests = Vec::new();
        let mut frames = Frames::new(wire(&[
            json!({"id": 1, "result": {"codexHome": HOME}}),
            json!({"method": "account/rateLimits/updated", "params": {"usage": 99}}),
            json!({"id": 2, "result": {"data": [
                {"id": "internal-name", "model": "gpt-test", "isDefault": true,
                 "displayName": "Private name", "supportedReasoningEfforts": [
                    {"reasoningEffort": "low", "description": "Private description"},
                    {"reasoningEffort": "xhigh"}, {"reasoningEffort": "/fixture/private"}
                 ]},
                {"id": "hidden-model", "hidden": true},
                {"id": "/fixture/private"}
            ], "nextCursor": "next"}}),
            json!({"id": 3, "result": {"data": [{"id": "another-model"}], "nextCursor": null}}),
            json!({"id": RATE_LIMIT_REQUEST, "result": {
                "rateLimits": {"primary": {"usedPercent": 99}},
                "rateLimitsByLimitId": {
                    "codex_other": {"primary": {"usedPercent": 98}},
                    "codex": {
                        "primary": {"usedPercent": 25, "windowDurationMins": 300, "resetsAt": 1730947200},
                        "secondary": {"usedPercent": 110},
                        "credits": {"balance": "Private balance"}
                    }
                }
            }}),
        ]));
        initialize_routing(&mut requests, &mut frames, None).unwrap();
        let models = read_models(&mut requests, &mut frames).unwrap();
        let windows = read_windows(&mut requests, &mut frames).unwrap();
        assert_eq!(
            serde_json::to_value(RoutingInfo {
                models,
                windows,
                identity: None,
                signals: None,
                chatgpt: true
            })
            .unwrap(),
            json!({
                "models": [
                    {"id": "gpt-test", "efforts": ["low", "xhigh"], "default": true},
                    {"id": "another-model", "efforts": [], "default": false}
                ],
                "windows": [
                    {"usedPercent": 25, "durationMins": 300, "resetsAt": 1730947200},
                    {"usedPercent": 110, "durationMins": null, "resetsAt": null}
                ]
            })
        );
        let requests: Vec<Value> = BufReader::new(requests.as_slice())
            .lines()
            .map(|line| serde_json::from_str(&line.unwrap()).unwrap())
            .collect();
        assert_eq!(
            requests
                .iter()
                .map(|row| row["method"].as_str().unwrap())
                .collect::<Vec<_>>(),
            [
                "initialize",
                "initialized",
                "model/list",
                "model/list",
                "account/rateLimits/read"
            ]
        );
        assert_eq!(requests[3]["params"]["cursor"], "next");
    }

    #[test]
    fn unknown_quota_has_no_windows_and_a_legacy_quota_still_works() {
        for frame in [
            json!({"error": {"code": -1, "message": "Private account error"}}),
            json!({"result": {"rateLimits": {"limitId": "other", "primary": {"usedPercent": 0}}}}),
            json!({"result": {"rateLimits": {"primary": {"usedPercent": -1}, "secondary": {}}}}),
        ] {
            let mut frame = frame;
            frame["id"] = json!(RATE_LIMIT_REQUEST);
            assert!(
                read_windows(&mut Vec::new(), &mut Frames::new(wire(&[frame])))
                    .unwrap()
                    .is_empty()
            );
        }
        let mut frames = Frames::new(wire(&[json!({"id": RATE_LIMIT_REQUEST, "result": {
            "rateLimits": {"primary": {"usedPercent": 0, "windowDurationMins": 300}}
        }})]));
        assert_eq!(
            serde_json::to_value(read_windows(&mut Vec::new(), &mut frames).unwrap()).unwrap(),
            json!([{"usedPercent": 0, "durationMins": 300, "resetsAt": null}])
        );
    }

    #[test]
    fn correlates_completion_to_import_and_sends_exactly_one_session() {
        let mut requests = Vec::<u8>::new();
        let result = exchange(
            &mut requests,
            wire(&[
                json!({"id": 1, "result": {"codexHome": HOME}}),
                completion("unrelated", "/fixture/other.jsonl"),
                completion("requested", SOURCE),
                json!({"id": 2, "result": {"importId": "requested"}}),
            ]),
            SOURCE,
            WORKSPACE,
            HOME,
            || Ok(()),
        )
        .unwrap();
        assert_eq!(result, TARGET);
        let requests: Vec<Value> = requests
            .split(|&byte| byte == b'\n')
            .filter(|line| !line.is_empty())
            .map(|line| serde_json::from_slice(line).unwrap())
            .collect();
        assert_eq!(requests.len(), 3);
        assert_eq!(requests[0]["method"], "initialize");
        assert_eq!(requests[1]["method"], "initialized");
        assert!(requests[1].get("id").is_none());
        assert_eq!(requests[2]["method"], "externalAgentConfig/import");
        let items = requests[2]["params"]["migrationItems"].as_array().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["itemType"], "SESSIONS");
        assert_eq!(
            items[0]["details"]["sessions"],
            json!([{"path": SOURCE, "cwd": WORKSPACE, "title": null}])
        );
    }

    #[test]
    fn changed_checkout_after_initialization_sends_no_import_or_source_path() {
        let mut requests = Vec::new();
        let error = exchange(
            &mut requests,
            wire(&[json!({"id": 1, "result": {"codexHome": HOME}})]),
            SOURCE,
            WORKSPACE,
            HOME,
            || Err("checkout changed".into()),
        )
        .unwrap_err();
        assert_eq!(error, "checkout changed");
        let frames = String::from_utf8(requests).unwrap();
        assert_eq!(frames.lines().count(), 2);
        assert!(!frames.contains(SOURCE) && !frames.contains("externalAgentConfig/import"));
    }

    #[test]
    fn mismatched_home_stops_before_import() {
        let mut requests = Vec::new();
        let error = exchange(
            &mut requests,
            wire(&[json!({"id": 1, "result": {"codexHome": "/wrong/history"}})]),
            SOURCE,
            WORKSPACE,
            HOME,
            || panic!("wrong home must stop before reading the checkout again"),
        )
        .unwrap_err();
        assert!(error.contains("different history location"));
        assert_eq!(requests.iter().filter(|&&byte| byte == b'\n').count(), 1);
    }

    #[test]
    fn rejects_mismatched_source_or_target_and_duplicate_result() {
        let mut outcomes = [
            completion("requested", "/fixture/other.jsonl"),
            completion("requested", SOURCE),
            completion("requested", SOURCE),
            completion("requested", SOURCE),
        ];
        outcomes[1]["params"]["itemTypeResults"][0]["successes"][0]["cwd"] =
            json!("/fixture/other");
        outcomes[2]["params"]["itemTypeResults"][0]["successes"][0]["target"] =
            json!("/fixture/not-a-uuid");
        outcomes[3]["params"]["itemTypeResults"][0]["successes"] = json!([]);
        outcomes[3]["params"]["itemTypeResults"][0]["failures"] = json!([]);
        for (index, outcome) in outcomes.into_iter().enumerate() {
            let error = exchange(
                Vec::new(),
                wire(&[
                    json!({"id": 1, "result": {"codexHome": HOME}}),
                    json!({"id": 2, "result": {"importId": "requested"}}),
                    completion("unrelated", SOURCE),
                    outcome,
                ]),
                SOURCE,
                WORKSPACE,
                HOME,
                || Ok(()),
            )
            .unwrap_err();
            assert!(error.contains("Check Codex history"));
            assert_eq!(error.contains("no new session"), index == 3);
        }
        let error = exchange(
            Vec::new(),
            wire(&[
                json!({"id": 1, "result": {"codexHome": HOME}}),
                json!({"id": 2, "error": {"code": -1, "message": "Private fake diagnostic"}}),
            ]),
            SOURCE,
            WORKSPACE,
            HOME,
            || Ok(()),
        )
        .unwrap_err();
        assert!(error.contains("rejected"));
        assert!(!error.contains("Private"));
    }

    #[test]
    fn bounds_lines_and_notification_count() {
        let mut oversized = Frames {
            reader: Cursor::new(vec![b'x'; MAX_LINE + 4]),
            bytes_read: 0,
            frames_read: 0,
        };
        assert!(oversized.next().unwrap_err().contains("output limit"));
        let mut excessive = Frames {
            reader: wire(&[json!({"method": "irrelevant"})]),
            bytes_read: 0,
            frames_read: MAX_FRAMES,
        };
        assert!(excessive.next().unwrap_err().contains("output limit"));
    }
}
