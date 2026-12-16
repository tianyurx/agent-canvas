use crate::runtime::Worker;
pub(crate) mod models;
mod permissions;
use permissions::Live;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread,
    time::{Duration, Instant},
};

pub(crate) const CANCEL_CONFIRMED: &str = "The agent confirmed cancellation.";
pub(crate) const CANCEL_UNCONFIRMED: &str = "Cancellation was not confirmed.";
pub(crate) const NOT_SENT: &str = "Stopped before sending a prompt.";
const PROTOCOL_ERROR: &str = "The agent returned an unexpected ACP response.";
const IO_ERROR: &str = "The ACP connection closed before completing the request.";
const REJECTED: &str = "The agent rejected the ACP request.";
const UNSUPPORTED: &str = "The agent requested an unsupported client action.";
const OUTPUT_LIMIT: &str = "The agent exceeded the ACP output limit.";
const MAX_LINE: usize = 256 * 1024;
const MAX_COMMANDS_LINE: usize = 1024 * 1024;

// Some clients attach long, unused command descriptions. Read only the
// envelope, never materialize the command list or relax the ordinary limits.
fn command_notice(line: &[u8]) -> bool {
    #[derive(Deserialize)]
    struct Envelope {
        jsonrpc: String,
        method: String,
        params: Params,
        id: Option<serde::de::IgnoredAny>,
    }
    #[derive(Deserialize)]
    struct Params {
        update: Update,
    }
    #[derive(Deserialize)]
    struct Update {
        #[serde(rename = "sessionUpdate")]
        kind: String,
    }
    serde_json::from_slice::<Envelope>(line).is_ok_and(|n| {
        n.jsonrpc == "2.0"
            && n.id.is_none()
            && n.method == "session/update"
            && n.params.update.kind == "available_commands_update"
    })
}
const MAX_OUTPUT: usize = 4 * 1024 * 1024;
const MAX_FRAMES: usize = 4096;
const MAX_TEXT: usize = 128 * 1024;
const PROBE_TIMEOUT: Duration = Duration::from_secs(8);
const PROBE_TIMED_OUT: &str = "The agent did not complete ACP initialization in time.";
const VERSION_UNSUPPORTED: &str = "The agent does not support ACP v1.";

pub(crate) fn probe(cmd: &mut Command) -> Result<Value, String> {
    check_client(cmd, PROBE_TIMEOUT, None)
}

pub(crate) fn model_choices(cmd: &mut Command, cwd: &str) -> Result<Value, String> {
    check_client(cmd, Duration::from_secs(15), Some(cwd.to_owned()))
}
fn check_client(
    cmd: &mut Command,
    timeout: Duration,
    cwd: Option<String>,
) -> Result<Value, String> {
    let deadline = Instant::now() + timeout;
    let mut child = Worker(
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Unable to launch this ACP client. Recheck its installation.")?,
    );
    let input = child.0.stdin.take().ok_or(IO_ERROR)?;
    let output = child.0.stdout.take().ok_or(IO_ERROR)?;
    let (send, receive) = mpsc::sync_channel(1);
    thread::Builder::new()
        .name("acp-probe".into())
        .spawn(move || {
            let result = match cwd {
                Some(dir) => models::discover(&mut Peer::new(input, BufReader::new(output)), &dir),
                None => probe_exchange(input, BufReader::new(output)),
            };
            let _ = send.send(result);
        })
        .map_err(|_| "Could not start the ACP probe.")?;
    receive
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|error| match error {
            mpsc::RecvTimeoutError::Timeout => PROBE_TIMED_OUT,
            mpsc::RecvTimeoutError::Disconnected => IO_ERROR,
        })?
}

fn probe_exchange(input: impl Write, output: impl BufRead) -> Result<Value, String> {
    let mut peer = Peer::new(input, output);
    peer.send(initialize_request())?;
    loop {
        let frame = peer.next()?;
        if frame["method"].is_string() {
            if frame.get("id").is_some() {
                return Err(UNSUPPORTED.into());
            }
            continue;
        }
        if frame["id"].as_i64() != Some(1) || frame.get("method").is_some() {
            return Err(PROTOCOL_ERROR.into());
        }
        let initialized = result(&frame)?;
        if initialized["protocolVersion"].as_u64() != Some(1) {
            return Err(VERSION_UNSUPPORTED.into());
        }
        let capabilities = &initialized["agentCapabilities"];
        return Ok(json!({
            "protocolVersion": 1,
            "canList": capabilities["sessionCapabilities"]["list"].is_object(),
            "canLoad": capabilities["loadSession"] == true,
            "authMethods": initialized["authMethods"].as_array().map_or(0, Vec::len)
        }));
    }
}

fn initialize_request() -> Value {
    json!({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {"protocolVersion": 1, "clientCapabilities": {}}
    })
}

#[cfg(test)]
pub(crate) fn exchange(
    input: impl Write,
    output: impl BufRead,
    cwd: &str,
    prompt: &str,
    stop: Arc<AtomicBool>,
) -> Result<String, String> {
    let mut peer = Peer::new(input, output);
    let session = start(&mut peer, cwd, prompt, &stop, None)?;
    turn(peer, &session, stop, None)
}

pub(crate) fn exchange_interactive(
    input: impl Write + Send + 'static,
    output: impl BufRead + Send + 'static,
    cwd: &str,
    prompt: &str,
    stop: Arc<AtomicBool>,
    route: crate::questions::Route,
    pin: Option<models::Pin>,
) -> Result<String, String> {
    let mut peer = Peer::new(input, output);
    let session = start(&mut peer, cwd, prompt, &stop, pin.as_ref())?;
    live_turn(peer, cwd, &session, stop, route)
}

fn live_turn(
    peer: Peer<impl Write + Send + 'static, impl BufRead + Send + 'static>,
    cwd: &str,
    session: &str,
    stop: Arc<AtomicBool>,
    route: crate::questions::Route,
) -> Result<String, String> {
    // The reader keeps the handshake's byte and frame counts. The supervisor
    // owns the child and closes its pipes when this turn exits.
    let tx = Peer::new(peer.input, std::io::empty());
    let rx = Peer {
        input: std::io::sink(),
        output: peer.output,
        frames: peer.frames,
        bytes: peer.bytes,
    };
    let live = Live::new(rx, route, cwd)?;
    turn(tx, session, stop, Some(live))
}

fn new_session(
    peer: &mut Peer<impl Write, impl BufRead>,
    cwd: &str,
    stop: &AtomicBool,
) -> Result<Value, String> {
    let stopped = || stop.load(Ordering::Acquire);
    peer.send(initialize_request())?;
    let initialized = peer.response(1)?;
    if initialized["protocolVersion"].as_u64() != Some(1) {
        return Err(VERSION_UNSUPPORTED.into());
    }
    if stopped() {
        return Err(NOT_SENT.into());
    }
    peer.send(json!({
        "jsonrpc": "2.0", "id": 2, "method": "session/new",
        "params": {"cwd": cwd, "mcpServers": []}
    }))?;
    let session = peer.response(2)?;
    session["sessionId"]
        .as_str()
        .filter(|id| permissions::valid_id(id))
        .ok_or(PROTOCOL_ERROR)?;
    Ok(session)
}

fn start(
    peer: &mut Peer<impl Write, impl BufRead>,
    cwd: &str,
    prompt: &str,
    stop: &AtomicBool,
    pin: Option<&models::Pin>,
) -> Result<String, String> {
    let stopped = || stop.load(Ordering::Acquire);
    if stopped() {
        return Err(NOT_SENT.into());
    }
    if prompt.trim().is_empty() || prompt.len() > MAX_TEXT {
        return Err("Enter a nonempty prompt of at most 128 KB.".into());
    }
    let session = new_session(peer, cwd, stop).map_err(|e| {
        if pin.is_some() && e != NOT_SENT {
            models::UNAVAILABLE.to_owned()
        } else {
            e
        }
    })?;
    let session_id = session["sessionId"].as_str().ok_or(PROTOCOL_ERROR)?;
    if let Some(pin) = pin {
        if stopped() {
            return Err(NOT_SENT.into());
        }
        models::confirm(peer, &session, pin).map_err(|_| models::UNAVAILABLE)?;
    }
    send_prompt(peer, session_id, prompt, stop)?;
    Ok(session_id.to_string())
}

fn send_prompt(
    peer: &mut Peer<impl Write, impl BufRead>,
    session_id: &str,
    prompt: &str,
    stop: &AtomicBool,
) -> Result<(), String> {
    if stop.load(Ordering::Acquire) {
        return Err(NOT_SENT.into());
    }
    peer.send(json!({
        "jsonrpc": "2.0", "id": 3, "method": "session/prompt",
        "params": {"sessionId": session_id, "prompt": [{"type": "text", "text": prompt}]}
    }))
}

// A standalone log is not a new-session grant. Require a load handshake
// and a replay or explicit acknowledgement for this precise ID before text.
#[cfg(test)]
pub(crate) fn resume(
    input: impl Write,
    output: impl BufRead,
    cwd: &str,
    sid: &str,
    text: &str,
    stop: Arc<AtomicBool>,
    ready: impl FnOnce(Option<&str>) -> bool,
) -> Result<String, String> {
    let mut peer = Peer::new(input, output);
    load(&mut peer, cwd, sid, ready)?;
    send_prompt(&mut peer, sid, text, &stop)?;
    turn(peer, sid, stop, None)
}

pub(crate) fn resume_interactive(
    input: impl Write + Send + 'static,
    output: impl BufRead + Send + 'static,
    cwd: &str,
    sid: &str,
    text: &str,
    stop: Arc<AtomicBool>,
    ready: impl FnOnce(Option<&str>) -> bool,
    route: Option<crate::questions::Route>,
) -> Result<String, String> {
    let mut peer = Peer::new(input, output);
    load(&mut peer, cwd, sid, ready)?;
    send_prompt(&mut peer, sid, text, &stop)?;
    let Some(route) = route else {
        return turn(peer, sid, stop, None);
    };
    live_turn(peer, cwd, sid, stop, route)
}

fn load(
    peer: &mut Peer<impl Write, impl BufRead>,
    cwd: &str,
    sid: &str,
    ready: impl FnOnce(Option<&str>) -> bool,
) -> Result<(), String> {
    let mut last_user = String::new();
    let mut load = || -> Result<bool, String> {
        peer.send(initialize_request())?;
        let info = peer.response(1)?;
        if info["protocolVersion"] != 1 || info["agentCapabilities"]["loadSession"] != true {
            return Ok(false);
        }
        peer.send(json!({"jsonrpc":"2.0","id":2,"method":"session/load",
            "params":{"sessionId":sid,"cwd":cwd,"mcpServers":[]}}))?;
        let mut replay = false;
        loop {
            let frame = peer.next()?;
            if frame["method"] == "session/update" && frame["id"].is_null() {
                if frame["params"]["sessionId"] != sid {
                    return Ok(false);
                }
                let u = &frame["params"]["update"];
                if u["sessionUpdate"] == "user_message_chunk" {
                    last_user.clear();
                    if u["content"]["type"] == "text" {
                        last_user.push_str(u["content"]["text"].as_str().unwrap_or_default());
                    }
                    replay = true;
                }
            } else if frame["method"].is_null() && frame["id"] == 2 {
                let loaded = result(&frame)?;
                return Ok(
                    loaded["sessionId"] == sid || (loaded.get("sessionId").is_none() && replay)
                );
            } else {
                return Ok(false);
            }
        }
    };
    if load() != Ok(true) || !ready((!last_user.is_empty()).then_some(&last_user)) {
        return Err(NOT_SENT.into());
    }
    Ok(())
}

fn turn(
    mut peer: Peer<impl Write, impl BufRead>,
    session_id: &str,
    stop: Arc<AtomicBool>,
    mut live: Option<Live<'_>>,
) -> Result<String, String> {
    let stopped = || stop.load(Ordering::Acquire);
    let mut text = String::new();
    let mut cancel_requested = false;
    loop {
        if stopped() && !cancel_requested {
            peer.cancel(session_id).map_err(|_| CANCEL_UNCONFIRMED)?;
            if let Some(live) = &mut live {
                live.cancel(&mut peer).map_err(|_| CANCEL_UNCONFIRMED)?;
            }
            cancel_requested = true;
        }
        let incoming = match &mut live {
            Some(live) => live.next(&mut peer, &stop),
            None => peer.next().map(Some),
        };
        let Some(frame) = incoming.map_err(|error| {
            if stopped() {
                CANCEL_UNCONFIRMED.into()
            } else {
                error
            }
        })?
        else {
            continue;
        };
        if frame["method"].is_null() && frame["id"].as_i64() == Some(3) {
            if frame["result"]["stopReason"] == "cancelled" && frame["error"].is_null() {
                return Err(CANCEL_CONFIRMED.into());
            }
            if stopped() {
                return Err(CANCEL_UNCONFIRMED.into());
            }
            let response = result(&frame)?;
            return if response["stopReason"] == "end_turn" && !text.trim().is_empty() {
                Ok(text)
            } else {
                Err("The agent ended the turn without a completed text reply.".into())
            };
        }
        if let Some(live) = &mut live {
            if !stopped() {
                match live.handle(&frame, session_id, &mut peer) {
                    Ok(true) => continue,
                    Ok(false) => {}
                    Err(error) => {
                        let _ = live.cancel(&mut peer);
                        let _ = peer.reject_callback(&frame);
                        let _ = peer.cancel(session_id);
                        return Err(error);
                    }
                }
            }
        }
        if peer.reject_callback(&frame).map_err(|error| {
            if stopped() {
                CANCEL_UNCONFIRMED.into()
            } else {
                error
            }
        })? {
            if stopped() {
                // Keep waiting for the terminal prompt response after denying the callback.
                continue;
            }
            let _ = peer.cancel(session_id);
            return Err(UNSUPPORTED.into());
        }
        let params = &frame["params"];
        let update = &params["update"];
        let content = &update["content"];
        if frame["method"] == "session/update"
            && params["sessionId"].as_str() == Some(session_id)
            && update["sessionUpdate"] == "agent_message_chunk"
            && content["type"] == "text"
        {
            let chunk = content["text"].as_str().ok_or(PROTOCOL_ERROR)?;
            if text.len() + chunk.len() > MAX_TEXT {
                let _ = peer.cancel(session_id);
                return Err(if stopped() {
                    CANCEL_UNCONFIRMED
                } else {
                    OUTPUT_LIMIT
                }
                .into());
            }
            text.push_str(chunk);
        }
    }
}

struct Peer<W, R> {
    input: W,
    output: R,
    frames: usize,
    bytes: usize,
}

impl<W: Write, R: BufRead> Peer<W, R> {
    fn new(input: W, output: R) -> Self {
        Self {
            input,
            output,
            frames: 0,
            bytes: 0,
        }
    }

    fn send(&mut self, frame: Value) -> Result<(), String> {
        serde_json::to_writer(&mut self.input, &frame).map_err(|_| IO_ERROR)?;
        self.input.write_all(b"\n").map_err(|_| IO_ERROR)?;
        self.input.flush().map_err(|_| IO_ERROR.into())
    }

    fn next(&mut self) -> Result<Value, String> {
        let limit = MAX_OUTPUT.saturating_sub(self.bytes).min(MAX_COMMANDS_LINE);
        if limit == 0 || self.frames >= MAX_FRAMES {
            return Err(OUTPUT_LIMIT.into());
        }
        let mut line = Vec::new();
        let size = (&mut self.output)
            .take((limit + 1) as u64)
            .read_until(b'\n', &mut line)
            .map_err(|_| IO_ERROR)?;
        if size > limit || (size > MAX_LINE && !command_notice(&line)) {
            return Err(OUTPUT_LIMIT.into());
        }
        if line.last() != Some(&b'\n') {
            return Err(IO_ERROR.into());
        }
        self.bytes += size;
        self.frames += 1;
        if size > MAX_LINE {
            // The full wire size and frame still count against the same turn.
            return Ok(
                json!({"jsonrpc":"2.0","method":"session/update","params":{"update":{"sessionUpdate":"available_commands_update"}}}),
            );
        }
        let frame: Value = serde_json::from_slice(&line).map_err(|_| PROTOCOL_ERROR)?;
        if frame["jsonrpc"] != "2.0" {
            return Err(PROTOCOL_ERROR.into());
        }
        Ok(frame)
    }

    fn reject_callback(&mut self, frame: &Value) -> Result<bool, String> {
        let Some(method) = frame["method"].as_str() else {
            return Ok(false);
        };
        let Some(id) = frame
            .get("id")
            .filter(|id| id.is_string() || id.is_number())
        else {
            return Ok(false);
        };
        let reply = if method == "session/request_permission" {
            json!({"jsonrpc":"2.0","id": id, "result":{"outcome":{"outcome":"cancelled"}}})
        } else {
            json!({"jsonrpc":"2.0","id": id, "error":{"code": -32601, "message":"Unsupported client action"}})
        };
        self.send(reply)?;
        Ok(true)
    }

    fn response(&mut self, id: i64) -> Result<Value, String> {
        loop {
            let frame = self.next()?;
            if self.reject_callback(&frame)? || frame["method"] == "session/request_permission" {
                return Err(UNSUPPORTED.into());
            }
            if frame["method"].is_null() && frame["id"].as_i64() == Some(id) {
                result(&frame)?;
                return Ok(frame["result"].clone());
            }
        }
    }

    fn cancel(&mut self, session_id: &str) -> Result<(), String> {
        self.send(json!({
            "jsonrpc": "2.0", "method": "session/cancel", "params": {"sessionId": session_id}
        }))
    }
}

fn result(frame: &Value) -> Result<&Value, String> {
    if !frame["error"].is_null() {
        return Err(REJECTED.into());
    }
    frame
        .get("result")
        .filter(|result| result.is_object())
        .ok_or_else(|| PROTOCOL_ERROR.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    const SESSION: &str = "fixture-session";

    fn response(id: i64, result: Value) -> Value {
        json!({"jsonrpc":"2.0","id":id,"result":result})
    }

    fn update(session: &str, kind: &str, text: &str) -> Value {
        json!({"jsonrpc":"2.0","method":"session/update","params":{
            "sessionId":session,"update":{"sessionUpdate":kind,"content":{"type":"text","text":text}}
        }})
    }

    fn fixture(rows: impl IntoIterator<Item = Value>) -> Cursor<Vec<u8>> {
        let mut data = Vec::new();
        for value in [
            response(1, json!({"protocolVersion":1})),
            response(2, json!({"sessionId":SESSION})),
        ]
        .into_iter()
        .chain(rows)
        {
            writeln!(data, "{value}").unwrap();
        }
        Cursor::new(data)
    }

    fn requests(data: &[u8]) -> Vec<Value> {
        data.split(|&byte| byte == b'\n')
            .filter(|line| !line.is_empty())
            .map(|line| serde_json::from_slice(line).unwrap())
            .collect()
    }

    #[test]
    fn probe_sends_only_initialize_even_when_the_peer_requests_an_action() {
        let mut writes = Vec::new();
        let mut output = Vec::new();
        writeln!(
            output,
            "{}",
            json!({"jsonrpc":"2.0","id":"sensitive-id",
                "method":"terminal/create","params":{"command":"private fixture command"}
            })
        )
        .unwrap();
        assert_eq!(
            probe_exchange(&mut writes, Cursor::new(output)).unwrap_err(),
            UNSUPPORTED
        );
        assert_eq!(requests(&writes), [initialize_request()]);
    }

    #[cfg(unix)]
    fn probe_fixture(script: &str) -> Command {
        use std::os::unix::process::CommandExt;
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", script]).process_group(0);
        cmd
    }

    #[cfg(unix)]
    #[test]
    fn probe_returns_only_advertised_capabilities_from_a_fake_process() {
        let mut cmd = probe_fixture(
            r#"
            IFS= read -r request || exit 1
            case "$request" in *'"method":"initialize"'*) ;; *) exit 2 ;; esac
            printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"private-agent"},"agentCapabilities":{"sessionCapabilities":{"list":{}},"loadSession":true},"authMethods":[{"id":"private-method","name":"Private method"}]}}'
        "#,
        );
        assert_eq!(
            probe(&mut cmd).unwrap(),
            json!({"protocolVersion": 1, "canList": true, "canLoad": true, "authMethods": 1})
        );

        let mut cmd = probe_fixture(
            r#"
            IFS= read -r request || exit 1
            printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentCapabilities":{"sessionCapabilities":{"list":null}}}}'
        "#,
        );
        assert_eq!(
            probe(&mut cmd).unwrap(),
            json!({"protocolVersion": 1, "canList": false, "canLoad": false, "authMethods": 0})
        );
    }

    #[cfg(unix)]
    #[test]
    fn probe_bounds_silent_peers_and_rejects_invalid_replies() {
        let mut cmd = probe_fixture("IFS= read -r request; exec /bin/sleep 30");
        assert_eq!(
            check_client(&mut cmd, Duration::from_millis(200), None).unwrap_err(),
            PROBE_TIMED_OUT
        );
        let mut cmd =
            probe_fixture("IFS= read -r request; printf '%s\\n' 'private non-JSON reply'");
        assert_eq!(probe(&mut cmd).unwrap_err(), PROTOCOL_ERROR);
        let mut cmd = probe_fixture(
            r#"
            IFS= read -r request || exit 1
            printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":2}}'
        "#,
        );
        assert_eq!(probe(&mut cmd).unwrap_err(), VERSION_UNSUPPORTED);
    }

    #[test]
    fn returns_matching_reply_only_and_sends_one_prompt() {
        let mut writes = Vec::new();
        let output = fixture([
            update("another-session", "agent_message_chunk", "other"),
            response(124, json!({"stopReason":"end_turn"})),
            update(SESSION, "agent_thought_chunk", "hidden thought"),
            update(SESSION, "agent_message_chunk", "Hello "),
            update(SESSION, "agent_message_chunk", "世界"),
            response(3, json!({"stopReason":"end_turn"})),
        ]);
        assert_eq!(
            exchange(&mut writes, output, "/fixture", "Question", Arc::default()).unwrap(),
            "Hello 世界"
        );
        let requests = requests(&writes);
        assert_eq!(requests.len(), 3);
        assert_eq!(requests[0]["method"], "initialize");
        assert_eq!(requests[0]["params"]["protocolVersion"], 1);
        assert_eq!(
            requests[1]["params"],
            json!({"cwd":"/fixture","mcpServers":[]})
        );
        assert_eq!(
            requests[2]["params"],
            json!({"sessionId":SESSION, "prompt":[{"type":"text","text":"Question"}]})
        );
    }

    #[test]
    fn refuses_permission_and_stops_instead_of_granting_it() {
        let output = fixture([json!({"jsonrpc":"2.0","id":"provider-request",
            "method":"session/request_permission","params":{"text":"fixture permission request"}
        })]);
        let mut writes = Vec::new();
        let error =
            exchange(&mut writes, output, "/fixture", "Question", Arc::default()).unwrap_err();
        assert_eq!(error, UNSUPPORTED);
        let requests = requests(&writes);
        assert_eq!(requests[3]["result"]["outcome"]["outcome"], "cancelled");
        assert_eq!(requests[4]["method"], "session/cancel");
    }

    struct StopOnPrompt {
        data: Vec<u8>,
        stop: Arc<AtomicBool>,
    }

    impl Write for StopOnPrompt {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.data.write(bytes)
        }

        fn flush(&mut self) -> std::io::Result<()> {
            if requests(&self.data)
                .last()
                .is_some_and(|value| value["method"] == "session/prompt")
            {
                self.stop.store(true, Ordering::Release);
            }
            Ok(())
        }
    }

    #[test]
    fn cancellation_requires_matching_terminal_evidence() {
        for (rows, expected) in [
            (
                vec![response(3, json!({"stopReason":"cancelled"}))],
                CANCEL_CONFIRMED,
            ),
            (
                vec![response(99, json!({"stopReason":"cancelled"}))],
                CANCEL_UNCONFIRMED,
            ),
            (
                vec![response(3, json!({"stopReason":"end_turn"}))],
                CANCEL_UNCONFIRMED,
            ),
        ] {
            let mut input = StopOnPrompt {
                data: Vec::new(),
                stop: Arc::default(),
            };
            let stop = Arc::clone(&input.stop);
            let error =
                exchange(&mut input, fixture(rows), "/fixture", "Question", stop).unwrap_err();
            assert_eq!(error, expected);
            let frames = requests(&input.data);
            assert_eq!(frames.len(), 4);
            assert_eq!(
                frames[3],
                json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":SESSION}})
            );
        }
    }

    #[test]
    fn pending_permissions_do_not_hide_confirmed_cancellation() {
        let output = fixture([
            json!({"jsonrpc":"2.0","id":9,"method":"session/request_permission"}),
            response(3, json!({"stopReason":"cancelled"})),
        ]);
        let mut input = StopOnPrompt {
            data: Vec::new(),
            stop: Arc::default(),
        };
        let stop = Arc::clone(&input.stop);
        assert_eq!(
            exchange(&mut input, output, "/fixture", "Question", stop).unwrap_err(),
            CANCEL_CONFIRMED
        );
        let frames = requests(&input.data);
        assert_eq!(frames[3]["method"], "session/cancel");
        assert_eq!(frames[4]["id"], 9);
        assert_eq!(frames[4]["result"]["outcome"]["outcome"], "cancelled");
    }

    #[test]
    fn large_command_notice_is_counted_without_accepting_large_callbacks_or_text() {
        let mut notice = update(SESSION, "available_commands_update", &"x".repeat(670_000));
        let mut peer = Peer::new(
            Vec::new(),
            fixture([
                notice.clone(),
                response(3, json!({"stopReason":"end_turn"})),
            ]),
        );
        peer.response(1).unwrap();
        peer.response(2).unwrap();
        let frame = peer.next().unwrap();
        assert!(frame.to_string().len() < 200);
        assert!(peer.bytes > 670_000);
        assert_eq!(peer.frames, 3);
        assert_eq!(peer.response(3).unwrap()["stopReason"], "end_turn");
        for (method, kind, id) in [
            (
                "session/request_permission",
                "available_commands_update",
                true,
            ),
            ("session/update", "available_commands_update", true),
            ("session/update", "agent_message_chunk", false),
        ] {
            notice["method"] = json!(method);
            notice["params"]["update"]["sessionUpdate"] = json!(kind);
            if id {
                notice["id"] = json!(5);
            } else {
                notice.as_object_mut().unwrap().remove("id");
            }
            let mut reader = Peer::new(Vec::new(), Cursor::new(format!("{notice}\n").into_bytes()));
            assert_eq!(reader.next().unwrap_err(), OUTPUT_LIMIT);
        }
        let mut peer = Peer::new(Vec::new(), Cursor::new(vec![b'x'; MAX_COMMANDS_LINE + 1]));
        assert_eq!(peer.next().unwrap_err(), OUTPUT_LIMIT);
    }
    #[test]
    fn bounds_frames_and_never_surfaces_provider_error_data() {
        let output = fixture([json!({"jsonrpc":"2.0","id":3,"error":{
            "code":-32000,"message":"private fixture detail"
        }})]);
        let error =
            exchange(Vec::new(), output, "/fixture", "Question", Arc::default()).unwrap_err();
        assert_eq!(error, REJECTED);
        let frame = Cursor::new(vec![b'x'; MAX_LINE + 4]);
        let error =
            exchange(Vec::new(), frame, "/fixture", "Question", Arc::default()).unwrap_err();
        assert_eq!(error, OUTPUT_LIMIT);
    }
}
