// Keep discovery inexpensive. Only the selected tag receives a capability
// check, before any task or conversation text is passed to the local service.
use super::{curl, TurnFailure, Worker, LOST};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    io::Write,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

const UNAVAILABLE: &str = "Start the local Ollama service and try again.";
const UNSUITABLE: &str = "Choose one installed local Ollama chat model. No message was sent.";
const LIMIT: u64 = 1_048_576;

fn metadata(model: Option<&str>, stop: &AtomicBool) -> Result<Value, String> {
    if stop.load(Ordering::Acquire) {
        return Err(crate::managed_acp::NOT_SENT.into());
    }
    let deadline = Instant::now() + Duration::from_secs(4);
    let mut cmd = Command::new(curl().ok_or("System curl is missing.")?);
    super::isolate_child(&mut cmd);
    cmd.args([
        "--disable",
        "--noproxy",
        "*",
        "--fail",
        "--silent",
        "--max-time",
        "4",
        "--max-filesize",
        "1048576",
        "--write-out",
        "\n%{http_code}",
    ]);
    if model.is_some() {
        cmd.args([
            "--header",
            "Content-Type: application/json",
            "--data-binary",
            "@-",
            "http://127.0.0.1:11434/api/show",
        ])
        .stdin(Stdio::piped());
    } else {
        cmd.arg("http://127.0.0.1:11434/api/tags")
            .stdin(Stdio::null());
    }
    let mut worker = Worker(
        cmd.stderr(Stdio::null())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|_| UNAVAILABLE)?,
    );
    if let Some(tag) = model {
        let mut stdin = worker.0.stdin.take().ok_or(UNAVAILABLE)?;
        stdin
            .write_all(json!({"model":tag}).to_string().as_bytes())
            .map_err(|_| UNAVAILABLE)?;
    }
    let output = worker.0.stdout.take().ok_or(UNAVAILABLE)?;
    // Four extra bytes for the newline and the three-digit HTTP status.
    let (status, buf) = crate::runtime_auth::read_probe(worker, output, LIMIT + 4, deadline, stop)
        .ok_or(UNAVAILABLE)?;
    if !status.success() {
        return Err(UNAVAILABLE.into());
    }
    let body = buf.strip_suffix(b"\n200").ok_or(UNAVAILABLE)?;
    serde_json::from_slice(body).map_err(|_| UNAVAILABLE.into())
}

fn local(row: &Value) -> bool {
    row.is_object()
        && row["remote_host"].is_null()
        && row["remote_model"].is_null()
        && row["error"].is_null()
}

fn installed(data: &Value) -> Result<Vec<String>, String> {
    if !local(data) {
        return Err(UNAVAILABLE.into());
    }
    // Count all names, even on rejected rows. A duplicate with a remote
    // alias cannot make an ambiguous local destination safe.
    let mut tags = BTreeMap::new();
    for row in data["models"].as_array().ok_or(UNAVAILABLE)? {
        if let Some(name) = row["name"].as_str() {
            let usable = local(row)
                && row["size"].as_u64().is_some_and(|n| n > 0)
                && !name.is_empty()
                && name.len() <= 128
                && !name.to_ascii_lowercase().contains("cloud")
                && !name.chars().any(char::is_control);
            tags.entry(name)
                .and_modify(|flag| *flag = false)
                .or_insert(usable);
        }
    }
    Ok(tags
        .into_iter()
        .filter(|(_, usable)| *usable)
        .take(256)
        .map(|(name, _)| name.to_owned())
        .collect())
}

pub(super) fn local_tags() -> Result<Vec<String>, String> {
    installed(&metadata(None, &AtomicBool::new(false))?)
}

fn supports_chat(row: &Value) -> bool {
    local(row)
        && row["capabilities"]
            .as_array()
            .is_some_and(|caps| caps.iter().any(|v| v == "completion"))
}

#[path = "runtime_ollama_agent.rs"]
pub(super) mod agent;

pub(super) fn check_model(tag: &str, stop: &AtomicBool) -> Result<bool, String> {
    if !installed(&metadata(None, stop)?)?.iter().any(|s| s == tag) {
        return Err(UNSUITABLE.into());
    }
    capabilities(&metadata(Some(tag), stop)?)
}
fn capabilities(row: &Value) -> Result<bool, String> {
    if !supports_chat(row) {
        return Err(UNSUITABLE.into());
    }
    Ok(row["capabilities"]
        .as_array()
        .is_some_and(|caps| caps.iter().any(|x| x == "tools")))
}

pub(super) fn http_body(output: &str) -> Result<&str, String> {
    output.strip_suffix("\n200").ok_or_else(|| LOST.into())
}

pub(super) fn confirm_model(expected: &str, actual: Option<&str>) -> Result<(), TurnFailure> {
    if actual != Some(expected) {
        return Err(TurnFailure::unknown());
    }
    Ok(())
}

pub(super) fn validate_reply(row: &Value) -> Result<(), String> {
    let message = &row["message"];
    let calls = &message["tool_calls"];
    if !local(row)
        || row["done"] != true
        || row["done_reason"] != "stop"
        || !row["model"].as_str().is_some_and(|s| !s.is_empty())
        || message["role"] != "assistant"
        || !(calls.is_null() || calls.as_array().is_some_and(Vec::is_empty))
    {
        return Err(LOST.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn require_http_success_and_the_exact_selected_tag() {
        assert_eq!(http_body("{}\n200").unwrap(), "{}");
        for raw in ["{}", "{}\n302", "{}\n201", "{}\n404"] {
            assert_eq!(http_body(raw).unwrap_err(), LOST);
        }
        assert!(confirm_model("text:1", Some("text:1")).is_ok());
        for actual in [None, Some("text:2"), Some("Text:1")] {
            assert_eq!(
                confirm_model("text:1", actual).unwrap_err().delivery,
                super::super::Delivery::Unknown
            );
        }
    }

    #[test]
    fn filters_ambiguous_or_remote_tags_before_checking_the_selected_model() {
        let data = json!({"models":[{"name":"text:1","size":9},{"name":"dup","size":1},
            {"name":"dup","remote_host":"elsewhere"},{"name":"up","size":9,"remote_model":"elsewhere"},
            {"name":"CLOUD:tag","size":1},{"name":"missing","size":0},{"name":"bad","size":1,"error":"private"}]});
        assert_eq!(installed(&data).unwrap(), vec!["text:1"]);
        assert!(installed(&json!({"models":[],"error":"private"})).is_err());
        assert!(supports_chat(
            &json!({"capabilities":["completion","tools"]})
        ));
        for row in [
            json!({}),
            json!({"capabilities":["embedding"]}),
            json!({"capabilities":"completion"}),
            json!({"capabilities":["completion"],"remote_model":"other"}),
            json!({"capabilities":["completion"],"remote_host":"other"}),
        ] {
            assert!(!supports_chat(&row));
        }
    }

    #[test]
    fn partial_or_tool_responses_never_count_as_completed_text() {
        let ok = json!({"done":true,"done_reason":"stop","model":"text:1","message":{"role":"assistant","content":"private","tool_calls":[]}});
        assert!(validate_reply(&ok).is_ok());
        for (field, bad) in [
            ("done", json!(false)),
            ("done_reason", json!("length")),
            ("done_reason", Value::Null),
            ("remote_host", json!("r")),
            ("remote_model", json!("m")),
            ("model", Value::Null),
            ("error", json!("private")),
        ] {
            let mut row = ok.clone();
            row[field] = bad;
            assert_eq!(validate_reply(&row).unwrap_err(), LOST);
        }
        for bad in [json!([{}]), json!({}), json!(true)] {
            let mut row = ok.clone();
            row["message"]["tool_calls"] = bad;
            assert_eq!(validate_reply(&row).unwrap_err(), LOST);
        }
    }
}
