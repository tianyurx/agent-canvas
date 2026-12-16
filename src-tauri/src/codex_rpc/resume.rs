//! One reviewed turn on the same server that resolved the imported session.
//! No resume-by-path, fallbacks to a "latest" thread, or resubmission.
mod questions;
use super::{
    initialize, invalidates_account, response_result, uuid, write_frame, AppServer, Frames,
    MAX_FRAMES, TIMEOUT,
};
use crate::questions::{Route, Submission};
use serde_json::{json, Value};
use std::{
    io::BufReader,
    path::Path,
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

const UNAVAILABLE: &str = "Could not verify the Codex session. Check the original thread.";
const ACCOUNT: &str = "Could not verify the Codex account. Check the signed-in profile in Codex.";
const CHANGED: &str = "Codex identity or settings changed. Review the destination again.";
const START: i64 = 7;
const INTERRUPT: i64 = 8;
const WAIT: Duration = Duration::from_millis(50);
const GRACE: Duration = Duration::from_secs(10);

pub(crate) struct Prepared {
    writable: bool,
    pub(crate) account: String,
    pub(crate) model: String,
    pub(crate) provider: String,
    identity: Value,
    sid: String,
    cwd: String,
    rollout: String,
    io: Transport,
    // Closing both pipes precedes process cleanup, including on early return.
    _server: AppServer,
}

#[derive(serde::Serialize)]
pub(crate) struct Outcome {
    pub(crate) status: &'static str,
    #[serde(rename = "reviewAvailable")]
    pub(crate) review_available: bool,
    #[serde(rename = "accountChanged")]
    pub(crate) account_changed: bool,
    pub(crate) answer: Option<String>,
    pub(crate) turn: Option<String>,
    // Only the controller can attest both a live interruption and its local record.
    pub(crate) recoverable: bool,
    #[serde(rename = "historyMatched")]
    pub(crate) history_matched: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum NotSent {
    AccountChanged,
    Other,
}

// Both directions use bounded queues. Neither a stalled read nor a full stdin
// pipe may prevent the controller from timing out or interrupting the child.
type Output = Box<dyn Fn(Value, Option<Submission>) -> Result<(), String> + Send>;
struct Transport {
    revoked: std::sync::Arc<AtomicBool>,
    outgoing: Output,
    incoming: mpsc::Receiver<Value>,
}

impl Transport {
    fn start(server: &mut AppServer) -> Result<Self, String> {
        let (mut input, output) = server.take_pipes().ok_or(UNAVAILABLE)?;
        let (to, commands) = mpsc::sync_channel::<(Value, Option<Submission>)>(4);
        let (responses, from) = mpsc::sync_channel(8);
        // Reader and writer share one revocation flag for this app-server only.
        // Guard queued input answers as well as turn/start and turn/interrupt.
        let revoked = std::sync::Arc::new(AtomicBool::new(false));
        let writer_revoked = revoked.clone();
        let reader_revoked = revoked.clone();
        thread::Builder::new()
            .name("canvas-codex-writer".into())
            .spawn(move || {
                if initialize(&mut input).is_err() {
                    return;
                }
                for (request, receipt) in commands {
                    if writer_revoked.load(Ordering::Acquire)
                        || write_frame(&mut input, request).is_err()
                    {
                        break;
                    }
                    if let Some(submitted) = receipt {
                        submitted.submitted()
                    }
                }
            })
            .map_err(|_| UNAVAILABLE)?;
        thread::Builder::new()
            .name("canvas-codex-reader".into())
            .spawn(move || {
                let mut reader = BufReader::new(output);
                // Allow more than one import-sized block for streamed turn deltas.
                for _ in 0..16 {
                    let mut frames = Frames::new(&mut reader);
                    for _ in 0..MAX_FRAMES {
                        let Ok(row) = frames.next() else { return };
                        if invalidates_account(&row) {
                            // Close the response stream at this boundary. Earlier
                            // receipts remain ordered, later frames cannot certify a turn.
                            reader_revoked.store(true, Ordering::Release);
                            return;
                        }
                        if responses.send(row).is_err() {
                            return;
                        }
                    }
                }
            })
            .map_err(|_| UNAVAILABLE)?;
        Ok(Self {
            revoked: revoked.clone(),
            outgoing: Box::new(move |value, ack| {
                if revoked.load(Ordering::Acquire) {
                    return Err(CHANGED.into());
                }
                to.try_send((value, ack)).map_err(|_| UNAVAILABLE.into())
            }),
            incoming: from,
        })
    }

    fn write(&self, value: Value) -> Result<(), String> {
        (self.outgoing)(value, None)
    }

    fn response(&self, id: i64, deadline: Instant) -> Result<Value, String> {
        loop {
            let remaining = deadline
                .checked_duration_since(Instant::now())
                .ok_or(UNAVAILABLE)?;
            let row = self
                .incoming
                .recv_timeout(remaining)
                .map_err(|_| UNAVAILABLE)?;
            if row.get("id").is_some() {
                if row["id"] != id || row.get("method").is_some() {
                    return Err(UNAVAILABLE.into());
                }
                return response_result(row).map_err(|_| UNAVAILABLE.into());
            }
            if row["method"] == "turn/started" || row["params"]["status"]["type"] == "active" {
                return Err(CHANGED.into());
            }
        }
    }

    fn request(
        &self,
        id: i64,
        method: &str,
        params: Value,
        deadline: Instant,
    ) -> Result<Value, String> {
        self.write(json!({"id":id,"method":method,"params":params}))?;
        self.response(id, deadline)
    }

    fn account(&self, id: i64, deadline: Instant) -> Result<Value, String> {
        self.request(id, "account/read", json!({"refreshToken":false}), deadline)
    }

    fn read(&self, id: i64, sid: &str, deadline: Instant) -> Result<Value, String> {
        self.request(
            id,
            "thread/read",
            json!({"threadId":sid,"includeTurns":false}),
            deadline,
        )
    }
}

fn label(value: &Value) -> Result<&str, String> {
    value
        .as_str()
        .filter(|s| {
            !s.is_empty() && s.len() <= 320 && s.trim() == *s && !s.chars().any(char::is_control)
        })
        .ok_or_else(|| UNAVAILABLE.into())
}

fn identity_label(identity: &Value, provider: &str) -> Result<String, String> {
    let account = &identity["account"];
    match (
        identity["requiresOpenaiAuth"].as_bool(),
        account["type"].as_str(),
    ) {
        (Some(true), Some("chatgpt")) if provider == "openai" => {
            let email = label(&account["email"]).map_err(|_| ACCOUNT)?;
            if !email.contains('@') {
                return Err(ACCOUNT.into());
            }
            let mut display = email.to_owned();
            if !account["workspaceName"].is_null() {
                display.push_str(" · ");
                display.push_str(label(&account["workspaceName"]).map_err(|_| ACCOUNT)?);
            }
            Ok(display)
        }
        (Some(false), None)
            if identity.get("account") == Some(&Value::Null) && provider != "openai" =>
        {
            Ok(format!("{provider} · No OpenAI sign-in required"))
        }
        _ => Err(ACCOUNT.into()),
    }
}

fn verify(row: &Value, sid: &str, cwd: &str, rollout: &str, loaded: bool) -> Result<(), String> {
    let t = &row["thread"];
    if t["id"] != sid
        || t["cwd"] != cwd
        || t["path"] != rollout
        || !t["parentThreadId"].is_null()
        || !t["forkedFromId"].is_null()
        || t["ephemeral"] != false
        || t["canAcceptDirectInput"] == false
        || !(t["status"]["type"] == "idle" || (!loaded && t["status"]["type"] == "notLoaded"))
    {
        return Err(CHANGED.into());
    }
    Ok(())
}

pub(crate) fn prepare(
    cmd: &mut Command,
    sid: &str,
    cwd: &Path,
    rollout: &Path,
    requested_model: Option<&str>,
) -> Result<Prepared, String> {
    prepare_scoped(cmd, sid, cwd, rollout, requested_model, false)
}

fn valid_sandbox(sandbox: &Value, cwd: &str, writable: bool) -> bool {
    if sandbox["networkAccess"] != false {
        return false;
    }
    if !writable {
        return sandbox["type"] == "readOnly";
    }
    sandbox["type"] == "workspaceWrite"
        && sandbox["writableRoots"]
            .as_array()
            .is_some_and(|roots| roots.iter().all(|p| p == cwd))
}

pub(crate) fn prepare_scoped(
    cmd: &mut Command,
    sid: &str,
    cwd: &Path,
    rollout: &Path,
    requested_model: Option<&str>,
    writable: bool,
) -> Result<Prepared, String> {
    if let Some(request) = requested_model {
        if super::routing_model(&json!({"model":request})).is_none() {
            return Err("Check the model ID in Codex.".into());
        }
    }
    let home = cmd
        .get_envs()
        .find(|(key, _)| *key == "CODEX_HOME")
        .and_then(|(_, v)| v?.to_str())
        .ok_or(UNAVAILABLE)?
        .to_owned();
    let cwd = cwd.to_str().ok_or(UNAVAILABLE)?;
    let rollout = rollout.to_str().ok_or(UNAVAILABLE)?;
    if !uuid(sid) || !Path::new(rollout).starts_with(Path::new(&home).join("sessions")) {
        return Err(UNAVAILABLE.into());
    }
    let deadline = Instant::now() + TIMEOUT;
    let mut server = AppServer::start(cmd)?;
    let io = Transport::start(&mut server)?;
    if io.response(1, deadline)?["codexHome"] != home {
        return Err(CHANGED.into());
    }
    io.write(json!({"method":"initialized","params":{}}))?;
    verify(&io.read(2, sid, deadline)?, sid, cwd, rollout, false)?;
    let identity = io.account(3, deadline)?;
    let resumed = io.request(
        4,
        "thread/resume",
        json!({
            "threadId":sid,"excludeTurns":true,"sandbox":if writable {"workspace-write"}else{"read-only"},"approvalPolicy":"never","model":requested_model,
            "config":{"web_search":"disabled","features.default_mode_request_user_input":true}
        }),
        deadline,
    )?;
    verify(&resumed, sid, cwd, rollout, true)?;
    let model = label(&resumed["model"])?;
    let provider = label(&resumed["modelProvider"])?;
    if requested_model.is_some_and(|id| id != model)
        || resumed["cwd"] != cwd
        || !valid_sandbox(&resumed["sandbox"], cwd, writable)
        || resumed["approvalPolicy"] != "never"
        || resumed["thread"]["modelProvider"] != provider
        || resumed["thread"]["model"] != model
    {
        return Err(CHANGED.into());
    }
    Ok(Prepared {
        writable,
        account: identity_label(&identity, provider)?,
        identity,
        model: model.into(),
        provider: provider.into(),
        sid: sid.into(),
        cwd: cwd.into(),
        rollout: rollout.into(),
        io,
        _server: server,
    })
}

// A random comparison label for one in-memory expired draft. The native
// fingerprint is never returned to the WebView or used as a send capability.
pub(crate) struct DraftScope {
    pub(crate) label: String,
    fingerprint: [u8; 32],
    revoked: std::sync::Arc<AtomicBool>,
}

impl Prepared {
    pub(crate) fn draft_scope(
        &self,
        context: impl serde::Serialize,
        previous: Option<DraftScope>,
    ) -> Option<DraftScope> {
        use sha2::{Digest, Sha256};
        // A display name cannot prove that an expired draft still belongs here.
        if self.provider != "openai" || self.io.revoked.load(Ordering::Acquire) {
            return None;
        }
        label(&self.identity["userId"]).ok()?;
        if !matches!(
            crate::runtime_auth::identity::codex_signals(&self.identity),
            Ok(Some(Some(_)))
        ) {
            return None;
        }
        let data = serde_json::to_vec(&(
            &self.sid,
            &self.identity,
            &self.provider,
            &self.model,
            context,
        ))
        .ok()?;
        let fingerprint: [u8; 32] = Sha256::digest(data).into();
        let label = previous
            .filter(|old| old.fingerprint == fingerprint && !old.revoked.load(Ordering::Acquire))
            .map(|old| old.label)
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        Some(DraftScope {
            label,
            fingerprint,
            revoked: self.io.revoked.clone(),
        })
    }

    pub(crate) fn send(
        self,
        message: &str,
        cancel: &std::sync::Arc<AtomicBool>,
        on_started: impl FnOnce(&str),
        revalidate: impl FnOnce() -> bool,
    ) -> Result<Outcome, NotSent> {
        let failure = |_| {
            if self.io.revoked.load(Ordering::Acquire) {
                NotSent::AccountChanged
            } else {
                NotSent::Other
            }
        };
        if message.trim().is_empty() || message.len() > 64 * 1024 {
            return Err(NotSent::Other);
        }
        let deadline = Instant::now() + TIMEOUT;
        let read = self.io.read(5, &self.sid, deadline).map_err(failure)?;
        verify(&read, &self.sid, &self.cwd, &self.rollout, true).map_err(failure)?;
        if read["thread"]["modelProvider"] != self.provider || read["thread"]["model"] != self.model
        {
            return Err(NotSent::Other);
        }
        if self.io.account(6, deadline).map_err(failure)? != self.identity
            || self.io.revoked.load(Ordering::Acquire)
        {
            return Err(NotSent::AccountChanged);
        }
        let sandbox = if self.writable {
            json!({"type":"workspaceWrite","writableRoots":[self.cwd],"networkAccess":false,
                "excludeTmpdirEnvVar":true,"excludeSlashTmp":true})
        } else {
            json!({"type":"readOnly","networkAccess":false})
        };
        let start = json!({"id":START,"method":"turn/start","params":{
            "threadId":self.sid,"model":self.model,"input":[{"type":"text","text":message,"text_elements":[]}],
            "approvalPolicy":"never","sandboxPolicy":sandbox
        }});
        if cancel.load(Ordering::Acquire) || !revalidate() || cancel.load(Ordering::Acquire) {
            return Err(NotSent::Other);
        }
        self.io.write(start).map_err(failure)?;
        // From here a write may have reached Codex even if no response arrives.
        let mut outcome = observe_live(&self.io, &self.sid, cancel, on_started, cancel.clone());
        outcome.account_changed =
            outcome.status == "unconfirmed" && self.io.revoked.load(Ordering::Acquire);
        Ok(outcome)
    }
}

fn reply(item: &Value) -> Option<&str> {
    if item["type"] != "agentMessage"
        || !(item["phase"].is_null() || item["phase"] == "final_answer")
    {
        return None;
    }
    item["text"].as_str().filter(|s| !s.trim().is_empty())
}

#[cfg(test)]
fn observe(
    io: &Transport,
    sid: &str,
    cancel: &AtomicBool,
    on_started: impl FnOnce(&str),
) -> Outcome {
    observe_live(
        io,
        sid,
        cancel,
        on_started,
        std::sync::Arc::new(AtomicBool::new(false)),
    )
}
fn observe_live(
    io: &Transport,
    sid: &str,
    cancel: &AtomicBool,
    on_started: impl FnOnce(&str),
    stop: std::sync::Arc<AtomicBool>,
) -> Outcome {
    let mut route = None;
    let mut requests = questions::Requests::default();
    let mut outcome = Outcome {
        status: "unconfirmed",
        review_available: false,
        account_changed: false,
        answer: None,
        turn: None,
        recoverable: false,
        history_matched: false,
    };
    let mut callback = Some(on_started);
    let mut deadline = Instant::now() + TIMEOUT;
    let mut interrupt = false;
    let mut early = std::collections::VecDeque::new();
    let mut answer = None;
    loop {
        let now = Instant::now();
        if callback.is_none() && !interrupt && (cancel.load(Ordering::Acquire) || now >= deadline) {
            if let Some(turn) = outcome.turn.as_deref() {
                requests = questions::Requests::default();
                route = None;
                interrupt = true;
                deadline = now + GRACE;
                let request = json!({
                    "id": INTERRUPT, "method": "turn/interrupt",
                    "params": {"threadId": sid, "turnId": turn}
                });
                if io.write(request).is_err() {
                    return outcome;
                }
            }
        }
        if now >= deadline {
            return outcome;
        }
        let row = if outcome.turn.is_some() && !early.is_empty() {
            early.pop_front().unwrap()
        } else {
            match io.incoming.recv_timeout(WAIT.min(deadline - now)) {
                Ok(row) => row,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    // Drain queued withdrawals, cancellation and terminal frames
                    // before forwarding anything to the pipe.
                    if !cancel.load(Ordering::Acquire)
                        && Instant::now() < deadline
                        && requests.flush(io).is_err()
                    {
                        return outcome;
                    }
                    continue;
                }
                Err(_) => return outcome,
            }
        };
        if row.get("id").is_some() {
            if row.get("method").is_some() {
                // A tool input is distinct from an execution or permission grant.
                // Keep sandbox and approvalPolicy unchanged for the entire turn.
                if interrupt || cancel.load(Ordering::Acquire) {
                    continue;
                }
                let (Some(active), Some(turn)) = (&route, outcome.turn.as_deref()) else {
                    return outcome;
                };
                if requests.begin(&row, active, sid, turn).is_err() {
                    return outcome;
                }
                continue;
            }
            if row["id"] == INTERRUPT && interrupt {
                continue;
            }
            if row["id"] != START || outcome.turn.is_some() || !row["error"].is_null() {
                return outcome;
            }
            let turn = &row["result"]["turn"];
            let Some(id) = turn["id"].as_str().filter(|id| uuid(id)) else {
                return outcome;
            };
            if turn["status"] != "inProgress" {
                return outcome;
            }
            outcome.turn = Some(id.into());
            continue;
        }
        let params = &row["params"];
        if row["method"] == "serverRequest/resolved" && params["threadId"] == sid {
            requests.withdraw(&params["requestId"]);
            continue;
        }
        if params["threadId"] != sid
            || !matches!(
                row["method"].as_str(),
                Some("turn/started" | "turn/completed" | "item/completed")
            )
        {
            continue;
        }
        let Some(id) = outcome.turn.as_deref() else {
            if early.len() == 8 {
                return outcome;
            }
            early.push_back(row);
            continue;
        };
        if row["method"] == "item/completed" {
            if params["turnId"] == id {
                if let Some(text) = reply(&params["item"]) {
                    answer = Some(text.to_owned());
                }
            }
            continue;
        }
        let turn = &params["turn"];
        if turn["id"] != id {
            continue;
        }
        // The start response can precede activation. Interrupting on the
        // response alone can yield "no active turn" while execution proceeds.
        if row["method"] == "turn/started" {
            if turn["status"] != "inProgress" {
                return outcome;
            }
            if let Some(started) = callback.take() {
                started(id);
                deadline = Instant::now() + Duration::from_secs(300);
                route = Some(Route::new(
                    &crate::discovery::standalone_id("codex", sid),
                    "codex",
                    stop.clone(),
                    deadline,
                ));
            }
            continue;
        }
        outcome.status = match turn["status"].as_str() {
            Some("completed") if turn["error"].is_null() => {
                outcome.answer = turn["items"]
                    .as_array()
                    .and_then(|items| items.iter().rev().find_map(reply))
                    .map(str::to_owned)
                    .or(answer);
                if outcome.answer.is_some() {
                    "replied"
                } else {
                    "completed"
                }
            }
            Some("failed") => "failed",
            Some("interrupted") => "interrupted",
            _ => "unconfirmed",
        };
        return outcome;
    }
}

#[cfg(test)]
pub(crate) mod tests;
