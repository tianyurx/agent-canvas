//! One ephemeral Claude Code turn, using its bidirectional stream-json protocol.
//! The provider request ID and original questions stay on the native side.
use crate::questions::{Answer, Choice, Field, Pending, Prompt, Route};
use crate::runtime::ToolMode;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    io::{BufRead, Read, Write},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread,
    time::{Duration, Instant},
};

const IO: &str = "Claude Code closed the conversation before it finished.";
const INVALID: &str = "Claude Code returned an invalid or unsupported response.";
const LIMIT: &str = "Claude Code exceeded the response limit.";
const MAX_LINE: usize = 1024 * 1024;
const MAX_TOTAL: usize = 4 * MAX_LINE;
const ASK: &str = "AskUserQuestion";

struct Request {
    pending: Pending,
    payload: Payload,
}
enum Payload {
    Questions(Value),
    Tool(Value),
}

// Only the native request supplies the tool arguments. The UI returns a
// single choice, never arguments or persistent permission changes.
fn tool_prompt(mode: ToolMode, request: &Value, cwd: &str) -> Option<Prompt> {
    let name = request["tool_name"].as_str()?;
    let input = &request["input"];
    if name == ASK
        || !mode.claude_tools().split(',').any(|t| t == name)
        || !input.is_object()
        || input.as_object()?.is_empty()
    {
        return None;
    }
    let args = serde_json::to_string_pretty(input).ok()?;
    let detail = format!("Working folder: {cwd}\n{name}\n{args}");
    if detail.len() > 8192 {
        return None;
    }
    Some(Prompt {
        title: format!("Claude Code · {name}"),
        detail,
        permission: true,
        fields: vec![Field {
            question: format!("Allow this {name} request once?"),
            multi: false,
            free: false,
            options: vec![
                Choice {
                    label: "Decline".into(),
                    description: "Do not run this tool.".into(),
                    grant: false,
                },
                Choice {
                    label: "Allow once".into(),
                    description: "Only these arguments for this request.".into(),
                    grant: true,
                },
            ],
        }],
    })
}

fn decide(id: &str, payload: &Payload, submission: &Answer) -> Result<Value, String> {
    match payload {
        Payload::Questions(questions) => answer(id, questions, submission),
        Payload::Tool(input) => {
            let allow = !submission.cancel
                && submission.fields.len() == 1
                && submission.fields[0].picks == [1]
                && submission.fields[0].text.is_empty();
            Ok(response(
                id,
                if allow {
                    json!({"behavior":"allow","updatedInput":input})
                } else {
                    json!({"behavior":"deny","message":"The user declined this request."})
                },
            ))
        }
    }
}

fn prompt(questions: &Value) -> Option<Prompt> {
    let rows = questions.as_array()?;
    if !(1..=4).contains(&rows.len()) {
        return None;
    }
    let mut fields = vec![];
    let mut names = HashSet::new();
    for row in rows {
        let question = row["question"].as_str()?;
        let choices = row["options"].as_array()?;
        if !names.insert(question.trim()) || !(2..=4).contains(&choices.len()) {
            return None;
        }
        let mut options = vec![];
        for item in choices {
            let mut description = item["description"].as_str()?.to_owned();
            if let Some(preview) = item.get("preview") {
                description.push('\n');
                description.push_str(preview.as_str()?);
            }
            options.push(Choice {
                label: item["label"].as_str()?.into(),
                description,
                grant: false,
            });
        }
        fields.push(Field {
            question: question.into(),
            multi: row["multiSelect"].as_bool()?,
            free: true,
            options,
        });
    }
    Some(Prompt {
        title: "Claude asks".into(),
        detail: "Your answer goes to this Claude Code turn. Do not enter passwords, tokens or verification codes.".into(),
        fields,
        permission: false,
    })
}

fn response(id: &str, decision: Value) -> Value {
    json!({"type":"control_response","response":{
        "subtype":"success","request_id":id,"response":decision
    }})
}

// The SDK takes the original questions plus a map keyed by exact question text.
// Only the broker-validated indices are translated to model-supplied labels.
fn answer(id: &str, questions: &Value, answer: &Answer) -> Result<Value, String> {
    if answer.cancel {
        return Ok(response(
            id,
            json!({"behavior":"deny","message":"The user declined to answer."}),
        ));
    }
    let mut answers = serde_json::Map::new();
    for (i, field) in answer.fields.iter().enumerate() {
        let question = &questions[i];
        let value = if field.picks.is_empty() {
            field.text.clone()
        } else {
            field
                .picks
                .iter()
                .map(|&index| question["options"][index]["label"].as_str().ok_or(INVALID))
                .collect::<Result<Vec<_>, _>>()?
                .join(", ")
        };
        answers.insert(
            question["question"].as_str().ok_or(INVALID)?.into(),
            Value::String(value),
        );
    }
    Ok(response(
        id,
        json!({"behavior":"allow","updatedInput":{
            "questions":questions,"answers":answers
        }}),
    ))
}

fn write(input: &mut impl Write, frame: Value) -> Result<(), String> {
    let mut bytes = serde_json::to_vec(&frame).map_err(|_| INVALID)?;
    bytes.push(b'\n');
    if bytes.len() > MAX_LINE {
        return Err(LIMIT.into());
    }
    input
        .write_all(&bytes)
        .and_then(|_| input.flush())
        .map_err(|_| IO.into())
}

// Read independently so a control_cancel_request, a disconnect or a terminal
// result invalidates a visible question even while the user is deciding.
fn read(
    mut output: impl BufRead,
    tx: &mpsc::SyncSender<Result<String, String>>,
) -> Result<(), String> {
    let mut bytes = 0;
    for _ in 0..4096 {
        let mut line = String::new();
        let count = (&mut output)
            .take(MAX_LINE as u64 + 1)
            .read_line(&mut line)
            .map_err(|_| IO)?;
        if count == 0 {
            return Ok(());
        }
        bytes += count;
        if count > MAX_LINE || bytes > MAX_TOTAL {
            return Err(LIMIT.into());
        }
        if !line.trim().is_empty() && tx.send(Ok(line)).is_err() {
            return Ok(());
        }
    }
    Err(LIMIT.into())
}

fn request_id(frame: &Value) -> Result<&str, String> {
    frame["request_id"]
        .as_str()
        .filter(|s| !s.trim().is_empty() && s.len() <= 256 && !s.contains(char::is_control))
        .ok_or_else(|| INVALID.into())
}

#[cfg(test)]
pub(crate) fn exchange(
    input: impl Write + Send + 'static,
    output: impl BufRead + Send + 'static,
    body: &str,
    stop: Arc<AtomicBool>,
    route: Route,
) -> Result<String, String> {
    exchange_mode(input, output, body, stop, route, ToolMode::Legacy, None, "")
}

pub(crate) fn exchange_mode(
    input: impl Write + Send + 'static,
    output: impl BufRead + Send + 'static,
    body: &str,
    stop: Arc<AtomicBool>,
    route: Route,
    mode: ToolMode,
    sid: Option<&str>,
    cwd: &str,
) -> Result<String, String> {
    let (tx, rx) = mpsc::sync_channel(4);
    let stopped = || stop.load(Ordering::Acquire);
    let mut input = Some(input);
    if stopped() || body.trim().is_empty() || body.len() > 128 * 1024 {
        return Err(crate::managed_acp::NOT_SENT.into());
    }
    thread::Builder::new()
        .name("claude-stream".into())
        .spawn(move || {
            if let Err(error) = read(output, &tx) {
                let _ = tx.send(Err(error));
            }
        })
        .map_err(|_| crate::managed_acp::NOT_SENT)?;
    write(
        input.as_mut().ok_or(IO)?,
        json!({
            "type":"user","session_id":sid.unwrap_or_default(),"parent_tool_use_id":null,
            "message":{"role":"user","content":body}
        }),
    )?;
    let mut pending: HashMap<String, Request> = HashMap::new();
    let mut verified = false;
    let mut seen = HashSet::new();
    let mut terminal = None;
    let mut deadline = Instant::now() + Duration::from_secs(300);
    loop {
        if stopped() || Instant::now() >= deadline {
            return Err(IO.into());
        }
        let line = match rx.recv_timeout(Duration::from_millis(20)) {
            Ok(line) => line?,
            Err(mpsc::RecvTimeoutError::Disconnected) => return terminal.ok_or_else(|| IO.into()),
            Err(mpsc::RecvTimeoutError::Timeout) => {
                // Drain provider frames first. Canceled and finished requests have no reply.
                for id in pending.keys().cloned().collect::<Vec<_>>() {
                    let request = &pending[&id];
                    if let Some(submission) = request.pending.try_answer()? {
                        let frame = decide(&id, &request.payload, &submission.answer)?;
                        if stopped() {
                            return Err(IO.into());
                        }
                        write(input.as_mut().ok_or(IO)?, frame)?;
                        submission.submitted();
                        pending.remove(&id);
                    }
                }
                continue;
            }
        };
        let frame: Value = serde_json::from_str(&line).map_err(|_| INVALID)?;
        if let (Some(expected), Some(actual)) = (sid, frame.get("session_id")) {
            if actual != expected {
                return Err(INVALID.into());
            }
        }
        match frame["type"].as_str().ok_or(INVALID)? {
            "result" => {
                pending.clear();
                drop(input.take());
                if sid.is_some_and(|expected| frame["session_id"] != expected)
                    || frame["subtype"] != "success"
                    || frame["is_error"] != false
                    || frame["result"].as_str().is_none_or(|s| s.trim().is_empty())
                {
                    return Err(INVALID.into());
                }
                terminal = Some(line);
                deadline = Instant::now() + Duration::from_secs(3);
            }
            "control_cancel_request" => {
                pending.remove(request_id(&frame)?);
            }
            "control_request" if terminal.is_none() => {
                let id = request_id(&frame)?;
                if seen.len() >= 64 || !seen.insert(id.to_owned()) {
                    return Err(INVALID.into());
                }
                let request = &frame["request"];
                let can_use = request["subtype"] == "can_use_tool";
                if can_use && request["tool_name"] == ASK && (sid.is_none() || verified) {
                    let questions = &request["input"]["questions"];
                    if let Some(item) = prompt(questions).and_then(|p| route.open(p).ok()) {
                        pending.insert(
                            id.into(),
                            Request {
                                pending: item,
                                payload: Payload::Questions(questions.clone()),
                            },
                        );
                        continue;
                    }
                }
                if can_use && verified {
                    if let Some(item) =
                        tool_prompt(mode, request, cwd).and_then(|p| route.open(p).ok())
                    {
                        pending.insert(
                            id.into(),
                            Request {
                                pending: item,
                                payload: Payload::Tool(request["input"].clone()),
                            },
                        );
                        continue;
                    }
                }
                let denied = if can_use {
                    response(
                        id,
                        json!({"behavior":"deny","message":"This tool request is unavailable in Canvas."}),
                    )
                } else {
                    json!({"type":"control_response","response":{
                        "subtype":"error","request_id":id,"error":"Unsupported control request."
                    }})
                };
                if stopped() {
                    return Err(IO.into());
                }
                write(input.as_mut().ok_or(IO)?, denied)?;
            }
            "system" if frame["subtype"] == "init" => {
                if verified
                    || sid.is_some_and(|expected| frame["session_id"] != expected)
                    || frame["tools"].as_array().is_some_and(|tools| {
                        tools
                            .iter()
                            .any(|name| !mode.claude_tools().split(',').any(|t| name == t))
                    })
                {
                    return Err(INVALID.into());
                }
                verified = true;
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests;
