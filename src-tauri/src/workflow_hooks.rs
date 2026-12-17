//! What Codex and Claude Code themselves report while a chat performs a run.
//! Their official hooks start this program after a tool call or model request. It keeps
//! names, counts and times of a run that chat proved to own. Commands, file contents,
//! messages and results pass through the hook but are never stored.
use crate::workflow_store::{clients, data_dir, now, Store};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};

const MAX_INPUT: u64 = 32_000_000;
const MAX_LOG: u64 = 1_000_000;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Bound {
    client: String,
    workflow: String,
    run: String,
    role: String,
}
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Event {
    at: u64,
    /// tool, model, stop or interrupt.
    kind: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    role: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    name: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    failed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    usage: Option<[u64; 3]>,
}
/// Totals for one role. An empty role holds work between roles.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Facts {
    pub tools: BTreeMap<String, u64>,
    pub failed: u64,
    pub requests: u64,
    /// None unless every request of the role came with its token counts.
    pub input: Option<u64>,
    pub cached: Option<u64>,
    pub output: Option<u64>,
    pub models: Vec<String>,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub host: String,
    pub roles: BTreeMap<String, Facts>,
    /// Set when the chat's turn ended or was interrupted and nothing came after it.
    pub ended: String,
    pub at: u64,
    /// The record reached its size limit.
    pub full: bool,
}

pub(crate) fn serve(identifier: &str, args: &[String]) {
    let (host, data) = match args {
        [host] => (host, data_dir(identifier)),
        [host, flag, path] if flag == "--home" && Path::new(path).is_absolute() => {
            (host, Some(PathBuf::from(path)))
        }
        _ => return,
    };
    let mut raw = vec![];
    let read = std::io::stdin().take(MAX_INPUT).read_to_end(&mut raw);
    // A hook must never disturb the chat, so every problem here is silent.
    if let (Ok(_), Some(data), Ok(v)) = (read, data, serde_json::from_slice(&raw)) {
        let _ = record(&data, host, &v);
    }
}

fn binding(data: &Path, session: &str, agent: &str) -> PathBuf {
    let key = crate::agent_files::digest(format!("{session}\n{agent}").as_bytes());
    let key: String = key
        .chars()
        .filter(char::is_ascii_hexdigit)
        .take(40)
        .collect();
    data.join("Hooks").join(key + ".json")
}
fn name(v: &Value) -> String {
    v.as_str()
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(120)
        .collect()
}

fn record(data: &Path, host: &str, v: &Value) -> Option<()> {
    let session = v["session_id"].as_str().filter(|s| !s.is_empty())?;
    let agent = v["agent_id"].as_str().unwrap_or("");
    let event = v["hook_event_name"].as_str()?;
    let tool = name(&v["tool_name"]);
    if event == "PostToolUse" && tool.ends_with("canvas_workflow_report") {
        return bind(data, host, &binding(data, session, agent), &v["tool_input"]);
    }
    if tool.contains("__canvas_") {
        return None;
    }
    let read = |p: &Path| -> Option<Bound> { serde_json::from_slice(&fs::read(p).ok()?).ok() };
    let bound = read(&binding(data, session, agent)).or_else(|| {
        // A helper that never reported belongs to the run, but to no role we can prove.
        read(&binding(data, session, "")).map(|b| Bound {
            role: String::new(),
            ..b
        })
    })?;
    let store = Store::open(data, &bound.client).ok()?;
    let mut row = Event {
        at: now(),
        role: bound.role,
        ..Event::default()
    };
    match event {
        "PostToolUse" | "PostToolUseFailure" => {
            row.kind = "tool".into();
            row.name = tool;
            row.failed = event == "PostToolUseFailure";
        }
        "PostModelRequest" if v["status"] == "completed" => {
            row.kind = "model".into();
            row.name = name(&v["model"]);
            let u = &v["token_usage"];
            row.usage = match (
                u["input_tokens"].as_u64(),
                u["cached_input_tokens"].as_u64(),
                u["output_tokens"].as_u64(),
            ) {
                (Some(input), Some(cached), Some(output)) => Some([input, cached, output]),
                _ => None,
            };
        }
        "Stop" | "Interrupt" if agent.is_empty() => row.kind = event.to_lowercase(),
        _ => return None,
    }
    append(&store, &bound.workflow, &bound.run, &row)
}

/// The report carries the receipt only the chat that started the run holds.
fn bind(data: &Path, host: &str, file: &Path, input: &Value) -> Option<()> {
    let (workflow, run) = (input["id"].as_str()?, input["runId"].as_str()?);
    let receipt = crate::agent_files::digest(input["receipt"].as_str()?.as_bytes());
    let ids = clients(data).into_iter().map(|c| c.id);
    for client in std::iter::once(String::new()).chain(ids) {
        let Ok(store) = Store::open(data, &client) else {
            continue;
        };
        let Ok(found) = store.run(workflow, run) else {
            continue;
        };
        if found.receipt.is_empty() || found.receipt != receipt {
            continue;
        }
        if found.state != "running" {
            let _ = fs::remove_file(file);
            return None;
        }
        // The stored run decides, because a refused report changes nothing.
        let role = input["role"].as_str().unwrap_or("");
        let working = found
            .roles
            .iter()
            .any(|r| r.id == role && r.state == "running");
        let bound = Bound {
            client,
            workflow: workflow.into(),
            run: run.into(),
            role: if working { role.into() } else { String::new() },
        };
        let dir = file.parent()?;
        let mut builder = fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(dir).ok()?;
        tidy(dir);
        let temp = dir.join(uuid::Uuid::new_v4().simple().to_string());
        fs::write(&temp, serde_json::to_vec(&bound).ok()?).ok()?;
        fs::rename(&temp, file).ok()?;
        let first = !store.activity_path(workflow, run).ok()?.exists();
        if first {
            let row = Event {
                at: now(),
                kind: "host".into(),
                name: name(&Value::from(host)),
                ..Event::default()
            };
            append(&store, workflow, run, &row)?;
        }
        return Some(());
    }
    None
}
fn tidy(dir: &Path) {
    let week = std::time::Duration::from_secs(7 * 86_400);
    for entry in fs::read_dir(dir).into_iter().flatten().flatten().take(500) {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| t.elapsed().is_ok_and(|e| e > week));
        if old {
            let _ = fs::remove_file(entry.path());
        }
    }
}

fn append(store: &Store, workflow: &str, run: &str, row: &Event) -> Option<()> {
    if store.run(workflow, run).ok()?.state != "running" {
        return None;
    }
    let mut options = fs::OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    let mut file = options
        .open(store.activity_path(workflow, run).ok()?)
        .ok()?;
    if file.metadata().ok()?.len() > MAX_LOG {
        return None;
    }
    // One short write per line, so parallel hooks do not mix.
    let mut line = serde_json::to_vec(row).ok()?;
    line.push(b'\n');
    file.write_all(&line).ok()
}

pub(crate) fn activity(path: &Path) -> Activity {
    let mut out = Activity::default();
    let Ok(raw) = fs::read_to_string(path) else {
        return out;
    };
    out.full = raw.len() as u64 > MAX_LOG;
    let mut unknown: Vec<String> = vec![];
    for e in raw
        .lines()
        .filter_map(|l| serde_json::from_str::<Event>(l).ok())
    {
        out.at = out.at.max(e.at);
        out.ended.clear();
        match e.kind.as_str() {
            "host" => out.host = e.name,
            "stop" | "interrupt" => out.ended = e.kind,
            "tool" => {
                let f = out.roles.entry(e.role).or_default();
                *f.tools.entry(e.name).or_default() += 1;
                f.failed += u64::from(e.failed);
            }
            "model" => {
                let f = out.roles.entry(e.role.clone()).or_default();
                f.requests += 1;
                if !e.name.is_empty() && !f.models.contains(&e.name) {
                    f.models.push(e.name);
                }
                match e.usage {
                    Some([input, cached, output]) => {
                        for (sum, n) in [
                            (&mut f.input, input),
                            (&mut f.cached, cached),
                            (&mut f.output, output),
                        ] {
                            *sum = Some(sum.unwrap_or(0).saturating_add(n));
                        }
                    }
                    None => unknown.push(e.role),
                }
            }
            _ => {}
        }
    }
    for role in unknown {
        if let Some(f) = out.roles.get_mut(&role) {
            (f.input, f.cached, f.output) = (None, None, None);
        }
    }
    out
}
