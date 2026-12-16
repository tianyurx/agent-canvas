//! Cloud directories are opt-in. Never return model instructions, raw CLI
//! output, web credentials, transcripts or API errors across the bridge.
use crate::runtime::{curl, provider_command, Worker};
use crate::runtime_auth::read_probe;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    io::Write,
    process::{Command, Stdio},
    sync::{atomic::AtomicBool, LazyLock, Mutex},
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, &'static str>;
const INVALID: &str = "invalid-response";
const UNAVAILABLE: &str = "unavailable";
const UNCERTAIN: &str = "unconfirmed";
const LIMIT: usize = 100;

fn identifier(id: &str, prefix: &str) -> bool {
    id.starts_with(prefix)
        && id.len() > prefix.len()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
fn text<'a>(row: &'a Value, field: &str) -> &'a str {
    row[field].as_str().unwrap_or_default()
}
fn label(value: &str) -> String {
    value
        .chars()
        .filter(|c| !c.is_control())
        .take(180)
        .collect()
}

fn output(mut cmd: Command, config: Option<&str>) -> Result<Vec<u8>> {
    let start = Instant::now();
    let mut worker = Worker(
        cmd.stdin(if config.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| UNAVAILABLE)?,
    );
    let writer = if let Some(input) = config {
        let mut stdin = worker.0.stdin.take().ok_or(UNAVAILABLE)?;
        let bytes = input.as_bytes().to_vec();
        Some(
            std::thread::Builder::new()
                .spawn(move || stdin.write_all(&bytes))
                .map_err(|_| UNAVAILABLE)?,
        )
    } else {
        None
    };
    let pipe = worker.0.stdout.take().ok_or(UNAVAILABLE)?;
    let (status, bytes) = read_probe(
        worker,
        pipe,
        4 * 1024 * 1024,
        start + Duration::from_secs(18),
        &AtomicBool::new(false),
    )
    .ok_or(UNAVAILABLE)?;
    if !status.success() {
        return Err(UNAVAILABLE);
    }
    if let Some(writer) = writer {
        writer
            .join()
            .map_err(|_| UNAVAILABLE)?
            .map_err(|_| UNAVAILABLE)?;
    }
    Ok(bytes)
}

// Older CLIs expose cloud list. A cloud TUI, local thread/list or a signed-in
// state alone is insufficient evidence of a machine-readable task directory.
fn codex() -> Result<Value> {
    let command = || provider_command("codex").map_err(|_| "cli-missing");
    let mut probe = command()?;
    probe.args(["cloud", "list", "--help"]);
    let help = output(probe, None).map_err(|_| "cli-unsupported")?;
    let help = String::from_utf8_lossy(&help);
    if !help.contains("cloud list") || !help.contains("--json") {
        return Err("cli-unsupported");
    }
    let mut cmd = command()?;
    cmd.args(["cloud", "list", "--limit", "20", "--json"]);
    let value: Value = serde_json::from_slice(&output(cmd, None)?).map_err(|_| INVALID)?;
    codex_rows(&value)
}
fn codex_rows(v: &Value) -> Result<Value> {
    let tasks = v["tasks"].as_array().ok_or(INVALID)?;
    let mut rows = vec![];
    for t in tasks.iter().take(LIMIT) {
        let id = text(t, "id");
        if !identifier(id, "task_") {
            return Err(INVALID);
        }
        rows.push(json!({"id":id,"title":label(text(t,"title")),
            "projectId":label(text(t,"environment_id")),"project":label(text(t,"environment_label")),
            "updated":label(text(t,"updated_at")),"status":label(text(t,"status"))}));
    }
    Ok(json!({"rows":rows,"more":tasks.len()>LIMIT||!text(v,"cursor").is_empty()}))
}

// The only credential source is the API key in this process's environment.
// No cookie store, Claude Desktop data, CLI token or user-supplied host.
fn api(path: &str, body: Option<&Value>) -> Result<Value> {
    let key = std::env::var("ANTHROPIC_API_KEY").map_err(|_| "api-key-missing")?;
    if key.is_empty()
        || key.len() > 1024
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b))
    {
        return Err("api-key-missing");
    }
    let mut config = format!("header = \"Authorization: Bearer {key}\"\n");
    if let Some(value) = body {
        let data = serde_json::to_string(&value.to_string()).map_err(|_| INVALID)?;
        config.push_str(&format!("data = {data}\n"));
    }
    let mut cmd = Command::new(curl().ok_or(UNAVAILABLE)?);
    cmd.env_clear().args([
        "--disable",
        "--silent",
        "--proto",
        "=https",
        "--connect-timeout",
        "5",
        "--max-time",
        "15",
        "--max-filesize",
        "4194304",
        "--header",
        "Content-Type: application/json",
        "--header",
        "anthropic-version: 2026-10-21",
        "--header",
        "anthropic-beta: managed-agents-2026-04-01",
        "--write-out",
        "\n%{response_code}",
        "--config",
        "-",
        "--url",
        &format!("https://api.anthropic.com/v1/sessions{path}"),
    ]);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let bytes = output(cmd, Some(&config))?;
    if bytes.ends_with(b"\n401") || bytes.ends_with(b"\n403") {
        return Err("denied");
    }
    if bytes.ends_with(b"\n404") {
        return Err("not-found");
    }
    let data = bytes.strip_suffix(b"\n200").ok_or(UNAVAILABLE)?;
    serde_json::from_slice(data).map_err(|_| INVALID)
}

fn session(row: &Value) -> Result<Value> {
    let id = text(row, "id");
    if !identifier(id, "sesn_") || text(row, "type") != "session" {
        return Err(INVALID);
    }
    Ok(
        json!({"id":id,"title":label(text(row,"title")),"status":label(text(row,"status")),
        "projectId":label(text(row,"environment_id")),"updated":label(text(row,"updated_at"))}),
    )
}

fn directory(v: &Value, parent: Option<&str>) -> Result<Value> {
    let data = v["data"].as_array().ok_or(INVALID)?;
    let mut rows = vec![];
    for t in data.iter().take(LIMIT) {
        if let Some(sid) = parent {
            let id = text(t, "id");
            let ancestor = text(t, "parent_thread_id");
            if text(t, "session_id") != sid
                || !identifier(id, "sthr_")
                || text(t, "type") != "session_thread"
                || !(t["parent_thread_id"].is_null() || identifier(ancestor, "sthr_"))
            {
                return Err(INVALID);
            }
            rows.push(
                json!({"id":id,"parent":ancestor,"status":label(text(t,"status")),
                "title":label(text(&t["agent"],"name")),"updated":label(text(t,"updated_at"))}),
            );
        } else {
            rows.push(session(t)?);
        }
    }
    Ok(
        json!({"rows":rows,"more":data.len()>LIMIT||!text(v,"next_page").is_empty()||v["has_more"]==true}),
    )
}

#[tauri::command]
pub(crate) async fn cloud_sessions_list(source: String, parent: Option<String>) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || match (source.as_str(), parent.as_deref()) {
        ("codex", None) => codex(),
        ("managed", None) => directory(&api("?limit=50", None)?, None),
        ("managed", Some(id)) if identifier(id, "sesn_") => {
            directory(&api(&format!("/{id}/threads?limit=100"), None)?, Some(id))
        }
        ("lookup", Some(id)) if identifier(id, "sesn_") => {
            let row = session(&api(&format!("/{id}"), None)?)?;
            if row["id"] != id {
                return Err(INVALID);
            }
            Ok(json!({"rows":[row],"more":false}))
        }
        _ => Err(INVALID),
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

// A failed connection after POST may still represent a delivered message.
// Reserve a revision before transmission and never retry it automatically.
type Ledger = Mutex<HashSet<(String, [u8; 32])>>;
static SUBMITTED: LazyLock<Ledger> = LazyLock::new(Default::default);

fn reserve(ledger: &Ledger, id: &str, key: &str) -> Result<()> {
    let mut locked = ledger.lock().map_err(|_| UNCERTAIN)?;
    if locked.len() >= 1024 || !locked.insert((id.into(), Sha256::digest(key.as_bytes()).into())) {
        return Err("duplicate");
    }
    Ok(())
}
fn valid_message(message: &str) -> bool {
    !message.trim().is_empty()
        && message.len() <= 16000
        && !message
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t')
}

// --cloud also takes free-form descriptions that start new sessions. Use
// only a canonical session URL on a client advertising the attach syntax.
fn code_queue(
    id: &str,
    message: &str,
    ledger: &Ledger,
    help: &str,
    post: impl FnOnce(&[&str], &str) -> Result<Vec<u8>>,
) -> Result<String> {
    let suffix = id
        .strip_prefix("session_")
        .or_else(|| id.strip_prefix("cse_"))
        .ok_or(INVALID)?;
    if !(18..=64).contains(&suffix.len())
        || !suffix.bytes().all(|b| b.is_ascii_alphanumeric())
        || !valid_message(message)
    {
        return Err(INVALID);
    }
    if !help.contains("--cloud [description|session_id|url]") || !help.contains("--output-format") {
        return Err("code-unsupported");
    }
    let target = format!("https://claude.ai/code/{id}");
    reserve(ledger, id, message)?;
    let bytes = post(
        &["-p", "--cloud", &target, "--output-format", "json"],
        message,
    )
    .map_err(|_| UNCERTAIN)?;
    let response: Value = serde_json::from_slice(&bytes).map_err(|_| UNCERTAIN)?;
    if response["ok"] != true
        || text(&response, "session_id") != id
        || text(&response, "url").split('?').next() != Some(target.as_str())
    {
        return Err(UNCERTAIN);
    }
    Ok(id.into())
}

#[tauri::command]
pub(crate) async fn cloud_code_queue(id: String, message: String) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut probe = provider_command("claude").map_err(|_| "code-unsupported")?;
        let path = probe.get_program().to_owned();
        probe.arg("--help");
        let help = output(probe, None).map_err(|_| "code-unsupported")?;
        let mut cmd = provider_command("claude").map_err(|_| "code-unsupported")?;
        if cmd.get_program() != path {
            return Err("code-unsupported");
        }
        code_queue(
            &id,
            &message,
            &SUBMITTED,
            &String::from_utf8_lossy(&help),
            move |args, body| {
                cmd.args(args);
                output(cmd, Some(body))
            },
        )
    })
    .await
    .map_err(|_| UNCERTAIN)?
}

fn send(
    id: &str,
    updated: &str,
    title: &str,
    message: &str,
    ledger: &Ledger,
    call: impl Fn(&str, Option<&Value>) -> Result<Value>,
) -> Result<String> {
    if !identifier(id, "sesn_")
        || updated.is_empty()
        || updated.len() > 80
        || !valid_message(message)
    {
        return Err("check-input");
    }
    let current = session(&call(&format!("/{id}"), None)?)?;
    if current["id"] != id
        || current["status"] != "idle"
        || current["updated"] != updated
        || current["title"] != title
    {
        return Err("changed");
    }
    reserve(ledger, id, updated)?;
    let message = json!({"type":"user.message","content":[{"type":"text","text":message}]});
    let response = call(&format!("/{id}/events"), Some(&json!({"events":[message]})))
        .map_err(|_| UNCERTAIN)?;
    let event = &response["data"][0];
    let receipt = text(event, "id");
    if !identifier(receipt, "sevt_")
        || event["type"] != "user.message"
        || event["content"] != message["content"]
        || response["data"].as_array().map(Vec::len) != Some(1)
    {
        return Err(UNCERTAIN);
    }
    Ok(receipt.into())
}

#[tauri::command]
pub(crate) async fn cloud_sessions_send(
    id: String,
    updated: String,
    title: String,
    message: String,
) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        send(&id, &updated, &title, &message, &SUBMITTED, api)
    })
    .await
    .map_err(|_| UNCERTAIN)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    const HELP: &str = "--cloud [description|session_id|url] --output-format";
    const CODE_ID: &str = "session_01HJKLMNOPQRSTUVWXYZ";
    #[test]
    fn claude_code_queue_only_accepts_an_exact_receipt() {
        let ledger = Ledger::default();
        let run = || {
            code_queue(CODE_ID, "Check 细节", &ledger, HELP, |args, stdin| {
                assert_eq!(
                    args,
                    [
                        "-p",
                        "--cloud",
                        "https://claude.ai/code/session_01HJKLMNOPQRSTUVWXYZ",
                        "--output-format",
                        "json"
                    ]
                );
                assert_eq!(stdin, "Check 细节");
                Ok(json!({"ok":true,"session_id":CODE_ID,"url":format!("https://claude.ai/code/{CODE_ID}?from=cli&m=0")}).to_string().into_bytes())
            })
        };
        assert_eq!(run().unwrap(), CODE_ID);
        assert_eq!(run(), Err("duplicate"));
        for v in [
            json!({"ok":true,"session_id":"other","url":format!("https://claude.ai/code/{CODE_ID}")}),
            json!({"ok":true,"session_id":CODE_ID,"url":"https://example.com/"}),
            json!({"ok":false,"session_id":CODE_ID}),
        ] {
            let l = Ledger::default();
            assert_eq!(
                code_queue(CODE_ID, "Hello", &l, HELP, |_, _| Ok(v
                    .to_string()
                    .into_bytes())),
                Err(UNCERTAIN)
            );
            assert_eq!(
                code_queue(CODE_ID, "Hello", &l, HELP, |_, _| panic!()),
                Err("duplicate")
            );
        }
    }
    #[test]
    fn no_claude_post_on_legacy_cli_or_description() {
        for bad in [
            "Design something",
            "session_hello",
            "cse_../../0123456789101112",
            "sesn_01HJKLMNOPQRSTUVWXYZ",
        ] {
            assert_eq!(
                code_queue(bad, "Hello", &Ledger::default(), HELP, |_, _| panic!()),
                Err(INVALID)
            );
        }
        assert_eq!(
            code_queue(
                CODE_ID,
                "Hello",
                &Ledger::default(),
                "--cloud [description]",
                |_, _| panic!()
            ),
            Err("code-unsupported")
        );
    }
    fn example() -> Value {
        json!({"type":"session","id":"sesn_abc","title":"Design","status":"idle","updated_at":"time","agent":{"system":"PRIVATE"},"vault_ids":["PRIVATE"]})
    }
    #[test]
    fn project_only_known_task_metadata() {
        let value=codex_rows(&json!({"cursor":"PRIVATE","tasks":[{"id":"task_e_abc","title":"Research","url":"https://PRIVATE","summary":"PRIVATE","environment_label":"Work","environment_id":"dev"}]})).unwrap();
        assert_eq!(value["rows"][0]["project"], "Work");
        assert_eq!(value["more"], true);
        assert!(!value.to_string().contains("PRIVATE"));
        assert!(codex_rows(&json!({"tasks":[{"id":"task_/../anything"}]})).is_err());
        assert!(codex_rows(&json!({})).is_err());
    }
    #[test]
    fn no_raw_response_and_no_cross_session_thread() {
        let result = directory(&json!({"data":[example()]}), None).unwrap();
        assert!(!result.to_string().contains("PRIVATE"));
        let list = json!({"data":[{"id":"sthr_t","session_id":"sesn_abc","parent_thread_id":"sthr_p","type":"session_thread","agent":{"name":"Developer","system":"PRIVATE"}}]});
        assert!(directory(&list, Some("sesn_other")).is_err());
        let children = directory(&list, Some("sesn_abc")).unwrap();
        assert_eq!(children["rows"][0]["parent"], "sthr_p");
        assert_eq!(children["rows"][0]["title"], "Developer");
        assert!(!children.to_string().contains("PRIVATE"));
    }
    #[test]
    fn exact_primary_only_and_receipt_before_success() {
        let ledger = Mutex::default();
        let posts = Cell::new(0);
        let run = |id: &str, time: &str, title: &str| {
            send(id, time, title, "Hello", &ledger, |path, body| {
                if let Some(b) = body {
                    assert_eq!(path, "/sesn_abc/events");
                    assert_eq!(
                        *b,
                        json!({"events":[{"type":"user.message","content":[{"type":"text","text":"Hello"}]}]})
                    );
                    posts.set(posts.get() + 1);
                    let mut accepted = b.clone();
                    accepted["events"][0]["id"] = json!("sevt_abc");
                    return Ok(json!({"data":accepted["events"]}));
                }
                Ok(example())
            })
        };
        for (id, time, title) in [
            ("sesn_other", "time", "Design"),
            ("sthr_abc", "time", "Design"),
            ("sesn_a/events", "time", "Design"),
            ("sesn_abc", "prior", "Design"),
            ("sesn_abc", "time", "Renamed"),
        ] {
            assert!(run(id, time, title).is_err())
        }
        assert_eq!(posts.get(), 0);
        assert_eq!(
            run("sesn_abc", "time", "Design"),
            Ok("sevt_abc".to_string())
        );
        assert_eq!(run("sesn_abc", "time", "Design"), Err("duplicate"));
        assert_eq!(posts.get(), 1)
    }
    #[test]
    fn ambiguous_post_stays_reserved_without_retry() {
        for result in [
            Err(UNAVAILABLE),
            Ok(json!({"data":[]})),
            Ok(
                json!({"data":[{"id":"sevt_ok","type":"user.message","content":[{"text":"different","type":"text"}]}]}),
            ),
        ] {
            let ledger = Mutex::default();
            let run = || {
                send("sesn_abc", "time", "Design", "Hi", &ledger, |_, b| {
                    if b.is_none() {
                        Ok(example())
                    } else {
                        result.clone()
                    }
                })
            };
            assert_eq!(run(), Err(UNCERTAIN));
            assert_eq!(run(), Err("duplicate"));
        }
    }
    #[test]
    fn running_blocks_delivery() {
        let result = send(
            "sesn_abc",
            "time",
            "Design",
            "Hi",
            &Mutex::default(),
            |_, b| {
                assert!(b.is_none());
                let mut row = example();
                row["status"] = json!("running");
                Ok(row)
            },
        );
        assert_eq!(result, Err("changed"))
    }
}
