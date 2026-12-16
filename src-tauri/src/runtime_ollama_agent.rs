//! Local models get only this managed node's notes. The tool never accepts a
//! path, replaces a note, invokes a command or contacts a different endpoint.
use super::*;
use crate::runtime::{decode, message, Reply, Request, MAX_OUTPUT, STOP};
use std::path::Path;

#[cfg(test)]
mod tests {
    use super::*;
    fn request() -> Value {
        json!({"model":"fixture","messages":[{"role":"user","content":"draft"}]})
    }
    fn response(calls: Value) -> Value {
        json!({"model":"fixture","done":true,"done_reason":"stop","prompt_eval_count":5,"eval_count":3,
        "message":{"role":"assistant","content":"complete","tool_calls":calls}})
    }
    fn call(name: &str, args: Value) -> Value {
        json!([{"function":{"name":name,"arguments":args}}])
    }
    fn deadline() -> Instant {
        Instant::now() + Duration::from_secs(3)
    }
    #[test]
    fn only_a_local_tool_model_gets_bounded_node_notes() {
        assert!(capabilities(&json!({"capabilities":["completion","tools"]})).unwrap());
        assert!(!capabilities(&json!({"capabilities":["completion"]})).unwrap());
        assert!(capabilities(
            &json!({"capabilities":["tools","completion"],"remote_host":"other"})
        )
        .is_err());
        let root = crate::runtime::private_provider_dir()
            .unwrap()
            .canonicalize()
            .unwrap();
        let mut sent = 0;
        let reply = turns(
            request(),
            &root,
            &AtomicBool::new(false),
            deadline(),
            |body| {
                sent += 1;
                assert_eq!(body["model"], "fixture");
                Ok(match sent {
                    1 => response(call(
                        "create_note",
                        json!({"name":"run","text":"test result"}),
                    )),
                    2 => response(call("read_note", json!({"name":"run"}))),
                    3 => {
                        assert_eq!(body["messages"][4]["content"], "test result");
                        response(Value::Null)
                    }
                    _ => panic!("unexpected dispatch"),
                })
            },
        )
        .unwrap();
        assert_eq!((reply.input, reply.output), (Some(15), Some(9)));
        assert_eq!(
            note(
                &root,
                "create_note",
                &json!({"name":"run","text":"replacement"})
            )
            .unwrap(),
            "Name exists. No changes."
        );
        assert_eq!(
            note(&root, "read_note", &json!({"name":"run"})).unwrap(),
            "test result"
        );
        assert!(note(&root, "read_note", &json!({"name":"../run"})).is_err());
        assert!(note(&root, "shell", &json!({"name":"run"})).is_err());
        std::fs::remove_file(root.join("note-run.md")).unwrap();
        std::fs::remove_dir(root).unwrap();
    }
    #[test]
    fn stop_and_wrong_model_never_invoke_the_tool() {
        let root = crate::runtime::private_provider_dir()
            .unwrap()
            .canonicalize()
            .unwrap();
        let stop = AtomicBool::new(false);
        for cancel in [false, true] {
            let got = turns(request(), &root, &stop, deadline(), |_| {
                let mut row = response(call(
                    "create_note",
                    json!({"name":"example","text":"draft"}),
                ));
                if cancel {
                    stop.store(true, Ordering::Release)
                } else {
                    row["model"] = json!("other")
                }
                Ok(row)
            });
            assert!(got.is_err());
        }
        assert!(turns(request(), &root, &stop, deadline(), |_| panic!(
            "unexpected dispatch"
        ))
        .is_err());
        std::fs::remove_dir(root).unwrap();
    }
}

fn tools() -> Value {
    json!([
        {"type":"function","function":{"name":"create_note","description":"Create a new private Markdown note for this agent. Use a short alphanumeric name without an extension.",
            "parameters":{"type":"object","properties":{"name":{"type":"string"},"text":{"type":"string"}},"required":["name","text"],"additionalProperties":false}}},
        {"type":"function","function":{"name":"read_note","description":"Read a private note by its exact name.",
            "parameters":{"type":"object","properties":{"name":{"type":"string"}},"required":["name"],"additionalProperties":false}}}
    ])
}

fn note(dir: &Path, name: &str, args: &Value) -> Result<String, String> {
    let key = args["name"].as_str().ok_or(LOST)?;
    if key.is_empty()
        || key.len() > 48
        || !key
            .chars()
            .all(|c| c.is_alphanumeric() || c == '-' || c == '_')
    {
        return Err(LOST.into());
    }
    let path = dir.join(format!("note-{key}.md"));
    if !crate::text_io::allowed(&path) {
        return Err(LOST.into());
    }
    let count = args.as_object().ok_or(LOST)?.len();
    match name {
        "read_note" if count == 1 => {
            let doc = crate::text_io::read(&path)?;
            if !doc.exists {
                return Ok("Note does not exist.".into());
            }
            if doc.text.len() > 16384 {
                return Err(LOST.into());
            }
            Ok(doc.text)
        }
        "create_note" if count == 2 => {
            let text = args["text"].as_str().ok_or(LOST)?;
            if text.is_empty() || text.len() > 16384 || text.contains('\0') {
                return Err(LOST.into());
            }
            let mut file = match std::fs::File::create_new(path) {
                Ok(f) => f,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    return Ok("Name exists. No changes.".into())
                }
                Err(_) => return Err(LOST.into()),
            };
            file.write_all(text.as_bytes()).map_err(|_| LOST)?;
            Ok("Note saved.".into())
        }
        _ => Err(LOST.into()),
    }
}

// One shared deadline and a bounded number of round trips. An invalid tool
// call aborts the turn, including when its result would change the model.
fn turns(
    mut body: Value,
    dir: &Path,
    stop: &AtomicBool,
    deadline: Instant,
    mut post: impl FnMut(&Value) -> Result<Value, String>,
) -> Result<Reply, String> {
    let mut input = Some(0u64);
    let mut output = Some(0u64);
    body["tools"] = tools();
    for step in 0..=3 {
        if stop.load(Ordering::Acquire) {
            return Err(STOP.into());
        }
        if Instant::now() >= deadline {
            return Err(LOST.into());
        }
        if step == 3 {
            body.as_object_mut().ok_or(LOST)?.remove("tools");
        }
        let row = post(&body)?;
        if stop.load(Ordering::Acquire) {
            return Err(STOP.into());
        }
        let msg = &row["message"];
        if Instant::now() >= deadline
            || row["model"] != body["model"]
            || !local(&row)
            || row["done"] != true
            || row["done_reason"] != "stop"
            || msg["role"] != "assistant"
        {
            return Err(LOST.into());
        }
        input = input.and_then(|n| n.checked_add(row["prompt_eval_count"].as_u64()?));
        output = output.and_then(|n| n.checked_add(row["eval_count"].as_u64()?));
        let calls = &msg["tool_calls"];
        if calls.is_null() || calls.as_array().is_some_and(Vec::is_empty) {
            let mut answer = decode("ollama", &row.to_string())?;
            answer.input = input;
            answer.output = output;
            return Ok(answer);
        }
        if step == 3 || calls.as_array().is_none_or(|a| a.len() != 1) {
            return Err(LOST.into());
        }
        let function = &calls[0]["function"];
        let name = function["name"].as_str().ok_or(LOST)?;
        if function.to_string().len() > 32768 {
            return Err(LOST.into());
        }
        let result = note(dir, name, &function["arguments"])?;
        let messages = body["messages"].as_array_mut().ok_or(LOST)?;
        messages
            .push(json!({"role":"assistant","content":"","tool_calls":[{"function":function}]}));
        messages.push(json!({"role":"tool","tool_name":name,"content":result}));
    }
    Err(LOST.into())
}

pub(in crate::runtime) fn run(
    cmd: &mut Command,
    r: &Request,
    dir: &Path,
    stop: &AtomicBool,
) -> Result<Reply, String> {
    let body = serde_json::from_str(&message(r)).map_err(|_| LOST)?;
    let deadline = Instant::now() + Duration::from_secs(300);
    turns(body, dir, stop, deadline, |payload| {
        let mut worker = Worker(
            cmd.stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|_| LOST)?,
        );
        let mut input = worker.0.stdin.take().ok_or(LOST)?;
        let output = worker.0.stdout.take().ok_or(LOST)?;
        let bytes = payload.to_string();
        let writer = std::thread::Builder::new()
            .spawn(move || input.write_all(bytes.as_bytes()))
            .map_err(|_| LOST)?;
        let (status, buf) =
            crate::runtime_auth::read_probe(worker, output, MAX_OUTPUT, deadline, stop)
                .ok_or_else(|| {
                    if stop.load(Ordering::Acquire) {
                        STOP
                    } else {
                        LOST
                    }
                })?;
        if !status.success() || !matches!(writer.join(), Ok(Ok(()))) {
            return Err(LOST.into());
        }
        serde_json::from_slice(buf.strip_suffix(b"\n200").ok_or(LOST)?).map_err(|_| LOST.into())
    })
}
