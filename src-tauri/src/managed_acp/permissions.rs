//! ACP v1 callbacks belong to one live prompt. Provider IDs never leave this
//! transport, and UI choices map only to this request's exact option IDs.
use super::*;
use crate::questions::{Choice, Field, Pending, Prompt, Route};
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path};

#[cfg(all(test, unix))]
#[path = "duplex.rs"]
mod duplex;

const REQUEST: &str = "session/request_permission";
const TICK: Duration = Duration::from_millis(15);

pub(super) fn valid_id(s: &str) -> bool {
    !s.is_empty() && s.trim() == s && s.len() <= 256 && !s.chars().any(char::is_control)
}

fn id(v: &Value) -> Result<&str, String> {
    v.as_str()
        .filter(|s| valid_id(s))
        .ok_or_else(|| PROTOCOL_ERROR.into())
}

fn rpc_id(v: &Value) -> Result<String, String> {
    if let Some(n) = v.as_i64() {
        return Ok(n.to_string());
    }
    Ok(id(v)?.to_owned())
}

struct Request {
    rpc: Value,
    tool: String,
    options: Vec<String>,
    pending: Pending,
}

pub(super) struct Live<'a> {
    frames: mpsc::Receiver<Result<Value, String>>,
    route: Route,
    cwd: &'a str,
    // All three collections are bounded by the turn's frame and byte limits.
    tools: HashMap<String, Value>,
    seen_tools: HashSet<String>,
    seen_requests: HashSet<String>,
    active: Option<Request>,
}

impl<'a> Live<'a> {
    pub(super) fn new(
        mut reader: Peer<impl Write + Send + 'static, impl BufRead + Send + 'static>,
        route: Route,
        cwd: &'a str,
    ) -> Result<Self, String> {
        let (send, frames) = mpsc::sync_channel(4);
        thread::Builder::new()
            .name("acp-frames".into())
            .spawn(move || loop {
                let frame = reader.next();
                let finished = frame.is_err()
                    || frame
                        .as_ref()
                        .is_ok_and(|f| f["method"].is_null() && f["id"].as_i64() == Some(3));
                if send.send(frame).is_err() || finished {
                    break;
                }
            })
            .map_err(|_| IO_ERROR)?;
        Ok(Self {
            frames,
            route,
            cwd,
            tools: HashMap::new(),
            seen_tools: HashSet::new(),
            seen_requests: HashSet::new(),
            active: None,
        })
    }

    pub(super) fn cancel(
        &mut self,
        peer: &mut Peer<impl Write, impl BufRead>,
    ) -> Result<(), String> {
        if let Some(request) = self.active.take() {
            drop(request.pending);
            peer.send(reply(&request.rpc, None))?;
        }
        Ok(())
    }

    pub(super) fn next(
        &mut self,
        peer: &mut Peer<impl Write, impl BufRead>,
        stop: &AtomicBool,
    ) -> Result<Option<Value>, String> {
        // Always consume queued updates, withdrawals, terminal replies and EOF
        // before consulting the human response. Never block the reader on UI.
        match self.frames.recv_timeout(TICK) {
            Ok(frame) => return frame.map(Some),
            Err(mpsc::RecvTimeoutError::Disconnected) => return Err(IO_ERROR.into()),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        let Some(request) = &self.active else {
            return Ok(None);
        };
        if stop.load(Ordering::Acquire) {
            return Ok(None);
        }
        let answer = match request.pending.try_answer() {
            Ok(Some(answer)) => answer,
            Ok(None) => return Ok(None),
            Err(error) => {
                if stop.load(Ordering::Acquire) {
                    return Ok(None);
                }
                self.cancel(peer)?;
                return Err(error);
            }
        };
        let selection = if answer.answer.cancel {
            None
        } else {
            let [field] = answer.answer.fields.as_slice() else {
                return Err(PROTOCOL_ERROR.into());
            };
            let [index] = field.picks.as_slice() else {
                return Err(PROTOCOL_ERROR.into());
            };
            Some(request.options.get(*index).ok_or(PROTOCOL_ERROR)?.as_str())
        };
        if stop.load(Ordering::Acquire) {
            return Ok(None);
        }
        peer.send(reply(&request.rpc, selection))?;
        answer.submitted();
        self.active.take();
        Ok(None)
    }

    pub(super) fn handle(
        &mut self,
        frame: &Value,
        session: &str,
        peer: &mut Peer<impl Write, impl BufRead>,
    ) -> Result<bool, String> {
        let params = &frame["params"];
        let same_session = params["sessionId"].as_str() == Some(session);
        match frame["method"].as_str() {
            Some("$/cancel_request") if frame.get("id").is_none() => {
                let key = rpc_id(&params["requestId"])?;
                self.seen_requests.insert(key);
                if self
                    .active
                    .as_ref()
                    .is_some_and(|r| r.rpc == params["requestId"])
                {
                    self.cancel(peer)?;
                }
                return Ok(true);
            }
            Some("session/update") if same_session && frame.get("id").is_none() => {
                let update = &params["update"];
                if matches!(
                    update["sessionUpdate"].as_str(),
                    Some("tool_call" | "tool_call_update")
                ) {
                    let tool = id(&update["toolCallId"])?;
                    if self.active.as_ref().is_some_and(|r| r.tool == tool) {
                        // Even a partial change invalidates what the user saw.
                        self.cancel(peer)?;
                    }
                    if !self.seen_tools.contains(tool) {
                        if !update["status"].is_null() && update["status"] != "pending" {
                            self.seen_tools.insert(tool.into());
                            self.tools.remove(tool);
                        } else {
                            let prior = self.tools.entry(tool.into()).or_insert_with(|| json!({}));
                            merge(prior, update)?;
                        }
                    }
                }
                return Ok(false);
            }
            Some(REQUEST) => {}
            _ => return Ok(false),
        }
        let rpc = &frame["id"];
        if self.active.as_ref().is_some_and(|r| r.rpc == *rpc) {
            self.active.take(); // send just one cancellation for this ambiguous ID
            return Err(PROTOCOL_ERROR.into());
        }
        if !same_session
            || self.active.is_some()
            || frame.get("result").is_some()
            || frame.get("error").is_some()
            || !self.seen_requests.insert(rpc_id(rpc)?)
        {
            return Err(PROTOCOL_ERROR.into());
        }
        let call = &params["toolCall"];
        let tool = id(&call["toolCallId"])?;
        if !self.seen_tools.insert(tool.into())
            || (!call["status"].is_null() && call["status"] != "pending")
        {
            return Err(PROTOCOL_ERROR.into());
        }
        let mut details = self.tools.remove(tool).unwrap_or_else(|| json!({}));
        merge(&mut details, call)?;
        let (prompt, options) = prompt(&details, &params["options"], self.cwd)?;
        let pending = self.route.open(prompt)?;
        self.active = Some(Request {
            rpc: rpc.clone(),
            tool: tool.into(),
            options,
            pending,
        });
        Ok(true)
    }
}

fn reply(rpc: &Value, option: Option<&str>) -> Value {
    let outcome = match option {
        Some(option) => json!({"outcome":"selected","optionId":option}),
        None => json!({"outcome":"cancelled"}),
    };
    json!({"jsonrpc":"2.0","id":rpc,"result":{"outcome":outcome}})
}

// ACP ToolCallUpdate can be just an ID. Use only reports from this session,
// never an old call or an inference from prose.
fn merge(details: &mut Value, update: &Value) -> Result<(), String> {
    for (k, v) in update.as_object().ok_or(PROTOCOL_ERROR)? {
        if !v.is_null()
            && !matches!(
                k.as_str(),
                "sessionUpdate" | "toolCallId" | "status" | "_meta"
            )
        {
            details[k] = v.clone();
        }
    }
    Ok(())
}

fn sensitive(text: &str) -> bool {
    let s = text.to_ascii_lowercase();
    [
        "secret",
        "password",
        "passwd",
        "credential",
        "token",
        "api_key",
        "apikey",
        "api-key",
        "authorization",
        "bearer",
        "private key",
        "access_key",
        "cookie",
        ".env",
        ".ssh",
        "id_rsa",
        "id_ed25519",
        "sk-",
        "ghp_",
        "github_pat_",
        "akia",
        "xoxb-",
        "://",
        ".pem",
        ".p12",
        ".key",
    ]
    .iter()
    .any(|needle| s.contains(needle)) || text.chars().any(|c| {
        c.is_control()
            || matches!(c,'\u{200b}'..='\u{200f}'|'\u{2028}'..='\u{202e}'|'\u{2060}'..='\u{206f}')
    })
}

// This is a strict check of the operation described by the agent, not an OS
// sandbox. The client never reads the path or provides a filesystem capability.
fn concrete_read(call: &Value, cwd: &str) -> bool {
    if call["kind"] != "read"
        || !call["title"].as_str().is_some_and(valid_id)
        || !call["name"].is_null()
            && !call["name"].as_str().is_some_and(|name| {
                matches!(
                    name.to_ascii_lowercase().as_str(),
                    "read" | "read_file" | "readfile" | "read_text_file" | "readtextfile"
                )
            })
        || !call.as_object().is_some_and(|map| {
            map.keys().all(|key| {
                matches!(
                    key.as_str(),
                    "title" | "name" | "kind" | "rawInput" | "locations" | "content"
                )
            })
        })
        || !call["content"].is_null() && !call["content"].as_array().is_some_and(Vec::is_empty)
    {
        return false;
    }
    let Some(input) = call["rawInput"].as_object() else {
        return false;
    };
    let mut path = None;
    for (key, value) in input {
        match key.as_str() {
            "path" | "file_path" | "filePath" if path.is_none() && value.is_string() => {
                path = value.as_str()
            }
            "offset" | "limit" | "line" | "startLine" | "endLine" if value.is_u64() => {}
            _ => return false,
        }
    }
    let Some(path) = path else { return false };
    if path.is_empty()
        || path.trim() != path
        || path.contains(['*', '?', '~', '$', '\u{60}'])
        || path.starts_with("//")
        || (!cfg!(windows) && path.contains(['\\', ':']))
    {
        return false;
    }
    let root = Path::new(cwd);
    let full = root.join(path);
    let Ok(relative) = full.strip_prefix(root) else {
        return false;
    };
    if !root.is_absolute() || relative.as_os_str().is_empty() ||
        !relative.components().all(|c| matches!(c, Component::Normal(part)
            if !crate::artifact_sources::skip_code_component(&part.to_string_lossy(), cfg!(windows)))) {
        return false;
    }
    call["locations"].is_null()
        || call["locations"].as_array().is_some_and(|locations| {
            locations.iter().all(|loc| {
                loc["path"].as_str().is_some_and(|p| root.join(p) == full)
                    && loc.as_object().is_some_and(|map| {
                        map.keys()
                            .all(|k| k == "path" || (k == "line" && loc[k].is_u64()))
                    })
            })
        })
}

fn prompt(call: &Value, options: &Value, cwd: &str) -> Result<(Prompt, Vec<String>), String> {
    let options = options
        .as_array()
        .filter(|o| (1..=32).contains(&o.len()))
        .ok_or(PROTOCOL_ERROR)?;
    let mut identifiers = HashSet::new();
    let mut once = HashMap::new();
    for option in options {
        let key = id(&option["optionId"])?;
        let name = id(&option["name"])?;
        let kind = id(&option["kind"])?;
        if !identifiers.insert(key) {
            return Err(PROTOCOL_ERROR.into());
        }
        match kind {
            "allow_always" | "reject_always" => continue,
            "allow_once" | "reject_once" => {
                if once.insert(kind, (key, name)).is_some() {
                    return Err(PROTOCOL_ERROR.into());
                }
            }
            _ => return Err(PROTOCOL_ERROR.into()),
        }
    }
    // Never relay tool output, file contents or arbitrary extension fields.
    let mut shown = json!({});
    for key in ["kind", "name", "title", "rawInput", "locations"] {
        if !call[key].is_null() {
            shown[key] = call[key].clone();
        }
    }
    let brief = format!(
        "Working directory  {cwd}\nAgent request\n{}",
        serde_json::to_string_pretty(&shown).map_err(|_| PROTOCOL_ERROR)?
    );
    let hidden = brief.len() > 7800 || sensitive(cwd) || sensitive(&shown.to_string());
    let mut choices = Vec::new();
    let mut ids = Vec::new();
    let mut allowed = false;
    for (kind, label, grant) in [
        ("reject_once", "Reject once", false),
        ("allow_once", "Allow once", true),
    ] {
        let Some(&(key, name)) = once.get(kind) else {
            continue;
        };
        let scope = format!("{key} {name}").to_ascii_lowercase();
        if [
            "always",
            "remember",
            "permanent",
            "session",
            "never",
            "all future",
            "始终",
            "总是",
            "永远",
        ]
        .iter()
        .any(|w| scope.contains(w))
            || grant
                && (hidden
                    || sensitive(name)
                    || !concrete_read(call, cwd)
                    || scope.contains("reject")
                    || scope.contains("deny"))
            || !grant && (scope.contains("allow") || scope.contains("approve"))
        {
            continue;
        }
        choices.push(Choice {
            label: label.into(),
            description: if sensitive(name) {
                String::new()
            } else {
                name.into()
            },
            grant,
        });
        ids.push(key.into());
        allowed |= grant;
    }
    if choices.is_empty() {
        return Err(UNSUPPORTED.into());
    }
    let detail = if hidden {
        "Details hidden because they may contain sensitive data or exceed the display limit. Only rejection is available.".to_string()
    } else if !allowed {
        format!("{brief}\nOnly an explicit one-time read of one file in this directory can be allowed. Other or incomplete requests can only be rejected.")
    } else {
        brief
    };
    Ok((
        Prompt {
            title: "Tool permission".into(),
            detail,
            permission: true,
            fields: vec![Field {
                question: "How should the agent handle this request?".into(),
                options: choices,
                free: false,
                multi: false,
            }],
        },
        ids,
    ))
}
